import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { adsCoverage, dayRange, money, monthOption, number, periodText, shortDate } from '../core/formatters';
import { BrandOverview, SalesMonth, SalesMonthComparison } from '../core/models';
import { BOX_ICON, productIcon } from '../shared/product-icon';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Chart colours: rank 4, 3, 2 and 1 of the products, then everything else. The last one is for "others" in the city ring. */
const COLORS = ['#FFC442', '#FE974A', '#50B4FF', '#0063FF', '#3DD598', '#D3D7DE'];
/** Height of the revenue chart in px. */
const PLOT = 200;

const ICONS = {
  box: BOX_ICON,
  rupee: 'M18 5h-11h3a4 4 0 0 1 0 8h-3l6 6M7 9h11',
  cart: 'M4 4h2l2.5 11h9.5l2 -8h-13M8 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0M16 19a1 1 0 1 0 2 0a1 1 0 1 0 -2 0',
  growth: 'M4 17l5 -5l4 4l7 -8M15 8h5v5',
  horn: 'M18 8a3 3 0 0 1 0 6M12 8l4.5 -3.8a.9 .9 0 0 1 1.5 .7v12.2a.9 .9 0 0 1 -1.5 .7l-4.5 -3.8h-8a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z',
};

/** A small line under a number: a change against the month before (up / down) or a plain note. */
interface Note { text: string; tone: '' | 'up' | 'down'; }

/** Notifications closed with the cross. Kept until the page is reloaded, so they stay closed while moving between tabs. */
const closedNotes = signal<ReadonlySet<string>>(new Set());

/**
 * The Overview in the Sleek look (Dec 2026). Blinkit's own headline numbers come first and large, each with the exact days
 * it covers: revenue, units sold, units in stock and return on ad spend. Then Revenue by month (stacked by product), Top
 * cities and Sales from ads, the seven ads numbers, Top products beside Best sellers in stock, and Notifications.
 * The figures come from the page around it (brand-overview-page), which loads them the same way for every look; only the
 * product split of the months is fetched here. The daily chart is on the Sales tab, not here.
 */
