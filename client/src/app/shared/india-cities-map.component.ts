import { Component, DestroyRef, ElementRef, HostListener, afterNextRender, computed, inject, input, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FEEDER_CITY_MAP } from '../core/feeder-map';
import { money } from '../core/formatters';
import { CAPITALS, CITY_GEO, FEEDER_GEO, INDIA_MAP_H, INDIA_MAP_W, INDIA_STATES } from '../core/india-map';
import { UiStateService } from '../core/ui-state.service';

/** One city with sales, as the overview API sends it (sales.cities, or sales.topCities on older servers). */
export interface MapCity { city: string; revenue: number }

interface PlacedCity { city: string; revenue: number; state: string; xy: [number, number] }
interface StateSales { total: number; cities: number; top: PlacedCity }

/** Sequential ramp on the dark card: dim navy to the sky blue of the selected Revenue bar. */
const RAMP: [number, number, number][] = [[39, 56, 77], [52, 92, 132], [72, 135, 190], [110, 184, 236], [168, 221, 255]];
const NO_SALES = '#2B2C30';
/** Pro + Light: pale sky to deep blue on the white card; states without sales stay light grey. */
const RAMP_LIGHT: [number, number, number][] = [[214, 233, 248], [160, 204, 240], [93, 165, 226], [44, 124, 200], [20, 84, 156]];
const NO_SALES_LIGHT = '#E8EAEE';
/** The popup sits in the map's top-left corner; the dotted line ends at its bottom edge, at this point. */
const TIP_X = 34;
const TIP_Y = 110;
/** Territories too small to hover: their top city's dot is a hover/click target too. */
const TINY = ['Delhi', 'Chandigarh', 'Goa'];

/**
 * Overview "Top cities" card for Pro + Dark: an India state map.
 * - Each state is shaded by the sales of all its cities. Black dots mark capitals; yellow diamonds mark feeders.
 * - Hovering a state shows a pin on its top city, and a dotted line draws itself from the pin to the popup
 *   (fixed top-left: city, exact amount, state total). Hovering a feeder draws spokes to the cities it serves.
 * - Clicking a state or feeder keeps it selected (hovering elsewhere then only outlines); clicking another
 *   switches, clicking anywhere else clears it. Nothing shows until you hover or click.
 * - Hovering (or focusing) the title opens a glass list of the top cities (up to 7, as many as fit) over the map's
 *   top-left; hovering a row outlines that city's state.
 * - States light up one by one, biggest first, the first time the card scrolls into view (.cm-wait keeps them grey
 *   and the markers hidden until then).
 * - The dotted line draws itself: a solid stroke in a mask grows along the path; two identical keyframes (a/b)
 *   swap on each new target so the draw restarts every time.
 */
