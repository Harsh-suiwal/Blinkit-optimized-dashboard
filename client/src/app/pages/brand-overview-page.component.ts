import { NgTemplateOutlet } from '@angular/common';
import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { money, number } from '../core/formatters';
import { BrandOverview, SalesMonth } from '../core/models';
import { UiStateService } from '../core/ui-state.service';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A card's second line: a change vs last month (up / down) or a plain note. */
interface KpiNote { text: string; tone: '' | 'up' | 'down'; }

/** Pro + Dark Revenue chart: how many months the bars show. */
type RevRange = '6M' | '12M' | 'All';

/** A month's change vs the calendar month before it. pct is null when it is not compared, and label says why. */
interface MonthChange { pct: number | null; label: string; }

/** One bar of the Pro + Dark Revenue chart. */
interface RevBar {
  key: string;
  h: number;            // height in % of the axis top
  sel: boolean;
  partial: boolean;
  short: boolean;       // too short to hold the pill and the value: the pill floats above it
  label: string;        // "+16.9%", "−3.9%", "Partial", "First month", "Not compared"
  tone: '' | 'up' | 'down';
  fit: string;          // the label's width in em, so a long label shrinks just enough to keep its padding
  val: string;          // "3.29L" (no rupee sign inside the bar)
  full: string;         // "₹3,29,400"
  tick: string;         // "Nov", "Jan 26"
  aria: string;
  tipMonth: string;
  tipOrders: string;
}

/**
 * One brand's dashboard for client meetings: headline numbers, monthly revenue, top cities,
 * top products and best sellers, for the brand picked in the sidebar. Shows no other brand.
 * Every headline card opens its detail page.
 */
