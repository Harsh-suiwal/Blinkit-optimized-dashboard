import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { ApiService } from '../core/api.service';
import { coveredDays, dayRange, money, number, periodText, shortDate } from '../core/formatters';
import { SalesDay, SalesDays } from '../core/models';
import { UiStateService } from '../core/ui-state.service';
import { dayLabels } from './day-axis';

/** A smooth line through every point; it never runs above or below them. */
function smooth(points: { x: number; y: number }[]) {
  return points.map((p, i) => {
    if (!i) return `M${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
    const before = points[i - 1];
    const bend = (p.x - before.x) / 2.6;
    return `C${(before.x + bend).toFixed(2)} ${before.y.toFixed(2)} ${(p.x - bend).toFixed(2)} ${p.y.toFixed(2)} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  }).join('');
}

/** The size of one of four equal, round, whole steps that reach `max` (24,100 -> 7,500 for an axis up to 30,000). */
function stepFor(max: number) {
  const least = Math.max(1, max / 4);
  const size = Math.pow(10, Math.floor(Math.log10(least)));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 8, 10].map((s) => s * size).find((s) => s >= least && Number.isInteger(s)) ?? 10 * size;
}

/**
 * Daily sales in the Sleek look (Dec 2026), like the chart on Blinkit's own dashboard: revenue (left axis) and units
 * sold (right axis) for every day from the first to the last uploaded day of one month, for all products or one.
 */
@Component({
  selector: 'app-sleek-daily',
  template: `
    <section class="sk-daily" [class.is-loading]="loading()">
      <div class="sk-daily-head"><h2>{{ product() ? 'Daily sales - ' + ui.productName(product()!.productName) : 'Daily sales' }}</h2>
        @if (data(); as d) { <span class="sk-sub">{{ coveredDays(d) }}</span> }
        @if (chart()) { <div class="sk-legend"><span><i class="sk-c-revenue"></i>Revenue (left)</span><span><i class="sk-c-units"></i>Units sold (right)</span></div> }
      </div>
      @if (chart(); as c) {
        <div class="sk-daily-plot" tabindex="0" role="img" [attr.aria-label]="c.label" (pointermove)="point($event, c.points.length)" (pointerdown)="point($event, c.points.length)" (pointerleave)="hover.set(-1)" (blur)="hover.set(-1)" (keydown.arrowRight)="step(1, c.points.length, $event)" (keydown.arrowLeft)="step(-1, c.points.length, $event)">
          @for (t of c.ticks; track t.y) { <span class="sk-daily-line" [style.top.%]="t.y"><em>{{ t.revenue }}</em><b>{{ t.units }}</b></span> }
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path class="sk-daily-area" [attr.d]="c.area" />
            <path class="sk-daily-path sk-c-units" [attr.d]="c.units" />
            <path class="sk-daily-path sk-c-revenue" [attr.d]="c.revenue" />
          </svg>
          @for (x of c.labels; track x.text) { <span class="sk-daily-x sk-day-label" [class.odd]="x.odd" [class.rare]="x.rare" [style.left.%]="x.x">{{ x.text }}</span> }
          @if (picked(); as p) {
            <i class="sk-daily-mark" [style.left.%]="p.x"></i>
            <i class="sk-daily-dot sk-c-revenue" [style.left.%]="p.x" [style.top.%]="p.revenueY"></i>
            <i class="sk-daily-dot sk-c-units" [style.left.%]="p.x" [style.top.%]="p.unitsY"></i>
            <div class="sk-tip sk-daily-tip" [class.flip]="p.x > 60" [style.left.%]="p.x">
              <div class="sk-daily-day">{{ p.title }}</div>
              <div><i class="sk-c-revenue"></i><span>Revenue</span><b>{{ p.revenue }}</b></div>
              <div><i class="sk-c-units"></i><span>Units sold</span><b>{{ p.units }}</b></div>
              <div><i></i><span>Orders</span><b>{{ p.orders }}</b></div>
            </div>
          }
        </div>
        @if (coverage(); as note) { <p class="sk-sub sk-daily-note">{{ note }}</p> }
      } @else {
        <p class="sk-empty">{{ message() }}</p>
      }
    </section>
  `,
})
export class SleekDailyComponent {
  private readonly api = inject(ApiService);
  readonly ui = inject(UiStateService);
  readonly brand = input.required<string>();
  /** YYYY-MM */
  readonly month = input.required<string>();
  readonly monthName = input('');
  /** One product, or null for all of them. */
  readonly product = input<{ productName: string; brandName?: string } | null>(null);

