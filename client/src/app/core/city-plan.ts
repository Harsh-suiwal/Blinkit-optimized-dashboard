/**
 * The maths of the Cities page (pure): healthy stock per product and city, what to do, and the steps shown in the pop ups.
 *
 * Healthy stock, in units, worked out from a product's own sales in one city:
 *   pace     = middle of the last 7 days and the longer average (30 days; 15 or 7 for a product that is new there). One very
 *              big day counts at most 3 times a normal day. Under 8 sold: the longer average alone.
 *   lowest   = pace x (days to arrive + spare days) + 1.3 x daily spread x square root of those days
 *   highest  = pace x 60 days (40 when sales are falling), and at least a quarter above the lowest
 * An order fills the stock up to the middle of the two. The pace is rounded to what the screen shows before it is used, so
 * anyone can check the sums by hand. Settings and exceptions: store/cityRules.js. Test: node scripts/cities-smoke.js
 */
import { CityCell, CityException, CitySettings } from './models';

/** What to do about one product in one city. 'no' = not sold or stocked there. */
export type Status = 'order' | 'way' | 'ok' | 'down' | 'over' | 'none' | 'no';

export const STATUS_WORD: Record<Status, string> = {
  order: 'Order', way: 'On the way', ok: 'Healthy', down: 'Sales down', over: 'Too much', none: 'Not moving', no: 'Not here',
};
/** Most urgent first. */
export const STATUS_RANK: Record<Status, number> = { order: 0, way: 1, down: 2, over: 3, none: 4, ok: 5, no: 6 };

/** One product in one city (or several products added up), with the pace worked out. */
export interface Flow {
  product: string;       // '' = several products added up
  city: string;
  sold7: number;
  sold15: number;
  sold30: number;        // units in the whole window, normally 30 days
  stock: number;         // on the day looked at (see lookAhead)
  incoming: number;
  perDay: number;        // the pace, rounded as shown
  span: number;          // days the longer average covers
  days: number[] | null; // units per day, oldest first; null = only the stock report's totals are known
  capped: number[] | null; // the same with very big days cut to `cap`
  cap: number;           // 0 = no very big day
  used: [number, number] | null;     // units counted for the two averages
  averages: [number, number] | null; // the two averages, rounded; null = too few sales, only the longer one is used
}

export interface Healthy {
  low: number;
  high: number;
  pace: number;
  cover: number;         // days to cover
  extra: number;         // units for days that sell more than others
  base: number;
  falling: boolean;
  maxDays: number;
  fromDays: number;      // pace x maxDays, before the "a quarter above the lowest" rule
  spread: number;
  ownSpread: number;
}

export interface Verdict {
  status: Status;
  days: number;            // days the stock lasts
  order: number;           // units to order, 0 = nothing or not known
  healthy: Healthy | null; // null: no sales, so no healthy number
  own: { low: number; high: number } | null; // healthy stock typed by hand
  mark: CityException | null;                // the exception that applies here
  was: Status | null;      // what it would say without the mark
}

const up = (n: number) => Math.ceil(n - 1e-9);
const sum = (list: readonly number[]) => list.reduce((a, b) => a + b, 0);
/** Two decimals under 1, else one decimal: the way every pace is shown and used. */
export const round1 = (n: number) => (n < 1 ? Math.round(n * 100) / 100 : Math.round(n * 10 + 1e-6) / 10);

export function paceOf(cell: CityCell, product: string, city: string, windowDays: number): Flow {
  const [sold7, sold15, sold30] = cell.sold;
  // New here: every sale came in the last 7 or 15 days, so divide by those days.
  const span = sold30 >= 5 && sold7 === sold30 && windowDays > 7 ? 7 : sold30 >= 5 && sold15 === sold30 && windowDays > 15 ? 15 : windowDays;
  const flow: Flow = {
    product, city, sold7, sold15, sold30, stock: cell.stock, incoming: cell.incoming, perDay: round1(sold30 / span), span,
    days: cell.days, capped: null, cap: 0, used: null, averages: null,
  };
  if (sold30 < 8) return flow;
  let recent = sold7;
  let whole = sold30;
  const cap = Math.max(4, up((3 * sold30) / span));
  if (cell.days && span === windowDays && cell.days.some((n) => n > cap)) {
    flow.capped = cell.days.map((n) => Math.min(n, cap));
    flow.cap = cap;
    recent = sum(flow.capped.slice(-7));
    whole = sum(flow.capped);
  }
  flow.used = [recent, whole];
  flow.averages = [round1(recent / 7), round1(whole / span)];
  flow.perDay = round1((flow.averages[0] + flow.averages[1]) / 2);
  return flow;
}