@Component({
  selector: 'app-sleek-overview',
  imports: [RouterLink],
  template: `
    <div class="sk-head">
      <h1>Overview</h1>
      @if (data()) {
        @if (period(); as p) { <span class="sk-period"><b>{{ p.name }}</b> {{ p.detail }}</span> }
        <label class="sk-month" title="Month shown">{{ monthText() }}<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12z"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h16"/></svg>
          <select aria-label="Month shown" [value]="pickedOption()" (change)="monthChange.emit($any($event.target).value)">
            @if (pickedOption() === '') { <option value="" selected>Latest upload</option> }
            @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === pickedOption()">{{ optionLabel(m) }}</option> }
          </select>
        </label>
      }
    </div>
    @if (error()) { <p class="sk-error" role="alert">{{ error() }}</p> }

    @if (data(); as d) {
      <div class="sk-big" [class.is-loading]="loading()">
        @for (c of headline(); track c.name) {
          <section class="sk-card" [style.--i]="$index">
            <div class="sk-big-name"><span class="sk-tile" [class]="c.color" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="c.icon"/></svg></span>{{ c.name }}</div>
            <div class="sk-big-value sk-num">{{ c.value }}</div>
            <div class="sk-big-foot"><span [class.up]="c.tone === 'up'" [class.down]="c.tone === 'down'">{{ c.text }}</span><small>{{ c.days }}</small></div>
          </section>
        }
      </div>

      <div class="sk-r1" [class.is-loading]="loading()">
        <section class="sk-card" style="--i:4">
          <div class="sk-card-head"><h2>Revenue by month</h2>
            @if (chart(); as c) { <span class="sk-head-value"><span class="sk-num">{{ c.total }}</span> <small>{{ c.range }}</small></span> }
            <a routerLink="/monthly-comparison">Compare</a>
          </div>
          @if (chart(); as c) {
            <div class="sk-legend">
              @for (g of c.groups; track g.name) { <span [title]="g.full"><i [style.background]="g.color"></i><em>{{ g.name }}</em></span> }
            </div>
            <div class="sk-chart" [style.--sk-axis]="c.axis + 'px'" (mouseleave)="hover.set('')">
              @for (t of c.ticks; track t.label) { <span class="sk-tick" [style.top.px]="t.top"><em>{{ t.label }}</em></span> }
              <div class="sk-bars" [style.--n]="c.bars.length">
                @for (b of c.bars; track b.key; let i = $index) {
                  <button type="button" class="sk-bar" [class.on]="b.key === shownMonth()" [attr.aria-label]="b.aria" (click)="monthChange.emit(b.key)" (mouseenter)="hover.set(b.key)" (focus)="hover.set(b.key)" (blur)="hover.set('')">
                    <span class="sk-bar-value" [style.bottom.px]="b.height + 27">{{ b.value }}</span>
                    <span class="sk-bar-col" [style.height.px]="b.height" [style.--d]="i">@for (s of b.parts; track $index) { <i [style.height.%]="s.share" [style.background]="s.color"></i> }</span>
                    <span class="sk-bar-label">{{ b.label }}</span>
                  </button>
                }
              </div>
              @if (tip(); as t) {
                <div class="sk-tip" [class.side]="!t.above" [class.flip]="t.flip" [style.left]="t.left" [style.top.px]="t.top" role="status">
                  @for (r of t.rows; track r.name) { <div><i [style.background]="r.color"></i><span>{{ r.name }}</span><b>{{ r.value }}</b></div> }
                  <div class="sk-tip-total"><span>{{ t.name }}</span><b>{{ t.total }}</b></div>
                </div>
              }
            </div>
          } @else {
            <p class="sk-empty">Upload one sales report per month on the Trends page to see the revenue by month.</p>
          }
        </section>

        <section class="sk-card" style="--i:5">
          <div class="sk-card-head"><h2>Top cities</h2><a routerLink="/sales-performance">View all</a></div>
          @if (cities(); as c) {
            <div class="sk-ring">
              <svg role="img" [attr.aria-label]="c.label" width="110" height="110" viewBox="0 0 122 122">
                @for (a of c.arcs; track $index) { <path class="sk-arc" pathLength="1" [attr.d]="a.d" [attr.stroke]="a.color" [style.--d]="$index" fill="none" stroke-width="11" stroke-linecap="round"/> }
              </svg>
              <div><b class="sk-num">{{ c.count }}</b><small>{{ c.count === '1' ? 'city' : 'cities' }}</small></div>
            </div>
            @for (r of c.rows; track r.name) {
              <div class="sk-city"><i [style.background]="r.color"></i><span [title]="r.name">{{ r.name }}</span><small>{{ r.value }}</small><b>{{ r.share }}</b></div>
            }
          } @else {
            <p class="sk-empty">{{ noSales() }}</p>
          }
        </section>

        <section class="sk-card sk-ads" style="--i:6">
          <div class="sk-card-head"><h2>Sales from ads</h2>@if (ads(); as a) { <span class="sk-head-value sk-num">{{ a.sales }}</span> }</div>
          @if (ads(); as a) {
            <svg class="sk-pie" role="img" [attr.aria-label]="a.label" width="164" height="164" viewBox="0 0 172 172">
              <circle cx="86" cy="86" r="86" class="sk-pie-rim"/>
              <g class="sk-pie-disc">
                <circle cx="86" cy="86" r="70" [attr.fill]="a.other"/>
                @if (a.full) { <circle cx="86" cy="86" r="70" fill="#FE974A"/> } @else if (a.slice) { <path [attr.d]="a.slice" fill="#FE974A"/> }
              </g>
              <circle cx="86" cy="86" r="23" class="sk-pie-rim"/>
              <text x="86" y="90.5" class="sk-pie-mid">{{ a.roas }}</text>
              @for (t of a.texts; track $index) { <text [attr.x]="t.x" [attr.y]="t.y" class="sk-pie-text">{{ t.text }}</text> }
            </svg>
            <small class="sk-ads-period">{{ a.period }}</small>
            @for (r of a.rows; track r.name) { <div class="sk-ads-row"><i [style.background]="r.color"></i><span>{{ r.name }}</span><b class="sk-num">{{ r.value }}</b></div> }
          } @else {
            <p class="sk-empty">{{ noAds() }}</p>
          }
          <a class="sk-card-foot" routerLink="/campaign-analysis">Go to advertising</a>
        </section>
      </div>

      <section class="sk-card sk-ads-row7" style="--i:7" [class.is-loading]="loading()">
        <div class="sk-card-head"><h2>Ads performance</h2>
          @if (adsInfo(); as a) { <small>{{ a.days }}</small>@if (!a.full) { <span class="sk-badge">{{ a.note }}</span> } }
          <a routerLink="/campaign-analysis">Go to advertising</a>
        </div>
        @if (d.campaign) {
          <div class="sk-seven">@for (n of adsNumbers(); track n.name) { <div><span>{{ n.name }}</span><b class="sk-num">{{ n.value }}</b></div> }</div>
        } @else {
          <p class="sk-empty">{{ noAds() }}. Upload that month's campaign sheet to see these numbers.</p>
        }
      </section>

      <div class="sk-r2" [class.is-loading]="loading()">
        <section class="sk-card sk-table-card" style="--i:8">
          <div class="sk-card-head"><h2>Top products</h2>@if (d.sales; as s) { <small>{{ products().length }} of {{ number(s.productCount) }} products{{ days() ? ', ' + days() : '' }}</small> }<a routerLink="/sales-performance">View all</a></div>
          @if (products().length) {
            <div class="sk-scroll"><table class="sk-table" aria-label="Top products"><thead><tr><th>Product</th><th>Units sold</th><th>Revenue</th><th>Contribution</th><th>{{ previousName() ? 'vs ' + previousName() : 'Change' }}</th></tr></thead><tbody>
              @for (p of products(); track p.full; let i = $index) {
                <tr [style.--d]="i"><td><span class="sk-prod"><span class="sk-product-icon" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" [attr.stroke]="p.color" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="p.icon"/></svg></span><span class="sk-prod-name" [title]="p.full">{{ p.name }}</span></span></td>
                  <td>{{ p.units }}</td><td><b>{{ p.revenue }}</b></td><td>{{ p.share }}<span class="sk-meter" aria-hidden="true"><i [style.width.%]="p.width"></i></span></td>
                  <td><span class="sk-change" [class.up]="p.tone === 'up'" [class.down]="p.tone === 'down'">{{ p.change }}</span></td></tr>
              }
            </tbody></table></div>
          } @else { <p class="sk-empty">{{ noSales() }}</p> }
        </section>

        <section class="sk-card sk-table-card" style="--i:9">
          <div class="sk-card-head"><h2>Best sellers in stock</h2>@if (d.inventory; as s) { <small>Stock on {{ shortDate(s.date, true) }}</small> }<a routerLink="/inventory">View all</a></div>
          @if (sellers().length) {
            <div class="sk-scroll"><table class="sk-table" aria-label="Best sellers in stock"><thead><tr><th>Product</th><th>Sold in last 30 days</th><th>In stock now</th></tr></thead><tbody>
              @for (p of sellers(); track p.full; let i = $index) {
                <tr [style.--d]="i"><td><span class="sk-prod"><span class="sk-product-icon" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" [attr.stroke]="p.color" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="p.icon"/></svg></span><span class="sk-prod-name" [title]="p.full">{{ p.name }}</span></span></td>
                  <td>{{ p.sold }}<span class="sk-meter" aria-hidden="true"><i [style.width.%]="p.width"></i></span></td><td><b>{{ p.stock }}</b></td></tr>
              }
            </tbody></table></div>
          } @else { <p class="sk-empty">No stock report yet</p> }
        </section>
      </div>

      <section class="sk-card sk-notes" style="--i:10">
        <div class="sk-card-head"><h2>Notifications</h2></div>
        <div class="sk-notes-grid">
          @for (n of openNotes(); track n.id) {
            <article class="sk-note">
              <h3><span class="sk-note-icon" [class.orange]="n.kind === 'ads'" aria-hidden="true"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="n.icon"/></svg></span>{{ n.title }}</h3>
              <p [title]="n.full">{{ n.text }}</p>
              <a [routerLink]="n.link">{{ n.action }}</a>
              <button type="button" class="sk-note-x" [attr.aria-label]="'Dismiss ' + n.title" (click)="closeNote(n.id)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12"/><path d="M18 6l-12 12"/></svg></button>
            </article>
          } @empty {
            <p class="sk-empty">Nothing left to look at.@if (notes().length) { <br><button type="button" class="sk-link" (click)="reopenNotes()">Show them again</button> }</p>
          }
        </div>
      </section>
    } @else if (loading()) {
      <p class="sk-loading" role="status">Loading {{ brand() }}…</p>
    }
  `,
})
export class SleekOverviewComponent {
  private readonly api = inject(ApiService);
  readonly brand = input.required<string>();
  readonly data = input.required<BrandOverview | null>();
  readonly loading = input(false);
  readonly error = input('');
  /** What the dropdown shows ('' = latest upload), and the month whose figures are on screen. */
  readonly selectedMonth = input('');
  readonly loadedMonth = input('');
  readonly monthOptions = input<SalesMonth[]>([]);
  /** The months in the revenue chart (6 at most). */
  readonly trendMonths = input<SalesMonth[]>([]);
  readonly monthChange = output<string>();

