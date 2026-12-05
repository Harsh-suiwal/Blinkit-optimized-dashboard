import { feederCities, FEEDER_CITY_MAP } from './feeder-map';
import { CampaignKeywords, CampaignRow, ProductRow, StockHealth } from './models';

/**
 * Wasted ad spend (Advertising tab): ad money spent on products that are out of stock or below the
 * stock rule. Pure functions, no HTTP.
 *
 * The Blinkit ad export has no product or city column, only the campaign name. So a campaign is linked
 * to a product of the same brand when its name describes that product (see linkCampaign). Campaigns
 * that can't be linked are listed, never guessed. Ads have no city split, so a product's spend is shown
 * once for the product, next to the feeders where its stock is short.
 *
 * The stock status is NOT worked out here: every feeder row already carries stockHealth from
 * parser/stockStatus.js (the 2x / 60-day rule), the same status the Stock tab shows.
 */

/** Stock statuses that count here. Out: no stock in hand. Low: below the 60-day rule (an order is due). */
const OUT_KEYS: readonly StockHealth['key'][] = ['out', 'awaiting'];
const LOW_KEYS: readonly StockHealth['key'][] = ['now', 'urgent'];

/** Feeders switched off in the Stock tab's feeder checklist (same browser setting), left out here too. */
const HIDDEN_FEEDERS_KEY = 'blinkitHiddenFeeders';

/** Words in campaign names that say how the ad runs, not which product it is. Ignored when matching. */
const IGNORED_WORDS = new Set([
  'pb', 'pr', 'product', 'products', 'boost', 'boosting', 'booster', 'recommendation', 'recommended', 'listing',
  'campaign', 'campaigns', 'ads', 'advert', 'advertising', 'blinkit', 'keyword', 'keywords', 'category', 'categories',
  'brand', 'branded', 'generic', 'competitor', 'competitors', 'competition', 'auto', 'manual', 'test', 'new', 'old',
  'sale', 'sales', 'offer', 'offers', 'top', 'best', 'high', 'low', 'budget', 'daily', 'search', 'roas', 'cpm',
  'always', 'live', 'the', 'and', 'with', 'for', 'all', 'pack', 'pcs', 'piece', 'pieces', 'unit', 'units',
  'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
]);

export type AdStockKind = 'out' | 'low';

export interface AdStockLocation {
  warehouseName: string;
  label: string;          // the feeder name without the word "feeder"
  cities: string;         // the cities it serves, from core/feeder-map.ts ('' when not mapped)
  kind: AdStockKind;
  health: StockHealth;
  action: string;
}

export interface AdStockProduct {
  productName: string;
  brandName: string;
  adSpend: number;
  campaigns: string[];
  /** Out of stock in every feeder shown: all of this spend went on a product nobody could buy. */
  outEverywhere: boolean;
  /** Feeders where stock is short (out or low), out first. */
  locations: AdStockLocation[];
  /** Feeders of this product that are fine (not listed). */
  okCount: number;
}

export interface UnlinkedCampaign {
  campaignName: string;
  adSpend: number;
  reason: string;
}

export interface AdStockCheck {
  totalSpend: number;
  /** Spend on products out of stock in every feeder shown (the first tile). */
  outSpend: number;
  outSharePct: number | null;
  /** Spend on products out of stock in some feeders but not all (shown under the first tile). */
  partlyOutSpend: number;
  products: AdStockProduct[];
  unlinked: UnlinkedCampaign[];
  unlinkedSpend: number;
  hiddenFeeders: number;
  /** Campaigns (sheetType|campaignId) whose product is out of stock everywhere: their spend is already in outSpend. */
  outCampaignKeys: string[];
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
const lower = (s: string | undefined | null): string => String(s ?? '').trim().toLowerCase();

/** "Heavy-Duty Knives (2 pcs)" -> ["heavy", "duty", "knife"]: letters only, 3+ characters, simple singular. */
function words(text: string): string[] {
  return lower(text)
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 3)
    .map((w) => (w.endsWith('ies') && w.length > 4 ? `${w.slice(0, -3)}y` : w.endsWith('s') && !w.endsWith('ss') && w.length > 3 ? w.slice(0, -1) : w));
}

