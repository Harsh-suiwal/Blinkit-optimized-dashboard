import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { ApiService } from '../../core/api.service';
import { AuthService } from '../../core/auth.service';
import {
  CityCash, Flow, STATUS_RANK, STATUS_WORD, Status, Verdict, addFlows, daysLeft, judge, lookAhead, markFor, pace, paceOf, stuckUnits, trendOf,
} from '../../core/city-plan';
import { CityData, CityException, CityProduct, CityRules, CitySettings } from '../../core/models';
import { UiStateService } from '../../core/ui-state.service';

export interface MapShow { color: boolean; names: boolean; days: boolean; stock: boolean; pace: boolean; cash: boolean }
export interface CitySpot {
  city: string;
  flow: Flow | null;
  verdict: Verdict;
  toOrder: number;  // all products together: how many need an order here
  status: Status;   // what the map shows
}
export interface CityRow { product: CityProduct; flow: Flow; verdict: Verdict }
/** Which pop up is open. */
export type MathView = 'pace' | 'healthy' | 'cash' | '';

const SAVED_KEY = 'blinkitCities';
/** Ticked when the page is opened for the first time: everything except the cash piles. */
const FIRST_SHOW: MapShow = { color: true, names: true, days: true, stock: true, pace: true, cash: false };
/** Raised when FIRST_SHOW changes, so ticks saved before that start again from it. */
const SHOW_VERSION = 2;
interface Saved { v: number; show: MapShow; hidden: string[]; pins: Record<string, string[]>; order: Record<string, string[]> }

function readSaved(): Saved {
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  const lists = (v: unknown) => Object.fromEntries(Object.entries(v && typeof v === 'object' ? v : {}).map(([k, x]) => [k, list(x)]));
  try {
    const s = JSON.parse(localStorage.getItem(SAVED_KEY) || 'null') as Partial<Saved> | null;
    const show = { ...FIRST_SHOW };
    if (s?.v === SHOW_VERSION) for (const key of Object.keys(show) as (keyof MapShow)[]) if (typeof s?.show?.[key] === 'boolean') show[key] = s.show[key];
    return { v: SHOW_VERSION, show, hidden: list(s?.hidden), pins: lists(s?.pins), order: lists(s?.order) };
  } catch { return { v: SHOW_VERSION, show: { ...FIRST_SHOW }, hidden: [], pins: {}, order: {} }; }
}

/** What the Cities page knows and has picked; one per open page, shared by its parts. The maths is in core/city-plan.ts. */
@Injectable()
export class CityStore {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  readonly ui = inject(UiStateService);

  readonly data = signal<CityData | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');

  /** '' = all products together. */
  readonly productId = signal('');
  readonly city = signal('');
  /** The state that was clicked ('' = the city itself), and whether its feeder lines stay on. */
  readonly pickedState = signal('');
  readonly linesOn = signal(false);
  /** Days ahead on the slider, 0 = today. */
  readonly ahead = signal(0);
  readonly query = signal('');
  readonly math = signal<MathView>('');
  /** The gear panel: open, and open on the "mark" form of the picked product and city. */
  readonly rulesOpen = signal(false);
  readonly marking = signal(0);
  readonly rulesError = signal('');

  private readonly saved = signal<Saved>(readSaved());
  readonly show = computed(() => this.saved().show);
  readonly hidden = computed(() => this.saved().hidden);

  readonly brand = computed(() => this.ui.focusedBrand());
  readonly rules = signal<CityRules | null>(null);
  readonly settings = computed<CitySettings>(() => this.rules()?.settings ?? { lead: 15, spare: 7, high: 60, highFalling: 40, drop: 30, min: 3 });
  readonly exceptions = computed(() => this.rules()?.exceptions ?? []);
  /** Off while presenting and in a preview (auth.can, middleware/access.js). */
  readonly canEdit = computed(() => Boolean(this.data()?.canEdit) && this.auth.can('stockRules'));