  readonly coveredDays = coveredDays;
  readonly hover = signal(-1);
  readonly loading = signal(false);
  private readonly failed = signal(false);
  private readonly loaded = signal<{ key: string; month: SalesDays | null } | null>(null);
  private readonly key = computed(() => `${this.brand()}|${this.month()}`);
  /** Never another brand's or month's days under this one's name. */
  readonly data = computed(() => { const l = this.loaded(); return l && l.key === this.key() ? l.month : null; });

  private readonly shownDays = computed<SalesDay[]>(() => {
    const d = this.data();
    const product = this.product();
    if (!d) return [];
    if (!product) return d.days;
    const same = (a: string | undefined, b: string | undefined) => (a ?? '').toLowerCase() === (b ?? '').toLowerCase();
    return d.products.find((p) => p.productName === product.productName && same(p.brandName, product.brandName))?.days ?? [];
  });

  readonly chart = computed(() => {
    const days = this.shownDays();
    const d = this.data();
    if (!d || !days.length) return null;
    const n = days.length;
    const revenueStep = stepFor(Math.max(...days.map((day) => day[1])));
    const unitsStep = stepFor(Math.max(...days.map((day) => day[2])));
    const points = days.map((day, i) => ({
      x: n > 1 ? (i / (n - 1)) * 100 : 50,
      revenueY: 100 - (day[1] / (revenueStep * 4)) * 100,
      unitsY: 100 - (day[2] / (unitsStep * 4)) * 100,
      title: `${day[0]} ${d.label}`, revenue: money(day[1], 0), units: number(day[2]), orders: number(day[3]),
    }));
    const revenue = smooth(points.map((p) => ({ x: p.x, y: p.revenueY })));
    return {
      points, revenue, area: `${revenue}L${points[n - 1].x} 100L${points[0].x} 100Z`, units: smooth(points.map((p) => ({ x: p.x, y: p.unitsY }))),
      ticks: [4, 3, 2, 1, 0].map((q) => ({ y: 100 - q * 25, revenue: money(q * revenueStep, 0), units: number(q * unitsStep) })),
      labels: dayLabels(days[0][0], days[n - 1][0], shortDate(d.from).split(' ')[1]),
      label: `Revenue and units sold for each day, ${periodText(d.from, d.to)}: ${money(days.reduce((sum, day) => sum + day[1], 0), 0)} and ${number(days.reduce((sum, day) => sum + day[2], 0))} units in total`,
    };
  });
  readonly picked = computed(() => {
    const points = this.chart()?.points ?? [];
    return points[points.length === 1 ? 0 : this.hover()] ?? null;
  });

  /** All brands together: say so when they are not uploaded up to the same day. */
  readonly coverage = computed(() => {
    const brands = this.data()?.brands ?? [];
    if (new Set(brands.map((b) => `${b.from}|${b.to}`)).size < 2 || this.product()) return '';
    return `Days uploaded: ${brands.map((b) => `${b.brandName} ${dayRange(b.from, b.to)}`).join(', ')}.`;
  });

  readonly message = computed(() => {
    if (this.failed()) return 'The daily sales could not be loaded. Reload the page to try again.';
    if (this.loading() || !this.loaded()) return 'Loading the daily sales…';
    const d = this.data();
    if (d && !d.missing.length) return `No sales of this product in ${d.label}.`;
    const name = d?.label || this.monthName() || 'this month';
    const who = d && !this.brand() ? ` for ${d.missing.join(', ')}` : '';
    return `Daily sales for ${name} are not saved yet. Upload the ${name} sales report${who} once more and this chart fills in.`;
  });

  constructor() {
    let request = 0;
    effect(() => {
      const key = this.key();
      this.ui.lookupsVersion(); // an upload may have added the days
      const id = ++request;
      untracked(() => {
        this.hover.set(-1);
        this.failed.set(false);
        this.loading.set(true);
        this.api.salesDays(this.month(), this.brand() || undefined).then(
          (result) => { if (id === request) { this.loaded.set({ key, month: result.month }); this.loading.set(false); } },
          () => { if (id === request) { this.loaded.set(null); this.failed.set(true); this.loading.set(false); } },
        );
      });
    });
  }

  point(event: PointerEvent, count: number) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const at = box.width > 0 ? (event.clientX - box.left) / box.width : 0;
    this.hover.set(Math.max(0, Math.min(count - 1, Math.round(at * (count - 1)))));
  }

  step(by: number, count: number, event: Event) {
    event.preventDefault();
    this.hover.update((at) => (at < 0 ? (by > 0 ? 0 : count - 1) : Math.max(0, Math.min(count - 1, at + by))));
  }
}