const plain = (text: string): string => ` ${lower(text).replace(/[^a-z0-9]+/g, ' ').trim()} `;

/**
 * The product (of the campaign's own brand) this campaign advertises, or why there is none.
 * 1. The campaign name contains the full product name -> that product (the rule the product search
 *    on this tab already uses).
 * 2. Otherwise the campaign's product words (brand name and ad words removed) are compared with each
 *    product's words: at least half of the campaign's words must be in the product name. The best
 *    match wins; a tie between products links nothing.
 */
export function linkCampaign(campaignName: string, brandName: string, productNames: string[]): { product: string } | { reason: string } {
  if (!productNames.length) return { reason: 'No stock rows for this brand' };
  const brandWords = new Set(words(brandName));
  const campaignText = plain(campaignName);
  const exact = productNames.filter((p) => plain(p).trim() && campaignText.includes(plain(p)));
  if (exact.length) return { product: exact.sort((a, b) => b.length - a.length)[0] };

  const asked = new Set(words(campaignName).filter((w) => !IGNORED_WORDS.has(w) && !brandWords.has(w)));
  if (!asked.size) return { reason: 'Name does not mention a product' };

  const scored = productNames
    .map((product) => {
      const own = new Set(words(product).filter((w) => !brandWords.has(w)));
      const hits = Array.from(asked).filter((w) => own.has(w)).length;
      return { product, coverCampaign: hits / asked.size, coverProduct: own.size ? hits / own.size : 0, hits };
    })
    .filter((s) => s.hits > 0 && s.coverCampaign >= 0.5)
    .sort((a, b) => b.coverCampaign - a.coverCampaign || b.coverProduct - a.coverProduct);

  if (!scored.length) return { reason: 'No product name matches' };
  const [first, second] = scored;
  if (second && second.coverCampaign === first.coverCampaign && second.coverProduct === first.coverProduct) {
    const tied = scored.filter((s) => s.coverCampaign === first.coverCampaign && s.coverProduct === first.coverProduct);
    return { reason: `Matches ${tied.length} products equally` };
  }
  return { product: first.product };
}

/** Feeder names switched off on the Stock tab (this browser). */
export function readHiddenFeeders(): string[] {
  try {
    const saved = JSON.parse(localStorage.getItem(HIDDEN_FEEDERS_KEY) || '[]');
    return Array.isArray(saved) ? saved.filter((name) => typeof name === 'string') : [];
  } catch { return []; }
}

function feederLabel(name: string): string {
  const short = name.replace(/\bfeeder\b/gi, ' ').replace(/\s{2,}/g, ' ').replace(/^[\s,–-]+|[\s,–-]+$/g, '').trim();
  return short || name;
}

/** The cities a warehouse serves: the first feeder-map region named in the warehouse name. */
function citiesOf(warehouseName: string): string {
  const name = lower(warehouseName);
  const region = Object.keys(FEEDER_CITY_MAP).find((key) => name.includes(key.toLowerCase()));
  return region ? feederCities(region).join(', ') : '';
}

function actionFor(health: StockHealth): string {
  if (health.key === 'awaiting') return 'Pause ads · restock on the way';
  if (OUT_KEYS.includes(health.key)) return 'Pause ads + restock';
  return 'Restock';
}

/**
 * Cross-checks the campaigns in view with the latest stock. `campaigns` are the rows the Advertising
 * tab is showing (period, sheet type, brand and ticks already applied); `stock` is GET /api/products.
 */