  readonly hover = signal('');
  readonly number = number;
  readonly shortDate = shortDate;
  readonly optionLabel = monthOption;
  /** Revenue per product per month; undefined while loading, null when it could not be loaded (then the bars have one colour). */
  private readonly split = signal<SalesMonthComparison | null | undefined>(undefined);

  private readonly months = computed(() => this.data()?.months ?? []);
  /** The month on screen; for the latest upload, the month its last order falls in. */
  readonly shownMonth = computed(() => this.loadedMonth() || this.data()?.sales?.to?.slice(0, 7) || '');
  private readonly month = computed(() => this.months().find((m) => m.monthKey === this.shownMonth()) ?? null);
  private readonly previousMonth = computed(() => {
    const key = this.shownMonth();
    return key ? this.months().find((m) => m.monthKey === this.before(key)) ?? null : null;
  });
  /** The entry the dropdown stands on: the latest upload shows as its own month ('' only when that month is not on record). */
  readonly pickedOption = computed(() => {
    const key = this.selectedMonth() || this.shownMonth();
    return this.months().some((m) => m.monthKey === key) ? key : '';
  });
  readonly monthText = computed(() => {
    const month = this.months().find((m) => m.monthKey === this.pickedOption());
    const sales = this.data()?.sales;
    return (month ? periodText(month.from, month.to) : periodText(sales?.from, sales?.to)) || 'Latest upload';
  });
  /** Beside the title: "October 2026  1-31 Oct - Full month". */
  readonly period = computed(() => {
    const month = this.month();
    if (month) return { name: month.label, detail: `${dayRange(month.from, month.to)} - ${month.partial ? 'Partial month' : 'Full month'}` };
    const days = periodText(this.data()?.sales?.from, this.data()?.sales?.to);
    return days ? { name: days, detail: '' } : null;
  });
  readonly days = computed(() => dayRange(this.data()?.sales?.from, this.data()?.sales?.to));
  readonly previousName = computed(() => { const m = this.previousMonth(); return m ? this.shortMonth(m.monthKey) : ''; });
  readonly adsInfo = computed(() => { const c = this.data()?.campaign; return c ? adsCoverage(c.from, c.to, c.missingDays) : null; });

