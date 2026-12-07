// Splits one brand-month of ad spend into three parts for the Overview's ad spend card:
//   out   - campaigns whose product is out of stock in every listing (nobody could buy it)
//   good  - the other campaigns returning at least the ROAS benchmark (2.7x)
//   low   - the other campaigns returning less (or no sales at all)
// The Blinkit ad export has no product column, so a campaign is linked to a product by its name,
// with the same rule the Advertising tab's Wasted ad spend uses (client core/ad-stock-check.ts
// linkCampaign). Keep the two in step. Campaigns that link to no product are never counted as "out".

const ROAS_BENCHMARK = 2.7;

const IGNORED_WORDS = new Set([
  'pb', 'pr', 'product', 'products', 'boost', 'boosting', 'booster', 'recommendation', 'recommended', 'listing',
  'campaign', 'campaigns', 'ads', 'advert', 'advertising', 'blinkit', 'keyword', 'keywords', 'category', 'categories',
  'brand', 'branded', 'generic', 'competitor', 'competitors', 'competition', 'auto', 'manual', 'test', 'new', 'old',
  'sale', 'sales', 'offer', 'offers', 'top', 'best', 'high', 'low', 'budget', 'daily', 'search', 'roas', 'cpm',
  'always', 'live', 'the', 'and', 'with', 'for', 'all', 'pack', 'pcs', 'piece', 'pieces', 'unit', 'units',
  'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'sept', 'oct', 'nov', 'dec',
  'january', 'february', 'march', 'april', 'june', 'july', 'august', 'september', 'october', 'november', 'december',
]);

const r2 = (n) => Math.round(n * 100) / 100;
const lower = (s) => String(s == null ? '' : s).trim().toLowerCase();
const plain = (text) => ` ${lower(text).replace(/[^a-z0-9]+/g, ' ').trim()} `;

function words(text) {
  return lower(text)
    .split(/[^a-z]+/)
    .filter((w) => w.length >= 3)
    .map((w) => (w.endsWith('ies') && w.length > 4 ? `${w.slice(0, -3)}y` : w.endsWith('s') && !w.endsWith('ss') && w.length > 3 ? w.slice(0, -1) : w));
}

/** Same rule as the client's linkCampaign: the product name, or a product, or null. */
function linkCampaign(campaignName, brandName, productNames) {
  if (!productNames.length) return null;
  const brandWords = new Set(words(brandName));
  const campaignText = plain(campaignName);
  const exact = productNames.filter((p) => plain(p).trim() && campaignText.includes(plain(p)));
  if (exact.length) return exact.sort((a, b) => b.length - a.length)[0];

  const asked = new Set(words(campaignName).filter((w) => !IGNORED_WORDS.has(w) && !brandWords.has(w)));
  if (!asked.size) return null;
  const scored = productNames
    .map((product) => {
      const own = new Set(words(product).filter((w) => !brandWords.has(w)));
      const hits = Array.from(asked).filter((w) => own.has(w)).length;
      return { product, coverCampaign: hits / asked.size, coverProduct: own.size ? hits / own.size : 0, hits };
    })
    .filter((s) => s.hits > 0 && s.coverCampaign >= 0.5)
    .sort((a, b) => b.coverCampaign - a.coverCampaign || b.coverProduct - a.coverProduct);
  if (!scored.length) return null;
  const [first, second] = scored;
  if (second && second.coverCampaign === first.coverCampaign && second.coverProduct === first.coverProduct) return null;
  return first.product;
}

/**
 * @param {object[]} campaigns aggregateByCampaign() output for the brand-month
 * @param {object[]} inventoryRows the brand's latest stock rows (product x warehouse)
 * @param {string} brand
 * @returns {{benchmark:number, parts:{key:string,label:string,spend:number,sales:number,roas:number|null,campaigns:number}[]}|null}
 */
function splitAdSpend(campaigns, inventoryRows, brand) {
  const paid = (campaigns || []).filter((c) => c.adSpend > 0);
  if (!paid.length) return null;

  // a product is out of stock when every one of its listings has nothing in hand
  const stockByProduct = new Map();
  for (const r of inventoryRows || []) {
    const name = r.productName;
    if (!name) continue;
    stockByProduct.set(name, (stockByProduct.get(name) || 0) + Math.max(0, r.totalStockAvailable || 0));
  }
  const productNames = Array.from(stockByProduct.keys());

  const parts = {
    out: { key: 'out', label: 'Ads on out-of-stock products', spend: 0, sales: 0, campaigns: 0 },
    good: { key: 'good', label: `Campaigns above ${ROAS_BENCHMARK}x`, spend: 0, sales: 0, campaigns: 0 },
    low: { key: 'low', label: `Campaigns below ${ROAS_BENCHMARK}x`, spend: 0, sales: 0, campaigns: 0 },
  };
  for (const c of paid) {
    const product = linkCampaign(c.campaignName, brand, productNames);
    const key = product && stockByProduct.get(product) === 0 ? 'out' : (c.roas !== null && c.roas >= ROAS_BENCHMARK ? 'good' : 'low');
    const p = parts[key];
    p.spend += c.adSpend;
    p.sales += c.sales || 0;
    p.campaigns += 1;
  }
  return {
    benchmark: ROAS_BENCHMARK,
    // drawing order: top section, bottom-left, bottom-right
    parts: [parts.out, parts.good, parts.low].map((p) => ({ ...p, spend: r2(p.spend), sales: r2(p.sales), roas: p.spend > 0 ? r2(p.sales / p.spend) : null })),
  };
}

module.exports = { splitAdSpend, linkCampaign, ROAS_BENCHMARK };