  readonly products = computed(() => this.data()?.products ?? []);
  readonly product = computed(() => this.products().find((p) => p.id === this.productId()) ?? null);
  readonly feeders = computed(() => this.data()?.feeders ?? []);
  readonly shownCities = computed(() => this.feeders().filter((c) => !this.hidden().includes(c)));

  /** Every product in every city, as of today: the pace does not depend on the slider. */
  private readonly today = computed(() => {
    const data = this.data();
    return new Map((data?.products ?? []).map((p) => [p.id, new Map(Object.entries(p.cells).map(([city, cell]) => [city, paceOf(cell, p.id, city, data!.days)]))]));
  });
  /** The same on the day the slider is at, with what to do. */
  private readonly rows = computed(() => {
    const s = this.settings();
    const now = this.data()?.today ?? '';
    return new Map(Array.from(this.today(), ([id, cities]) => [id, new Map(Array.from(cities, ([city, flow]) => {
      const f = lookAhead(flow, this.ahead(), s.lead);
      return [city, { flow: f, verdict: judge(f, s, markFor(this.exceptions(), id, city, now)) }];
    }))]));
  });

  /** One entry per feeder city for the picked product (or all products together). */
  readonly spots = computed<CitySpot[]>(() => {
    const id = this.productId();
    return this.feeders().map((city) => {
      if (id) {
        const row = this.rows().get(id)?.get(city);
        const verdict = row?.verdict ?? judge(null, this.settings(), null);
        return { city, flow: row?.flow ?? null, verdict, toOrder: 0, status: verdict.status };
      }
      const here = Array.from(this.rows().values()).map((cities) => cities.get(city)).filter((r) => r !== undefined);
      const flow = addFlows(here.map((r) => r.flow), city);
      const verdict = judge(flow, this.settings(), null);
      const toOrder = here.filter((r) => r.verdict.status === 'order').length;
      return { city, flow, verdict, toOrder, status: toOrder ? 'order' : flow ? verdict.status : 'no' };
    });
  });
  readonly spot = computed<CitySpot | null>(() => this.spots().find((s) => s.city === this.city()) ?? null);

  /** Everything in the picked city, most urgent first. */
  readonly inCity = computed<CityRow[]>(() => {
    const rows: CityRow[] = [];
    for (const product of this.products()) {
      const row = this.rows().get(product.id)?.get(this.city());
      if (row) rows.push({ product, ...row });
    }
    return rows.sort((a, b) => STATUS_RANK[a.verdict.status] - STATUS_RANK[b.verdict.status] || b.flow.sold30 - a.flow.sold30);
  });

  /** The product list: own order first (drag), then most sold. */
  readonly sorted = computed(() => {
    const order = this.saved().order[this.brandKey()] ?? [];
    const place = (id: string) => { const i = order.indexOf(id); return i < 0 ? order.length : i; };
    const sold = (p: CityProduct) => Object.values(p.cells).reduce((n, c) => n + c.sold[2], 0);
    return [...this.products()].sort((a, b) => place(a.id) - place(b.id) || sold(b) - sold(a));
  });
  readonly pins = computed(() => this.saved().pins[this.brandKey()] ?? []);
  readonly list = computed(() => {
    const text = this.query().trim().toLowerCase();
    return this.sorted().filter((p) => p.name.toLowerCase().includes(text)).map((product) => {
      const flows = Array.from(this.today().get(product.id)?.values() ?? []);
      const all = addFlows(flows, '');
      const toOrder = Array.from(this.rows().get(product.id)?.values() ?? []).filter((r) => r.verdict.status === 'order').length;
      return { product, name: this.name(product), pinned: this.pins().includes(product.id), pace: pace(all?.perDay ?? 0), stock: all?.stock ?? 0, trend: all ? trendOf(all) : 0, toOrder };
    });
  });