/** The same flow `days` from now, if sales stay as they are. Units on the way count from the day they should arrive. */
export function lookAhead(flow: Flow, days: number, lead: number): Flow {
  if (!days || !flow.sold30) return flow;
  const left = Math.max(0, flow.stock - flow.perDay * Math.min(days, lead));
  const arrived = days >= lead;
  return {
    ...flow,
    stock: Math.round(arrived ? Math.max(0, left + flow.incoming - flow.perDay * (days - lead)) : left),
    incoming: arrived ? 0 : flow.incoming,
  };
}

/** Several products of one city added up. */
export function addFlows(flows: readonly Flow[], city: string): Flow | null {
  if (!flows.length) return null;
  const add = (pick: (f: Flow) => number) => sum(flows.map(pick));
  const daily = flows.filter((f) => f.days);
  return {
    product: '', city, sold7: add((f) => f.sold7), sold15: add((f) => f.sold15), sold30: add((f) => f.sold30), stock: add((f) => f.stock),
    incoming: add((f) => f.incoming), perDay: add((f) => f.perDay), span: Math.max(...flows.map((f) => f.span)),
    days: daily.length ? daily[0].days!.map((_, i) => sum(daily.map((f) => f.days![i]))) : null,
    capped: null, cap: 0, used: null, averages: null,
  };
}

function isFalling(f: Flow, s: CitySettings): boolean {
  const [recent, whole] = f.used || [f.sold7, f.sold30];
  return f.sold30 >= 8 && recent / 7 < ((1 - s.drop / 100) * whole) / f.span;
}

export function healthyOf(f: Flow, s: CitySettings): Healthy | null {
  if (!f.perDay) return null;
  const cover = s.lead + s.spare;
  const n = f.sold7 === f.sold30 ? 7 : f.sold15 === f.sold30 ? 15 : 0;
  const all = f.capped || f.days;
  const days = all && (n ? all.slice(-n) : all);
  const mean = days ? sum(days) / days.length : 0;
  const ownSpread = days ? Math.sqrt(sum(days.map((d) => (d - mean) ** 2)) / days.length) : 0;
  const spread = Math.max(Math.sqrt(f.perDay), ownSpread);
  const extra = Math.ceil(1.3 * spread * Math.sqrt(cover));
  const base = up(f.perDay * cover);
  const low = base + extra;
  const falling = isFalling(f, s);
  const maxDays = falling ? s.highFalling : s.high;
  const fromDays = up(f.perDay * maxDays);
  return { low, high: Math.max(up(low * 1.25), fromDays), pace: f.perDay, cover, extra, base, falling, maxDays, fromDays, spread, ownSpread };
}

function check(f: Flow, s: CitySettings, range: { low: number; high: number } | null): { status: Status; days: number; order: number } {
  const { stock, incoming, sold7, sold15, sold30 } = f;
  if (!sold30) return { status: stock ? 'none' : incoming ? 'way' : 'no', days: 0, order: 0 };
  const days = stock / f.perDay;
  const say = (status: Status, order = 0) => ({ status, days, order });
  if (stock && sold30 < s.min) return say('none'); // it is there but hardly anyone buys it
  const { low, high } = range!;
  if (stock && (!sold15 || (!sold7 && sold30 >= 9) || (stock >= low && isFalling(f, s)))) return say('down');
  if (stock > high) return say('over');
  if (stock >= low) return say('ok');
  if (stock + incoming >= low) return say('way');
  return say('order', Math.max(1, Math.round((low + high) / 2 - stock - incoming)));
}