  /** Blinkit's own headline numbers, each with the days it covers. */
  readonly headline = computed(() => {
    const d = this.data();
    if (!d) return [];
    const salesDays = periodText(d.sales?.from, d.sales?.to);
    const out = d.inventory?.outOfStock ?? 0;
    return [
      { name: 'Total revenue', icon: ICONS.rupee, color: 'blue', value: d.sales ? money(d.sales.totalRevenue, 0) : '-', ...this.change('revenue'), days: salesDays },
      { name: 'Total units sold', icon: ICONS.box, color: 'green', value: d.sales ? number(d.sales.totalUnits) : '-', ...this.change('units'), days: salesDays },
      {
        name: 'Units in stock', icon: ICONS.cart, color: 'yellow', value: d.inventory ? number(d.inventory.totalStock) : '-',
        text: !d.inventory ? 'No stock report yet' : out ? `${number(out)} out of stock` : 'Nothing out of stock', tone: out ? 'down' : '',
        days: d.inventory?.date ? `on ${shortDate(d.inventory.date, true)}` : '',
      },
      {
        name: 'Return on ad spend', icon: ICONS.growth, color: 'orange', value: d.campaign?.roas != null ? `${d.campaign.roas}x` : '-',
        text: d.campaign ? `${money(d.campaign.adSpend, 0)} spent` : 'No ads report', tone: '', days: this.adsInfo()?.days || (this.month()?.label ?? ''),
      },
    ];
  });