  /** Rupees sold and stuck per city for the picked product (or all), best first. Always as of today. */
  readonly cash = computed(() => {
    const cities = new Map<string, CityCash>();
    const now = this.data()?.today ?? '';
    let noPrice = 0;
    let noCost = 0;
    const list = this.product() ? [this.product()!] : this.products();
    for (const p of list) {
      if (p.price === null) { noPrice += 1; continue; }
      if (Object.values(p.cells).some((c) => c.sold[2] > 0 && c.profit === null)) noCost += 1;
      for (const [city, flow] of this.today().get(p.id) ?? []) {
        const c = cities.get(city) ?? { city, sold: 0, stuck: 0, net: 0, profit: 0 };
        c.sold += p.cells[city].revenue ?? 0;
        c.profit = (c.profit ?? 0) + (p.cells[city].profit ?? 0);
        c.stuck += stuckUnits(flow, judge(flow, this.settings(), markFor(this.exceptions(), p.id, city, now))) * p.price;
        cities.set(city, c);
      }
    }
    const all = Array.from(cities.values()).filter((c) => c.sold + c.stuck > 0)
      .map((c) => ({ ...c, net: c.sold - c.stuck, profit: noCost ? null : c.profit }))
      .sort((a, b) => b.net - a.net || b.sold - a.sold);
    return { all, noPrice, noCost, priced: list.length - noPrice };
  });

  constructor() {
    effect(() => {
      const brand = this.brand();
      untracked(() => void this.load(brand));
    });
  }

  private brandKey() { return this.brand().toLowerCase(); }
  /** Inside one brand its own name in front of every product says nothing, so it is left out. */
  name(product: CityProduct | null): string {
    if (!product) return 'All products';
    const brand = this.brand().trim();
    return product.name.toLowerCase().startsWith(`${brand.toLowerCase()} `) ? product.name.slice(brand.length).trim() || product.name : product.name;
  }

  async load(brand: string) {
    this.data.set(null);
    this.error.set('');
    this.math.set('');
    this.rulesOpen.set(false);
    this.query.set('');
    this.ahead.set(0);
    if (!brand) return;
    this.loading.set(true);
    try {
      const data = await this.api.cities(brand);
      if (brand !== this.brand()) return; // another brand was picked meanwhile
      this.rules.set(data.rules);
      this.data.set(data);
      const first = this.list().find((r) => r.pinned)?.product ?? this.sorted()[0];
      this.productId.set(first?.id ?? '');
      this.city.set(first ? Object.entries(first.cells).sort((a, b) => b[1].sold[2] - a[1].sold[2] || b[1].stock - a[1].stock)[0][0] : data.feeders[0]);
      this.pickedState.set('');
      this.linesOn.set(false);
    } catch (err) {
      if (brand === this.brand()) this.error.set(err instanceof Error ? err.message : 'Loading failed.');
    } finally {
      if (brand === this.brand()) this.loading.set(false);
    }
  }

  pickCity(city: string) { this.city.set(city); this.pickedState.set(''); this.linesOn.set(false); }
  /** A click on the map: a city, or a state (state = its name). The same click again switches the lines off. */
  pickOnMap(city: string, state: string) {
    const again = this.linesOn() && this.city() === city && this.pickedState() === state;
    this.city.set(city);
    this.pickedState.set(state);
    this.linesOn.set(!again);
  }

  // ---- Kept in this browser ----
  private save(change: Partial<Saved>) {
    this.saved.update((s) => ({ ...s, ...change }));
    try { localStorage.setItem(SAVED_KEY, JSON.stringify(this.saved())); } catch { /* storage blocked: kept until the page closes */ }
  }
  setShow(key: keyof MapShow, on: boolean) { this.save({ show: { ...this.show(), [key]: on } }); }
  setCityShown(city: string, on: boolean) { this.save({ hidden: on ? this.hidden().filter((c) => c !== city) : [...this.hidden(), city] }); }
  setAllShown(on: boolean) { this.save({ hidden: on ? [] : [...this.feeders()] }); }
  togglePin(id: string) {
    const pins = this.pins();
    this.save({ pins: { ...this.saved().pins, [this.brandKey()]: pins.includes(id) ? pins.filter((p) => p !== id) : [...pins, id] } });
  }
  /** Drops product `id` in front of `before`; it also joins that product's group (pinned or not). */
  move(id: string, before: string) {
    const order = this.sorted().map((p) => p.id).filter((p) => p !== id);
    order.splice(order.indexOf(before), 0, id);
    this.save({ order: { ...this.saved().order, [this.brandKey()]: order } });
    if (this.pins().includes(before) !== this.pins().includes(id)) this.togglePin(id);
  }