/** The exception for one product in one city; the most exact one wins. */
export function markFor(exceptions: readonly CityException[], product: string, city: string, today: string): CityException | null {
  return exceptions
    .filter((e) => (!e.product || e.product === product) && (!e.city || e.city === city) && (!e.till || e.till >= today))
    .sort((a, b) => (b.product ? 2 : 0) + (b.city ? 1 : 0) - (a.product ? 2 : 0) - (a.city ? 1 : 0))[0] || null;
}

export function judge(f: Flow | null, s: CitySettings, mark: CityException | null): Verdict {
  if (!f) return { status: 'no', days: 0, order: 0, healthy: null, own: null, mark: null, was: null };
  const healthy = healthyOf(f, s);
  const own = mark?.kind === 'own' ? { low: mark.low!, high: mark.high! } : null;
  const range = own || healthy;
  const plain = check(f, s, range);
  if (!mark || own) return { ...plain, healthy, own, mark, was: null };
  const need = range ? Math.round((range.low + range.high) / 2 - f.stock - f.incoming) : 0;
  return {
    status: mark.kind as Status, days: f.perDay ? f.stock / f.perDay : 0, order: mark.kind === 'order' && need > 0 ? need : 0,
    healthy, own: null, mark, was: plain.status,
  };
}

/** 1 = rising, -1 = falling, 0 = steady: the last 7 days against the days before them. */
export function trendOf(f: Flow): -1 | 0 | 1 {
  const [recent, whole] = f.used || [f.sold7, f.sold30];
  if (f.sold30 < 8 || recent === whole || f.span <= 7) return 0;
  const before = (whole - recent) / (f.span - 7);
  return recent / 7 > before * 1.25 ? 1 : recent / 7 < before * 0.75 ? -1 : 0;
}

// ---- Numbers and words ----

export const whole = (n: number) => (n || 0).toLocaleString('en-IN');
export const rupees = (n: number) => `${n < 0 ? '-' : ''}\u20b9${whole(Math.abs(Math.round(n)))}`;
/** Units per day as shown: 0.25, 3.4, 128. */
export const pace = (n: number) => (!n ? '0' : n < 0.01 ? 'under 0.01' : n < 100 ? round1(n).toLocaleString('en-IN') : whole(Math.round(n)));
export const dayWord = (d: number) => (d > 365 ? 'over a year' : `${Math.round(d)}${Math.round(d) === 1 ? ' day' : ' days'}`);
export const unitWord = (n: number) => `${pace(n)} ${n === 1 ? 'unit' : 'units'}`;

/** "12 days", "Finished", "No sales": the short answer on the map and in the panel. */
export function daysLeft(f: Flow): string {
  if (!f.sold30) return f.stock ? 'No sales' : `${whole(f.incoming)} coming`;
  if (!f.stock) return 'Finished';
  return f.stock / f.perDay > 365 ? '1 year+' : dayWord(f.stock / f.perDay);
}

export const MARK_WORD: Record<CityException['kind'], string> = { order: 'Order', ok: 'Healthy, no order', none: 'Do not order', own: 'Own healthy stock' };

/** The advice box: [headline, reason]. */
export function advice(f: Flow | null, v: Verdict, ahead: number, lead: number): [string, string] {
  if (v.mark && !v.own) {
    const head = v.mark.kind === 'order' && v.order ? `Order ${whole(v.order)} units` : MARK_WORD[v.mark.kind];
    return [head, `You marked this${v.mark.why ? `: ${v.mark.why}` : ''}. Without your mark it says "${STATUS_WORD[v.was || 'no']}".`];
  }
  const [head, why] = plainAdvice(f, v, ahead, lead);
  return [head, v.own ? `${why} You set this healthy stock yourself${v.mark?.why ? ` (${v.mark.why})` : ''}.` : why];
}

