import { NgClass } from '@angular/common';
import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { money, number } from '../core/formatters';
import { MonthMetrics, SalesMonth, SalesMonthColumn, SalesMonthComparison } from '../core/models';
import { UiStateService } from '../core/ui-state.service';
import { UploadBoxComponent, UploadRun } from '../shared/upload-box.component';

type Metric = 'revenue' | 'orderCount' | 'units' | 'avgOrderValue';
type SortKey = 'name' | 'change' | string; // string = a month key

interface CompareRow {
  key: string;
  name: string;
  sub: string;
  values: Record<string, number>;
  change: number | null; // % from the first to the last selected month
  isNew: boolean;        // nothing in the first month, something in the last
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const METRICS: { key: Metric; label: string }[] = [
  { key: 'revenue', label: 'Revenue' },
  { key: 'orderCount', label: 'Unique orders' },
  { key: 'units', label: 'Total units sold' },
  { key: 'avgOrderValue', label: 'Avg order value' },
];

/** Month-on-month sales for the brand picked in the sidebar (or all brands combined).
 *  Look (Dec 2026): one card per month, Overview-style bars, tables with sticky header and first column. Styles: "Trends tab (Dec 2026)" block in public/style.css, prefix tt-. */
@Component({
  selector: 'app-monthly-page',
  imports: [NgClass, UploadBoxComponent],
  template: `
    <header class="topbar">
      <div class="topbar-left"><div><h1>Trends</h1><span class="muted">{{ brand() || 'All brands combined' }}</span></div></div>
      @if (isAdmin()) {
        <div class="topbar-right"><app-upload-box label="Upload monthly sales report" accept=".xlsx,.xls" [run]="uploadRun" /></div>
      }
    </header>
    <div class="upload-status" [class.success]="statusType() === 'success'" [class.error]="statusType() === 'error'">
      {{ status() }}@if (undoSlot()) { <button type="button" class="link-btn" (click)="undoDelete()">Undo</button> }
    </div>

    @if (!loading() && !months().length) {
      <section class="overview-empty">
        <h2>No monthly sales yet{{ brand() ? ' for ' + brand() : '' }}</h2>
        <p class="muted">Upload one sales report per month, for example August, September and October. Each order is filed under the month of its order date, so a report that spans two months is split automatically.</p>
        @if (!isAdmin()) { <p class="muted">Ask an admin to upload the monthly reports.</p> }
      </section>
    } @else if (months().length) {
      <div class="tt">
        <section class="tt-card tt-picker">
          <div class="tt-chips" role="group" aria-label="Months to compare">
            @for (m of months(); track m.monthKey) {
              <button type="button" class="tt-chip" [class.on]="isSelected(m.monthKey)" [class.part]="m.partial" [attr.aria-pressed]="isSelected(m.monthKey)" (click)="toggleMonth(m.monthKey)">
                <span class="tt-box" aria-hidden="true">@if (isSelected(m.monthKey)) {<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>}</span>{{ shortMonth(m.monthKey) }}
              </button>
            }
          </div>
          <div class="tt-seg" role="tablist" aria-label="Measure">
            @for (option of metricOptions; track option.key) {
              <button type="button" role="tab" [class.on]="metric() === option.key" [attr.aria-selected]="metric() === option.key" (click)="metric.set(option.key)">{{ option.label }}</button>
            }
          </div>
        </section>
        @if (columns().length === 1) { <p class="tt-hint">Select another month to compare it with {{ columns()[0].label }}.</p> }

        <section class="tt-cards">
          @for (m of columns(); track m.monthKey; let i = $index) {
            <div class="tt-card tt-month" [class.on]="m.monthKey === litMonth()" [class.part]="m.partial" (mouseenter)="hover.set(m.monthKey)" (mouseleave)="hover.set('')">
              <div class="tt-mh">
                <span class="tt-ti" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg></span>
                <b class="tt-fit">{{ m.label }}</b>
                <span class="tt-range" [class.part]="m.partial" [attr.title]="rangeText(m)"><i aria-hidden="true"></i>{{ rangeShort(m) }}</span>
              </div>
              <div class="tt-value">{{ format(m[metric()]) }}</div>
              <div class="tt-delta">
                @if (i > 0) {
                  <span class="tt-pill" [ngClass]="pillClass(monthChange(i), false)">{{ pillText(monthChange(i), false) }}</span><span class="tt-fit">vs {{ shortMonth(columns()[i - 1].monthKey) }}</span>
                } @else {
                  <span class="tt-pill flat">Starting month</span>
                }
              </div>
              <dl class="tt-stats">
                <div [class.on]="metric() === 'revenue'"><dt>Revenue</dt><dd>{{ money(m.revenue, 0) }}</dd></div>
                <div [class.on]="metric() === 'orderCount'"><dt>Unique orders</dt><dd>{{ number(m.orderCount) }}</dd></div>
                <div [class.on]="metric() === 'units'"><dt>Total units sold</dt><dd>{{ number(m.units) }}</dd></div>
                <div [class.on]="metric() === 'avgOrderValue'"><dt>Avg order</dt><dd>{{ money(m.avgOrderValue, 0) }}</dd></div>
              </dl>
            </div>
          }
        </section>

        @if (columns().length) {
          <section class="tt-card tt-chart" aria-labelledby="mcChart">
            <div class="tt-head"><h2 id="mcChart">{{ metricLabel() }} by month</h2></div>
            <div class="tt-plot">
              <div class="tt-y" aria-hidden="true">
                @for (t of ticks(); track t.value) { <span [style.top.px]="t.top">{{ t.label }}</span> }
              </div>
              <div class="tt-area">
                <div class="tt-bars" role="img" [attr.aria-label]="chartLabel()" [style.gap.px]="barGap()">
                  @for (t of ticks(); track t.value) { <span class="tt-grid" aria-hidden="true" [style.top.px]="t.top"></span> }
                  @for (m of columns(); track m.monthKey; let i = $index) {
                    <div class="tt-col" (mouseenter)="hover.set(m.monthKey)" (mouseleave)="hover.set('')">
                      <span class="tt-bw">
                        <span class="tt-bar" [class.sel]="m.monthKey === litMonth()" [class.part]="m.partial" [class.short]="barHeight(m[metric()]) < 22" [class.first]="i === 0" [style.height.%]="barHeight(m[metric()])">
                          <span class="tt-dash"></span>
                          <span class="tt-crown"><span class="tt-ct" [class.pos]="crownTone(i) === 'pos'" [class.neg]="crownTone(i) === 'neg'" [style.--em]="crownFit(i)"><span class="tt-cn">{{ crownText(i) }}</span></span></span>
                          <span class="tt-val">{{ format(m[metric()]) }}</span>
                        </span>
                      </span>
                    </div>
                  }
                </div>
                <div class="tt-x" [style.gap.px]="barGap()">
                  @for (m of columns(); track m.monthKey) { <span [class.on]="m.monthKey === litMonth()">{{ shortMonth(m.monthKey) }}</span> }
                </div>
              </div>
            </div>
            @if (hasPartial()) { <p class="tt-foot">Dashed: partial month. The uploaded orders don't cover every day of that month, so compare it with care.</p> }
          </section>

          <section class="tt-card tt-table">
            <div class="tt-head"><h2>Cities</h2></div>
            <p class="tt-cap">{{ metricLabel() }} in each city. {{ changeCaption() }}</p>
            <div class="tt-tw">
              <table>
                <thead><tr>
                  <th class="tt-nm" [class.on]="isSortedBy(citySort(), 'name')" (click)="sortCities('name')">City <span class="tt-ar">{{ indicator(citySort(), 'name') }}</span></th>
                  @for (m of columns(); track m.monthKey) { <th [class.on]="isSortedBy(citySort(), m.monthKey)" (click)="sortCities(m.monthKey)">{{ shortMonth(m.monthKey) }} <span class="tt-ar">{{ indicator(citySort(), m.monthKey) }}</span></th> }
                  @if (columns().length > 1) { <th class="tt-chg" [class.on]="isSortedBy(citySort(), 'change')" (click)="sortCities('change')">Change <span class="tt-ar">{{ indicator(citySort(), 'change') }}</span></th> }
                </tr></thead>
                <tbody>
                  @for (row of cityRows(); track row.key) {
                    <tr>
                      <td class="tt-nm"><span class="tt-fit" [attr.title]="row.name">{{ row.name }}</span></td>
                      @for (m of columns(); track m.monthKey; let last = $last) { <td [class.last]="last">{{ format(row.values[m.monthKey]) }}</td> }
                      @if (columns().length > 1) { <td><span class="tt-pill" [ngClass]="pillClass(row.change, row.isNew)">{{ pillText(row.change, row.isNew) }}</span></td> }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </section>

          <section class="tt-card tt-table">
            <div class="tt-head"><h2>Products</h2></div>
            <p class="tt-cap">{{ metricLabel() }} for each product. {{ changeCaption() }}</p>
            <div class="tt-tw">
              <table>
                <thead><tr>
                  <th class="tt-nm" [class.on]="isSortedBy(productSort(), 'name')" (click)="sortProducts('name')">Product <span class="tt-ar">{{ indicator(productSort(), 'name') }}</span></th>
                  @for (m of columns(); track m.monthKey) { <th [class.on]="isSortedBy(productSort(), m.monthKey)" (click)="sortProducts(m.monthKey)">{{ shortMonth(m.monthKey) }} <span class="tt-ar">{{ indicator(productSort(), m.monthKey) }}</span></th> }
                  @if (columns().length > 1) { <th class="tt-chg" [class.on]="isSortedBy(productSort(), 'change')" (click)="sortProducts('change')">Change <span class="tt-ar">{{ indicator(productSort(), 'change') }}</span></th> }
                </tr></thead>
                <tbody>
                  @for (row of productRows(); track row.key) {
                    <tr>
                      <td class="tt-nm"><span class="tt-fit" [attr.title]="row.name">{{ row.name }}</span>@if (row.sub) { <small class="tt-fit">{{ row.sub }}</small> }</td>
                      @for (m of columns(); track m.monthKey; let last = $last) { <td [class.last]="last">{{ format(row.values[m.monthKey]) }}</td> }
                      @if (columns().length > 1) { <td><span class="tt-pill" [ngClass]="pillClass(row.change, row.isNew)">{{ pillText(row.change, row.isNew) }}</span></td> }
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </section>
        }

        @if (isAdmin()) {
          <details class="tt-card tt-manage">
            <summary><span>Manage uploaded months</span><svg class="tt-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></summary>
            @if (brand()) {
              <ul>
                @for (m of months(); track m.monthKey) {
                  <li [class.part]="m.partial"><span class="tt-mi"><b>{{ m.label }}</b><small class="tt-fit">{{ rangeText(m) }}, {{ number(m.orderCount) }} unique orders</small></span><button type="button" class="secondary-btn danger-btn" (click)="deleteMonth(m)">Delete</button></li>
                }
              </ul>
            } @else {
              <p class="tt-cap">Pick a brand in the sidebar to delete one of its months.</p>
            }
          </details>
        }
      </div>
    }
  `,
})
export class MonthlyPageComponent {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  readonly ui = inject(UiStateService);
  readonly brand = computed(() => this.ui.focusedBrand());
  readonly months = signal<SalesMonth[]>([]);
  readonly selected = signal<string[]>([]);
  readonly comparison = signal<SalesMonthComparison | null>(null);
  readonly metric = signal<Metric>('revenue');
  readonly loading = signal(false);
  readonly status = signal('');
  readonly statusType = signal<'success' | 'error' | ''>('');
  readonly undoSlot = signal<unknown>(null);
  /** Month under the pointer (card or bar); the latest selected month is lit when nothing is hovered. */
  readonly hover = signal('');
  readonly citySort = signal<{ key: SortKey; asc: boolean }>({ key: 'last', asc: false });
  readonly productSort = signal<{ key: SortKey; asc: boolean }>({ key: 'last', asc: false });
  readonly metricOptions = METRICS;
  readonly money = money;
  readonly number = number;
  private requestId = 0;