  /** The numbers of Blinkit's ads dashboard, in its order. */
  readonly adsNumbers = computed(() => {
    const c = this.data()?.campaign;
    if (!c) return [];
    return [
      { name: 'Ad spend', value: money(c.adSpend, 0) },
      { name: 'Impressions', value: number(c.impressions) },
      { name: 'Add to cart', value: number(c.atc) },
      { name: 'Qty sold', value: number(c.qtySold) },
      { name: 'Ad sales', value: money(c.sales, 0) },
      { name: 'ROAS', value: c.roas === null ? 'n/a' : `${c.roas}x` },
      { name: 'New users', value: number(c.newUsersAcquired) },
    ];
  });

  /** Revenue by month, each bar split into the four biggest products of these months and the rest. */
  readonly chart = computed(() => {
    const months = this.trendMonths();
    if (!months.length) return null;
    const split = this.split();
    const revenue = (product: SalesMonthComparison['products'][number], key: string) => product.byMonth[key]?.revenue ?? 0;
    const ranked = (split?.products ?? [])
      .map((p) => ({ p, sum: months.reduce((total, m) => total + revenue(p, m.monthKey), 0) }))
      .filter((x) => x.sum > 0)
      .sort((a, b) => b.sum - a.sum)
      .slice(0, 4);
    // Smallest of the four on top, the biggest right above "Other".
    const top = ranked.map((x, rank) => ({ ...x, color: COLORS[3 - rank] })).reverse();
    const labels = this.shortLabels(top.map((x) => x.p.productName));
    const groups = top.map((x, i) => ({ name: labels[i], full: x.p.productName, color: x.color }));
    const rest = COLORS[4];
    const restName = top.length ? 'Other' : 'Revenue';

    const max = Math.max(1, ...months.map((m) => m.revenue));
    const magnitude = Math.pow(10, Math.floor(Math.log10(max / 5)));
    const step = [1, 2, 2.5, 5, 10].map((s) => s * magnitude).find((s) => s * 6 >= max) ?? 10 * magnitude;
    const lines = Math.ceil(max / step);
    const scale = PLOT / (lines * step);
    const ticks = Array.from({ length: lines + 1 }, (_, i) => ({ label: i ? money(i * step, 0) : '0', top: PLOT - i * step * scale }));

    const bars = months.map((m) => {
      const parts = top.map((x, i) => ({ name: labels[i], value: revenue(x.p, m.monthKey), color: x.color }));
      const named = parts.reduce((total, part) => total + part.value, 0);
      const all = [...parts, { name: restName, value: Math.max(0, m.revenue - named), color: top.length ? rest : COLORS[3] }];
      const whole = all.reduce((total, part) => total + part.value, 0) || 1;
      return {
        key: m.monthKey, height: m.revenue * scale, value: money(m.revenue, 0), revenue: m.revenue, name: m.label,
        label: MONTHS[Number(m.monthKey.slice(5, 7)) - 1] + (m.partial ? ` (${Number(m.from.slice(8))}-${Number(m.to.slice(8))})` : ''),
        aria: `${m.label}${m.partial ? ', partial' : ''}, ${money(m.revenue, 0)}. Show this month`,
        parts: all.map((part) => ({ ...part, share: (part.value / whole) * 100 })),
      };
    });
    const names = months.map((m) => MONTHS[Number(m.monthKey.slice(5, 7)) - 1]);
    return {
      // Until the product split is in, the bars wait: they grow once, in their final colours.
      bars: split === undefined ? [] : bars,
      ticks, groups: split === undefined ? [] : [...groups, { name: restName, full: restName, color: top.length ? rest : COLORS[3] }],
      axis: Math.max(62, ticks[ticks.length - 1].label.length * 6.2 + 8),
      total: money(months.reduce((total, m) => total + m.revenue, 0), 0),
      range: names.length > 1 ? `${names[0]} to ${names[names.length - 1]}` : names[0],
    };
  });