@Component({
  selector: 'app-brand-overview-page',
  imports: [RouterLink, NgTemplateOutlet],
  template: `
    <header class="topbar">
      <div class="topbar-left"><div><h1>{{ brand() || 'Brand overview' }}</h1><span class="muted">{{ brand() ? 'Overview' : 'Choose a brand to begin' }}</span></div></div>
      @if (brand()) {
        <div class="topbar-right overview-context">
          @if (!ui.presenting()) {
            <nav class="platform-tabs" aria-label="Platform" hidden>
              <a routerLink="/platforms/all">All</a>
              <a class="active" aria-current="page">Blinkit</a>
              <a routerLink="/platforms/zepto">Zepto</a>
              <a routerLink="/platforms/flipkart-minutes">Flipkart Minutes</a>
            </nav>
          }
          @if (data()) {
            <label class="context-pill" for="overviewMonth" title="Period"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2v-12z"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h16"/></svg>
              <select id="overviewMonth" class="context-select" aria-label="Month shown" [value]="selectedMonth()" (change)="selectMonth($event)">
                <option value="" [selected]="selectedMonth() === ''">{{ latestOptionLabel() }}</option>
                @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ m.label }}{{ m.partial ? ' (partial)' : '' }}</option> }
              </select>
            </label>
          }
          @if (!ui.presenting()) {
            <button type="button" class="secondary-btn overview-action" (click)="ui.startPresenting()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4l18 0"/><path d="M4 4v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-10"/><path d="M12 16l0 4"/><path d="M9 20l6 0"/><path d="M8 12l3 -3l2 2l3 -3"/></svg>Present</button>
            <a class="secondary-btn overview-action" routerLink="/reports"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M11.5 21h-4.5a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v5m-5 6h7m-3 -3l3 3l-3 3"/></svg>Create report</a>
          }
        </div>
      }
    </header>
    <div class="upload-status" [class.error]="!!error()">{{ error() }}</div>

    @if (!brand()) {
      <section class="overview-empty">
        <h2>Choose a brand to open its dashboard</h2>
        <p class="muted">Each brand gets its own view of sales, stock and advertising. You can switch brands at any time from the sidebar.</p>
        @if (brands().length) {
          <div class="brand-picker">
            @for (name of brands(); track name) { <button type="button" class="brand-picker-item" (click)="ui.setBrand(name)">{{ name }}</button> }
          </div>
        } @else {
          <p class="muted">No brands yet. Upload a sales, inventory or campaign report first.</p>
        }
      </section>
    } @else if (loading() && !data()) {
      <p class="muted overview-loading">Loading {{ brand() }}…</p>
    } @else {
      @if (data(); as d) {
        @if (revamp()) {
          <!-- Pro + Dark: the Revenue chart and its month card lead the page; the other cards and panels follow -->
          <section class="rev-row" aria-label="Revenue">
            <div class="card rev-card" [class.is-loading]="loading()">
              <div class="rev-head">
                <h2 class="rev-title">Revenue</h2>
                @if (d.months.length) {
                  <div class="rev-seg" role="group" aria-label="Months shown">
                    @for (r of revRanges; track r) {
                      <button type="button" class="rev-seg-btn" [class.on]="revRange() === r" [attr.aria-pressed]="revRange() === r" (click)="revRange.set(r)">{{ r }}</button>
                    }
                  </div>
                }
              </div>
              @if (revShown().length) {
                <div class="rev-total">
                  <span class="rev-total-num">{{ fullMoney(revTotal().total) }}</span>
                  @if (revTotal().change !== null) {
                    <span class="rev-badge" [class.rev-up]="revTotal().change! > 0" [class.rev-down]="revTotal().change! < 0">{{ arrowPct(revTotal().change!) }}</span>
                  }
                  <span class="rev-total-vs">{{ revTotal().vsText }}</span>
                </div>
                <div class="rev-chart">
                  <div class="rev-axis" aria-hidden="true">
                    @for (t of revAxis().ticks; track t.pos) { <span [style.top.%]="t.pos">{{ t.label }}</span> }
                  </div>
                  <div class="rev-plot-wrap">
                    <div class="rev-plot" [style.gap.px]="revGap()">
                      @for (t of revAxis().ticks; track t.pos) {
                        @if (t.value > 0) { <span class="rev-grid" aria-hidden="true" [style.top.%]="t.pos"></span> }
                      }
                      @for (b of revBars(); track b.key) {
                        <button type="button" class="rev-col" (click)="pickMonth(b.key)" [attr.aria-label]="b.aria" [attr.aria-pressed]="b.sel">
                          <span class="rev-bar" [class.sel]="b.sel" [class.part]="b.partial" [class.short]="b.short" [style.height.%]="b.h">
                            <span class="rev-dash"></span>
                            <span class="rev-crown"><span class="rev-ct" [class.rev-up]="b.tone === 'up'" [class.rev-down]="b.tone === 'down'" [style.--rev-em]="b.fit"><span class="rev-tri" [class.rev-tri-down]="b.tone === 'down'" [class.rev-tri-none]="!b.tone"></span>{{ b.label }}</span></span>
                            <span class="rev-val">{{ b.val }}</span>
                          </span>
                          <span class="rev-tip" role="tooltip" [style.bottom]="'calc(' + b.h + '% + 12px)'">{{ b.tipMonth }}<br><b>{{ b.full }}</b><br>{{ b.tipOrders }}</span>
                        </button>
                      }
                    </div>
                    <div class="rev-labels" [style.gap.px]="revGap()" aria-hidden="true">
                      @for (b of revBars(); track b.key) { <span>{{ b.tick }}</span> }
                    </div>
                  </div>
                </div>
              } @else {
                <div class="rev-total"><span class="rev-total-num">{{ d.sales ? fullMoney(d.sales.totalRevenue) : '-' }}</span></div>
                <p class="muted">Upload one sales report per month on the Monthly Comparison page to see the trend.</p>
              }
            </div>

            @if (d.months.length) {
              <div class="card rev-months" [class.is-loading]="loading()">
                @if (dayView()) {
                <div class="rev-year">
                  <button type="button" class="rev-year-btn" aria-label="Previous month" [disabled]="!dayNav().prev" (click)="stepDayMonth(dayNav().prev)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6l6 6"/></svg></button>
                  <button type="button" class="rev-day-title" (click)="closeDays()" title="Back to the months">{{ dayTitle() }}</button>
                  <button type="button" class="rev-year-btn" aria-label="Next month" [disabled]="!dayNav().next" (click)="stepDayMonth(dayNav().next)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6l-6 6"/></svg></button>
                </div>
                <div class="rev-week" aria-hidden="true">
                  @for (w of weekDays; track $index) { <span>{{ w }}</span> }
                </div>
                <div class="rev-grid-days">
                  @for (c of dayCells(); track c.key) {
                    @if (c.n) {
                      <button type="button" class="rev-mc rev-day" [class.off]="!c.covered" [class.sel]="c.sel" [disabled]="!c.covered" [attr.aria-pressed]="c.sel" [attr.aria-label]="c.tip" [title]="c.tip" (click)="pickedDay.set(c.key)">{{ c.n }}</button>
                    } @else {
                      <span class="rev-day-pad" aria-hidden="true"></span>
                    }
                  }
                </div>
                @if (dayMissing()) { <p class="rev-day-note">Upload this month's sales report again to see each day.</p> }
                @if (dayCurrent(); as dc) {
                  <div class="rev-mini rev-mini-day">
                    <span class="rev-mini-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5v18.5h18.5" stroke-width="2.4"/><rect x="6.2" y="13" width="3.4" height="6" rx="0.9" fill="currentColor" stroke="none"/><rect x="11.2" y="9" width="3.4" height="10" rx="0.9" fill="currentColor" stroke="none"/><rect x="16.2" y="5" width="3.4" height="14" rx="0.9" fill="currentColor" stroke="none"/></svg></span>
                    <span class="rev-mini-value">
                      <b [title]="dc.label">{{ fullMoney(dc.revenue) }}</b>
                      <span class="rev-mini-change" [class.rev-up]="dc.pct !== null && dc.pct > 0" [class.rev-down]="dc.pct !== null && dc.pct < 0">{{ dc.pct === null ? dc.note : arrowPct(dc.pct) }}</span>
                    </span>
                    <span class="rev-spark" [class.rev-up]="dc.pct !== null && dc.pct > 0" [class.rev-down]="dc.pct !== null && dc.pct < 0" aria-hidden="true">
                      <svg viewBox="0 0 100 32" preserveAspectRatio="none"><path [attr.d]="dc.path"/></svg>
                      <i [style.left.%]="dc.dotX" [style.top.%]="dc.dotY"></i>
                    </span>
                  </div>
                }
                } @else {
                <div class="rev-year">
                  <button type="button" class="rev-year-btn" aria-label="Previous year" [disabled]="!canPrevYear()" (click)="stepYear(-1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6l6 6"/></svg></button>
                  <h2>{{ calYear() }}</h2>
                  <button type="button" class="rev-year-btn" aria-label="Next year" [disabled]="!canNextYear()" (click)="stepYear(1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6l-6 6"/></svg></button>
                </div>
                <div class="rev-grid-months">
                  @for (c of calCells(); track c.label) {
                    <button type="button" class="rev-mc" [class.off]="!c.key" [class.part]="c.partial" [class.sel]="c.sel" [disabled]="!c.key" [attr.aria-pressed]="c.sel" [attr.aria-label]="c.aria" (click)="c.key && openDays(c.key)">{{ c.label }}</button>
                  }
                </div>
                @if (revCurrent(); as cur) {
                  <div class="rev-mini">
                    <span class="rev-mini-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5v18.5h18.5" stroke-width="2.4"/><rect x="6.2" y="13" width="3.4" height="6" rx="0.9" fill="currentColor" stroke="none"/><rect x="11.2" y="9" width="3.4" height="10" rx="0.9" fill="currentColor" stroke="none"/><rect x="16.2" y="5" width="3.4" height="14" rx="0.9" fill="currentColor" stroke="none"/></svg></span>
                    <span class="rev-mini-value">
                      <b [title]="cur.month.label">{{ fullMoney(cur.month.revenue) }}</b>
                      <span class="rev-mini-change" [class.rev-up]="cur.change.pct !== null && cur.change.pct > 0" [class.rev-down]="cur.change.pct !== null && cur.change.pct < 0">{{ cur.change.pct === null ? cur.change.label : arrowPct(cur.change.pct) }}</span>
                    </span>
                  </div>
                }
                }
              </div>
            }
          </section>

          <section class="kpi-row kpi-row-3" aria-label="Headline numbers" [class.is-loading]="loading()">
            <ng-container [ngTemplateOutlet]="unitsCard" [ngTemplateOutletContext]="{ $implicit: d }" />
            <ng-container [ngTemplateOutlet]="stockCard" [ngTemplateOutletContext]="{ $implicit: d }" />
            <ng-container [ngTemplateOutlet]="roasCard" [ngTemplateOutletContext]="{ $implicit: d }" />
          </section>

          <section class="overview-panels overview-panels-3">
            <ng-container [ngTemplateOutlet]="citiesPanel" [ngTemplateOutletContext]="{ $implicit: d }" />
            <ng-container [ngTemplateOutlet]="productsPanel" [ngTemplateOutletContext]="{ $implicit: d }" />
            <ng-container [ngTemplateOutlet]="sellersPanel" [ngTemplateOutletContext]="{ $implicit: d }" />
          </section>
        } @else {
        <section class="kpi-row" aria-label="Headline numbers" [class.is-loading]="loading()">
          <a class="card overview-card-link" routerLink="/sales-performance" title="Open sales">
            <div class="card-label">Revenue</div>
            <div class="card-value">{{ d.sales ? money(d.sales.totalRevenue, 0) : '-' }}</div>
            <span class="kpi-note" [class.up]="revenueNote().tone === 'up'" [class.down]="revenueNote().tone === 'down'">{{ revenueNote().text }}</span>
          </a>
          <ng-container [ngTemplateOutlet]="unitsCard" [ngTemplateOutletContext]="{ $implicit: d }" />
          <ng-container [ngTemplateOutlet]="stockCard" [ngTemplateOutletContext]="{ $implicit: d }" />
          <ng-container [ngTemplateOutlet]="roasCard" [ngTemplateOutletContext]="{ $implicit: d }" />
        </section>

        <section class="overview-panels">
          <div class="overview-list" [class.is-loading]="loading()">
            <div class="panel-head"><h3>Revenue by month</h3><a class="overview-link" routerLink="/monthly-comparison">Compare months</a></div>
            @if (trendMonths().length) {
              <div class="month-bars" role="img" [attr.aria-label]="trendLabel()">
                @for (m of trendMonths(); track m.monthKey; let last = $last) {
                  <div class="month-bar" [class.partial]="m.partial">
                    <span class="month-bar-value">{{ compactMoney(m.revenue) }}</span>
                    <span class="month-bar-track"><span class="month-bar-fill" [style.height.%]="barWidth(m.revenue, trendMax())" [style.opacity]="barOpacity(m.monthKey, last)"></span></span>
                    <span class="month-bar-label">{{ shortMonth(m.monthKey) }}{{ m.partial ? '*' : '' }}</span>
                  </div>
                }
              </div>
              @if (hasPartial()) { <p class="muted overview-footnote">* Partial month: the uploaded orders don't cover every day of that month.</p> }
            } @else {
              <p class="muted">Upload one sales report per month on the Monthly Comparison page to see the trend.</p>
            }
          </div>
          <ng-container [ngTemplateOutlet]="citiesPanel" [ngTemplateOutletContext]="{ $implicit: d }" />
        </section>

        <section class="overview-panels">
          <ng-container [ngTemplateOutlet]="productsPanel" [ngTemplateOutletContext]="{ $implicit: d }" />
          <ng-container [ngTemplateOutlet]="sellersPanel" [ngTemplateOutletContext]="{ $implicit: d }" />
        </section>
        }

        @if (d.campaign; as c) {
          @if (c.bestCampaign; as best) {
            <p class="overview-note-row">Best campaign in {{ c.periodLabel }}: <strong>{{ best.name }}</strong>, returning {{ best.roas }}x its spend.</p>
          }
        }
        <div class="overview-end" aria-hidden="true"></div>
      }
    }

    <!-- Cards and panels shared by both layouts (Pro + Dark, and every other look) -->
    <ng-template #unitsCard let-d>
      <a class="card overview-card-link" routerLink="/sales-performance" title="Open sales">
        <div class="card-label">Units sold</div>
        <div class="card-value">{{ d.sales ? number(d.sales.totalUnits) : '-' }}</div>
        <span class="kpi-note" [class.up]="unitsNote().tone === 'up'" [class.down]="unitsNote().tone === 'down'">{{ unitsNote().text }}</span>
      </a>
    </ng-template>
    <ng-template #stockCard let-d>
      <a class="card overview-card-link" routerLink="/inventory" title="Open stock">
        <div class="card-label">Units in stock <span class="stock-tag">Current stock</span></div>
        <div class="card-value">{{ d.inventory ? number(d.inventory.totalStock) : '-' }}</div>
        @if (d.inventory; as inv) {
          <span class="kpi-note" [class.down]="inv.outOfStock > 0" [class.up]="inv.outOfStock === 0">{{ inv.outOfStock > 0 ? number(inv.outOfStock) + ' out of stock' : 'Nothing out of stock' }}</span>
        } @else {
          <span class="kpi-note">No stock report yet</span>
        }
      </a>
    </ng-template>
    <ng-template #roasCard let-d>
      <a class="card overview-card-link" routerLink="/campaign-analysis" title="Open advertising">
        <div class="card-label">Return on ad spend</div>
        <div class="card-value">{{ d.campaign ? (d.campaign.roas === null ? 'n/a' : d.campaign.roas + 'x') : '-' }}</div>
        @if (d.campaign; as c) {
          <span class="kpi-note">{{ money(c.adSpend, 0) }} spent in {{ c.periodLabel }}</span>
        } @else {
          <span class="kpi-note">{{ loadedMonth() ? 'No ads data for ' + monthLabel(loadedMonth()) : 'No campaign report yet' }}</span>
        }
      </a>
    </ng-template>
    <ng-template #citiesPanel let-d>
      <div class="overview-list" [class.is-loading]="loading()">
        <div class="panel-head"><h3>Top cities</h3><a class="overview-link" routerLink="/sales-performance">View all</a></div>
        @if (d.sales; as s) {
          <ol class="rank-list">
            @for (c of s.topCities; track c.city) {
              <li>
                <span class="rank-name">{{ c.city }}</span><span class="rank-value">{{ compactMoney(c.revenue) }}</span>
                <span class="rank-bar" aria-hidden="true"><span [style.width.%]="barWidth(c.revenue, s.topCities[0].revenue)"></span></span>
              </li>
            }
          </ol>
        } @else {
          <p class="muted">{{ loadedMonth() ? 'No sales for ' + monthLabel(loadedMonth()) : 'No sales report has been uploaded for ' + d.brand + ' yet.' }}</p>
        }
      </div>
    </ng-template>
    <ng-template #productsPanel let-d>
      <div class="overview-list" [class.is-loading]="loading()">
        <div class="panel-head"><h3>Top products</h3><a class="overview-link" routerLink="/sales-performance">View all</a></div>
        @if (d.sales; as s) {
          <ol class="rank-list">
            @for (p of s.topProducts; track p.productName) {
              <li>
                <span class="rank-name">{{ p.productName }}</span><span class="rank-value">{{ compactMoney(p.revenue) }}</span>
                <span class="rank-bar" aria-hidden="true"><span [style.width.%]="barWidth(p.revenue, s.topProducts[0].revenue)"></span></span>
                <span class="rank-share">{{ p.sharePct }}% of revenue, {{ number(p.units) }} units</span>
              </li>
            }
          </ol>
        } @else {
          <p class="muted">{{ loadedMonth() ? 'No sales for ' + monthLabel(loadedMonth()) : 'No sales report has been uploaded for ' + d.brand + ' yet.' }}</p>
        }
      </div>
    </ng-template>
    <ng-template #sellersPanel let-d>
      <div class="overview-list">
        <div class="panel-head"><h3>Best sellers in stock <span class="stock-tag">Current stock</span></h3><a class="overview-link" routerLink="/inventory">View all</a></div>
        @if (d.inventory; as inv) {
          <ol class="rank-list">
            @for (p of inv.topSellers; track p.productName) {
              <li>
                <span class="rank-name">{{ p.productName }}</span><span class="rank-value">{{ number(p.unitsSold30) }} sold</span>
                <span class="rank-bar" aria-hidden="true"><span [style.width.%]="barWidth(p.unitsSold30, inv.topSellers[0].unitsSold30)"></span></span>
                <span class="rank-share">{{ number(p.stock) }} in stock, sold in the last 30 days</span>
              </li>
            }
          </ol>
          <p class="muted">{{ inv.lowStock }} running low{{ inv.date ? ', stock as of ' + dateText(inv.date) : '' }}</p>
        } @else {
          <p class="muted">No stock report has been uploaded for {{ d.brand }} yet.</p>
        }
      </div>
    </ng-template>
  `,
})
export class BrandOverviewPageComponent implements OnInit {
  private readonly api = inject(ApiService);
  readonly ui = inject(UiStateService);
  readonly brand = computed(() => this.ui.focusedBrand());
  readonly brands = signal<string[]>([]);
  readonly data = signal<BrandOverview | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  /** The last 6 months; when a chosen month is older than that, the 6 months ending at it. */
  readonly trendMonths = computed<SalesMonth[]>(() => {
    const months = this.data()?.months ?? [];
    const month = this.loadedMonth();
    const index = month ? months.findIndex((m) => m.monthKey === month) : -1;
    const end = index >= 0 && index < months.length - 6 ? index + 1 : months.length;
    return months.slice(Math.max(0, end - 6), end);
  });
  readonly trendMax = computed(() => Math.max(0, ...this.trendMonths().map((m) => m.revenue)));
  readonly hasPartial = computed(() => this.trendMonths().some((m) => m.partial));
  readonly trendLabel = computed(() =>
    this.trendMonths().map((m) => `${m.label}: ${money(m.revenue, 0)}`).join('; '));
  /** The month whose figures are on screen ('' = the latest upload). Set only once that month's data has arrived. */
  readonly loadedMonth = signal('');
  /** What the dropdown shows ('' = Latest upload). It differs from loadedMonth only while a month is loading. */
  readonly selectedMonth = signal('');
  /** Period of the latest upload, kept while a month is shown: "1-20 Oct 2026". */
  readonly latestPeriod = signal('');
  readonly latestOptionLabel = computed(() => (this.latestPeriod() ? `Latest upload (${this.latestPeriod()})` : 'Latest upload'));
  /** Months for the dropdown, newest first. */
  readonly monthOptions = computed<SalesMonth[]>(() => [...(this.data()?.months ?? [])].reverse());
  readonly revenueNote = computed(() => this.kpiNote('revenue'));
  readonly unitsNote = computed(() => this.kpiNote('units'));
  readonly money = money;
  readonly number = number;
  private requestId = 0;