export function buildAdStockCheck(campaigns: CampaignRow[], stock: ProductRow[], hiddenFeeders: string[] = []): AdStockCheck {
  const hidden = new Set(hiddenFeeders);
  const shownStock = stock.filter((row) => !hidden.has(row.warehouseName) && row.stockHealth);
  const hiddenCount = new Set(stock.filter((row) => hidden.has(row.warehouseName)).map((row) => row.warehouseName)).size;

  // brand (lower case) -> product name -> its feeder rows
  const byBrand = new Map<string, Map<string, ProductRow[]>>();
  for (const row of shownStock) {
    const brand = lower(row.brandName || 'Unknown');
    if (!byBrand.has(brand)) byBrand.set(brand, new Map());
    const products = byBrand.get(brand)!;
    if (!products.has(row.productName)) products.set(row.productName, []);
    products.get(row.productName)!.push(row);
  }

  const totalSpend = campaigns.reduce((sum, c) => sum + c.adSpend, 0);
  const spendByProduct = new Map<string, { brandName: string; productName: string; adSpend: number; campaigns: string[]; keys: string[] }>();
  const unlinked: UnlinkedCampaign[] = [];
  for (const c of campaigns) {
    if (!(c.adSpend > 0)) continue;
    const products = byBrand.get(lower(c.brandName));
    const names = products ? Array.from(products.keys()) : [];
    const link = c.brandName === 'Unknown' ? { reason: 'Brand unknown' } : linkCampaign(c.campaignName, c.brandName, names);
    if ('reason' in link) { unlinked.push({ campaignName: c.campaignName, adSpend: round2(c.adSpend), reason: link.reason }); continue; }
    const key = `${lower(c.brandName)}|${link.product}`;
    const entry = spendByProduct.get(key) ?? { brandName: c.brandName, productName: link.product, adSpend: 0, campaigns: [], keys: [] };
    entry.adSpend += c.adSpend;
    entry.campaigns.push(c.campaignName);
    entry.keys.push(`${c.sheetType}|${c.campaignId}`);
    spendByProduct.set(key, entry);
  }

  const result: AdStockProduct[] = [];
  let outSpend = 0;
  let partlyOutSpend = 0;
  const outCampaignKeys: string[] = [];
  for (const entry of spendByProduct.values()) {
    const rows = byBrand.get(lower(entry.brandName))?.get(entry.productName) ?? [];
    const locations: AdStockLocation[] = [];
    for (const row of rows) {
      const health = row.stockHealth!;
      const kind: AdStockKind | null = OUT_KEYS.includes(health.key) ? 'out' : LOW_KEYS.includes(health.key) ? 'low' : null;
      if (!kind) continue;
      locations.push({ warehouseName: row.warehouseName, label: feederLabel(row.warehouseName), cities: citiesOf(row.warehouseName), kind, health, action: actionFor(health) });
    }
    if (!locations.length) continue;
    locations.sort((a, b) => (a.kind === b.kind ? a.label.localeCompare(b.label) : a.kind === 'out' ? -1 : 1));
    const outCount = locations.filter((l) => l.kind === 'out').length;
    const outEverywhere = outCount === rows.length;
    if (outEverywhere) { outSpend += entry.adSpend; outCampaignKeys.push(...entry.keys); }
    else if (outCount > 0) partlyOutSpend += entry.adSpend;
    result.push({
      productName: entry.productName,
      brandName: entry.brandName,
      adSpend: round2(entry.adSpend),
      campaigns: entry.campaigns,
      outEverywhere,
      locations,
      okCount: rows.length - locations.length,
    });
  }
  // Fully out first, then by spend.
  result.sort((a, b) => Number(b.outEverywhere) - Number(a.outEverywhere) || b.adSpend - a.adSpend);
  unlinked.sort((a, b) => b.adSpend - a.adSpend);

  return {
    totalSpend: round2(totalSpend),
    outSpend: round2(outSpend),
    outSharePct: totalSpend > 0 ? Math.round((outSpend / totalSpend) * 1000) / 10 : null,
    partlyOutSpend: round2(partlyOutSpend),
    products: result,
    unlinked,
    unlinkedSpend: round2(unlinked.reduce((sum, u) => sum + u.adSpend, 0)),
    hiddenFeeders: hiddenCount,
    outCampaignKeys,
  };
}

// --- Non-performing keywords and campaigns -------------------------------------------------------------

/**
 * A keyword / category or campaign that spent enough to judge and returns less than the benchmark: Stop
 * (no sales, or below the stop ROAS) or Tweak (below the target ROAS). The verdicts and the 2.7x benchmark
 * come from the server (parser/keywordVerdict.js); nothing is re-decided here. "Promising" (at or above
 * the benchmark with few sales) and "Too early" (spent less than the minimum) are not waste.
 */
const isWaste = (v: { verdict: string; decision: string }): boolean => v.verdict === 'bad' || (v.verdict === 'tweak' && v.decision === 'Tweak');