  /** The card on the hovered (or focused) bar: above it when there is room, else beside it. */
  readonly tip = computed(() => {
    const bars = this.chart()?.bars ?? [];
    const index = bars.findIndex((b) => b.key === this.hover());
    if (index < 0) return null;
    const bar = bars[index];
    const height = bar.parts.length * 19 + 45;
    const top = PLOT - bar.height;
    const above = top - 24 - height >= -78;
    const middle = `calc(var(--sk-axis) + (100% - var(--sk-axis)) * ${(index + 0.5) / bars.length})`;
    return {
      above, flip: index < bars.length / 2, left: middle, top: above ? top - 24 - height : Math.max(0, top - 4),
      rows: bar.parts.map((p) => ({ name: p.name, value: money(p.value, 0), color: p.color })), name: bar.name, total: bar.value,
    };
  });

  readonly cities = computed(() => {
    const sales = this.data()?.sales;
    if (!sales?.topCities.length || sales.totalRevenue <= 0) return null;
    const listed = sales.topCities.slice(0, 5);
    const rest = sales.totalRevenue - listed.reduce((total, c) => total + c.revenue, 0);
    const others = sales.cityCount - listed.length;
    const all = listed.map((c) => ({ name: c.city, revenue: c.revenue }));
    if (others > 0 && rest > 0) all.push({ name: `${number(others)} ${others === 1 ? 'other' : 'others'}`, revenue: rest });
    const rows = all.map((c, i) => ({
      name: c.name, color: i < listed.length ? COLORS[i] : COLORS[5], value: money(c.revenue, 0), part: c.revenue / sales.totalRevenue,
      share: `${((c.revenue / sales.totalRevenue) * 100).toFixed(1)}%`,
    }));
    return { rows, arcs: this.ring(rows), count: number(sales.cityCount), label: rows.map((r) => `${r.name} ${r.share}`).join(', ') };
  });

  /** What the ads brought in, split into what they cost and what was left. Below 1x the ads cost more than they sold. */
  readonly ads = computed(() => {
    const c = this.data()?.campaign;
    if (!c || (c.sales <= 0 && c.adSpend <= 0)) return null;
    const loss = c.adSpend > c.sales;
    const whole = loss ? c.adSpend : c.sales;
    const orange = loss ? c.adSpend - c.sales : c.adSpend;
    const green = whole - orange;
    const f = orange / whole;
    const spent = Math.round(c.adSpend);
    const rows = loss
      ? [{ name: 'Not earned back', value: money(spent - Math.round(c.sales), 0), color: '#FE974A' }, { name: 'Earned back', value: money(c.sales, 0), color: '#3DD598' }]
      : [{ name: 'Spent on ads', value: money(spent, 0), color: '#FE974A' }, { name: 'Left after ads', value: money(Math.round(c.sales) - spent, 0), color: '#3DD598' }];
    const end = Math.PI / 2;
    const start = end - f * 2 * Math.PI;
    const at = (radius: number, angle: number) => ({ x: (86 + radius * Math.sin(angle)).toFixed(1), y: (86 - radius * Math.cos(angle)).toFixed(1) });
    const from = at(70, start);
    const to = at(70, end);
    const middle = (start + end) / 2;
    const text = (angle: number, value: string) => { const p = at(46, angle); return { x: p.x, y: (Number(p.y) + 4.5).toFixed(1), text: value }; };
    const texts = [
      ...(orange / whole >= 0.18 ? [text(middle, rows[0].value)] : []),
      ...(green / whole >= 0.18 ? [text(middle + Math.PI, rows[1].value)] : []),
    ];
    return {
      sales: money(c.sales, 0), period: this.adsInfo()?.days || c.periodLabel, roas: c.roas === null ? 'n/a' : `${c.roas}x`, rows, texts, other: '#3DD598', full: f > 0.999,
      slice: f > 0.001 ? `M86 86L${from.x} ${from.y}A70 70 0 ${f > 0.5 ? 1 : 0} 1 ${to.x} ${to.y}Z` : '',
      label: `${c.periodLabel}: ${money(spent, 0)} spent on ads, ${money(c.sales, 0)} sales from ads`,
    };
  });

  /** The five biggest products of the period: their share of all revenue (2 decimals, as on Blinkit) and their change. */
  readonly products = computed(() => {
    const sales = this.data()?.sales;
    if (!sales) return [];
    const top = Math.max(1, ...sales.topProducts.map((p) => p.revenue));
    return sales.topProducts.slice(0, 5).map((p) => ({
      ...this.look(p.productName), units: number(p.units), revenue: money(p.revenue, 0), width: (p.revenue / top) * 100,
      share: `${(sales.totalRevenue > 0 ? (p.revenue / sales.totalRevenue) * 100 : 0).toFixed(2)}%`, ...this.productChange(p.productName),
    }));
  });