  // ---- Pro + Dark Revenue chart and month card (only drawn when revamp() is true) ----

  /** The Pro look in the dark theme gets the new Revenue chart; every other look keeps the cards and "Revenue by month". */
  readonly revamp = computed(() => this.ui.look() === 'pro' && this.ui.theme() === 'dark');
  readonly revRanges: RevRange[] = ['6M', '12M', 'All'];
  readonly revRange = signal<RevRange>('12M');
  /** The year shown on the month card when the arrows moved it away from the selected month's year (null = follow the selection). */
  readonly viewYear = signal<number | null>(null);

  /** The highlighted month: the one picked in the dropdown, a bar or the month card, else the newest month on record. */
  readonly selectedKey = computed(() => {
    const months = this.data()?.months ?? [];
    return this.selectedMonth() || months[months.length - 1]?.monthKey || '';
  });

  /** The months the bars show: the newest 6, 12 or all; when the selected month is older, the window ends at it. */
  readonly revShown = computed<SalesMonth[]>(() => {
    const months = this.data()?.months ?? [];
    const n = this.rangeSize(months.length);
    const index = months.findIndex((m) => m.monthKey === this.selectedMonth());
    const end = index >= 0 && index < months.length - n ? index + 1 : months.length;
    return months.slice(Math.max(0, end - n), end);
  });