@Component({
  selector: 'app-india-cities-map',
  imports: [RouterLink],
  template: `
    <section class="card cm-card" [class.cm-wait]="!go()" aria-label="Top cities">
      <div class="cm-head">
        <h2 class="cm-title" (mouseenter)="listIn()" (mouseleave)="listOut()">
          <a routerLink="/sales-performance" title="Open city sales" (focus)="listIn()" (blur)="listOut()">Top cities</a>
        </h2>
        <span class="cm-count"><b>{{ placed().active }}</b> active {{ placed().active === 1 ? 'city' : 'cities' }}</span>
      </div>
      <div #mapBox class="cm-map" [class.cm-idle]="!target()" [class.cm-listing]="listOpen()" (mouseleave)="hover.set('')">
        <div class="cm-list" [class.open]="listOpen()" (mouseenter)="listIn()" (mouseleave)="listOut()" [attr.aria-hidden]="!listOpen()">
          <h3>Top {{ topList().length }} {{ topList().length === 1 ? 'city' : 'cities' }}</h3>
          <ol>
            @for (r of topList(); track r.city) {
              <li (mouseenter)="peek.set(r.state)" (mouseleave)="peek.set('')">
                <span class="rk">#{{ r.rank }}</span><span class="nm" [title]="r.city">{{ r.city }}</span><span class="am">{{ r.value }}</span>
                <span class="br"><i [style.width.%]="r.pct"></i></span>
              </li>
            }
          </ol>
        </div>
        <svg [attr.viewBox]="'0 0 ' + W + ' ' + H" role="img" [attr.aria-label]="aria()">
          <g>
            @for (s of states(); track s.n) {
              <path [attr.d]="s.d" [class]="s.cls" [style.fill]="s.fill" [style.transition-delay]="s.delay"
                tabindex="0" role="button" [attr.aria-label]="s.label"
                (mouseenter)="hover.set(s.n)" (focus)="hover.set(s.n)" (click)="pick(s.n)" (keydown.enter)="pick(s.n)" (keydown.space)="pick(s.n); $event.preventDefault()"></path>
            }
          </g>
          <g class="cm-caps" aria-hidden="true">
            @for (c of capitals; track c.name) { <circle class="cm-cap" [attr.cx]="c.xy[0]" [attr.cy]="c.xy[1]" r="3.2"><title>{{ c.name }}</title></circle> }
          </g>
          <g pointer-events="none">
            @for (k of feederView().spokes; track $index) { <path class="cm-spoke" [attr.d]="k"></path> }
            @for (v of feederView().served; track $index) { <circle class="cm-served" [attr.cx]="v[0]" [attr.cy]="v[1]" r="3.4"></circle> }
          </g>
          <g>
            @for (h of hits(); track h.n) {
              <circle class="cm-hit" [attr.cx]="h.xy[0]" [attr.cy]="h.xy[1]" r="11" (mouseenter)="hover.set(h.n)" (click)="pick(h.n)"></circle>
            }
          </g>
          <g class="cm-feeders">
            @for (f of feeders(); track f.name) {
              <g>
                <rect [class]="f.cls" [attr.x]="f.xy[0] - 4.5" [attr.y]="f.xy[1] - 4.5" width="9" height="9" rx="1.6"></rect>
                <circle class="cm-fhit" [attr.cx]="f.xy[0]" [attr.cy]="f.xy[1]" r="9" tabindex="0" role="button" [attr.aria-label]="f.name + ' feeder'"
                  (mouseenter)="hover.set(f.key)" (focus)="hover.set(f.key)" (click)="pick(f.key)" (keydown.enter)="pick(f.key)"><title>{{ f.name }} feeder</title></circle>
              </g>
            }
          </g>
          @if (view(); as v) {
            <g class="cm-pinwrap" pointer-events="none">
              <defs>
                <mask id="cmLeadMask" maskUnits="userSpaceOnUse" x="-20" y="-20" [attr.width]="W + 40" [attr.height]="H + 40">
                  <path [class]="'cm-lmask ' + v.ab" [attr.d]="v.lead" pathLength="1"></path>
                </mask>
              </defs>
              <path class="cm-lead" [attr.d]="v.lead" mask="url(#cmLeadMask)"></path>
              <g [class]="'cm-pin ' + v.ab + (v.feeder ? ' f' : '')" [attr.transform]="'translate(' + v.at[0] + ' ' + v.at[1] + ')'">
                <circle class="g" r="13"></circle><circle class="r" r="7"></circle>
              </g>
            </g>
          }
        </svg>
        <div class="cm-tip" [class.f]="view()?.feeder" aria-live="polite">
          @if (view(); as v) {
            @for (t of [v.tip]; track t.key) {
              <span class="cm-tv"><b>{{ t.name }}</b><span class="v">{{ t.value }}</span><span class="s">{{ t.sub }}</span></span>
            }
          }
        </div>
        <div class="cm-key" aria-hidden="true">
          <span class="kf"><i></i>Feeder city</span>
          <span class="kc"><i></i>Capital</span>
        </div>
      </div>
    </section>
  `,
  styles: [
    `
    :host { display: block; min-width: 0; }
    .cm-card { padding: 20px 22px 22px; display: flex; flex-direction: column; gap: 10px; height: 100%; box-sizing: border-box; }
    .cm-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .cm-title { margin: 0; font-family: 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 22px; font-weight: 600;
      line-height: 1.2; letter-spacing: 0.22em; text-transform: uppercase; color: #fafafa; }
    .cm-title a { color: inherit; text-decoration: none; border-radius: 6px; transition: color 0.15s; }
    .cm-title a:hover { color: #a8ddff; }
    .cm-title a:focus-visible { outline: 2px solid #a8ddff; outline-offset: 3px; }
    .cm-count { font-size: 12.5px; color: #9f9fa1; white-space: nowrap; }
    .cm-count b { font-size: 15px; font-weight: 600; color: #fafafa; font-variant-numeric: tabular-nums; margin-right: 2px; }
    .cm-map { position: relative; width: 100%; aspect-ratio: 538 / 600; }
    .cm-map svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; overflow: visible; }
    .cm-st { stroke: #111113; stroke-width: 1; stroke-linejoin: round; cursor: pointer; outline: none; transition: fill 0.5s ease, opacity 0.25s, stroke 0.2s; }
    .cm-st.on { stroke: #ffffff; stroke-width: 1.6; }
    .cm-st.hov, .cm-st:focus-visible { stroke: rgba(255, 255, 255, 0.55); stroke-width: 1.2; }
    .cm-st.dim { opacity: 0.55; }
    .cm-cap { fill: #000000; stroke: rgba(255, 255, 255, 0.55); stroke-width: 1; pointer-events: none; }
    .cm-hit, .cm-fhit { fill: transparent; cursor: pointer; outline: none; }
    .cm-fd { fill: #f0e442; stroke: #111113; stroke-width: 1.6; transform-box: fill-box; transform-origin: center; transform: rotate(45deg);
      pointer-events: none; transition: opacity 0.3s, stroke 0.2s; }
    .cm-fd.on { stroke: #ffffff; stroke-width: 2; }
    .cm-fd.dim { opacity: 0.35; }
    .cm-lead { fill: none; stroke: #d6d6d9; stroke-width: 1.4; stroke-dasharray: 1.5 4.5; stroke-linecap: round; vector-effect: non-scaling-stroke; }
    .cm-lmask { fill: none; stroke: #ffffff; stroke-width: 8; stroke-linecap: round; stroke-dasharray: 1 1; }
    .cm-pin .r { fill: #111113; stroke: #ffffff; stroke-width: 2.4; }
    .cm-pin .g { fill: rgba(168, 221, 255, 0.18); }
    .cm-pin.f .r { stroke: #f0e442; }
    .cm-pin.f .g { fill: rgba(240, 228, 66, 0.18); }
  `,
    // third sheet: Pro + Light colours (Dec 2026), the same map on a white card
    `
    :host-context(html[data-theme="light"]) .cm-title { color: #111113; }
    :host-context(html[data-theme="light"]) .cm-title a:hover { color: #1c6fbf; }
    :host-context(html[data-theme="light"]) .cm-title a:focus-visible { outline-color: #1c6fbf; }
    :host-context(html[data-theme="light"]) .cm-count { color: #55595f; }
    :host-context(html[data-theme="light"]) .cm-count b { color: #111113; }
    :host-context(html[data-theme="light"]) .cm-st { stroke: #ffffff; }
    :host-context(html[data-theme="light"]) .cm-st.on { stroke: #111113; }
    :host-context(html[data-theme="light"]) :is(.cm-st.hov, .cm-st:focus-visible) { stroke: rgba(17, 17, 19, 0.5); }
    :host-context(html[data-theme="light"]) .cm-fd { stroke: #4d4300; stroke-width: 1.4; }
    :host-context(html[data-theme="light"]) .cm-fd.on { stroke: #111113; stroke-width: 2; }
    :host-context(html[data-theme="light"]) .cm-spoke { stroke: #7a6a00; stroke-width: 1.4; }
    :host-context(html[data-theme="light"]) .cm-served { stroke: #7a6a00; }
    :host-context(html[data-theme="light"]) .cm-lead { stroke: #2b2e33; }
    :host-context(html[data-theme="light"]) .cm-pin .r { fill: #ffffff; stroke: #111113; }
    :host-context(html[data-theme="light"]) .cm-pin .g { fill: rgba(28, 111, 191, 0.18); }
    :host-context(html[data-theme="light"]) .cm-pin.f .r { stroke: #7a6a00; }
    :host-context(html[data-theme="light"]) .cm-pin.f .g { fill: rgba(240, 228, 66, 0.35); }
    :host-context(html[data-theme="light"]) :is(.cm-tip, .cm-list) { background: rgba(255, 255, 255, 0.88); border-color: #e1e4e8; box-shadow: 0 10px 28px rgba(16, 24, 40, 0.14); }
    :host-context(html[data-theme="light"]) .cm-list h3 { color: #55595f; }
    :host-context(html[data-theme="light"]) .cm-list li:hover { background: rgba(17, 17, 19, 0.045); }
    :host-context(html[data-theme="light"]) .rk { color: #62666d; }
    :host-context(html[data-theme="light"]) :is(.nm, .cm-tv b) { color: #111113; }
    :host-context(html[data-theme="light"]) :is(.am, .cm-tv .v) { color: #1c6fbf; }
    :host-context(html[data-theme="light"]) .cm-tip.f .v { color: #6b5d00; }
    :host-context(html[data-theme="light"]) .br { background: #e3e6ea; }
    :host-context(html[data-theme="light"]) .br i { background: linear-gradient(90deg, #5db4f2, #1c6fbf); }
    :host-context(html[data-theme="light"]) :is(.cm-tv .s, .cm-key) { color: #55595f; }
    :host-context(html[data-theme="light"]) .kf i { box-shadow: 0 0 0 1.2px #4d4300; }
    :host-context(html[data-theme="light"]) .cm-wait .cm-st.sold { fill: #e8eaee !important; }
  `,
    // second sheet: popup, legend, entrance and motion (two sheets keep each under the 4 kB style budget)
    `
    .cm-tip { position: absolute; left: 0; bottom: calc(100% - 110 / 600 * 100%); min-width: 112px; padding: 9px 13px 10px; border-radius: 12px;
      box-sizing: border-box; pointer-events: none; white-space: nowrap; background: rgba(30, 31, 35, 0.78); backdrop-filter: blur(10px); border: 1px solid #3a3b40; border-top-color: #55565c; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45); transition: opacity 0.2s; }
    .cm-idle .cm-tip, .cm-listing .cm-tip { opacity: 0; }
    .cm-list { position: absolute; left: 0; top: 0; z-index: 3; width: 228px; max-width: 100%; padding: 10px 6px 8px; box-sizing: border-box;
      border-radius: 14px; background: rgba(30, 31, 35, 0.72); backdrop-filter: blur(14px); border: 1px solid #3a3b40; border-top-color: #55565c;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5); opacity: 0; transform: translateX(-10px); pointer-events: none;
      transition: opacity 0.2s ease, transform 0.25s cubic-bezier(0.2, 0.8, 0.3, 1); }
    .cm-list.open { opacity: 1; transform: none; pointer-events: auto; }
    .cm-list h3 { margin: 0 0 6px; padding: 0 8px; font: 600 10.5px 'Geist Mono', ui-monospace, monospace; letter-spacing: 0.16em; text-transform: uppercase; color: #9f9fa1; }
    .cm-list ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; }
    .cm-list li { display: grid; grid-template-columns: 26px 1fr auto; align-items: center; column-gap: 6px; row-gap: 4px; padding: 5px 8px 6px; border-radius: 8px; }
    .cm-list li:hover { background: rgba(255, 255, 255, 0.06); }
    .rk { font: 600 11px 'Geist Mono', ui-monospace, monospace; color: #7d7d7d; }
    .nm { font-size: 12.5px; font-weight: 500; color: #fafafa; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .am { font-size: 12.5px; font-weight: 600; color: #7fc7f8; font-variant-numeric: tabular-nums; }
    .br { grid-column: 2 / 4; height: 3px; border-radius: 999px; background: #2b2c30; overflow: hidden; }
    .br i { display: block; height: 100%; border-radius: inherit; background: linear-gradient(90deg, #4887be, #a8ddff); }
    .cm-tv { display: block; animation: cm-tv 0.3s cubic-bezier(0.2, 0.8, 0.3, 1) 0.3s both; }
    .cm-tv b { display: block; font-size: 15px; font-weight: 600; color: #fafafa; line-height: 1.25; }
    .cm-tv .v { display: block; font-size: 15px; font-weight: 600; color: #7fc7f8; font-variant-numeric: tabular-nums; line-height: 1.35; }
    .cm-tip.f .v { color: #f0e442; }
    .cm-tv .s { display: block; margin-top: 3px; font-size: 11px; color: #9f9fa1; font-variant-numeric: tabular-nums; }
    .cm-key { position: absolute; right: 4px; bottom: 4px; display: flex; flex-direction: column; align-items: flex-start; gap: 7px;
      font-size: 11px; color: #9f9fa1; pointer-events: none; }
    .cm-key span { display: flex; align-items: center; gap: 7px; }
    .kf i { width: 8px; height: 8px; background: #f0e442; transform: rotate(45deg); border-radius: 1.5px; margin: 0 2px; }
    .kc i { width: 7px; height: 7px; border-radius: 50%; background: #000000; box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.55); margin: 0 2.5px; }
    .cm-wait .cm-st.sold { fill: #2b2c30 !important; }
    .cm-feeders, .cm-caps, .cm-key { transition: opacity 0.4s ease 0.7s; }
    .cm-wait :is(.cm-feeders, .cm-caps, .cm-key) { opacity: 0; transition: none; }
    /* rules that use these keyframes must sit in this same sheet: Angular renames keyframes per sheet */
    .cm-spoke { fill: none; stroke: #f0e442; stroke-width: 1.3; stroke-dasharray: 2 4; stroke-linecap: round; vector-effect: non-scaling-stroke; animation: cm-in 0.45s ease both; }
    .cm-served { fill: #fff; stroke: #f0e442; stroke-width: 1.4; animation: cm-in 0.45s ease both; }
    .cm-lmask.a { animation: cm-draw-a 0.45s cubic-bezier(0.3, 0.7, 0.3, 1) both; }
    .cm-lmask.b { animation: cm-draw-b 0.45s cubic-bezier(0.3, 0.7, 0.3, 1) both; }
    .cm-pin.a { animation: cm-in 0.25s ease both; }
    .cm-pin.b { animation: cm-in2 0.25s ease both; }
    @keyframes cm-in { from { opacity: 0; } to { opacity: 1; } }
    @keyframes cm-draw-a { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
    @keyframes cm-draw-b { from { stroke-dashoffset: 1; } to { stroke-dashoffset: 0; } }
    @keyframes cm-in2 { from { opacity: 0; } to { opacity: 1; } }
    @keyframes cm-tv { from { opacity: 0; transform: translateY(3px); filter: blur(1.5px); } to { opacity: 1; transform: none; filter: none; } }
    @media (prefers-reduced-motion: reduce) {
      .cm-st, .cm-tip, .cm-feeders, .cm-caps, .cm-key, .cm-list { transition: none; }
      .cm-tv, .cm-lmask.a, .cm-lmask.b, .cm-pin.a, .cm-pin.b, .cm-spoke, .cm-served { animation: none; }
    }
  `,
  ],
})
export class IndiaCitiesMapComponent {
  /** Every city with sales for the period shown (biggest first is not required). */
  readonly cities = input.required<MapCity[]>();