export interface NonPerformingRow {
  kind: 'keyword' | 'campaign';
  key: string;            // campaign row key, plus the targeting for a keyword
  name: string;           // the keyword, the category, or the campaign name
  detail: string;         // "(category)" / "(whole campaign)" / ''
  campaignName: string;
  adSpend: number;
  qtySold: number;
  roas: number | null;
  stop: boolean;          // verdict Stop (red) rather than Tweak (amber)
  why: string;
  action: string;
}

export interface NonPerformingCheck {
  rows: NonPerformingRow[];
  keywordSpend: number;
  keywordCount: number;
  campaignSpend: number;
  campaignCount: number;
  targetRoas: number | null;
  minSpend: number | null;
}

/**
 * The non-performing list for the campaigns in scope. A campaign is listed as one row when it is below the
 * benchmark as a whole and none of its judged keywords reach it (pausing or reworking it is then the right
 * call); otherwise only its failing keywords are listed, so a good keyword inside a weak campaign is never
 * caught up. Campaigns in `skipKeys` (product out of stock everywhere) are left out: that spend is already
 * counted as out of stock.
 */
export function buildNonPerforming(campaigns: CampaignRow[], data: CampaignKeywords | null, skipKeys: string[] = []): NonPerformingCheck {
  const empty: NonPerformingCheck = { rows: [], keywordSpend: 0, keywordCount: 0, campaignSpend: 0, campaignCount: 0, targetRoas: data?.rules.targetRoas ?? null, minSpend: data?.rules.minSpend ?? null };
  if (!data) return empty;
  const skip = new Set(skipKeys);
  const verdictOf = new Map(data.campaigns.map((c) => [c.key, c]));
  const keywordsOf = new Map<string, CampaignKeywords['keywords']>();
  for (const k of data.keywords) {
    if (!keywordsOf.has(k.key)) keywordsOf.set(k.key, []);
    keywordsOf.get(k.key)!.push(k);
  }
  const rows: NonPerformingRow[] = [];
  for (const c of campaigns) {
    const key = `${c.sheetType}|${c.campaignId}`;
    if (skip.has(key)) continue;
    const keywords = keywordsOf.get(key) ?? [];
    const campaignVerdict = verdictOf.get(key);
    const judged = keywords.filter((k) => k.verdict !== 'early');
    const anyGood = judged.some((k) => !isWaste(k));
    const isRecommendation = c.sheetType === 'PRODUCT_RECOMMENDATION';
    if (campaignVerdict && isWaste(campaignVerdict) && !anyGood) {
      const stop = campaignVerdict.verdict === 'bad';
      rows.push({
        kind: 'campaign', key, name: c.campaignName, detail: '(whole campaign)', campaignName: c.campaignName,
        adSpend: round2(c.adSpend), qtySold: c.qtySold, roas: c.roas, stop, why: campaignVerdict.signal,
        action: stop ? 'Pause the campaign' : 'Lower bids across the campaign',
      });
      continue;
    }
    for (const k of keywords) {
      if (!isWaste(k)) continue;
      const stop = k.verdict === 'bad';
      const category = isRecommendation || !k.targetingValue;
      rows.push({
        kind: 'keyword', key: `${key}|${k.targetingType}|${k.targetingValue}`,
        name: k.targetingValue || k.targetingType || '-', detail: category ? '(category)' : '', campaignName: c.campaignName,
        adSpend: round2(k.adSpend), qtySold: k.qtySold, roas: k.roas, stop, why: k.signal,
        action: category ? (stop ? 'Pause this category' : 'Lower the bid') : k.action,
      });
    }
  }
  rows.sort((a, b) => Number(b.stop) - Number(a.stop) || b.adSpend - a.adSpend);
  const sum = (list: NonPerformingRow[]) => round2(list.reduce((s, r) => s + r.adSpend, 0));
  const keywordRows = rows.filter((r) => r.kind === 'keyword');
  const campaignRows = rows.filter((r) => r.kind === 'campaign');
  return {
    rows,
    keywordSpend: sum(keywordRows), keywordCount: keywordRows.length,
    campaignSpend: sum(campaignRows), campaignCount: campaignRows.length,
    targetRoas: data.rules.targetRoas, minSpend: data.rules.minSpend,
  };
}