  /** A rounded axis top and 4-6 ticks ("₹4L", "₹3L", ... "0"), top first. */
  readonly revAxis = computed(() => {
    const max = Math.max(0, ...this.revShown().map((m) => m.revenue));
    if (max <= 0) return { top: 0, ticks: [] as { label: string; pos: number; value: number }[] };
    const rough = (max * 1.08) / 4;
    const power = 10 ** Math.floor(Math.log10(rough));
    const step = [1, 2, 2.5, 5, 10].map((f) => f * power).find((v) => v >= rough) ?? 10 * power;
    const count = Math.ceil((max * 1.08) / step);
    const top = count * step;
    const ticks = [];
    for (let i = count; i >= 0; i--) {
      const value = i * step;
      ticks.push({ label: value === 0 ? '0' : this.axisMoney(value), pos: Math.round(((top - value) / top) * 10000) / 100, value });
    }
    return { top, ticks };
  });

  readonly revGap = computed(() => {
    const n = this.revShown().length;
    return n > 12 ? 6 : n > 6 ? 8 : 16;
  });

  readonly revBars = computed<RevBar[]>(() => {
    const shown = this.revShown();
    const top = this.revAxis().top;
    const selected = this.selectedKey();
    return shown.map((m, j) => {
      const h = top > 0 ? Math.max(3, (m.revenue / top) * 100) : 3;
      const change = this.monthChange(m);
      const tone: RevBar['tone'] = change.pct === null || change.pct === 0 ? '' : change.pct > 0 ? 'up' : 'down';
      const label = change.pct === null ? change.label : `${change.pct > 0 ? '+' : change.pct < 0 ? '−' : ''}${Math.abs(change.pct)}%`;
      const [year, month] = m.monthKey.split('-').map(Number);
      const period = m.partial ? this.periodText(m.from, m.to) : '';
      return {
        key: m.monthKey,
        h: Math.round(h * 10) / 10,
        sel: m.monthKey === selected,
        partial: m.partial,
        short: h < 30,
        label,
        tone,
        fit: this.labelEm(label, tone !== ''),
        val: this.compactMoney(m.revenue).replace('₹', ''),
        full: this.fullMoney(m.revenue),
        tick: SHORT_MONTHS[month - 1] + (j === 0 || month === 1 ? ` ${String(year).slice(-2)}` : ''),
        aria: `${m.label}: ${this.fullMoney(m.revenue)}${m.partial ? ', partial month' : ''}`,
        tipMonth: m.label + (period ? ` (${period})` : ''),
        tipOrders: `${number(m.orderCount)} unique orders`,
      };
    });
  });