  readonly W = INDIA_MAP_W;
  readonly H = INDIA_MAP_H;
  readonly capitals = CAPITALS;

  /** State name or 'F:<feeder>' under the mouse / picked by a click. */
  readonly hover = signal('');
  readonly sel = signal('');
  /** Turns true the first time the card scrolls into view (plays the light-up). */
  readonly go = signal(false);
  /** What the pin points at: the pick wins over the hover. */
  readonly target = computed(() => this.sel() || this.hover());

  /** Title-hover list of the top cities, and the state outlined while a list row is hovered. */
  readonly listOpen = signal(false);
  readonly peek = signal('');
  /** How many list rows fit in the map box (measured when the list opens); never more than 7. */
  private readonly listFit = signal(7);
  private readonly mapBox = viewChild<ElementRef<HTMLElement>>('mapBox');
  private listTimer: ReturnType<typeof setTimeout> | undefined;

  private picked = false;
  private ab: 'a' | 'b' = 'a';
  private lastTarget = '';
  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly ui = inject(UiStateService);

  constructor() {
    const destroyRef = inject(DestroyRef);
    destroyRef.onDestroy(() => clearTimeout(this.listTimer));
    afterNextRender(() => {
      const el = this.host.nativeElement as HTMLElement;
      if (typeof IntersectionObserver === 'undefined') { this.go.set(true); return; }
      const io = new IntersectionObserver((entries) => {
        if (entries.some((e) => e.isIntersecting)) { this.go.set(true); io.disconnect(); }
      }, { threshold: 0.35 });
      io.observe(el);
      destroyRef.onDestroy(() => io.disconnect());
    });
  }