  // ---- Rules: shown at once, then saved. A failed save puts the old rules back and says so. ----
  private saving: Promise<unknown> = Promise.resolve();
  private async change(now: CityRules | null, call: () => Promise<{ rules: CityRules }>): Promise<boolean> {
    const brand = this.brand();
    this.rulesError.set('');
    if (now) this.rules.set(now);
    const run = this.saving.then(call); // one at a time, in the order they were made
    this.saving = run.catch(() => undefined);
    try {
      const saved = (await run).rules;
      if (brand === this.brand() && (!now || this.rules() === now)) this.rules.set(saved);
      return true;
    } catch (err) {
      if (brand === this.brand()) {
        this.rulesError.set(err instanceof Error ? err.message : 'Saving failed.');
        if (now) await this.api.cities(brand).then((d) => { if (brand === this.brand()) this.rules.set(d.rules); }).catch(() => undefined);
      }
      return false;
    }
  }
  setSetting(key: keyof CitySettings, value: number) {
    const rules = this.rules();
    if (!rules || !Number.isFinite(value)) return;
    const [min, max] = rules.limits[key];
    const settings = { ...rules.settings, [key]: Math.min(max, Math.max(min, Math.round(value))) };
    // The limit for falling sales is never above the normal one.
    if (key === 'high') settings.highFalling = Math.min(settings.highFalling, settings.high);
    if (key === 'highFalling') settings.high = Math.max(settings.high, settings.highFalling);
    void this.change({ ...rules, settings }, () => this.api.saveCitySettings(this.brand(), settings));
  }
  resetSettings() {
    const rules = this.rules();
    if (rules) void this.change({ ...rules, settings: { ...rules.defaults } }, () => this.api.saveCitySettings(this.brand(), null));
  }
  addException(exception: Partial<CityException>) { return this.change(null, () => this.api.addCityException(this.brand(), exception)); }
  removeException(id: string) {
    const rules = this.rules();
    if (rules) void this.change({ ...rules, exceptions: rules.exceptions.filter((e) => e.id !== id) }, () => this.api.removeCityException(this.brand(), id));
  }

  openRules(mark: boolean) {
    this.rulesError.set('');
    this.marking.set(mark ? this.marking() + 1 : 0);
    this.rulesOpen.set(true);
  }

  /** Short label beside a city: "3 to order" or "12 days". */
  label(s: CitySpot): string { return s.toOrder ? `${s.toOrder} to order` : s.flow ? daysLeft(s.flow) : 'Not here'; }
  describe(s: CitySpot): string {
    return `${s.city}: ${s.flow ? `stock ${s.flow.stock}, ${pace(s.flow.perDay)} sold per day, ${daysLeft(s.flow)}, ${STATUS_WORD[s.status]}` : 'not here'}`;
  }
  /** "October and November 2026": the sales reports to upload once more before every day can be shown ('' = none). */
  readonly missingMonths = computed(() => {
    const names = [...(this.data()?.missingMonths ?? [])].sort().map((key) => {
      const [year, month] = key.split('-').map(Number);
      return { year, month: new Date(year, month - 1, 1).toLocaleDateString('en-IN', { month: 'long' }) };
    });
    return names.map((n, i) => (names[i + 1]?.year === n.year ? n.month : `${n.month} ${n.year}`)).join(' and ');
  });
  /** "13 Oct" for day i of the sales window. */
  dayName(i: number, long = false): string {
    const from = this.data()?.from;
    if (!from) return '';
    const d = new Date(`${from}T00:00:00`);
    d.setDate(d.getDate() + i);
    return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(long ? { weekday: 'short' } : {}) });
  }
}