  /** Headline: the total of the months on the chart; compared with the same number of months just before, when all are on record. */
  readonly revTotal = computed(() => {
    const months = this.data()?.months ?? [];
    const shown = this.revShown();
    const total = shown.reduce((sum, m) => sum + m.revenue, 0);
    const n = shown.length;
    let previous = 0;
    if (this.revRange() !== 'All' && n === this.rangeSize(months.length)) {
      const start = months.indexOf(shown[0]);
      const before = start >= n ? months.slice(start - n, start) : [];
      if (before.length === n && this.consecutive([...before, ...shown])) previous = before.reduce((sum, m) => sum + m.revenue, 0);
    }
    const change = previous > 0 ? Math.round(((total - previous) / previous) * 1000) / 10 : null;
    const first = shown[0];
    const last = shown[n - 1];
    const span = !first ? '' : first === last ? this.shortMonthYear(first.monthKey) : `${this.shortMonthYear(first.monthKey)} to ${this.shortMonthYear(last.monthKey)}`;
    return { total, change, vsText: previous > 0 ? `vs ${this.fullMoney(previous)} in the ${n} months before` : span };
  });

  /** The selected month for the month card's number. */
  readonly revCurrent = computed(() => {
    const month = this.data()?.months.find((m) => m.monthKey === this.selectedKey());
    return month ? { month, change: this.monthChange(month) } : null;
  });