  /** Cities the map can place (known city names), with their state and position. */
  readonly placed = computed(() => {
    const list = this.cities() || [];
    const out: PlacedCity[] = [];
    for (const c of list) {
      if (!(c.revenue > 0)) continue;
      const geo = CITY_GEO[c.city];
      if (geo) out.push({ city: c.city, revenue: c.revenue, state: geo.state, xy: geo.xy });
    }
    return { list: out, active: list.filter((c) => c.revenue > 0).length };
  });

  private readonly byState = computed(() => {
    const m = new Map<string, StateSales>();
    for (const c of this.placed().list) {
      const s = m.get(c.state);
      if (!s) m.set(c.state, { total: c.revenue, cities: 1, top: c });
      else { s.total += c.revenue; s.cities += 1; if (c.revenue > s.top.revenue) s.top = c; }
    }
    return m;
  });

  /** Feeder name -> its served cities that sold (FEEDER_CITY_MAP spells Udaipur without "(Rajasthan)"). */
  private servedBy(feeder: string): PlacedCity[] {
    const names = FEEDER_CITY_MAP[feeder] || [];
    const list = this.placed().list;
    return names
      .map((n) => list.find((c) => c.city === n || c.city.startsWith(n + ' (')))
      .filter((c): c is PlacedCity => !!c);
  }

