import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, ElementRef, HostListener, afterNextRender, computed, inject, signal, viewChild } from '@angular/core';
import { CityCash, STATUS_WORD, Status, daysLeft, pace, pileOf, rupees, trendOf, whole } from '../../core/city-plan';
import { CITY_GEO, INDIA_STATES } from '../../core/india-map';
import { CitySpot, CityStore, MapShow } from './city-store';
import { CitySymbolComponent } from './city-symbol.component';

/** Where each feeder city sits on the map, where its card goes (left, top), and where the line to the card bends (map units). */
const PLACES: Record<string, { x: number; y: number; left: number; top: number; bend: number; state: string }> = {
  Rajpura: { x: 161, y: 140, left: -165, top: 50, bend: 161, state: 'Punjab' },
  'Delhi NCR': { x: 173, y: 180, left: 350, top: 8, bend: 173, state: 'Delhi' },
  Jaipur: { x: 144, y: 213, left: -165, top: 140, bend: 144, state: 'Rajasthan' },
  Lucknow: { x: 239, y: 216, left: 350, top: 98, bend: 239, state: 'Uttar Pradesh' },
  Ahmedabad: { x: 81, y: 290, left: -165, top: 230, bend: 81, state: 'Gujarat' },
  Mumbai: { x: 82, y: 368, left: -165, top: 320, bend: 82, state: 'Maharashtra' },
  Kolkata: { x: 378, y: 302, left: 350, top: 338, bend: 378, state: 'West Bengal' },
  Pune: { x: 101, y: 383, left: -165, top: 410, bend: 101, state: 'Maharashtra' },
  Nagpur: { x: 203, y: 332, left: 350, top: 428, bend: 330, state: 'Maharashtra' },
  Hyderabad: { x: 190, y: 409, left: 350, top: 518, bend: 312, state: 'Telangana' },
  Bengaluru: { x: 170, y: 499, left: -165, top: 504, bend: 170, state: 'Karnataka' },
};
const CARD_WIDTH = 160;
const CARD_HEIGHT = 52;
/** City names that sit left of their marker, so they do not cover the neighbour. */
const NAME_LEFT = new Set(['Rajpura', 'Jaipur', 'Ahmedabad', 'Mumbai']);
/** The feeder city whose stock covers a state (Kolkata covers every state not named here). */
const COVERED_BY: Record<string, string> = {
  Punjab: 'Rajpura', 'Himachal Pradesh': 'Rajpura', 'Jammu & Kashmir': 'Rajpura', Chandigarh: 'Rajpura', Delhi: 'Delhi NCR', Haryana: 'Delhi NCR',
  Uttarakhand: 'Delhi NCR', Rajasthan: 'Jaipur', 'Uttar Pradesh': 'Lucknow', Gujarat: 'Ahmedabad', 'Dadra & Nagar Haveli': 'Ahmedabad', 'Daman & Diu': 'Ahmedabad',
  'Madhya Pradesh': 'Nagpur', Chhattisgarh: 'Nagpur', Goa: 'Pune', Maharashtra: 'Mumbai', Telangana: 'Hyderabad', 'Andhra Pradesh': 'Hyderabad',
  Karnataka: 'Bengaluru', 'Tamil Nadu': 'Bengaluru', Kerala: 'Bengaluru', Puducherry: 'Bengaluru',
};
/** Only a state that holds a feeder city gets a colour (Haryana holds the Delhi NCR warehouses). */
const HOLDS: Record<string, string[]> = { Haryana: ['Delhi NCR'] };
for (const [city, p] of Object.entries(PLACES)) (HOLDS[p.state] ??= []).push(city);
const COLOUR_ORDER: Status[] = ['order', 'way', 'down', 'over', 'ok', 'none', 'no'];

const SHOW: [keyof MapShow, string][] = [
  ['color', 'State colours'], ['names', 'City names'], ['days', 'Days left'], ['stock', 'Stock'], ['pace', 'Sold per day'], ['cash', 'Best and worst city'],
];
interface Line { d: string; x: number; y: number }