function plainAdvice(f: Flow | null, v: Verdict, ahead: number, lead: number): [string, string] {
  if (!f || v.status === 'no') return ['Not here yet', 'No stock and no sales in this city.'];
  const { stock, incoming, sold7, sold30 } = f;
  const range = v.own || v.healthy || { low: 0, high: 0 };
  if (ahead && sold30) {
    const left = `In ${ahead} days about ${whole(stock)} units will be left`;
    const lasts = `${left}, enough for ${dayWord(v.days)}.`;
    switch (v.status) {
      case 'order': return stock ? ['Will be running low', lasts] : ['Will be finished', `In ${ahead} days this stock is gone if nothing new arrives.`];
      case 'way': return ['Stock is on the way', `${left}. ${whole(incoming)} more should arrive around day ${lead}.`];
      case 'ok': return ['Still enough', lasts];
      case 'down': return ['Sales are down, still enough', `${left}.`];
      case 'none': return ['Not moving, do not order', `Only ${whole(sold30)} sold here in 30 days. ${left}.`];
      case 'over': return ['Still too much', lasts];
    }
  }
  const more = incoming ? ` ${whole(incoming)} more are on the way.` : '';
  switch (v.status) {
    case 'order': return [`Order ${whole(v.order)} units`, stock
      ? `You have ${whole(stock)}, and healthy here starts at ${whole(range.low)}. It lasts only ${dayWord(v.days)}.${more}`
      : `It sells here but stock is finished.${more}`];
    case 'way': return ['Wait, stock is on the way', sold30
      ? `${whole(incoming)} units are coming, which makes it ${whole(stock + incoming)}. Healthy here starts at ${whole(range.low)}.`
      : `${whole(incoming)} units are coming. No sales here yet.`];
    case 'ok': return ['Healthy, no order', `You have ${whole(stock)}, and it lasts ${dayWord(v.days)}.${more}`];
    case 'down': return ['Sales are down, do not order', `Only ${whole(sold7)} sold in the last 7 days. Stock lasts ${dayWord(v.days)}.${more}`];
    case 'over': return ['Too much, do not order', `You have ${whole(stock)}, and healthy here is at most ${whole(range.high)}. It lasts ${dayWord(v.days)}.${more}`];
    default: return ['Not moving, do not order',
      `${sold30 ? `Only ${whole(sold30)}` : 'Nothing'} sold here in 30 days, and ${whole(stock)} ${stock === 1 ? 'is' : 'are'} still in stock.${more}`];
  }
}

// ---- Cash ----

export interface CityCash { city: string; sold: number; stuck: number; net: number; profit: number | null }

/** Rupees stuck in one flow: units above the highest healthy stock, or all of it when it is not moving. */
export function stuckUnits(f: Flow, v: Verdict): number {
  if (v.mark && (v.mark.kind === 'ok' || v.mark.kind === 'order')) return 0; // the person says this stock is fine
  if (v.status === 'none' || v.was === 'none') return f.stock;
  const range = v.own || v.healthy;
  return range ? Math.max(0, f.stock - range.high) : 0;
}

/** Notes in a city's pile, next to the best city's 10: { all, green }. */
export function pileOf(cash: CityCash, best: CityCash): { all: number; green: number } {
  const total = cash.sold + cash.stuck;
  const all = Math.max(1, Math.min(10, Math.round((total / (best.sold + best.stuck)) * 10)));
  let green = Math.round((cash.sold / total) * all);
  if (all > 1) {
    if (cash.sold && !green) green = 1;
    if (cash.stuck && green === all) green = all - 1;
  }
  return { all, green };
}

// ---- The maths, step by step (pop ups). Equations are LaTeX, drawn by core/tex-mathml.ts. ----

export interface MathStep {
  title: string;
  text?: string;
  calendar?: boolean;                  // show the units sold on each day here
  tex?: string;
  means?: readonly [string, string][]; // every new letter and what it stands for
}

const near = (a: number, b: number) => Math.abs(a - b) < 1e-9;
const x3 = (n: number) => String(Math.round(n * 1000) / 1000);
const exact3 = (n: number) => near(Math.round(n * 1000) / 1000, n);
const units = (n: number) => `${whole(n)}\\text{ ${n === 1 ? 'unit' : 'units'}}`;
/** "= 3.4" when that is the exact answer, else "= 3.357... ≈ 3.4". */
const ending = (n: number, shown: number) => (near(n, shown) ? `=${x3(n)}` : `=${x3(n)}${exact3(n) ? '' : '\\ldots'}\\approx ${x3(shown)}`);
const equals = (n: number) => (exact3(n) ? `=${x3(n)}` : `\\approx ${x3(n)}`);
/** "= 30.8 -> 31 units" */
const roundsTo = (n: number, shown: number) => (near(n, shown) ? `=${units(shown)}` : `${equals(n)}\\rightarrow ${units(shown)}`);