  readonly calYears = computed(() => [...new Set((this.data()?.months ?? []).map((m) => Number(m.monthKey.slice(0, 4))))]);
  readonly calYear = computed(() => this.viewYear() ?? (Number(this.selectedKey().slice(0, 4)) || new Date().getFullYear()));
  readonly canPrevYear = computed(() => this.calYears().some((y) => y < this.calYear()));
  readonly canNextYear = computed(() => this.calYears().some((y) => y > this.calYear()));

  /** Jan to Dec of the shown year; a month with no upload is greyed out and can't be picked. */
  readonly calCells = computed(() => {
    const year = this.calYear();
    const months = this.data()?.months ?? [];
    const selected = this.selectedKey();
    return SHORT_MONTHS.map((label, i) => {
      const key = `${year}-${String(i + 1).padStart(2, '0')}`;
      const m = months.find((x) => x.monthKey === key);
      return {
        label,
        key: m ? key : '',
        partial: !!m?.partial,
        sel: !!m && key === selected,
        aria: `${LONG_MONTHS[i]} ${year}${!m ? ', no upload' : m.partial ? ', partial month' : ''}`,
      };
    });
  });

  // ---- Day calendar: a month on the month card opens its days (daily totals come with the month's overview) ----

  readonly weekDays = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  /** True while the month card shows one month's days instead of the 12 months. */
  readonly dayView = signal(false);
  /** The day clicked in the calendar (YYYY-MM-DD); '' = the last day with orders. */
  readonly pickedDay = signal('');

  /** The loaded month's sales when they belong to the month shown in the calendar. */
  readonly daySales = computed(() => {
    const s = this.data()?.sales;
    return s && s.monthKey && s.monthKey === this.selectedKey() ? s : null;
  });

  /** The month was uploaded before daily totals were saved. */
  readonly dayMissing = computed(() => {
    const s = this.daySales();
    return !!s && !s.days;
  });

  readonly dayTitle = computed(() => {
    const key = this.selectedKey();
    return key ? `${LONG_MONTHS[Number(key.slice(5, 7)) - 1]} ${key.slice(0, 4)}` : '';
  });

  /** The months on record before and after the shown one (the arrows skip months with no upload). */
  readonly dayNav = computed(() => {
    const keys = (this.data()?.months ?? []).map((m) => m.monthKey).sort();
    const i = keys.indexOf(this.selectedKey());
    return { prev: i > 0 ? keys[i - 1] : '', next: i >= 0 && i < keys.length - 1 ? keys[i + 1] : '' };
  });

  readonly selectedDay = computed(() => {
    const s = this.daySales();
    if (!s?.days || !s.from || !s.to) return '';
    const picked = this.pickedDay();
    return picked && picked >= s.from && picked <= s.to ? picked : s.to;
  });

  /** Monday-first weeks of the shown month; empty slots before the 1st and after the last day are blank (striped). */
  readonly dayCells = computed(() => {
    const key = this.selectedKey();
    if (!key) return [];
    const y = Number(key.slice(0, 4));
    const m = Number(key.slice(5, 7));
    const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;
    const count = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const s = this.daySales();
    const byDay = new Map((s?.days ?? []).map((d) => [d.day, d]));
    const selected = this.selectedDay();
    const cells: { key: string; n: number; covered: boolean; sel: boolean; tip: string }[] = [];
    for (let i = 0; i < lead; i++) cells.push({ key: `pad-a${i}`, n: 0, covered: false, sel: false, tip: '' });
    for (let n = 1; n <= count; n++) {
      const date = `${key}-${String(n).padStart(2, '0')}`;
      const covered = !!s?.days && !!s.from && !!s.to && date >= s.from && date <= s.to;
      const d = byDay.get(date);
      const name = `${n} ${SHORT_MONTHS[m - 1]} ${y}`;
      const tip = covered
        ? `${name}: ${this.fullMoney(d?.revenue ?? 0)}, ${(d?.orderCount ?? 0).toLocaleString('en-IN')} orders`
        : `${name}: no data`;
      cells.push({ key: date, n, covered, sel: covered && date === selected, tip });
    }
    while (cells.length % 7) cells.push({ key: `pad-b${cells.length}`, n: 0, covered: false, sel: false, tip: '' });
    return cells;
  });