  readonly sellers = computed(() => {
    const list = (this.data()?.inventory?.topSellers ?? []).slice(0, 5);
    const top = Math.max(1, ...list.map((p) => p.unitsSold30));
    return list.map((p) => ({ ...this.look(p.productName), sold: number(p.unitsSold30), stock: number(p.stock), width: (p.unitsSold30 / top) * 100 }));
  });

  readonly notes = computed(() => {
    const d = this.data();
    const list: { id: string; kind: 'stock' | 'ads'; title: string; text: string; full: string; action: string; link: string; icon: string }[] = [];
    if (!d) return list;
    const out = d.inventory?.outOfStock ?? 0;
    const low = d.inventory?.lowStock ?? 0;
    if (out || low) {
      const isAre = (n: number) => (n === 1 ? 'is' : 'are');
      const listings = (n: number) => `${number(n)} ${n === 1 ? 'listing' : 'listings'}`;
      const text = out && low ? `${listings(out)} ${isAre(out)} out of stock and ${number(low)} ${isAre(low)} running low.`
        : out ? `${listings(out)} ${isAre(out)} out of stock.` : `${listings(low)} ${isAre(low)} running low.`;
      list.push({ id: `${d.brand}|stock|${d.inventory?.date}|${text}`, kind: 'stock', title: 'Stock', text, full: '', action: 'View stock', link: '/inventory', icon: ICONS.box });
    }
    const best = d.campaign?.bestCampaign;
    if (best) {
      list.push({
        id: `${d.brand}|ads|${d.campaign?.periodKey}|${best.name}`, kind: 'ads', title: 'Best campaign', text: `${best.name} returned ${best.roas}x its spend.`, full: best.name, action: 'View ads', link: '/campaign-analysis', icon: ICONS.horn,
      });
    }
    return list;
  });
  readonly openNotes = computed(() => this.notes().filter((n) => !closedNotes().has(n.id)));

  constructor() {
    // The product split of the months in the chart, and of the month on screen and the one before it (for "vs Sep").
    // Only asked again when the brand or those months change.
    let splitKey = '';
    effect(() => {
      const brand = this.data()?.brand ?? '';
      const shown = [this.month(), this.previousMonth()].filter((m) => m !== null);
      const months = [...new Set([...shown, ...this.trendMonths()].map((m) => m.monthKey))].sort();
      const key = `${brand}|${months.join(',')}|${this.trendMonths().map((m) => m.revenue).join(',')}`;
      if (!brand || !months.length || key === splitKey) return;
      splitKey = key;
      untracked(() => this.split.set(undefined));
      this.api.salesMonthCompare(months, brand).then(
        (result) => { if (key === splitKey) this.split.set(result); },
        () => { if (key === splitKey) this.split.set(null); },
      );
    });
  }

  closeNote(id: string) {
    closedNotes.update((closed) => new Set([...closed, id]));
  }

  reopenNotes() {
    const mine = new Set(this.notes().map((n) => n.id));
    closedNotes.update((closed) => new Set([...closed].filter((id) => !mine.has(id))));
  }

  monthLabel(key: string) {
    return this.months().find((m) => m.monthKey === key)?.label ?? `${this.shortMonth(key)} ${key.slice(0, 4)}`;
  }

  noSales() {
    return this.loadedMonth() ? `No sales for ${this.monthLabel(this.loadedMonth())}` : 'No sales report yet';
  }

  noAds() {
    return this.shownMonth() ? `No ads data for ${this.monthLabel(this.shownMonth())}` : 'No campaign report yet';
  }

  private before(key: string) {
    const [year, month] = key.split('-').map(Number);
    return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  }

  /** "Oct" */
  private shortMonth(key: string) {
    return MONTHS[Number(key.slice(5, 7)) - 1];
  }