  private readonly feederName = computed(() => (this.target().startsWith('F:') ? this.target().slice(2) : ''));

  readonly states = computed(() => {
    const by = this.byState();
    const light = this.ui.theme() !== 'dark';
    const max = Math.max(1, ...Array.from(by.values(), (s) => s.total));
    const ranked = Array.from(by.entries()).sort((a, b) => b[1].total - a[1].total).map(([n]) => n);
    const t = this.target();
    const raw = this.hover();
    const sel = this.sel();
    const fStates = new Set(this.feederName() ? this.servedBy(this.feederName()).map((c) => c.state) : []);
    return INDIA_STATES.map((st) => {
      const s = by.get(st.n);
      const lit = !!t && (t === st.n || fStates.has(st.n));
      return {
        n: st.n,
        d: st.d,
        fill: s ? ramp(Math.sqrt(s.total / max), light ? RAMP_LIGHT : RAMP) : light ? NO_SALES_LIGHT : NO_SALES,
        delay: this.go() && s && !t ? ranked.indexOf(st.n) * 45 + 'ms' : '0ms',
        cls: 'cm-st' + (s ? ' sold' : '') + (t === st.n ? ' on' : '') + (t && s && !lit ? ' dim' : '') + (sel && raw === st.n && sel !== st.n ? ' hov' : '') + (this.peek() === st.n ? ' on' : ''),
        label: st.n + (s ? ': ' + money(s.total, 0) + ', top city ' + s.top.city : ': no sales'),
      };
    });
  });