  readonly columns = computed<SalesMonthColumn[]>(() => this.comparison()?.months ?? []);
  readonly metricLabel = computed(() => METRICS.find((m) => m.key === this.metric())?.label ?? 'Revenue');
  readonly hasPartial = computed(() => this.columns().some((m) => m.partial));
  readonly chartMax = computed(() => Math.max(0, ...this.columns().map((m) => m[this.metric()])));
  readonly litMonth = computed(() => {
    const cols = this.columns();
    const hovered = this.hover();
    return cols.some((m) => m.monthKey === hovered) ? hovered : (cols[cols.length - 1]?.monthKey ?? '');
  });
  /** A round top value for the y axis, split into 4 steps (1, 2, 2.5 or 5 times a power of ten). */
  readonly chartTop = computed(() => {
    const max = this.chartMax();
    if (max <= 0) return { top: 0, step: 0 };
    const raw = max / 4;
    const mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const n = raw / mag;
    const step = (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * mag;
    return { top: step * Math.ceil(max / step), step };
  });
  /** Y axis labels and dashed grid lines; the plot is 220px tall under a 40px band for the selected bar's pill. */
  readonly ticks = computed(() => {
    const { top, step } = this.chartTop();
    if (!top) return [];
    const ticks: { value: number; label: string; top: number }[] = [];
    for (let i = Math.round(top / step); i >= 0; i--) {
      const v = i * step;
      ticks.push({ value: v, label: this.shortValue(v), top: 40 + (1 - v / top) * 220 });
    }
    return ticks;
  });
  readonly barGap = computed(() => { const n = this.columns().length; return n > 8 ? 12 : n > 4 ? 22 : 40; });
  readonly chartLabel = computed(() =>
    this.columns().map((m) => `${m.label}: ${this.format(m[this.metric()])}`).join('; '));
  readonly changeCaption = computed(() => {
    const cols = this.columns();
    return cols.length > 1 ? `Change compares ${cols[0].label} with ${cols[cols.length - 1].label}.` : '';
  });
  readonly cityRows = computed(() => this.sortRows(
    (this.comparison()?.cities ?? []).map((c) => this.toRow(c.city, c.city, '', c.byMonth)), this.citySort()));
  readonly productRows = computed(() => {
    const showBrand = !this.brand();
    return this.sortRows(
      (this.comparison()?.products ?? []).map((p) =>
        this.toRow(`${p.productName}::${p.brandName}`, p.productName, showBrand ? p.brandName : '', p.byMonth)),
      this.productSort());
  });

  constructor() {
    effect(() => {
      const brand = this.ui.focusedBrand();
      untracked(() => void this.loadMonths(brand, false));
    });
  }

  isAdmin() { return this.auth.can('upload'); }
  isSelected(monthKey: string) { return this.selected().includes(monthKey); }

  toggleMonth(monthKey: string) {
    const current = this.selected();
    const next = current.includes(monthKey) ? current.filter((k) => k !== monthKey) : [...current, monthKey].sort();
    if (!next.length) return; // keep at least one month selected
    this.selected.set(next);
    void this.refreshComparison();
  }

  monthChange(index: number) {
    const cols = this.columns();
    return this.percentChange(cols[index - 1][this.metric()], cols[index][this.metric()]);
  }

  barHeight(value: number) {
    const top = this.chartTop().top;
    return top > 0 ? Math.max(4, Math.round((value / top) * 1000) / 10) : 0;
  }

  /** Text in the selected bar's pill: the change from the month before, or Partial / Start. */
  crownText(index: number) {
    const m = this.columns()[index];
    if (m?.partial) return 'Partial';
    if (index === 0) return 'Start';
    const change = this.monthChange(index);
    return change === null ? '-' : `${Math.abs(change)}%`;
  }

  crownTone(index: number) {
    const m = this.columns()[index];
    if (!m || m.partial || index === 0) return '';
    const change = this.monthChange(index);
    return change === null ? '' : change >= 0 ? 'pos' : 'neg';
  }

  /** Shrinks the pill text so it always fits the bar width (see .tt-ct in style.css). */
  crownFit(index: number) { return Math.max(2.4, this.crownText(index).length * 0.62).toFixed(2); }

  pillClass(change: number | null, isNew: boolean) {
    if (isNew) return 'new';
    if (change === null || change === 0) return 'flat';
    return change > 0 ? 'up' : 'down';
  }

  pillText(change: number | null, isNew: boolean) {
    if (isNew) return 'New';
    if (change === null) return '-';
    if (change === 0) return '0%';
    return `${change > 0 ? '▲' : '▼'} ${Math.abs(change)}%`;
  }

  isSortedBy(sort: { key: SortKey; asc: boolean }, key: SortKey) {
    return sort.key === key || (sort.key === 'last' && key === this.lastMonthKey());
  }

  /** "1-31 Oct" or "Partial · 12-31 Jul" for the chip on each month card. */
  rangeShort(m: { from: string; to: string; partial: boolean }) {
    const day = (date: string) => Number(date.split('-')[2]);
    const month = Number(m.from.split('-')[1]);
    return `${m.partial ? 'Partial · ' : ''}${day(m.from)}-${day(m.to)} ${SHORT_MONTHS[month - 1]}`;
  }

  format(value: number | undefined) {
    const v = value ?? 0;
    const metric = this.metric();
    return metric === 'revenue' || metric === 'avgOrderValue' ? money(v, 0) : number(v);
  }

  changeText(change: number | null, blankIfNone: boolean) {
    if (change === null) return blankIfNone ? '-' : 'No change data';
    if (change === 0) return '0%';
    return `${change > 0 ? '+' : ''}${change}%`;
  }

  shortMonth(monthKey: string) {
    const [year, month] = monthKey.split('-').map(Number);
    return `${SHORT_MONTHS[month - 1]} ${String(year).slice(-2)}`;
  }

  rangeText(m: { from: string; to: string; partial: boolean }) {
    const day = (date: string) => Number(date.split('-')[2]);
    const [year, month] = m.from.split('-').map(Number);
    const range = `${day(m.from)}-${day(m.to)} ${SHORT_MONTHS[month - 1]} ${year}`;
    return m.partial ? `Partial month, orders from ${range}` : `Full month, ${range}`;
  }

  indicator(sort: { key: SortKey; asc: boolean }, key: SortKey) {
    return this.isSortedBy(sort, key) ? (sort.asc ? '↑' : '↓') : '';
  }

  sortCities(key: SortKey) { this.citySort.set(this.nextSort(this.citySort(), key)); }
  sortProducts(key: SortKey) { this.productSort.set(this.nextSort(this.productSort(), key)); }

  /** Used by the shared upload box (progress, result and errors are shown there). */
  readonly uploadRun: UploadRun = async (file, ctx) => {
    this.undoSlot.set(null);
    const result = await this.api.uploadSalesMonth(file, ctx.options);
    if (result.duplicate) return { type: 'duplicate', text: 'This file was already uploaded today, so nothing changed.' };
    const saved = (result.months ?? []).map((m) => `${m.label} for ${m.brandName} (${number(m.orderCount)} unique orders)`).join(', ');
    const skipped = result.skippedRows ? `${result.skippedRows} rows had no readable order date and were left out.` : undefined;
    this.ui.refreshLookups();
    await this.loadMonths(this.brand(), false);
    return { type: 'success', text: `Saved ${saved}.`, note: skipped };
  };

  async deleteMonth(month: SalesMonth) {
    const brand = this.brand();
    if (!brand || !window.confirm(`Delete ${month.label} for ${brand}? You can undo this right after.`)) return;
    try {
      const result = await this.api.deleteSalesMonth(brand, month.monthKey);
      this.undoSlot.set(result.removed);
      this.setStatus(`Deleted ${month.label} for ${brand}.`, 'success');
      this.ui.refreshLookups();
      await this.loadMonths(brand, true);
    } catch (error) {
      this.setStatus(this.message(error), 'error');
    }
  }

  async undoDelete() {
    const slot = this.undoSlot();
    if (!slot) return;
    try {
      await this.api.restoreSalesMonth(slot);
      this.undoSlot.set(null);
      this.setStatus('Restored.', 'success');
      this.ui.refreshLookups();
      await this.loadMonths(this.brand(), true);
    } catch (error) {
      this.setStatus(this.message(error), 'error');
    }
  }

  private async loadMonths(brand: string, keepSelection: boolean) {
    const id = ++this.requestId;
    this.loading.set(true);
    try {
      const { months } = await this.api.salesMonths(brand || undefined);
      if (id !== this.requestId) return;
      this.months.set(months);
      const available = months.map((m) => m.monthKey);
      const kept = keepSelection ? this.selected().filter((k) => available.includes(k)) : [];
      this.selected.set(kept.length ? kept : available.slice(-3));
      await this.loadComparison(id, brand);
    } catch (error) {
      if (id === this.requestId) this.setStatus(this.message(error), 'error');
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  private async refreshComparison() {
    const id = ++this.requestId;
    try {
      await this.loadComparison(id, this.brand());
    } catch (error) {
      if (id === this.requestId) this.setStatus(this.message(error), 'error');
    }
  }

  private async loadComparison(id: number, brand: string) {
    const months = this.selected();
    if (!months.length) {
      this.comparison.set(null);
      return;
    }
    const result = await this.api.salesMonthCompare(months, brand || undefined);
    if (id === this.requestId) this.comparison.set(result);
  }

  private toRow(key: string, name: string, sub: string, byMonth: Record<string, MonthMetrics>): CompareRow {
    const metric = this.metric();
    const cols = this.columns();
    const values: Record<string, number> = {};
    cols.forEach((m) => { values[m.monthKey] = byMonth[m.monthKey]?.[metric] ?? 0; });
    const first = cols.length ? values[cols[0].monthKey] : 0;
    const last = cols.length ? values[cols[cols.length - 1].monthKey] : 0;
    return { key, name, sub, values, change: this.percentChange(first, last), isNew: cols.length > 1 && first === 0 && last > 0 };
  }

  /** Short axis label: ₹2.5L, 1.2k, ₹40k. */
  private shortValue(v: number) {
    const metric = this.metric();
    const prefix = metric === 'revenue' || metric === 'avgOrderValue' ? '₹' : '';
    const trim = (x: number) => x.toFixed(1).replace(/\.0$/, '');
    if (v >= 1e7) return `${prefix}${trim(v / 1e7)}Cr`;
    if (v >= 1e5) return `${prefix}${trim(v / 1e5)}L`;
    if (v >= 1e3) return `${prefix}${trim(v / 1e3)}k`;
    return `${prefix}${Math.round(v)}`;
  }

  private percentChange(from: number, to: number): number | null {
    if (from === 0) return null;
    return Math.round(((to - from) / from) * 1000) / 10;
  }

  private lastMonthKey() {
    const cols = this.columns();
    return cols.length ? cols[cols.length - 1].monthKey : '';
  }

  private nextSort(current: { key: SortKey; asc: boolean }, key: SortKey) {
    const currentKey = current.key === 'last' ? this.lastMonthKey() : current.key;
    if (currentKey === key) return { key, asc: !current.asc };
    return { key, asc: key === 'name' };
  }

  private sortRows(rows: CompareRow[], sort: { key: SortKey; asc: boolean }) {
    const key = sort.key === 'last' ? this.lastMonthKey() : sort.key;
    const direction = sort.asc ? 1 : -1;
    const valueOf = (row: CompareRow) => {
      if (key === 'change') return row.isNew ? Number.POSITIVE_INFINITY : (row.change ?? Number.NEGATIVE_INFINITY);
      return row.values[key] ?? 0;
    };
    return [...rows].sort((a, b) => {
      if (key === 'name') return direction * a.name.localeCompare(b.name);
      const diff = valueOf(a) - valueOf(b);
      // Infinity - Infinity is NaN: treat equal sort values as a tie and fall back to the name.
      return (Number.isNaN(diff) || diff === 0) ? a.name.localeCompare(b.name) : direction * diff;
    });
  }

  private setStatus(value: string, type: 'success' | 'error' | '') { this.status.set(value); this.statusType.set(type); }
  private message(error: unknown) { return error instanceof Error ? error.message : 'The request failed.'; }
}