/** How units per day is worked out. dayName(i) names day i of the window ("12 Oct"). */
export function paceSteps(f: Flow, dayName: (i: number) => string): MathStep[] {
  const { span, averages } = f;
  const steps: MathStep[] = [averages
    ? {
      title: 'The formula', text: `Units per day is the middle of two averages: the last 7 days and the last ${span} days.`,
      tex: `P=\\frac{A_{7}+A_{${span}}}{2}`,
      means: [['P', 'units sold per day'], ['A_{7}', 'average per day, last 7 days'], [`A_{${span}}`, `average per day, last ${span} days`]],
    }
    : {
      title: 'The formula', text: 'Fewer than 8 sold in 30 days, so the last 7 days say too little. Only the longer average is used.',
      tex: `P=\\frac{S_{${span}}}{${span}}`, means: [['P', 'units sold per day'], [`S_{${span}}`, `units sold in the last ${span} days`]],
    }];
  if (f.days) {
    steps.push({
      title: 'What we have', calendar: true,
      text: `Units sold on each day, from the sales report.${span < f.days.length ? ` It is new here: all sales came in the last ${span} days.` : ''}`,
    });
  }
  if (f.cap) {
    const normal = f.sold30 / span;
    steps.push({
      title: 'Limit very big days',
      text: 'A day counts up to 3 times a normal day (rounded up, and at least 4), so one big order doesn\'t look like a trend.',
      tex: `\\begin{aligned}\\text{normal day}&=\\frac{${f.sold30}}{${span}}${equals(normal)}\\\\\\text{limit}&=\\max\\left(4,\\lceil 3\\times ${x3(normal)}\\rceil\\right)=${f.cap}\\\\`
        + `${f.days!.map((n, i) => (n > f.cap ? `\\text{${dayName(i)}}&:\\ ${x3(n)}\\rightarrow ${f.cap}` : '')).filter(Boolean).join('\\\\')}\\end{aligned}`,
      means: [['\\text{normal day}', `average per day, last ${span} days`], ['\\text{limit}', 'most units one day can count as'], ['\\lceil\\;\\rceil', 'round up']],
    });
  }
  if (!averages || !f.used) {
    steps.push({ title: 'Units per day', text: `${whole(f.sold30)} sold in ${span} days.`, tex: `P=\\frac{${f.sold30}}{${span}}${ending(f.sold30 / span, f.perDay)}` });
    return steps;
  }
  const [recent, all] = f.used;
  const cut = f.sold30 - all;
  const week = f.days && (f.capped || f.days).slice(-7);
  steps.push({
    title: 'Average of the last 7 days', text: week ? 'Add the last 7 days, then divide by 7.' : `${whole(f.sold7)} sold in the last 7 days.`,
    tex: week
      ? `\\begin{aligned}A_{7}&=\\frac{${week.map(x3).join('+')}}{7}\\\\&=\\frac{${x3(recent)}}{7}${ending(recent / 7, averages[0])}\\end{aligned}`
      : `A_{7}=\\frac{${x3(recent)}}{7}${ending(recent / 7, averages[0])}`,
  });
  steps.push({
    title: `Average of the last ${span} days`,
    text: cut > 1e-9
      ? `${whole(f.sold30)} sold in total, minus the ${x3(cut)} units over the limit.`
      : `${whole(f.sold30)} sold in total.${f.days && span < f.days.length ? ` Divided by ${span}, because it has been selling here for only ${span} days.` : ''}`,
    tex: `A_{${span}}=\\frac{${cut > 1e-9 ? `${f.sold30}-${x3(cut)}` : f.sold30}}{${span}}${cut > 1e-9 ? `=\\frac{${x3(all)}}{${span}}` : ''}${ending(all / span, averages[1])}`,
  });
  steps.push({
    title: 'Units per day', text: 'The middle of the two averages.',
    tex: `P=\\frac{${x3(averages[0])}+${x3(averages[1])}}{2}${ending((averages[0] + averages[1]) / 2, f.perDay)}`,
  });
  return steps;
}