  readonly hits = computed(() => {
    const by = this.byState();
    return TINY.filter((n) => by.has(n)).map((n) => ({ n, xy: by.get(n)!.top.xy }));
  });

  readonly feeders = computed(() => {
    const f = this.feederName();
    return Object.keys(FEEDER_CITY_MAP)
      .filter((name) => FEEDER_GEO[name])
      .map((name) => ({
        name,
        key: 'F:' + name,
        xy: FEEDER_GEO[name],
        cls: 'cm-fd' + (f === name ? ' on' : '') + (f && f !== name ? ' dim' : ''),
      }));
  });

  readonly feederView = computed(() => {
    const f = this.feederName();
    const at = f ? FEEDER_GEO[f] : null;
    if (!f || !at) return { spokes: [] as string[], served: [] as [number, number][] };
    const served = this.servedBy(f);
    return { spokes: served.map((c) => `M${at[0]} ${at[1]} L${c.xy[0]} ${c.xy[1]}`), served: served.map((c) => c.xy) };
  });

  /** Pin position, dotted line and popup text for the current target; null when nothing is hovered or picked. */
  readonly view = computed(() => {
    const t = this.target();
    if (!t) return null;
    const f = this.feederName();
    let at: [number, number];
    let tip: { name: string; value: string; sub: string };
    if (f) {
      const served = this.servedBy(f);
      const top = served.slice().sort((a, b) => b.revenue - a.revenue)[0];
      const mapped = (FEEDER_CITY_MAP[f] || []).length;
      at = FEEDER_GEO[f];
      if (!at) return null;
      tip = {
        name: f + ' feeder',
        value: money(served.reduce((sum, c) => sum + c.revenue, 0), 0),
        sub: 'Serves ' + mapped + ' cities' + (served.length < mapped ? ' (' + served.length + ' sold)' : '') + (top ? ' · top ' + top.city : ''),
      };
    } else {
      const s = this.byState().get(t);
      const st = INDIA_STATES.find((x) => x.n === t);
      if (!st) return null;
      at = s ? s.top.xy : st.c;
      tip = s
        ? { name: s.top.city, value: money(s.top.revenue, 0), sub: t + (s.cities > 1 ? ' · ' + money(s.total, 0) + ' from ' + s.cities + ' cities' : '') }
        : { name: t, value: 'No sales yet', sub: 'No city in this state sold' };
    }
    // a new target restarts the draw-in (a/b swap)
    if (t !== this.lastTarget) { this.lastTarget = t; this.ab = this.ab === 'a' ? 'b' : 'a'; }
    // from the pin across to the popup's column, then up to its bottom edge
    const lead = `M${at[0]} ${at[1]} L${TIP_X} ${at[1]} L${TIP_X} ${TIP_Y}`;
    return { key: t, at, lead, tip: { ...tip, key: t }, ab: this.ab, feeder: !!f };
  });