  /** The month on screen against the calendar month before it. Only full months are compared. */
  private change(metric: 'revenue' | 'units'): Note {
    if (!this.data()?.sales) return { text: this.noSales(), tone: '' };
    const month = this.month();
    if (!month) return { text: 'Latest upload', tone: '' };
    if (month.partial) return { text: month.from.endsWith('-01') ? 'Month not finished' : 'Days missing', tone: '' };
    const previous = this.previousMonth();
    if (!previous) return { text: month === this.months()[0] ? 'First month' : `No ${this.shortMonth(this.before(month.monthKey))} report`, tone: '' };
    if (previous.partial || previous[metric] <= 0) return { text: `${this.previousName()} is not complete`, tone: '' };
    const percent = this.percent(month[metric], previous[metric]);
    return { text: `${percent > 0 ? '+' : ''}${percent}% vs ${this.previousName()}`, tone: percent > 0 ? 'up' : percent < 0 ? 'down' : '' };
  }

  /** The same for one product: "-" when the months can't be compared, "New" when it did not sell in the month before. */
  private productChange(name: string): { change: string; tone: Note['tone'] } {
    const month = this.month();
    const previous = this.previousMonth();
    const split = this.split();
    if (!month || !previous || month.partial || previous.partial || !split) return { change: split === undefined && previous ? '' : '-', tone: '' };
    const months = split.products.find((p) => p.productName === name)?.byMonth;
    const now = months?.[month.monthKey]?.revenue ?? 0;
    const then = months?.[previous.monthKey]?.revenue ?? 0;
    if (then <= 0) return { change: 'New', tone: '' };
    const percent = this.percent(now, then);
    return { change: `${percent > 0 ? '+' : ''}${percent}%`, tone: percent > 0 ? 'up' : percent < 0 ? 'down' : '' };
  }

  private percent(now: number, then: number) {
    return Math.round(((now - then) / then) * 1000) / 10;
  }

  /** A product's icon and its colour in the revenue chart, and its name without the brand (the sidebar names it). */
  private look(name: string) {
    const color = this.chart()?.groups.find((g) => g.full === name)?.color ?? '#22B07A';
    return { full: name, name: this.withoutBrand(name), icon: productIcon(name), color: color === COLORS[0] ? '#E0A100' : color };
  }

  /** Ring segments with round ends. One city on its own is a full circle. */
  private ring(rows: { part: number; color: string }[]) {
    const radius = 55.5;
    const cap = 5.5 / radius;
    const point = (angle: number) => `${(61 + radius * Math.sin(angle)).toFixed(2)} ${(61 - radius * Math.cos(angle)).toFixed(2)}`;
    if (rows.length === 1) return [{ color: rows[0].color, d: `M${point(0)}A${radius} ${radius} 0 1 1 ${point(Math.PI)}A${radius} ${radius} 0 1 1 ${point(0)}` }];
    let at = 0;
    return rows.map((row, i) => {
      const start = at * 2 * Math.PI + cap;
      at += row.part;
      const end = Math.max(start + 0.001, at * 2 * Math.PI - (i === rows.length - 1 ? cap : 0));
      return { color: row.color, d: `M${point(start)}A${radius} ${radius} 0 ${end - start > Math.PI ? 1 : 0} 1 ${point(end)}` };
    });
  }

  private withoutBrand(name: string) {
    const brand = this.brand().trim().toLowerCase();
    return (brand && name.toLowerCase().startsWith(`${brand} `) ? name.slice(brand.length).trim() : name) || name;
  }

  /** Without the brand in front and the material in brackets: "Oicia Heavy Duty Cleaver Knife (Stainless Steel)" -> "Heavy Duty Cleaver Knife". */
  private cleanName(name: string) {
    return this.withoutBrand(name).replace(/\s*\([^)]*\)\s*$/, '').trim() || name;
  }

  /** Shorter still for the chart legend, but never two the same. */
  private shortLabels(names: string[]) {
    const short = names.map((name) => {
      // "Heavy Duty Cleaver Knife" -> "Cleaver Knife": describing words go first, then only two words stay ("Brush & Spatula").
      let words = this.cleanName(name).split(/\s+/);
      const plain = words.filter((word) => !/^(stainless|steel|premium|heavy|duty|non-stick)$/i.test(word));
      if (plain.length > 1) words = plain;
      return words.slice(0, words[1] === '&' ? 3 : 2).join(' ');
    });
    return short.map((text, i) => (short.indexOf(text) === short.lastIndexOf(text) ? text : this.cleanName(names[i])));
  }
}