/** The India map: states, feeder cities with their symbol, feeder lines, the best and worst city in cash, and the Show menu. */
@Component({
  selector: 'app-city-map',
  imports: [CitySymbolComponent, NgTemplateOutlet],
  template: `
    <div class="ct-mh">
      <h2>{{ store.name(store.product()) }}, every city</h2>
      <div class="ct-tools">
        <div class="ct-show">
          <button type="button" class="ct-btn" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">Show
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" /></svg></button>
          @if (menuOpen()) {
            <div class="ct-showp">
              <table>
                <thead><tr><th>On the map</th><th><label><input type="checkbox" [checked]="!store.hidden().length" (change)="store.setAllShown(on($event))">All cities</label></th></tr></thead>
                <tbody>
                  @for (city of store.feeders(); track city; let i = $index) {
                    <tr>
                      <td>@if (SHOW[i]; as s) { <label><input type="checkbox" [checked]="store.show()[s[0]]" (change)="store.setShow(s[0], on($event))">{{ s[1] }}</label> }</td>
                      <td><label><input type="checkbox" [checked]="!store.hidden().includes(city)" (change)="store.setCityShown(city, on($event))">{{ city }}</label></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
        <button type="button" class="ct-btn ct-gear" title="Rules and exceptions" aria-label="Rules and exceptions" [attr.aria-expanded]="store.rulesOpen()"
          (click)="store.rulesOpen() ? store.rulesOpen.set(false) : store.openRules(false)">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="6.4" /><circle cx="12" cy="12" r="2.4" /><path d="M12 5.6V2.8M12 21.2v-2.8M5.6 12H2.8M21.2 12h-2.8M7.5 7.5l-2-2M18.5 18.5l-2-2M7.5 16.5l-2 2M18.5 5.5l-2 2" /></svg>
        </button>
      </div>
    </div>

    <div class="ct-map" #box (pointerleave)="hover('')">
      <svg [attr.viewBox]="left() + ' 0 ' + width() + ' 600'" (click)="clear($event)">
        <defs><pattern id="ctGrid" width="30" height="30" patternUnits="userSpaceOnUse"><path d="M30 0H0V30" class="ct-gl" /></pattern></defs>
        <rect [attr.x]="left()" [attr.width]="width()" height="600" fill="url(#ctGrid)" />
        @for (s of states(); track s.n) {
          <path [attr.d]="s.d" [attr.class]="'ct-st s-' + s.status" [attr.data-state]="s.n" [class.off]="!s.city" (pointerenter)="hoverMouse($event, s.city, s.n)" (click)="pick($event, s.city, s.n)" />
        }
        @if (cards() && !slim()) {
          @for (s of lined(); track s.city) { <path class="ct-ln" [class.on]="s.city === store.city()" [attr.d]="toCard(s.city)" /> }
        }
        <path class="ct-ol" [attr.d]="outline(store.city(), store.pickedState())" />
        <path class="ct-ol hl" [attr.d]="hovered() ? outline(hovered(), hoveredState()) : ''" />
        @for (l of lines(); track $index) { <path class="ct-sp" [attr.d]="l.d" /><rect class="ct-dot" [attr.x]="l.x - 2" [attr.y]="l.y - 2" width="4" height="4" /> }
        @for (s of shown(); track s.city) {
          <g [attr.class]="'ct-mk s-' + s.status" [class.on]="s.city === store.city() || feeding().includes(s.city)" [attr.data-city]="s.city"
            (pointerenter)="hoverMouse($event, s.city)" (click)="pick($event, s.city)">
            @if (s.status === 'order') { <circle class="ct-ring" [attr.cx]="P[s.city].x" [attr.cy]="P[s.city].y" [attr.r]="half() + 5" /> }
            <svg [ctSymbol]="s.status" [attr.x]="P[s.city].x - half()" [attr.y]="P[s.city].y - half()" [attr.width]="2 * half()" [attr.height]="2 * half()"></svg>
            @if (s.verdict.mark) { <path class="ct-nt" [attr.d]="'M' + (P[s.city].x + half() - 6) + ' ' + (P[s.city].y - half() - 2) + 'h8v8z'" /> }
            <rect class="ct-hit" [attr.x]="P[s.city].x - 12" [attr.y]="P[s.city].y - 12" width="24" height="24" />
          </g>
        }
      </svg>

      @if (cards()) {
        <div class="ct-cards">
          @for (s of shown(); track s.city) {
            <button type="button" [class]="'ct-cc s-' + s.status" [class.on]="s.city === store.city()" [attr.aria-pressed]="s.city === store.city()" [attr.aria-label]="store.describe(s)"
              [style.left.%]="(P[s.city].left + 165) / 6.75" [style.top.%]="P[s.city].top / 6" (click)="pick($event, s.city)"
              (pointerenter)="hoverMouse($event, s.city)" (focus)="focus($event, s.city)" (blur)="hover('')">
              <span class="ct-ch"><b>{{ s.city }}</b>@if (store.show().days || !s.flow) { <em>{{ store.label(s) }}</em> }</span>
              @if (s.flow; as f) {
                @if (store.show().stock || store.show().pace) {
                  <span class="ct-ss">
                    @if (store.show().stock) { <span>Stock <b>{{ whole(f.stock) }}</b></span> }
                    @if (store.show().pace) { <span><b>{{ pace(f.perDay) }}</b>/day @switch (trend(s)) { @case (1) { <i class="up">▲</i> } @case (-1) { <i class="dn">▼</i> } }</span> }
                  </span>
                }
              }
            </button>
          }
        </div>
      } @else {
        @for (s of shown(); track s.city) {
          <button type="button" [class]="'ct-tag s-' + s.status" [class.lf]="NAME_LEFT.has(s.city)" [class.under]="s.city === 'Ahmedabad'" [class.on]="s.city === store.city()" [class.off]="!store.show().names"
            [attr.aria-pressed]="s.city === store.city()" [attr.aria-label]="store.describe(s)" [style.left.%]="((P[s.city].x - left()) / width()) * 100" [style.top.%]="P[s.city].y / 6"
            (click)="pick($event, s.city)" (pointerenter)="hoverMouse($event, s.city)" (focus)="focus($event, s.city)" (blur)="hover('')">{{ s.city }}</button>
        }
      }

      @if (!cashBelow()) { @for (c of cashCards(); track c.side) {
        <button type="button" [class]="'ct-cs ' + c.side" [class.bad]="c.bad" [attr.aria-label]="c.label" (click)="pickCash(c.cash.city)">
          <ng-container [ngTemplateOutlet]="pileCard" [ngTemplateOutletContext]="{ $implicit: c }" />
        </button>
      } }

      @if (popup(); as p) {
        <div [class]="'ct-pop s-' + p.status" [style]="p.at">
          <b>{{ p.title }}</b>
          @if (p.note) { <span class="ct-mut fd">{{ p.note }}</span> }
          @if (p.spot; as s) { @if (s.flow; as f) {
            <dl>
              <dt>{{ s.toOrder ? 'To order' : 'Days left' }}</dt><dd class="k">{{ s.toOrder ? s.toOrder + (s.toOrder === 1 ? ' product' : ' products') : left0(s) }}</dd>
              <dt>Stock</dt><dd>{{ whole(f.stock) }}</dd>
              @if (store.product() && range(s); as r) { <dt>Healthy</dt><dd>{{ whole(r.low) }} to {{ whole(r.high) }}</dd> }
              <dt>Per day</dt><dd>{{ pace(f.perDay) }} @switch (trend(s)) { @case (1) { <i class="up">▲</i> } @case (-1) { <i class="dn">▼</i> } }</dd>
            </dl>
            @if (s.verdict.mark; as m) { <span class="ct-mut fd">{{ m.kind === 'own' ? 'Own healthy stock' : 'Marked by hand' }}</span> }
          } }
        </div>
      }
    </div>

    @if (store.show().cash) {
      @if (cashBelow() && cashCards().length) {
        <div class="ct-flow">
          @for (c of cashCards(); track c.side) {
            <button type="button" [class]="'ct-cs ' + c.side" [class.bad]="c.bad" [attr.aria-label]="c.label" (click)="pickCash(c.cash.city)">
              <ng-container [ngTemplateOutlet]="pileCard" [ngTemplateOutletContext]="{ $implicit: c }" />
            </button>
          }
        </div>
      }
      <p class="ct-cn">
        @if (cashCards().length) {
          <span><i class="g"></i>Sold in {{ store.data()?.days }} days</span><span><i class="x"></i>Stuck in extra stock</span>
          @if (cities().length > 1) { <button type="button" class="ct-lk" id="ctCash" (click)="store.math.set('cash')">See every city</button> }
        } @else { {{ noCash() }} }
      </p>
    }
    <p class="ct-key">@for (k of KEY; track k) { <span><svg [ctSymbol]="k" width="16" height="16"></svg>{{ WORD[k] }}</span> }</p>

    <ng-template #pileCard let-c>
      <svg class="ct-pile" viewBox="-1 -1 66 94" aria-hidden="true">
        @for (n of c.notes; track n.i) {
          <g class="ct-bn" [class.x]="!n.green" [style.--i]="n.i" [attr.transform]="'translate(0 ' + (63 - n.i * 7) + ')'">
            <path class="a" d="M0 12L24 20V27L0 19z" /><path class="b" d="M24 20L64 8V15L24 27z" />
            <path class="l" d="M0 14.4L24 22.4L64 10.4M0 16.8L24 24.8L64 12.8" /><path class="w" d="M36 16.4l9 -2.7v7l-9 2.7z" />
            <path class="t" d="M0 12L40 0L64 8L24 20z" /><path class="w" d="M12 8.4l9 -2.7L45 13.7l-9 2.7z" /><path class="o" d="M6 12L40 1.9L58 8L24 18.1z" />
          </g>
        }
      </svg>
      <span><i>{{ c.word }}</i><b>{{ c.cash.city }}</b><em class="up">{{ rupees(c.cash.sold) }}<small> sold</small></em>
        @if (c.cash.stuck) { <em class="dn">{{ rupees(c.cash.stuck) }}<small> stuck</small></em> } @else { <small>Nothing stuck</small> }
        @if (c.cash.profit !== null && c.cash.sold) { <em [class.dn]="c.cash.profit < 0">{{ rupees(c.cash.profit) }}<small> profit</small></em> }</span>
    </ng-template>
  `,
})
export class CityMapComponent {
  readonly store = inject(CityStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
  readonly P = PLACES;
  readonly SHOW = SHOW;
  readonly NAME_LEFT = NAME_LEFT;
  readonly KEY: Status[] = ['order', 'way', 'ok', 'over', 'down', 'none', 'no'];
  readonly WORD = STATUS_WORD;
  readonly whole = whole;
  readonly pace = pace;
  readonly rupees = rupees;

  readonly menuOpen = signal(false);
  readonly hovered = signal('');
  readonly hoveredState = signal('');
  /** Narrow map (phones, small windows): no side columns, and cards go under the map. */
  readonly slim = signal(false);
  readonly cards = computed(() => { const s = this.store.show(); return s.days || s.stock || s.pace; });
  readonly left = computed(() => (this.slim() ? 0 : this.cards() ? -165 : -82));
  readonly width = computed(() => (this.slim() ? 510 : 675));
  readonly half = computed(() => (this.slim() ? 12 : 10));

  readonly shown = computed(() => this.store.spots().filter((s) => PLACES[s.city] && !this.store.hidden().includes(s.city)));
  /** The picked city last, so its line is on top. */
  readonly lined = computed(() => [...this.shown()].sort((a, b) => Number(a.city === this.store.city()) - Number(b.city === this.store.city())));
  private readonly byCity = computed(() => new Map(this.shown().map((s) => [s.city, s])));

  readonly states = computed(() => {
    const cities = this.byCity();
    const color = this.store.show().color;
    return INDIA_STATES.map((state) => {
      // Several feeders in one state (Maharashtra): the most urgent one gives the colour.
      const holds = (HOLDS[state.n] ?? []).filter((c) => cities.has(c))
        .sort((a, b) => COLOUR_ORDER.indexOf(cities.get(a)!.status) - COLOUR_ORDER.indexOf(cities.get(b)!.status))[0];
      const city = holds ?? COVERED_BY[state.n] ?? 'Kolkata';
      return { n: state.n, d: state.d, city: cities.has(city) ? city : '', status: holds && color ? cities.get(holds)!.status : 'no' };
    });
  });

  /** The feeder cities whose lines stay on after a click. */
  readonly feeding = computed(() => {
    if (!this.store.linesOn()) return [];
    const state = this.store.pickedState();
    return state ? this.feedersOf(state) : [this.store.city()];
  });
  readonly lines = computed<Line[]>(() => {
    const kept = this.feeding().flatMap((c) => this.linesFrom(c, this.store.pickedState()));
    const city = this.hovered();
    return city && !this.hoveredState() ? [...kept, ...this.linesFrom(city, '')] : kept;
  });

  readonly popup = computed(() => {
    const city = this.hovered();
    const state = this.hoveredState();
    if (!city) return null;
    const show = this.store.show();
    const beside = this.cards() && !this.slim();
    if (state) {
      if (beside) return null;
      const from = this.feedersOf(state);
      const names = from.length < 2 ? from.join('') : `${from.slice(0, -1).join(', ')} and ${from[from.length - 1]}`;
      return { title: state, note: from.length ? `Feeder: ${names}` : 'Not here', status: '', spot: null, at: 'right:0;top:0' };
    }
    if (show.days && show.stock && show.pace) return null; // the cards say it all
    const spot = this.byCity().get(city);
    if (!spot) return null;
    const { x, y } = PLACES[city];
    const side = x > 260 ? 'right' : 'left';
    const from = ((x - this.left()) / this.width()) * 100;
    return {
      title: city, note: spot.flow ? '' : 'Not here', status: spot.status, spot,
      at: beside ? `${side}:calc(${side === 'right' ? 100 - from : from}% + 16px);top:clamp(0px,calc(${y / 6}% - 50px),calc(100% - 150px))` : 'right:0;top:0',
    };
  });

  // ---- Cash ----
  readonly cashBelow = computed(() => this.slim() || this.cards());
  readonly cities = computed(() => this.store.cash().all.filter((c) => !this.store.hidden().includes(c.city)));
  readonly cashCards = computed(() => {
    const list = this.cities();
    if (!this.store.show().cash || !list.length) return [];
    const best = list[0];
    const worst = list[list.length - 1];
    const card = (cash: CityCash, side: 'best' | 'worst') => {
      const { all, green } = pileOf(cash, best);
      const bad = side === 'worst' && cash.net < 0;
      const word = side === 'best' ? 'Best' : bad ? 'Worst' : 'Lowest';
      return {
        cash, side, bad, word, notes: Array.from({ length: all }, (_, i) => ({ i, green: i >= all - green })),
        label: `${word}: ${cash.city}, ${rupees(cash.sold)} sold, ${rupees(cash.stuck)} stuck`,
      };
    };
    const out = [];
    if (list.length > 1 || best.net >= 0) out.push(card(best, 'best'));
    if (list.length > 1 || best.net < 0) out.push(card(worst, 'worst'));
    return out;
  });
  readonly noCash = computed(() => {
    const cash = this.store.cash();
    if (cash.all.length) return 'Tick a city in Show to see its cash.';
    return cash.priced ? 'No sales or extra stock here yet, so there is no cash to show.' : 'There is no selling price for this yet, so cash can\'t be shown.';
  });

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => {
      const box = this.box().nativeElement;
      const watch = new ResizeObserver(() => this.slim.set(box.clientWidth < 540));
      watch.observe(box);
      destroy.onDestroy(() => watch.disconnect());
    });
  }

  on(event: Event) { return (event.target as HTMLInputElement).checked; }
  left0(s: CitySpot) { return s.flow ? daysLeft(s.flow) : ''; }
  range(s: CitySpot) { return s.verdict.own ?? s.verdict.healthy; }
  trend(s: CitySpot) { return s.flow ? trendOf(s.flow) : 0; }

  /** Feeders of a state: the city whose stock covers it, and any feeder city inside it. */
  private feedersOf(state: string): string[] {
    const cover = COVERED_BY[state] ?? 'Kolkata';
    return this.shown().filter((s) => s.flow && (s.city === cover || PLACES[s.city].state === state)).map((s) => s.city);
  }

  /** Dotted lines from a feeder city to the cities it sends stock to; `state` always gets at least one line. */
  private linesFrom(city: string, state: string): Line[] {
    const from = PLACES[city];
    if (!from || !this.byCity().get(city)?.flow) return [];
    const to = (this.store.data()?.customers[city] ?? []).map(([name]) => CITY_GEO[name]).filter((g) => g && Math.hypot(g.xy[0] - from.x, g.xy[1] - from.y) > 9);
    const ends = to.map((g) => g.xy);
    if (state && from.state !== state && !to.some((g) => g.state === state)) {
      const mid = INDIA_STATES.find((s) => s.n === state)?.mid;
      if (mid) ends.push(mid);
    }
    return ends.map(([x, y]) => ({ d: `M${from.x} ${from.y}L${x} ${y}`, x, y }));
  }

  outline(city: string, state: string): string {
    const name = state || PLACES[city]?.state;
    return this.byCity().has(city) || state ? INDIA_STATES.find((s) => s.n === name)?.d ?? '' : '';
  }

  toCard(city: string): string {
    const { x, y, left, top, bend } = PLACES[city];
    if (city === 'Kolkata') return `M${x} ${y}V${top}`;
    return `M${x} ${y}H${bend}V${top + CARD_HEIGHT / 2}H${left < 0 ? left + CARD_WIDTH : left}`;
  }

  hover(city: string, state = '') { this.hovered.set(city); this.hoveredState.set(state); }
  hoverMouse(event: PointerEvent, city: string, state = '') { if (event.pointerType !== 'touch') this.hover(city, state); }
  focus(event: FocusEvent, city: string) { if ((event.target as HTMLElement).matches(':focus-visible')) this.hover(city); }
  pick(event: Event, city: string, state = '') {
    if (!city) return;
    event.stopPropagation();
    this.store.pickOnMap(city, state);
    this.hover(city, state);
  }
  pickCash(city: string) { this.store.pickOnMap(city, ''); }
  /** A click beside the map's states switches the kept lines off. */
  clear(_event: Event) { this.store.linesOn.set(false); this.store.pickedState.set(''); }

  @HostListener('document:pointerdown', ['$event'])
  closeMenu(event: Event) {
    if (this.menuOpen() && !(event.target as HTMLElement | null)?.closest('.ct-show')) this.menuOpen.set(false);
  }
  @HostListener('document:keydown.escape')
  escape() {
    if (!this.menuOpen()) return;
    this.menuOpen.set(false);
    this.host.nativeElement.querySelector<HTMLElement>('.ct-show button')?.focus();
  }
}