  readonly aria = computed(() => {
    const top = this.placed().list.slice().sort((a, b) => b.revenue - a.revenue).slice(0, 5);
    return 'Sales by state. Top cities: ' + (top.length ? top.map((c) => c.city + ' ' + money(c.revenue, 0)).join(', ') : 'none') + '.';
  });

  /** Top cities for the title-hover list: up to 7, fewer when the map box is too short to hold them. */
  readonly topList = computed(() => {
    const all = (this.cities() || []).filter((c) => c.revenue > 0).slice().sort((a, b) => b.revenue - a.revenue);
    const max = all.length ? all[0].revenue : 1;
    return all.slice(0, Math.min(7, this.listFit())).map((c, i) => ({
      rank: i + 1,
      city: c.city,
      value: money(c.revenue, 0),
      pct: Math.max(3, (c.revenue / max) * 100),
      state: CITY_GEO[c.city]?.state || '',
    }));
  });

  /** Open on title hover/focus; it stays open while the mouse is on the title or the list (a short grace covers the gap). */
  listIn(): void {
    clearTimeout(this.listTimer);
    if (this.listOpen()) return;
    // rows are 33px, plus 34px for the panel's heading and padding
    const h = this.mapBox()?.nativeElement.clientHeight || 0;
    this.listFit.set(h ? Math.max(1, Math.min(7, Math.floor((h - 34) / 33))) : 7);
    this.listOpen.set(true);
  }

  listOut(): void {
    clearTimeout(this.listTimer);
    this.listTimer = setTimeout(() => { this.listOpen.set(false); this.peek.set(''); }, 160);
  }

  pick(key: string): void {
    this.picked = true;
    this.sel.set(key);
    this.hover.set(key);
  }

  /** A click anywhere that did not land on a state or feeder clears the pick. */
  @HostListener('document:click')
  onDocClick(): void {
    if (this.picked) { this.picked = false; return; }
    if (this.sel()) this.sel.set('');
  }
}

function ramp(t: number, stops: [number, number, number][] = RAMP): string {
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const c = stops[i].map((v, k) => Math.round(v + (stops[i + 1][k] - v) * f));
  return `rgb(${c.join(',')})`;
}