/** How the healthy range is worked out: every line says if it is days or units. */
export function healthySteps(f: Flow, v: Verdict, s: CitySettings, ahead: number): MathStep[] {
  const h = v.healthy!;
  const p = pace(h.pace);
  const mid = (h.low + h.high) / 2;
  const { stock, incoming } = f;
  const ordering = v.status === 'order' && !v.mark;
  const have = ahead ? `In ${ahead} days you will have about ${whole(stock)}` : `You have ${whole(stock)}`;
  const last: MathStep = { title: 'Your stock' };
  if (stock > h.high) {
    last.text = `${have}, which is more than the highest.`;
    last.tex = `${whole(stock)}>${whole(h.high)}`;
  } else if (stock >= h.low) {
    last.text = `${have}, which is between the two.`;
    last.tex = `${whole(h.low)}\\le ${whole(stock)}\\le ${whole(h.high)}`;
  } else if (stock + incoming >= h.low) {
    last.text = `${have}, and ${whole(incoming)} on the way brings it into the healthy range.`;
    last.tex = `${whole(stock)}+${whole(incoming)}=${whole(stock + incoming)}\\ge ${whole(h.low)}`;
  } else if (ordering) {
    last.text = `${have}${incoming ? ` and ${whole(incoming)} on the way` : ''}, which is under the lowest. An order fills up to the middle, ${x3(mid)}.`;
    last.tex = `${x3(mid)}-${whole(stock)}${incoming ? `-${whole(incoming)}` : ''}${roundsTo(mid - stock - incoming, v.order)}\\text{ to order}`;
  } else {
    last.text = `${have}, which is under the lowest.`;
    last.tex = `${whole(stock)}<${whole(h.low)}`;
  }
  return [
    {
      title: 'The idea', text: 'The lowest is what you need until new stock arrives, plus a little extra. The highest is the most worth keeping.',
      tex: `\\begin{aligned}\\text{lowest}&=P\\times ${h.cover}+E\\\\\\text{highest}&=P\\times ${h.maxDays}\\end{aligned}`,
      means: [['P', 'units sold per day'], [`${h.cover}`, 'days to cover'], ['E', 'extra units for busy days'], [`${h.maxDays}`, 'most days of stock to keep']],
    },
    {
      title: 'Days to cover', text: `New stock takes ${s.lead} days to arrive, and ${s.spare} more days are kept spare. These are days, not units.`,
      tex: `${s.lead}+${s.spare}=${h.cover}\\text{ days}`,
    },
    {
      title: 'Units for those days', text: 'Units sold per day, times the days to cover. The result is rounded up.',
      tex: `P\\times ${h.cover}=${p}\\times ${h.cover}${roundsTo(h.pace * h.cover, h.base)}`,
    },
    {
      title: 'Extra for busy days', text: 'Some days sell more than others, so a few more units are kept.',
      tex: `\\begin{aligned}\\sigma&=\\max\\left(\\sqrt{${p}},\\ ${x3(h.ownSpread)}\\right)${equals(h.spread)}\\\\E&=1.3\\times ${x3(h.spread)}\\times\\sqrt{${h.cover}}${roundsTo(1.3 * h.spread * Math.sqrt(h.cover), h.extra)}\\end{aligned}`,
      means: [['\\sigma', 'how much one day usually differs from the average, at least \u221aP'], ['1.3', 'safety level'], [`\\sqrt{${h.cover}}`, `spreads it over ${h.cover} days`]],
    },
    { title: 'Lowest healthy stock', tex: `${whole(h.base)}+${whole(h.extra)}=${units(h.low)}` },
    h.high > h.fromDays
      ? {
        title: 'Highest healthy stock', text: `${h.maxDays} days of sales is only ${whole(h.fromDays)} units, too close to the lowest, so it is a quarter more than the lowest.`,
        tex: `${whole(h.low)}\\times 1.25${roundsTo(h.low * 1.25, h.high)}`,
      }
      : {
        title: 'Highest healthy stock', text: `${h.maxDays} days of sales${h.falling ? `, not ${s.high}, because sales are falling` : ''}.`,
        tex: `${p}\\times ${h.maxDays}${roundsTo(h.pace * h.maxDays, h.high)}`,
      },
    last,
  ];
}