  /** The selected day for the bottom card: its revenue, change vs the day before, and the month's daily line. */
  readonly dayCurrent = computed(() => {
    const s = this.daySales();
    const day = this.selectedDay();
    if (!s?.days || !s.from || !s.to || !day) return null;
    const byDay = new Map(s.days.map((d) => [d.day, d.revenue]));
    const covered: string[] = [];
    for (let n = Number(s.from.slice(8, 10)); n <= Number(s.to.slice(8, 10)); n++) covered.push(`${s.monthKey}-${String(n).padStart(2, '0')}`);
    const values = covered.map((k) => byDay.get(k) ?? 0);
    const index = covered.indexOf(day);
    const revenue = values[index] ?? 0;
    const before = index > 0 ? values[index - 1] : null;
    const pct = before !== null && before > 0 ? Math.round(((revenue - before) / before) * 1000) / 10 : null;
    const note = index <= 0 ? 'First day' : 'Not compared';
    const max = Math.max(...values, 1);
    const x = (i: number) => (values.length > 1 ? (i / (values.length - 1)) * 100 : 50);
    const yOf = (v: number) => 29 - (v / max) * 26;
    const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)} ${yOf(v).toFixed(2)}`).join(' ');
    const n = Number(day.slice(8, 10));
    return {
      revenue,
      pct,
      note,
      label: `${n} ${LONG_MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`,
      path,
      dotX: x(Math.max(index, 0)),
      dotY: (yOf(revenue) / 32) * 100,
    };
  });

  /** A month on the card: picks it like the dropdown and shows its days. */
  openDays(monthKey: string) {
    this.viewYear.set(null);
    this.pickedDay.set('');
    this.dayView.set(true);
    if (monthKey === this.selectedMonth()) return;
    this.selectedMonth.set(monthKey); // the days need the month itself, not "Latest upload"
    void this.load(this.brand(), monthKey);
  }

  stepDayMonth(monthKey: string) {
    if (!monthKey) return;
    this.pickedDay.set('');
    this.selectedMonth.set(monthKey);
    void this.load(this.brand(), monthKey);
  }

  closeDays() {
    this.dayView.set(false);
    this.viewYear.set(null);
  }

  /** A bar or a month on the card: the same as choosing that month in the dropdown, so every card follows it. */
  pickMonth(monthKey: string) {
    this.viewYear.set(null);
    if (!monthKey || monthKey === this.selectedMonth()) return;
    if (monthKey === this.selectedKey() && !this.dayView()) return;
    this.pickedDay.set('');
    this.selectedMonth.set(monthKey);
    void this.load(this.brand(), monthKey);
  }

  stepYear(delta: -1 | 1) {
    const years = this.calYears();
    const current = this.calYear();
    const next = delta < 0 ? [...years].reverse().find((y) => y < current) : years.find((y) => y > current);
    if (next !== undefined) this.viewYear.set(next);
  }

  /** "▲ 16.9%" / "▼ 3.9%" / "0%". */
  arrowPct(pct: number) {
    return `${pct > 0 ? '▲ ' : pct < 0 ? '▼ ' : ''}${Math.abs(pct)}%`;
  }

  /** "₹3,29,400": the exact amount with Indian commas. */
  fullMoney(value: number) {
    return `₹${Math.round(value).toLocaleString('en-IN')}`;
  }

  private rangeSize(available: number) {
    const range = this.revRange();
    return range === '6M' ? 6 : range === '12M' ? 12 : available;
  }

  /**
   * Change vs the calendar month before. Never compares a partial month (either side), and says so instead
   * of guessing when the month before is not on record.
   */
  private monthChange(m: SalesMonth): MonthChange {
    if (m.partial) return { pct: null, label: 'Partial' };
    const months = this.data()?.months ?? [];
    if (months[0]?.monthKey === m.monthKey) return { pct: null, label: 'First month' };
    const previous = months.find((x) => x.monthKey === this.previousMonthKey(m.monthKey));
    if (!previous || previous.partial || previous.revenue <= 0) return { pct: null, label: 'Not compared' };
    return { pct: Math.round(((m.revenue - previous.revenue) / previous.revenue) * 1000) / 10, label: '' };
  }

  private consecutive(months: SalesMonth[]) {
    const index = (key: string) => Number(key.slice(0, 4)) * 12 + Number(key.slice(5, 7));
    return months.every((m, i) => i === 0 || index(m.monthKey) - index(months[i - 1].monthKey) === 1);
  }

  /** Axis labels: "₹4L", "₹2.5L", "₹50k", "₹1.2Cr". */
  private axisMoney(value: number) {
    const trim = (n: number) => String(Math.round(n * 100) / 100);
    if (value >= 10000000) return `₹${trim(value / 10000000)}Cr`;
    if (value >= 100000) return `₹${trim(value / 100000)}L`;
    if (value >= 1000) return `₹${trim(value / 1000)}k`;
    return `₹${trim(value)}`;
  }

  private shortMonthYear(monthKey: string) {
    const [year, month] = monthKey.split('-').map(Number);
    return `${SHORT_MONTHS[month - 1]} ${year}`;
  }

  /** A rough width of the pill's text in em (the triangle included), so CSS can shrink a long label just enough to fit. */
  private labelEm(text: string, hasTriangle: boolean) {
    let width = hasTriangle ? 1.02 : 0;
    for (const ch of text) {
      if ('0123456789'.includes(ch)) width += 0.6;
      else if (ch === '%') width += 0.9;
      else if ('.,'.includes(ch)) width += 0.28;
      else if ('+-−'.includes(ch)) width += 0.62;
      else if (ch === ' ') width += 0.27;
      else if ('iltrfj'.includes(ch)) width += 0.36;
      else if ('mw'.includes(ch)) width += 0.88;
      else if (ch >= 'A' && ch <= 'Z') width += 0.68;
      else width += 0.58;
    }
    return width.toFixed(2);
  }

  constructor() {
    effect(() => {
      const brand = this.ui.focusedBrand();
      untracked(() => {
        this.selectedMonth.set(''); // a new brand starts on its latest upload
        this.viewYear.set(null);
        this.dayView.set(false);
        this.pickedDay.set('');
        void this.load(brand, '');
      });
    });
  }

  async ngOnInit() {
    try {
      this.brands.set((await this.api.brandNames()).brands);
    } catch {
      // An empty list is expected before the first upload.
    }
  }

  private async load(brand: string, month: string) {
    const id = ++this.requestId;
    this.error.set('');
    if (!brand) {
      this.data.set(null);
      this.loading.set(false);
      return;
    }
    // Never show the previous brand's figures under the new brand's name.
    if (this.data()?.brand !== brand) {
      this.data.set(null);
      this.loadedMonth.set('');
      this.latestPeriod.set('');
    }
    this.loading.set(true);
    try {
      const result = await this.api.brandOverview(brand, month);
      if (id === this.requestId) {
        this.data.set(result);
        this.loadedMonth.set(month);
        if (!month) this.latestPeriod.set(this.latestPeriodOf(result));
      }
    } catch (error) {
      if (id === this.requestId) {
        this.error.set(error instanceof Error ? error.message : 'The request failed.');
        this.selectedMonth.set(this.loadedMonth()); // the dropdown goes back to what is still on screen
      }
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  /**
   * "+12% vs Sep" when the latest sales upload is the latest full month on record and the month
   * before it exists; otherwise the period the numbers cover. Never compares a partial month.
   */
  private kpiNote(metric: 'revenue' | 'units'): KpiNote {
    const month = this.loadedMonth();
    if (month) return this.monthNote(metric, month);
    const d = this.data();
    if (!d?.sales) return { text: 'No sales report yet', tone: '' };
    const period = d.sales.from && d.sales.to ? this.periodText(d.sales.from, d.sales.to) : '';
    const months = d.months;
    if (months.length >= 2 && d.sales.to) {
      const last = months[months.length - 1];
      const prev = months[months.length - 2];
      const sameMonth = d.sales.to.slice(0, 7) === last.monthKey;
      if (sameMonth && !last.partial && prev[metric] > 0) {
        const change = Math.round(((last[metric] - prev[metric]) / prev[metric]) * 1000) / 10;
        const prevName = SHORT_MONTHS[Number(prev.monthKey.slice(5, 7)) - 1];
        return { text: `${change > 0 ? '+' : ''}${change}% vs ${prevName}`, tone: change > 0 ? 'up' : change < 0 ? 'down' : '' };
      }
    }
    return { text: period ? `Sales from ${period}` : 'Latest sales report', tone: '' };
  }

  selectMonth(event: Event) {
    const month = (event.target as HTMLSelectElement).value;
    this.viewYear.set(null);
    this.pickedDay.set('');
    if (!month) this.dayView.set(false); // "Latest upload" has no days: back to the 12 months
    this.selectedMonth.set(month);
    void this.load(this.brand(), month);
  }

  /** Period of the latest upload, else the latest month on record. */
  private latestPeriodOf(d: BrandOverview) {
    if (d.sales?.from && d.sales.to) return this.periodText(d.sales.from, d.sales.to);
    return d.months.length ? d.months[d.months.length - 1].label : '';
  }

  monthLabel(monthKey: string) {
    return this.data()?.months.find((m) => m.monthKey === monthKey)?.label ?? monthKey;
  }

  private previousMonthKey(monthKey: string) {
    const [year, month] = monthKey.split('-').map(Number);
    return month === 1 ? `${year - 1}-12` : `${year}-${String(month - 1).padStart(2, '0')}`;
  }

  /**
   * A selected month's second line: "+12% vs Sep" against the calendar month before it when that month
   * is on record, "Partial month" when either month is partial (never compared), else the dates covered.
   */
  private monthNote(metric: 'revenue' | 'units', month: string): KpiNote {
    const d = this.data();
    if (!d?.sales) return { text: `No sales for ${this.monthLabel(month)}`, tone: '' };
    const current = d.months.find((m) => m.monthKey === month);
    const previous = d.months.find((m) => m.monthKey === this.previousMonthKey(month));
    if (current?.partial || previous?.partial) return { text: 'Partial month', tone: '' };
    if (current && previous && previous[metric] > 0) {
      const change = Math.round(((current[metric] - previous[metric]) / previous[metric]) * 1000) / 10;
      const prevName = SHORT_MONTHS[Number(previous.monthKey.slice(5, 7)) - 1];
      return { text: `${change > 0 ? '+' : ''}${change}% vs ${prevName}`, tone: change > 0 ? 'up' : change < 0 ? 'down' : '' };
    }
    const period = this.periodText(d.sales.from, d.sales.to);
    return { text: period ? `Sales from ${period}` : this.monthLabel(month), tone: '' };
  }

  /** Latest upload: the newest bar stands out, as before. A chosen month: that month's bar stands out. */
  barOpacity(monthKey: string, last: boolean) {
    const month = this.loadedMonth();
    return (month ? monthKey === month : last) ? 1 : 0.45;
  }

  barWidth(value: number, max: number) {
    return max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  }

  /** ₹3.29L / ₹68.8k / ₹950, the way Indian sales teams read figures. */
  compactMoney(value: number) {
    const abs = Math.abs(value);
    if (abs >= 10000000) return `₹${(value / 10000000).toFixed(2)}Cr`;
    if (abs >= 100000) return `₹${(value / 100000).toFixed(2)}L`;
    if (abs >= 1000) return `₹${(value / 1000).toFixed(1)}k`;
    return money(value, 0);
  }

  shortMonth(monthKey: string) {
    const [year, month] = monthKey.split('-').map(Number);
    return `${SHORT_MONTHS[month - 1]} ${String(year).slice(-2)}`;
  }

  /** "1-20 Oct 2026", "28 Sep - 20 Oct 2026" or "28 Dec 2025 - 3 Jan 2026". */
  periodText(from: string | null, to: string | null) {
    if (!from || !to) return '';
    const [fy, fm, fd] = from.split('-').map(Number);
    const [ty, tm, td] = to.split('-').map(Number);
    if (!fy || !fm || !fd || !ty || !tm || !td) return '';
    if (fy === ty && fm === tm) return fd === td ? `${fd} ${SHORT_MONTHS[fm - 1]} ${fy}` : `${fd}-${td} ${SHORT_MONTHS[fm - 1]} ${fy}`;
    if (fy === ty) return `${fd} ${SHORT_MONTHS[fm - 1]} - ${td} ${SHORT_MONTHS[tm - 1]} ${fy}`;
    return `${this.formatDate(from)} - ${this.formatDate(to)}`;
  }

  dateText(date: string | null) {
    return date ? this.formatDate(date) : '';
  }

  private formatDate(date: string) {
    const [year, month, day] = date.split('-').map(Number);
    return year && month && day ? `${day} ${SHORT_MONTHS[month - 1]} ${year}` : date;
  }
}