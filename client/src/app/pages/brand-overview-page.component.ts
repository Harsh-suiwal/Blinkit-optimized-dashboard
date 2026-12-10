import { NgTemplateOutlet } from '@angular/common';
import { Component, DestroyRef, HostListener, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { emptyInputs, renderReport } from '../core/report-render';
import { openReportWindow, reportFileName } from '../core/report-window';
import { RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { money, number } from '../core/formatters';
import { BrandOverview, SalesMonth } from '../core/models';
import { UiStateService } from '../core/ui-state.service';
import { IndiaCitiesMapComponent } from '../shared/india-cities-map.component';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** A card's second line: a change vs last month (up / down) or a plain note. */
interface KpiNote { text: string; tone: '' | 'up' | 'down'; }

/** Pro + Dark Revenue chart: how many months the bars show. */
type RevRange = '6M' | '12M' | 'All';

/** A month's change vs the calendar month before it. pct is null when it is not compared, and label says why. */
interface MonthChange { pct: number | null; label: string; }

/** Half pie colours (Okabe-Ito); three statuses also carry a pattern so they read without colour. */
const SG_COLOR: Record<string, string> = {
  healthy: '#009E73', covered: '#56B4E9', nosales: '#0072B2', now: '#F0E442', urgent: '#E69F00', out: '#D55E00',
};
/** The same statuses retuned for the white Pro + Light card (approved 7 Dec 2026): neighbours alternate light and dark, and the
 *  three reorder colours darken with urgency (gold, orange, deep red). */
const SG_COLOR_LIGHT: Record<string, string> = {
  healthy: '#108A5E', covered: '#4FA3DC', nosales: '#1F4E8C', now: '#C79300', urgent: '#D2560A', out: '#9E1B12',
};
/** Pattern colours per theme: base fill and the line or dot drawn over it. */
const SG_PATTERN = {
  dark: { covered: '#56B4E9', coveredLine: '#3A88BD', urgent: '#E69F00', urgentLine: '#B07800', out: '#D55E00', outDot: '#F5B88E' },
  light: { covered: '#4FA3DC', coveredLine: '#2B7BBF', urgent: '#D2560A', urgentLine: '#A8430A', out: '#9E1B12', outDot: '#F2B8AE' },
};
const SG_FILL: Record<string, string> = { covered: 'url(#sg-p-covered)', urgent: 'url(#sg-p-urgent)', out: 'url(#sg-p-out)' };

/** Ad spend ring colours (same Okabe-Ito set): out-of-stock products, above 2.7x, below 2.7x. */
const ADS_COLOR: Record<string, string> = { out: '#D55E00', good: '#009E73', low: '#E69F00' };

interface SgWedge { key: string; label: string; listings: number; units: number; d: string; fill: string; color: string; aria: string; mid: number; }

/** One bar of the Pro + Dark Revenue chart. */
interface RevBar {
  key: string;
  h: number;            // height in % of the axis top
  sel: boolean;
  partial: boolean;
  short: boolean;       // too short to hold the pill and the value: the pill floats above it
  label: string;        // "16.9%" (tone says up or down), "Partial", "First month", "Not compared"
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
  imports: [RouterLink, NgTemplateOutlet, IndiaCitiesMapComponent],
  template: `
    @if (modern()) {
    <!-- Modern look (Dec 2026): the whole Overview on one screen. Greeting, then tiles + chart, Needs attention, Top cities, Products. -->
    <section class="md-greet">
      <div class="md-greet-txt">
        <!-- the greeting types itself out, letter by letter -->
        <h1><span class="mdx-sr">Welcome {{ firstName() }}</span><span class="mdx-type" aria-hidden="true">@for (c of greetChars(); track $index) {<span [class.mdx-sp]="c === ' '" [style.animation-delay.s]="0.15 + $index * 0.07">{{ c === ' ' ? '\u00a0' : c }}</span>}</span></h1>
        <p>@if (brand()) {Here's how <b>{{ brand() }}</b> is doing on Blinkit{{ loadedMonth() ? ' in ' + monthLabel(loadedMonth()) : ' this month' }}.} @else {Choose a brand to open its dashboard.}</p>
      </div>
      @if (brand() && data()) {
        <label class="md-cal" title="Month shown">
          <span class="md-cal-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h16"/></svg></span>
          <select aria-label="Period shown" [value]="selectedMonth()" (change)="selectMonth($event)">
            <optgroup label="Latest">
              <option value="" [selected]="selectedMonth() === ''">{{ mdLatestLabel() }}</option>
              @if (mdPeriods().current; as m) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ m.text }}</option> }
            </optgroup>
            @if (mdPeriods().months.length) {
              <optgroup label="Months">
                @for (m of mdPeriods().months; track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ m.text }}</option> }
              </optgroup>
            }
          </select>
        </label>
        <button type="button" class="md-black mdx-fullrep" aria-haspopup="dialog" (click)="openFullReport()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg>Full report</button>
      }
    </section>
    @if (repOpen()) {
      <!-- Full report: the whole client report on a glass tablet. The backdrop, the X or Esc closes it. -->
      <div class="mdx-rep open" role="dialog" aria-label="Full report">
        <div class="mdx-rep-back" (click)="repOpen.set(false)"></div>
        <div class="mdx-rep-tab">
          <div class="mdx-rep-bar">
            <div class="mdx-rep-t"><b>Full report</b><span>{{ brand() }} × Blinkit@if (repPeriod()) { · {{ repPeriod() }} }@if (repPages()) { · {{ repPages() }} pages }</span></div>
            @if (repHtml()) {
              <button type="button" class="mdx-pdf" title="Export as PDF" aria-label="Export as PDF" (click)="exportFullReport()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg>PDF</button>
            }
            <button type="button" class="mdx-rep-x" aria-label="Close" (click)="repOpen.set(false)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
          </div>
          <div class="mdx-rep-screen">
            @if (repSafe(); as h) { <div [innerHTML]="h"></div> }
            @else if (repError()) { <p class="md-muted" style="color:#fff">{{ repError() }}</p> }
            @else { <p class="md-muted" style="color:#B9B7E2">Preparing the report…</p> }
          </div>
        </div>
      </div>
    }
    @if (error()) { <div class="upload-status error">{{ error() }}</div> }
    @if (!brand()) {
      <section class="md-card md-empty">
        <h2>Pick a brand</h2>
        @if (brands().length) {
          <div class="md-chips">@for (name of brands(); track name) { <button type="button" (click)="ui.setBrand(name)">{{ name }}</button> }</div>
        } @else { <p>No brands yet. Upload a sales, inventory or campaign report first.</p> }
      </section>
    } @else if (loading() && !data()) {
      <p class="md-loading">Loading {{ brand() }}…</p>
    } @else if (data(); as d) {
      <section class="md-ov" [class.is-loading]="loading()">
        <div class="md-card md-rev">
          <div class="md-tiles">
            <a class="md-tile md-t1" routerLink="/sales-performance">
              <span class="md-tile-lbl"><i aria-hidden="true">₹</i>Revenue</span>
              <span class="md-tile-row"><b>{{ d.sales ? money(d.sales.totalRevenue, 0) : '-' }}</b>@if (revenueNote().tone) {<em>{{ mdPill(revenueNote()) }}</em>}</span>
            </a>
            <a class="md-tile md-t2" routerLink="/sales-performance">
              <span class="md-tile-lbl"><i aria-hidden="true">#</i>Units sold</span>
              <span class="md-tile-row"><b>{{ d.sales ? num(d.sales.totalUnits) : '-' }}</b>@if (unitsNote().tone) {<em>{{ mdPill(unitsNote()) }}</em>}</span>
            </a>
            <a class="md-tile md-t3" routerLink="/campaign-analysis">
              <span class="md-tile-lbl"><i aria-hidden="true">Ad</i>Ad spend</span>
              <span class="md-tile-row"><b>{{ d.campaign ? money(d.campaign.adSpend, 0) : '-' }}</b>@if (d.campaign?.roas) {<em>{{ d.campaign?.roas }}x ROAS</em>}</span>
            </a>
          </div>
          <div class="md-chart">
            <div class="md-head">
              <h2>Revenue by month</h2>
              <div class="md-seg" role="group" aria-label="Months shown" [style.--i]="mdRanges.indexOf(mdRange())">
                <i class="md-seg-ind" aria-hidden="true"></i>
                @for (r of mdRanges; track r) { <button type="button" [class.on]="mdRange() === r" [attr.aria-pressed]="mdRange() === r" (click)="mdRange.set(r)">{{ r }}</button> }
              </div>
            </div>
            @if (mdChart(); as c) {
              <div class="md-plot">
                <div class="md-yaxis" aria-hidden="true">@for (t of c.ticks; track mdRange() + $index) { <span [style.top.%]="t.pos">{{ money(t.value, 0) }}</span> }</div>
                <div class="md-plot-main">
                  <div class="md-plot-area" (mouseleave)="mdHover.set(-1)">
                    <svg viewBox="0 0 640 200" preserveAspectRatio="none" role="img" [attr.aria-label]="c.label">
                      <defs><linearGradient id="mdfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8F8BD3" stop-opacity=".28"/><stop offset="1" stop-color="#8F8BD3" stop-opacity="0"/></linearGradient></defs>
                      <path class="md-grid" d="M0 5H640M0 52.5H640M0 100H640M0 147.5H640M0 195H640"/>
                      @for (k of [mdRange()]; track k) {
                        <g class="md-draw">
                          @if (c.fill) { <path class="md-fill" [attr.d]="c.fill" fill="url(#mdfade)"/> }
                          @if (c.prev) { <path class="md-l2" [attr.d]="c.prev"/> }
                          <path class="md-l1" [attr.d]="c.cur"/>
                        </g>
                      }
                      @if (c.hover; as h) { <path class="md-guide" [attr.d]="'M' + h.x + ' ' + h.y + 'V195'"/> }
                    </svg>
                    @if (c.hover; as h) {
                      <span class="md-dot" [style.left.%]="h.xp" [style.top.%]="h.yp"></span>
                      <div class="md-tip" [class.right]="h.xp < 40" [style.left.%]="h.xp">
                        <div class="md-tip-m">{{ h.label }}</div>
                        <div class="md-tip-v"><i></i>{{ money(h.value, 0) }} <small>{{ h.year }}</small></div>
                        @if (h.prev !== null) { <div class="md-tip-p"><i></i>{{ money(h.prev, 0) }} <small>{{ h.year - 1 }}</small></div> }
                      </div>
                    }
                    <div class="md-hit" [style.grid-template-columns]="'repeat(' + c.points.length + ', 1fr)'">
                      @for (p of c.points; track p.key; let i = $index) { <span (mouseenter)="mdHover.set(i)"></span> }
                    </div>
                  </div>
                  <div class="md-xaxis" aria-hidden="true" [style.grid-template-columns]="'repeat(' + c.points.length + ', minmax(0, 1fr))'">
                    @for (p of c.points; track mdRange() + p.key) { <span>{{ p.tick }}</span> }
                  </div>
                </div>
              </div>
            } @else {
              <p class="md-muted">Upload sales reports for a few months to see the trend.</p>
            }
          </div>
        </div>

        <div class="md-side">
          <div class="md-card md-att">
            <div class="md-head">
              <h2>Needs attention</h2>
              @if (mdAttention().total) { <span class="md-badge">{{ mdAttention().total }}</span> }
              <span class="md-flex"></span>
              <a class="md-btn" routerLink="/inventory">See all</a>
            </div>
            <div class="md-att-list">
              @for (a of mdAttention().rows; track a.key) {
                <a class="md-att-row" [routerLink]="a.link">
                  <span class="md-av" [style.background]="a.tint" [style.color]="a.fg">{{ a.init }}</span>
                  <span class="md-att-txt"><b>{{ a.name }}</b><small>{{ a.why }}</small></span>
                  <span class="md-flex"></span>
                  <span class="md-tag" [style.background]="a.tint" [style.color]="a.fg"><i [style.background]="a.fg"></i>{{ a.tag }}</span>
                </a>
              } @empty {
                <p class="md-muted">Nothing needs you right now.</p>
              }
            </div>
          </div>
          <div class="md-card md-dark">
            <div class="md-head"><h2>Top cities</h2><span class="md-flex"></span><a class="md-btn md-btn-w" routerLink="/sales-performance">Map</a></div>
            @if (mdCityRows().length) {
              <div class="md-marqs">
                @for (row of mdCityRows(); track $index) {
                  <div class="md-marq" [class.rev]="$index === 1" [class.off]="$index === 1" [style.animation-duration.s]="26 + $index * 4">
                    @for (c of row; track $index) { <span class="md-chip" [class.top]="c.top" [attr.title]="c.top ? 'Top city' : null"><i [style.background]="c.bg">{{ c.share }}%</i>{{ c.city }}</span> }
                  </div>
                }
              </div>
            } @else {
              <p class="md-muted">No city sales yet.</p>
            }
          </div>
        </div>

        <div class="md-card md-prod">
          <div class="md-head">
            <h2>Products</h2>
            <span class="md-flex"></span>
            <label class="md-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M21 21l-6 -6"/></svg><input aria-label="Search products" placeholder="Search…" [value]="mdQuery()" (input)="mdQuery.set($any($event.target).value)"></label>
            <a class="md-btn" routerLink="/sales-performance">See all</a>
          </div>
          <div class="md-trow md-thead"><span>Product</span><span>Stock</span><span>Units sold</span><span>Revenue</span></div>
          <div class="md-tbody">
            @for (p of mdProducts(); track p.name) {
              <div class="md-trow">
                <span class="md-pcell"><span class="md-pav" [style.background]="p.bg">{{ p.init }}</span><span class="md-pname"><b>{{ p.name }}</b><small>{{ p.share }}% of revenue</small></span></span>
                <span>{{ p.stock }}</span>
                <span>{{ num(p.units) }}</span>
                <span><b>{{ money(p.revenue, 0) }}</b></span>
              </div>
            } @empty {
              <p class="md-muted">{{ mdQuery() ? 'No product matches.' : 'No sales for this month yet.' }}</p>
            }
          </div>
        </div>
      </section>
    }
    } @else {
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
          <section class="rev-row" aria-label="Revenue" [class.ov-intro]="intro()">
            <div class="card rev-card" style="--d: 0" [class.is-loading]="loading()">
              <div class="rev-head">
                <h2 class="rev-title">Revenue</h2>
                @if (monthPending()) {
                  <span class="rev-busy" role="status"><i aria-hidden="true"></i>Loading {{ monthPendingLabel() }}</span>
                }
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
                  <span class="rev-total-num"><ng-container [ngTemplateOutlet]="countUp" [ngTemplateOutletContext]="{ $implicit: fullMoney(revTotal().total) }" /></span>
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
                      @for (b of revBars(); track b.key; let i = $index) {
                        <button type="button" class="rev-col" (click)="pickMonth(b.key)" [attr.aria-label]="b.aria" [attr.aria-pressed]="b.sel">
                          <span class="rev-bar" [class.sel]="b.sel" [class.part]="b.partial" [class.short]="b.short" [style.height.%]="b.h" [style.--i]="i">
                            <span class="rev-dash"></span>
                            <span class="rev-crown"><span class="rev-ct" [class.rev-up]="b.tone === 'up'" [class.rev-down]="b.tone === 'down'" [style.--rev-em]="b.fit"><span class="rev-cn">{{ b.label }}</span></span></span>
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
              <div class="card rev-months" style="--d: 1" [class.is-loading]="loading()">
                <!-- the month view always sets the card's height; the day view sits on top of it and fills exactly that height -->
                <div class="rev-layer" [class.rev-ghost]="dayView()" [attr.aria-hidden]="dayView() ? 'true' : null" [attr.inert]="dayView() ? '' : null">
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
                  <div class="rev-mini rev-mini-units">
                    <span class="rev-mini-col"><span class="rev-mini-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5"/><path d="M12 12l8 -4.5"/><path d="M12 12l0 9"/><path d="M12 12l-8 -4.5"/></svg></span><small>Units sold</small></span>
                    <span class="rev-mini-value">
                      <b [title]="cur.month.label"><ng-container [ngTemplateOutlet]="countUp" [ngTemplateOutletContext]="{ $implicit: number(cur.month.units) }" /></b>
                      <span class="rev-mini-change" [class.rev-up]="cur.units.pct !== null && cur.units.pct > 0" [class.rev-down]="cur.units.pct !== null && cur.units.pct < 0">{{ cur.units.pct === null ? cur.units.label : arrowPct(cur.units.pct) }}</span>
                    </span>
                  </div>
                  <div class="rev-mini">
                    <span class="rev-mini-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"><path d="M3 2.5v18.5h18.5" stroke-width="2.4"/><rect x="6.2" y="13" width="3.4" height="6" rx="0.9" fill="currentColor" stroke="none"/><rect x="11.2" y="9" width="3.4" height="10" rx="0.9" fill="currentColor" stroke="none"/><rect x="16.2" y="5" width="3.4" height="14" rx="0.9" fill="currentColor" stroke="none"/></svg></span>
                    <span class="rev-mini-value">
                      <b [title]="cur.month.label"><ng-container [ngTemplateOutlet]="countUp" [ngTemplateOutletContext]="{ $implicit: fullMoney(cur.month.revenue) }" /></b>
                      <span class="rev-mini-change" [class.rev-up]="cur.change.pct !== null && cur.change.pct > 0" [class.rev-down]="cur.change.pct !== null && cur.change.pct < 0">{{ cur.change.pct === null ? cur.change.label : arrowPct(cur.change.pct) }}</span>
                    </span>
                  </div>
                }
                </div>
                @if (dayView()) {
                <div class="rev-layer rev-dlayer">
                <div class="rev-year">
                  <button type="button" class="rev-year-btn" aria-label="Previous month" [disabled]="!dayNav().prev" (click)="stepDayMonth(dayNav().prev)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6l6 6"/></svg></button>
                  <button type="button" class="rev-day-title" (click)="closeDays()" title="Back to the months">{{ dayTitle() }}</button>
                  <button type="button" class="rev-year-btn" aria-label="Next month" [disabled]="!dayNav().next" (click)="stepDayMonth(dayNav().next)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6l-6 6"/></svg></button>
                </div>
                <div class="rev-dwrap">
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
                </div>
                @if (dayMissing()) { <p class="rev-day-note">Upload this month's sales report again to see each day.</p> }
                @if (dayCurrent(); as dc) {
                  <div class="rev-minis">
                    <div class="rev-mini rev-mini-slim">
                      <span class="rev-mini-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5"/><path d="M12 12l8 -4.5"/><path d="M12 12l0 9"/><path d="M12 12l-8 -4.5"/></svg></span>
                      <span class="rev-mini-value">
                        <b [title]="dc.label">{{ number(dc.units) }}</b>
                        <span class="rev-mini-change" [class.rev-up]="dc.unitsPct !== null && dc.unitsPct > 0" [class.rev-down]="dc.unitsPct !== null && dc.unitsPct < 0">{{ dc.unitsPct === null ? dc.note : arrowPct(dc.unitsPct) }}</span>
                      </span>
                      <span class="rev-mini-side">Units sold</span>
                    </div>
                    <div class="rev-mini rev-mini-slim">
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
                  </div>
                }
                </div>
                }
              </div>
            }
          </section>

          <section class="sg-row" aria-label="Stock and advertising" [class.ov-intro]="intro()" [class.sg-wait]="sgPhase() === 'wait'" [class.sg-play]="sgPhase() === 'play'" [class.is-loading]="loading()">
            <div class="sg-halves">
              <ng-container [ngTemplateOutlet]="stockGauge" [ngTemplateOutletContext]="{ $implicit: d }" />
              <ng-container [ngTemplateOutlet]="roasGauge" [ngTemplateOutletContext]="{ $implicit: d }" />
            </div>
          </section>

          <section class="overview-panels overview-panels-3">
            <ng-container [ngTemplateOutlet]="citiesPanel" [ngTemplateOutletContext]="{ $implicit: d }" />
            <ng-container [ngTemplateOutlet]="productsShelf" [ngTemplateOutletContext]="{ $implicit: d }" />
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

        @if (d.campaign && !revamp()) {
          @if (d.campaign.bestCampaign; as best) {
            <p class="overview-note-row">Best campaign in {{ d.campaign.periodLabel }}: <strong>{{ best.name }}</strong>, returning {{ best.roas }}x its spend.</p>
          }
        }
        <div class="overview-end" aria-hidden="true"></div>
      }
    }
    }

    <!-- Cards and panels shared by both layouts (Pro + Dark, and every other look) -->
    <!-- Pro + Dark: a number that counts up from 0 while the page opens, then turns back into plain text -->
    <ng-template #countUp let-t>
      @if (intro() && hasDigits(t)) {
        <span class="ov-count" [attr.aria-label]="t">
          <span aria-hidden="true">
            @for (p of countParts(t); track $index) {
              <span>{{ p.sep }}</span>
              @if (p.v >= 0) {
                <span class="ov-cg" [class.ov-p2]="p.pad === 2" [class.ov-p3]="p.pad === 3" [style.--ov-v]="p.v"></span>
              }
            }
          </span>
        </span>
      } @else {
        <ng-container>{{ t }}</ng-container>
      }
    </ng-template>
    <!-- the same count-up for the Stock + ad spend row, which plays when that row scrolls into view -->
    <ng-template #countUpSg let-t>
      @if (sgPhase() !== 'done' && hasDigits(t)) {
        <span class="ov-count" [attr.aria-label]="t">
          <span aria-hidden="true">
            @for (p of countParts(t); track $index) {
              <span>{{ p.sep }}</span>
              @if (p.v >= 0) {
                <span class="ov-cg" [class.ov-p2]="p.pad === 2" [class.ov-p3]="p.pad === 3" [style.--ov-v]="p.v"></span>
              }
            }
          </span>
        </span>
      } @else {
        <ng-container>{{ t }}</ng-container>
      }
    </ng-template>

    <!-- Pro + Dark: Stock as a half pie (listings per status, units on hover) with the total in a glass half circle -->
    <ng-template #stockGauge let-d>
      <section class="card sg-card" style="--d: 2" aria-label="Stock">
        <h2 class="sg-title"><a routerLink="/inventory" title="Open stock">Stock</a></h2>
        @if (sg(); as g) {
          <div class="sg-body">
            <div class="sg-legend" role="list" aria-label="Listings by stock status">
              @for (s of g.wedges; track s.key) {
                <div role="listitem">
                  <button type="button" class="sg-leg" [class.dim]="g.hover && g.hover !== s.key" [attr.aria-label]="s.aria"
                    (mouseenter)="sgHover.set(s.key)" (mouseleave)="sgHover.set('')" (focus)="sgHover.set(s.key)" (blur)="sgHover.set('')"><i [class]="'sg-dot sg-' + s.key"></i>{{ s.label }}</button>
                </div>
              }
            </div>
            <div class="sg-chart">
              <div class="sg-wrap">
                <div class="sg-fade">
                  <svg class="sg-svg" viewBox="0 0 400 202" role="img" [attr.aria-label]="g.aria">
                    <defs>
                      <pattern id="sg-p-covered" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" [attr.fill]="sgPat().covered"/><path d="M0 6L6 0M-1 1L1 -1M5 7L7 5M0 0L6 6M-1 5L1 7M5 -1L7 1" [attr.stroke]="sgPat().coveredLine" stroke-width="1"/></pattern>
                      <pattern id="sg-p-urgent" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" [attr.fill]="sgPat().urgent"/><rect width="3" height="8" [attr.fill]="sgPat().urgentLine"/></pattern>
                      <pattern id="sg-p-out" width="6" height="6" patternUnits="userSpaceOnUse"><rect width="6" height="6" [attr.fill]="sgPat().out"/><circle cx="3" cy="3" r="1.1" [attr.fill]="sgPat().outDot"/></pattern>
                      <mask id="sg-fill" maskUnits="userSpaceOnUse" x="-10" y="-10" width="420" height="222"><circle class="sg-sweep" cx="200" cy="200" r="98" fill="none" stroke="#fff" stroke-width="196" pathLength="100" stroke-dasharray="50 100" transform="rotate(180 200 200)"/></mask>
                      <radialGradient id="sg-cfade" cx="200" cy="200" r="140" gradientUnits="userSpaceOnUse">
                        @for (st of sgFadeStops; track st.o) { <stop [attr.offset]="st.o" [attr.stop-color]="light() ? '#FFFFFF' : '#111113'" [attr.stop-opacity]="st.a"/> }
                      </radialGradient>
                    </defs>
                    <g mask="url(#sg-fill)">
                      @for (w of g.wedges; track w.key) {
                        <path class="sg-seg" [class.dim]="g.hover && g.hover !== w.key" [attr.d]="w.d" [attr.fill]="w.fill" (mouseenter)="sgHover.set(w.key)" (mouseleave)="sgHover.set('')"/>
                      }
                    </g>
                    <path d="M60 200 A140 140 0 0 1 340 200 Z" fill="url(#sg-cfade)" pointer-events="none"/>
                  </svg>
                </div>
                @if (g.lead; as l) {
                  <svg class="sg-lead" viewBox="0 0 400 202" aria-hidden="true"><path [attr.d]="l.d"/><circle [attr.cx]="l.x" [attr.cy]="l.y" r="2.6"/></svg>
                }
                @for (t of g.tags; track t.key) {
                  <div class="sg-tag" [class.sg-tag-out]="t.outside" [style.left.%]="t.x" [style.top.%]="t.y" aria-hidden="true"><i [style.background]="t.color"></i>{{ t.text }}</div>
                }
                <div class="sg-total" [style.--sg-ring]="g.ring" [attr.title]="g.totalText + ' units in stock'"><b><ng-container [ngTemplateOutlet]="countUpSg" [ngTemplateOutletContext]="{ $implicit: g.totalText }" /></b></div>
              </div>
            </div>
          </div>
        } @else {
          <p class="muted sg-empty">No stock report has been uploaded for {{ d.brand }} yet.</p>
        }
      </section>
    </ng-template>
    <!-- Pro + Dark: ad spend, split three ways in a Chrome-style ring (out-of-stock products / above 2.7x / below 2.7x).
         Hovering a section (or its legend row) shows its figures in the blue centre. -->
    <ng-template #roasGauge let-d>
      <section class="card ads-card" style="--d: 3" aria-label="Ad spend">
        <h2 class="sg-title"><a routerLink="/campaign-analysis" title="Open advertising">Ad spend</a></h2>
        @if (d.campaign; as c) {
          <div class="ads-body">
            <div class="ads-text">
              <div class="ads-head">
                <small>Spent in {{ c.periodLabel }}</small>
                <b>{{ fullMoney(c.adSpend) }}</b>
                <span>{{ fullMoney(c.sales) }} sales from ads</span>
              </div>
              @if (ads(); as a) {
                <div class="ads-legend" role="list" aria-label="Where the spend went">
                  @for (p of a.parts; track p.key) {
                    <div role="listitem">
                      <button type="button" class="ads-leg" [class.dim]="a.hover && a.hover !== p.key" [attr.aria-label]="p.aria"
                        (mouseenter)="adsEnter(p.key)" (mouseleave)="adsLeave()" (focus)="adsEnter(p.key)" (blur)="adsLeave()"><i [style.background]="p.color"></i>{{ p.label }}</button>
                    </div>
                  }
                </div>
              }
              @if (c.bestCampaign; as best) {
                <p class="ads-best">Best campaign: <strong>{{ best.name }}</strong>, returning {{ best.roas }}x its spend</p>
              }
              <a class="ads-link" routerLink="/campaign-analysis">See wasted ad spend<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/><path d="M13 6l6 6l-6 6"/></svg></a>
            </div>
            @if (ads(); as a) {
              <div class="ads-chart">
                <svg viewBox="-150 -150 300 300" role="img" [attr.aria-label]="a.aria">
                  <g class="ads-spin">
                    <circle cx="0" cy="0" r="68" fill="#ffffff"/>
                    @for (s of a.secs; track s.key; let i = $index) {
                      <path class="ads-sec" [class.dim]="a.hover && a.hover !== s.key" [style.--i]="i" [attr.d]="s.d" [style.d]="s.css" [attr.fill]="s.color"
                        (mouseenter)="adsEnter(s.key)" (mouseleave)="adsLeave()"/>
                    }
                    @if (a.top; as t) {
                      <path class="ads-sec ads-top" [class.snap]="adsSnap()" [attr.d]="t.d" [style.d]="t.css" [attr.fill]="t.color" pointer-events="none" aria-hidden="true"/>
                    }
                  </g>
                </svg>
                <div class="ads-core" aria-live="polite">
                  @for (v of a.pane; track v.key) {
                    @if (v.key === '') {
                      <span class="ads-cv"><b><ng-container [ngTemplateOutlet]="countUpSg" [ngTemplateOutletContext]="{ $implicit: v.big }" /></b><small>ROAS</small></span>
                    } @else {
                      <span class="ads-cv"><b class="ads-sm">{{ v.big }}</b><span>{{ v.share }} of spend</span><span [class.ads-good]="v.good" [class.ads-bad]="!v.good">ROAS {{ v.roas }}</span></span>
                    }
                  }
                </div>
              </div>
            }
          </div>
        } @else {
          <p class="muted sg-empty">{{ loadedMonth() ? 'No ads data for ' + monthLabel(loadedMonth()) : 'No campaign report yet' }}</p>
        }
      </section>
    </ng-template>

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
      @if (revamp() && d.sales; as s) {
        <!-- Pro + Dark: Top cities as an India state map (states shaded by sales, feeders, capitals) -->
        <!-- deferred: the map outlines load as their own chunk, keeping the first download under the size budget -->
        @defer (on idle) {
          <app-india-cities-map [class.is-loading]="loading()" [cities]="s.cities ?? s.topCities" />
        } @placeholder {
          <div class="overview-list is-loading" aria-label="Top cities"></div>
        }
      } @else {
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
      }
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
    <ng-template #productsShelf let-d>
      <!-- Pro + Dark: Top products and Best sellers in stock as one glass tab shelf; a tab opens the product PDA -->
      <section class="ps-card" aria-label="Products" [class.is-loading]="loading()">
        <h2 class="ps-title">Products</h2>

        <div class="ps-bay">
          <div class="ps-head"><span><b>Top products</b> // {{ shelfPeriod() }}</span><span class="ps-ln"></span><a routerLink="/sales-performance">View all</a></div>
          @if (topTabs().length) {
            <div class="ps-row">
              @for (t of topTabs(); track t.full; let i = $index) {
                <button type="button" class="ps-tab" [class.ps-taken]="pdaKey() === 't' + i" [style.--fill]="t.fill + '%'"
                  [attr.title]="t.full" [attr.aria-label]="t.aria"
                  (click)="openPda('t', i, $event)" (mouseenter)="holdTab('t', i, $event)" (mouseleave)="letGoTab()">
                  <span class="ps-slot" aria-hidden="true"></span>
                  <span class="ps-slab"><span class="ps-tp" aria-hidden="true"></span>
                    <span class="ps-face">
                      <span class="ps-lq" aria-hidden="true"></span>
                      <span class="ps-rank">#{{ i + 1 }}</span>
                      <span class="ps-name" [style.font-size.px]="t.fs">{{ t.short }}</span>
                      <span class="ps-val">{{ t.val }}</span>
                    </span>
                  </span>
                </button>
              }
            </div>
          } @else {
            <p class="muted ps-empty">{{ loadedMonth() ? 'No sales for ' + monthLabel(loadedMonth()) : 'No sales report has been uploaded for ' + d.brand + ' yet.' }}</p>
          }
          <div class="ps-rail" aria-hidden="true"></div>
        </div>

        <div class="ps-bay">
          <div class="ps-head"><span><b>Best sellers in stock</b> // last 30 days</span><span class="ps-ln"></span><a routerLink="/inventory">View all</a></div>
          @if (lowTabs().length) {
            <div class="ps-row">
              @for (t of lowTabs(); track t.full; let i = $index) {
                <button type="button" class="ps-tab" [class.ps-taken]="pdaKey() === 'l' + i" [style.--fill]="t.fill + '%'"
                  [attr.title]="t.full" [attr.aria-label]="t.aria"
                  (click)="openPda('l', i, $event)" (mouseenter)="holdTab('l', i, $event)" (mouseleave)="letGoTab()">
                  <span class="ps-slot" aria-hidden="true"></span>
                  <span class="ps-slab"><span class="ps-tp" aria-hidden="true"></span>
                    <span class="ps-face">
                      <span class="ps-lq" aria-hidden="true"></span>
                      <span class="ps-rank">#{{ i + 1 }}</span>
                      <i class="ps-dot" [style.background]="t.color" [style.color]="t.color" aria-hidden="true"></i>
                      <span class="ps-name" [style.font-size.px]="t.fs">{{ t.short }}</span>
                      <span class="ps-val">{{ t.val }}</span>
                    </span>
                  </span>
                </button>
              }
            </div>
          } @else {
            <p class="muted ps-empty">No stock report has been uploaded for {{ d.brand }} yet.</p>
          }
          <div class="ps-rail" aria-hidden="true"></div>
        </div>

        @if (d.inventory; as inv) {
          <div class="ps-foot"><span><b>{{ inv.lowStock }}</b> running low</span>@if (inv.date) {<span>·</span><span>stock as of {{ dateText(inv.date) }}</span>}</div>
        }

        @if (pda(); as o) {
          <div class="ps-veil" [class.ps-out]="pdaPhase() === 'off'" (click)="closePda()" aria-hidden="true"></div>
          <div class="ps-pda" [class.ps-out]="pdaPhase() === 'off'" role="dialog" aria-modal="true" [attr.aria-label]="o.full"
            [style.transform-origin]="pdaOrigin()" (keydown.escape)="closePda()">
            <div class="ps-shell" aria-hidden="true"></div>
            <div class="ps-body">
              <span class="ps-led" aria-hidden="true"></span>
              <div class="ps-scr">
                <i class="ps-cam" [class.ps-cam-lit]="!!o.statusColor" [style.--cam]="o.statusColor" aria-hidden="true"></i>
                @if (pdaPhase() === 'boot') {
                  <div class="ps-boot" aria-live="polite">
                    <div class="ps-logo">Field PDA</div>
                    <p class="ps-l1">Linking {{ o.feed }} feed … <b>OK</b></p>
                    <p class="ps-l2">Decrypting item {{ o.rank2 }} … <b>OK</b></p>
                    <p class="ps-l3">Rendering scan …</p>
                    <div class="ps-pb"><i></i></div>
                  </div>
                } @else {
                  <div class="ps-live">
                    <div class="ps-hdr ps-rv"><span><b>Item {{ o.rank2 }}</b> // {{ o.shelf }}</span><span class="ps-sp"></span>
                      <button type="button" class="ps-x" (click)="closePda()" aria-label="Close"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"></path></svg></button></div>
                    <h3 class="ps-pname ps-rv" [style.--len]="o.full.length">{{ o.full }}</h3>
                    <div class="ps-mid ps-rv">
                      <div class="ps-holo" (contextmenu)="photoMenu($event)" (click)="menu.set(null)"
                        [attr.title]="canPhoto() ? 'Right-click to add a product photo' : null">
                        <div class="ps-scan"></div>
                        <span class="ps-rk">#{{ o.rank2 }}</span>
                        @if (o.photoUrl) {
                          <img class="ps-img" [class.ps-hg]="photoMode() === 'hg'" [src]="o.photoUrl" [alt]="o.full">
                        } @else if (o.knife) {
                          <div class="ps-knife" aria-hidden="true">
                            @for (z of knifeLayers; track z; let n = $index) {
                              <svg [class.ps-face2]="n === 0 || n === knifeLayers.length - 1" [style.transform]="'translateZ(' + z + 'px)'" viewBox="0 0 200 72" fill="none" stroke-linejoin="round" stroke-linecap="round">
                                <path class="ps-bl" d="M10 4 H128 Q134 4 134 10 V54 Q134 60 128 60 H22 Q8 60 6 48 V8 Q6 4 10 4 Z"></path>
                                <circle class="ps-bl" cx="24" cy="16" r="5"></circle>
                                <path class="ps-ed" d="M12 50 Q20 54 30 54 H130"></path>
                                <path class="ps-hd" d="M134 22 H142 V42 H134 Z"></path>
                                <path class="ps-hd" d="M142 23 H184 Q194 23 194 32 Q194 41 184 41 H142 Z"></path>
                                <circle class="ps-hd" cx="156" cy="32" r="2.6"></circle><circle class="ps-hd" cx="170" cy="32" r="2.6"></circle><circle class="ps-hd" cx="183" cy="32" r="2.6"></circle>
                              </svg>
                            }
                          </div>
                        } @else {
                          <div class="ps-cube" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i><i></i></div>
                        }
                        <span class="ps-tag">{{ photoNote() || o.scanTag }}</span>
                        <input #photoInput type="file" accept="image/jpeg,image/png,image/webp" hidden (change)="photoChosen($event, o.full)" aria-label="Upload product photo">
                        @if (menu(); as m) {
                          <div class="ps-ctx" role="menu" [style.left.px]="m.x" [style.top.px]="m.y" (click)="$event.stopPropagation()">
                            <button type="button" role="menuitem" (click)="menu.set(null); photoInput.click()">{{ o.photoUrl ? 'Replace product photo' : 'Upload product photo' }}</button>
                            @if (o.photoUrl) {
                              <button type="button" role="menuitem" (click)="togglePhotoMode()">{{ photoMode() === 'hg' ? 'Show in true colours' : 'Show as hologram' }}</button>
                              <button type="button" role="menuitem" (click)="removePhoto(o.full)">Remove photo</button>
                            }
                          </div>
                        }
                      </div>
                      <div class="ps-stats">
                        @for (r of o.rows; track r.k) {
                          <div class="ps-sr"><small>{{ r.k }}</small><b>{{ r.v }}</b></div>
                        }
                        @if (o.status) { <span class="ps-chip">{{ o.status }}</span> }
                        <div class="ps-meter">
                          <span class="ps-cap"><span>{{ o.barLab }}</span><span>{{ o.barVal }}</span></span>
                          <div class="ps-bar" role="img" [attr.aria-label]="o.barAria"><span [style.width]="'calc(' + o.barPct + '% - 4px)'"></span></div>
                        </div>
                      </div>
                    </div>
                    <div class="ps-price ps-rv">
                      <small>Avg selling price</small><b>{{ o.price }}</b>
                      <span class="ps-sp"></span>
                      @if (o.twinLabel) { <button type="button" class="ps-lnk" (click)="jumpPda(o.twinShelf, o.twinIndex)">{{ o.twinLabel }}</button> }
                      <a class="ps-lnk" [routerLink]="o.goLink">{{ o.go }}<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"></path><path d="M13 6l6 6l-6 6"></path></svg></a>
                    </div>
                  </div>
                }
              </div>
            </div>
          </div>
        }
      </section>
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

  // ---- Pro + Dark motion: cards rise, bars grow, numbers count up (first load of a brand only) ----

  /** True for a short while after a brand's figures first appear; the CSS plays the entrance only then. */
  readonly intro = signal(false);
  private introTimer: ReturnType<typeof setTimeout> | undefined;

  private playIntro() {
    clearTimeout(this.introTimer);
    this.intro.set(true);
    this.introTimer = setTimeout(() => this.intro.set(false), 2800);
    this.armSgMotion();
  }

  hasDigits(text: unknown) {
    return typeof text === 'string' && /\d/.test(text);
  }

  /** "₹33,19,303" -> ₹ 33 , 19 , 303: each digit group counts up on its own; later groups keep their leading zeros. */
  countParts(text: string) {
    const parts: { sep: string; v: number; pad: number }[] = [];
    const re = /(\D*)(\d+)/g;
    let match: RegExpExecArray | null;
    let last = 0;
    while ((match = re.exec(text))) {
      parts.push({ sep: match[1], v: Number(match[2]), pad: parts.length ? match[2].length : 0 });
      last = re.lastIndex;
    }
    if (last < text.length) parts.push({ sep: text.slice(last), v: -1, pad: 0 });
    return parts;
  }

  // ---- Pro + Dark Revenue chart and month card (only drawn when revamp() is true) ----

  /** The Pro look in the dark theme gets the new Revenue chart; every other look keeps the cards and "Revenue by month". */
  readonly revamp = computed(() => this.ui.look() === 'pro');
  /** Modern look (Dec 2026): its own one-screen Overview (greeting, tiles + chart, Needs attention, Top cities, Products). */
  readonly modern = computed(() => this.ui.look() === 'modern');
  private readonly sanitizer = inject(DomSanitizer);
  /** "Welcome Harsh", one letter per span for the typing effect. */
  readonly greetChars = computed(() => [...`Welcome ${this.firstName()}`]);
  /** Period select (Modern): "Last upload · 10–30 Nov"; this calendar month as "Dec 2026 · to date"; older ones "Nov 2026 · partial". */
  readonly mdLatestLabel = computed(() => {
    const p = this.latestPeriod().replace(/\s+\d{4}$/, '').replace(/(\d)-(\d)/, '$1–$2');
    return p ? `Last upload · ${p}` : 'Last upload';
  });
  readonly mdPeriods = computed(() => {
    const now = new Date();
    const thisMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const text = (monthKey: string, partial: boolean, current: boolean) => {
      const [y, m] = monthKey.split('-').map(Number);
      return `${SHORT_MONTHS[m - 1]} ${y}${current ? ' · to date' : partial ? ' · partial' : ''}`;
    };
    const list = this.monthOptions();
    const cur = list.find((m) => m.monthKey === thisMonth);
    return {
      current: cur ? { monthKey: cur.monthKey, text: text(cur.monthKey, cur.partial, true) } : null,
      months: list.filter((m) => m !== cur).map((m) => ({ monthKey: m.monthKey, text: text(m.monthKey, m.partial, false) })),
    };
  });
  /** Full report modal: the client report (latest months, no profit), drawn by the same renderer as the Reports tab. */
  readonly repOpen = signal(false);
  readonly repHtml = signal('');
  readonly repError = signal('');
  readonly repPeriod = signal('');
  readonly repSafe = computed<SafeHtml | null>(() => (this.repHtml() ? this.sanitizer.bypassSecurityTrustHtml(this.repHtml()) : null));
  readonly repPages = computed(() => (this.repHtml().match(/<section class="rs[ "]/g) ?? []).length);
  private repFor = '';
  readonly num = number;
  /** First name of the signed-in person: first word of their Users-page name, else the part of the email before the @. */
  readonly firstName = computed(() => {
    const u = this.auth.user();
    return (u?.name || '').trim().split(/\s+/)[0] || (u?.email || '').split('@')[0] || 'there';
  });
  readonly mdRanges = ['6M', '12M', 'All'] as const;
  readonly mdRange = signal<'6M' | '12M' | 'All'>('12M');
  readonly mdHover = signal(-1);
  readonly mdQuery = signal('');

  /** "+9.5% vs Oct" -> "↗ 9.5%" for the black pill on a tile. */
  mdPill(n: KpiNote) {
    const pct = n.text.replace(/^[+-]/, '').replace(/ vs .*/, '');
    return (n.tone === 'up' ? '↗ ' : n.tone === 'down' ? '↘ ' : '') + pct;
  }

  /** Revenue by month: this year's line, the same months a year earlier as the faint line (not on All), full rupee axis. */
  readonly mdChart = computed(() => {
    const all = this.data()?.months ?? [];
    if (all.length < 2) return null;
    const range = this.mdRange();
    const shown = range === 'All' ? all : all.slice(-(range === '6M' ? 6 : 12));
    const byKey = new Map(all.map((m) => [m.monthKey, m.revenue]));
    const prev = shown.map((m) => (range === 'All' ? null : byKey.get(`${Number(m.monthKey.slice(0, 4)) - 1}${m.monthKey.slice(4)}`) ?? null));
    const max = Math.max(1, ...shown.map((m) => m.revenue), ...prev.map((v) => v ?? 0));
    const mag = Math.pow(10, Math.floor(Math.log10(max / 4)));
    const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s * 4 >= max) ?? 10 * mag;
    const top = step * 4;
    const n = shown.length;
    const X = (i: number) => (n === 1 ? 320 : (640 * i) / (n - 1));
    const Y = (v: number) => 5 + 190 * (1 - v / top);
    const line = (pts: { x: number; y: number }[]) =>
      pts.reduce((d, q, i) => {
        if (i === 0) return `M${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
        const p = pts[i - 1];
        const mx = ((p.x + q.x) / 2).toFixed(1);
        return `${d}C${mx} ${p.y.toFixed(1)} ${mx} ${q.y.toFixed(1)} ${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
      }, '');
    const pts = shown.map((m, i) => ({ x: X(i), y: Y(m.revenue) }));
    const cur = line(pts);
    // The year-before line only joins months that have a value (gaps stay open).
    let prevPath = '';
    let run: { x: number; y: number }[] = [];
    prev.forEach((v, i) => {
      if (v === null) { if (run.length > 1) prevPath += line(run); run = []; return; }
      run.push({ x: X(i), y: Y(v) });
    });
    if (run.length > 1) prevPath += line(run);
    const every = Math.ceil(n / 12);
    const points = shown.map((m, i) => {
      const mm = Number(m.monthKey.slice(5, 7));
      const yr = m.monthKey.slice(2, 4);
      return { key: m.monthKey, tick: i % every === 0 ? SHORT_MONTHS[mm - 1] + (n > 12 ? ` ${yr}` : '') : '' };
    });
    const picked = shown.findIndex((m) => m.monthKey === this.loadedMonth());
    const hi = this.mdHover() >= 0 && this.mdHover() < n ? this.mdHover() : picked >= 0 ? picked : n - 1;
    const hm = shown[hi];
    const hover = {
      x: pts[hi].x.toFixed(1), y: pts[hi].y.toFixed(1), xp: (pts[hi].x / 640) * 100, yp: (pts[hi].y / 200) * 100,
      label: hm.label.split(' ')[0], value: hm.revenue, prev: prev[hi], year: Number(hm.monthKey.slice(0, 4)),
    };
    return {
      cur, fill: `${cur}L${X(n - 1).toFixed(1)} 200L0 200Z`, prev: prevPath, points, hover,
      ticks: [4, 3, 2, 1, 0].map((k) => ({ value: (top * k) / 4, pos: ((5 + 190 * (1 - k / 4)) / 200) * 100 })),
      label: shown.map((m) => `${m.label}: ${money(m.revenue, 0)}`).join('; '),
    };
  });

  /** Needs attention: stock statuses that need a step (biggest first in urgency) plus ads spent on out-of-stock items. */
  readonly mdAttention = computed(() => {
    const d = this.data();
    const look: Record<string, [string, string, string, string, string]> = {
      out: ['Out of stock', 'Out of stock', '#FDE8E8', '#B42318', 'OS'],
      urgent: ['Reorder urgently', 'Urgent', '#FDEBDD', '#A8430A', 'RU'],
      now: ['Reorder now', 'Reorder', '#FBF1D3', '#7A5900', 'RN'],
      nosales: ['No recent sales', 'No sales', '#ECEBF8', '#4A4690', 'NS'],
      covered: ['Incoming stock', 'Incoming', '#E3EEFA', '#1F5F99', 'IN'],
    };
    const st = d?.inventory?.statuses ?? [];
    const rows: { key: string; init: string; name: string; why: string; tag: string; tint: string; fg: string; link: string }[] = [];
    const wasted = d?.campaign?.spendSplit?.parts.find((p) => p.key === 'out');
    if (wasted && wasted.spend > 0) {
      rows.push({ key: 'ads', init: 'Ad', name: 'Ads on empty shelves', why: `${money(wasted.spend, 0)} spent on out-of-stock items`, tag: 'Wasted', tint: '#FDE8E8', fg: '#B42318', link: '/campaign-analysis' });
    }
    for (const key of ['out', 'urgent', 'now', 'nosales', 'covered']) {
      const s = st.find((x) => x.key === key);
      if (!s || !s.listings) continue;
      const [name, tag, tint, fg, init] = look[key];
      const what = `${s.listings} listing${s.listings === 1 ? '' : 's'}`;
      rows.push({ key, init, name, tag, tint, fg, link: '/inventory', why: key === 'out' ? `${what} with no stock` : `${what} · ${number(s.units)} units in stock` });
    }
    const total = st.filter((x) => x.key === 'out' || x.key === 'urgent' || x.key === 'now').reduce((t, x) => t + x.listings, 0);
    return { rows: rows.slice(0, 5), total };
  });

  /** Top cities for the dark card: up to 15 cities in three moving rows (1-5, 6-10, 11-15), each row doubled for the loop. */
  readonly mdCityRows = computed(() => {
    const s = this.data()?.sales;
    if (!s) return [];
    const list = [...(s.cities?.length ? s.cities : s.topCities)].sort((a, b) => b.revenue - a.revenue).slice(0, 15);
    const total = s.totalRevenue || list.reduce((t, c) => t + c.revenue, 0) || 1;
    const bgs = ['#D9D6F5', '#F7D6DF', '#CFDCF4', '#DCEFE4', '#F6E7C8'];
    const chips = list.map((c, i) => {
      const pct = (c.revenue / total) * 100;
      return { city: c.city, share: pct >= 1 ? String(Math.round(pct)) : '<1', bg: i === 0 ? '#FFD84D' : bgs[i % bgs.length], top: i === 0 };
    });
    const rows = [];
    for (let i = 0; i < chips.length; i += 5) rows.push(chips.slice(i, i + 5));
    return rows.map((r) => [...r, ...r]);
  });

  /** Products card: the month's top products with stock from the latest inventory where the name matches. */
  readonly mdProducts = computed(() => {
    const d = this.data();
    const q = this.mdQuery().trim().toLowerCase();
    const stock = new Map((d?.inventory?.topSellers ?? []).map((p) => [p.productName.toLowerCase(), p.stock]));
    const bgs = ['#D9D6F5', '#F7D6DF', '#CFDCF4', '#DCEFE4', '#F6E7C8'];
    return (d?.sales?.topProducts ?? [])
      .filter((p) => !q || p.productName.toLowerCase().includes(q))
      .slice(0, 4) // four rows fit the one-screen card without scrolling
      .map((p, i) => {
        const words = p.productName.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/);
        const st = stock.get(p.productName.toLowerCase());
        return {
          name: p.productName, units: p.units, revenue: p.revenue, share: Math.round(p.sharePct),
          init: ((words[0]?.[0] || '?') + (words[1]?.[0] || '')).toUpperCase(), bg: bgs[i % bgs.length],
          stock: st === undefined ? '–' : number(st),
        };
      });
  });


  /** Pro + Light uses the same Overview with colours retuned for white (Dec 2026). */
  readonly light = computed(() => this.ui.theme() !== 'dark');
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
      // the pill shows the size of the change only; green + rising means up, red + falling means down (the aria label says which)
      const label = change.pct === null ? change.label : `${Math.abs(change.pct)}%`;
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
        fit: this.labelEm(label, false),
        val: this.compactMoney(m.revenue).replace('₹', ''),
        full: this.fullMoney(m.revenue),
        tick: SHORT_MONTHS[month - 1] + (j === 0 || month === 1 ? ` ${String(year).slice(-2)}` : ''),
        aria: `${m.label}: ${this.fullMoney(m.revenue)}${m.partial ? ', partial month' : ''}${tone ? `, ${tone} ${label} on the month before` : ''}`,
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
    return month ? { month, change: this.monthChange(month), units: this.unitsChange(month) } : null;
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
    const unitsByDay = new Map(s.days.map((d) => [d.day, d.units]));
    const covered: string[] = [];
    for (let n = Number(s.from.slice(8, 10)); n <= Number(s.to.slice(8, 10)); n++) covered.push(`${s.monthKey}-${String(n).padStart(2, '0')}`);
    const values = covered.map((k) => byDay.get(k) ?? 0);
    const index = covered.indexOf(day);
    const revenue = values[index] ?? 0;
    const before = index > 0 ? values[index - 1] : null;
    const pct = before !== null && before > 0 ? Math.round(((revenue - before) / before) * 1000) / 10 : null;
    const units = unitsByDay.get(day) ?? 0;
    const unitsBefore = index > 0 ? unitsByDay.get(covered[index - 1]) ?? 0 : null;
    const unitsPct = unitsBefore !== null && unitsBefore > 0 ? Math.round(((units - unitsBefore) / unitsBefore) * 1000) / 10 : null;
    const note = index <= 0 ? 'First day' : 'Not compared';
    const max = Math.max(...values, 1);
    const x = (i: number) => (values.length > 1 ? (i / (values.length - 1)) * 100 : 50);
    const yOf = (v: number) => 29 - (v / max) * 26;
    const path = values.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(2)} ${yOf(v).toFixed(2)}`).join(' ');
    const n = Number(day.slice(8, 10));
    return {
      revenue,
      pct,
      units,
      unitsPct,
      note,
      label: `${n} ${LONG_MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}`,
      path,
      dotX: x(Math.max(index, 0)),
      dotY: (yOf(revenue) / 32) * 100,
    };
  });

  // ---- Pro + Dark Stock card: a half pie of listings per status (left to right), units shown on hover ----

  // ---- Stock + ad spend row: its charts wait, empty, until the page is first scrolled (Revenue fills the first
  // screen, so playing on load would happen out of sight), then play once. On a tall window where the row is
  // already in view, they play straight away. ----
  readonly sgPhase = signal<'wait' | 'play' | 'done'>('done');
  private sgTimer: ReturnType<typeof setTimeout> | undefined;
  private sgCheck: ReturnType<typeof setTimeout> | undefined;
  private readonly onFirstScroll = () => this.startSgMotion();

  private armSgMotion() {
    this.disarmSgMotion();
    clearTimeout(this.sgTimer);
    if (typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.sgPhase.set('done');
      return;
    }
    this.sgPhase.set('wait');
    document.addEventListener('scroll', this.onFirstScroll, { capture: true, passive: true });
    this.sgCheck = setTimeout(() => {
      const row = document.querySelector('.sg-row');
      if (row && row.getBoundingClientRect().top < window.innerHeight * 0.8) this.startSgMotion();
    }, 400);
  }

  private startSgMotion() {
    if (this.sgPhase() !== 'wait') return;
    this.disarmSgMotion();
    this.sgPhase.set('play');
    this.sgTimer = setTimeout(() => this.sgPhase.set('done'), 2600);
  }

  private disarmSgMotion() {
    clearTimeout(this.sgCheck);
    if (typeof document !== 'undefined') document.removeEventListener('scroll', this.onFirstScroll, { capture: true });
  }

  // ---- Ad spend ring (Chrome-style): three sections around a white ring and a blue centre ----

  /** The section under the pointer (or its legend row); '' = none. */
  readonly adsHover = signal('');
  /** The section popping out or settling back: a copy of it is drawn on top, so only its colour shows where it overlaps. */
  readonly adsLast = signal('');
  /** True while that copy jumps to a new section's resting shape (no transition), just before it grows. */
  readonly adsSnap = signal(true);
  private adsTimer: ReturnType<typeof setTimeout> | undefined;
  private adsToken = 0;

  adsEnter(key: string) {
    clearTimeout(this.adsTimer);
    const token = ++this.adsToken;
    if (this.adsLast() === key) {
      this.adsSnap.set(false);
      this.adsHover.set(key);
      return;
    }
    this.adsSnap.set(true);
    this.adsHover.set('');
    this.adsLast.set(key);
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (token !== this.adsToken) return;
      this.adsSnap.set(false);
      this.adsHover.set(key);
    }));
  }

  adsLeave() {
    this.adsToken++;
    this.adsHover.set('');
    clearTimeout(this.adsTimer);
    this.adsTimer = setTimeout(() => {
      this.adsSnap.set(true);
      this.adsLast.set('');
    }, 360);
  }

  readonly ads = computed(() => {
    const c = this.data()?.campaign;
    const split = c?.spendSplit;
    if (!c || !split || !split.parts.length) return null;
    const hover = this.adsHover();
    const last = this.adsLast();
    const total = split.parts.reduce((sum, p) => sum + p.spend, 0);
    const R = 150, r = 68, turn = (5 * Math.PI) / 180;
    const P = (radius: number, angle: number) => `${(radius * Math.cos(angle)).toFixed(2)} ${(-radius * Math.sin(angle)).toFixed(2)}`;
    // a section from tangent point s0 to s1 on the inner ring, rim radius Ro: both straight edges stay tangent to the ring
    const shape = (s0: number, s1: number, Ro: number) => {
      const off = Math.atan(Math.sqrt(Ro * Ro - r * r) / r);
      const large = s1 - s0 > Math.PI ? 1 : 0;
      return `M${P(r, s0)} L${P(Ro, s0 - off)} A${Ro} ${Ro} 0 ${large} 0 ${P(Ro, s1 - off)} L${P(r, s1)} A${r} ${r} 0 ${large} 1 ${P(r, s0)} Z`;
    };
    const span = (2 * Math.PI) / split.parts.length; // equal sections, like the logo; the figures are in the centre
    let angle = Math.PI / 2; // the first edge is tangent at the top of the ring and runs right
    const secs = split.parts.map((p) => {
      const a0 = angle, a1 = angle + span;
      angle = a1;
      // hover: the rim grows 10px and the leading edge turns 5 degrees forward round the ring; the trailing edge stays,
      // so no gap opens behind it and nothing dark ever shows
      const d = hover === p.key ? shape(a0, a1 + turn, R + 10) : shape(a0, a1, R);
      return { key: p.key, color: ADS_COLOR[p.key] ?? '#6E7681', d, css: `path('${d}')` };
    });
    const share = (n: number) => (total > 0 ? `${Math.round((n / total) * 100)}%` : '0%');
    const roasText = (x: number | null) => (x === null ? 'n/a' : `${x.toFixed(1)}x`);
    const h = split.parts.find((p) => p.key === hover);
    return {
      hover,
      secs,
      top: last ? secs.find((s) => s.key === last) ?? null : null,
      parts: split.parts.map((p) => ({
        key: p.key,
        label: p.label,
        color: ADS_COLOR[p.key] ?? '#6E7681',
        aria: `${p.label}: ${this.fullMoney(p.spend)}, ${share(p.spend)} of spend, ROAS ${roasText(p.roas)}`,
      })),
      pane: h
        ? [{ key: h.key, big: this.fullMoney(h.spend), share: share(h.spend), roas: roasText(h.roas), good: h.roas !== null && h.roas >= split.benchmark }]
        : [{ key: '', big: c.roas === null ? 'n/a' : `${c.roas}x`, share: '', roas: '', good: true }],
      aria: `Ad spend split: ${split.parts.map((p) => `${p.label} ${this.fullMoney(p.spend)}`).join(', ')}. Overall ROAS ${c.roas === null ? 'n/a' : c.roas + 'x'}.`,
    };
  });

  /** The status under the pointer (slice or legend row); '' = none. */
  readonly sgHover = signal('');

  /** Centre fade behind the total: one smooth curve (many stops, no kinks), so no rings show. */
  readonly sgFadeStops = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24;
    return { o: t.toFixed(3), a: (0.8 * Math.exp(-((t / 0.5) ** 2) * 1.4) * (1 - t ** 6)).toFixed(3) };
  });

  readonly sgPat = computed(() => (this.light() ? SG_PATTERN.light : SG_PATTERN.dark));

  readonly sg = computed(() => {
    const COLORS = this.light() ? SG_COLOR_LIGHT : SG_COLOR;
    const inv = this.data()?.inventory;
    if (!inv) return null;
    const hover = this.sgHover();
    const statuses = inv.statuses ?? [];
    const total = statuses.reduce((sum, s) => sum + s.listings, 0);
    const cx = 200, cy = 200, R = 192;
    const pt = (radius: number, angle: number) => `${(cx + radius * Math.cos(angle)).toFixed(2)} ${(cy - radius * Math.sin(angle)).toFixed(2)}`;
    let angle = Math.PI; // the left end; the slices run over the top to the right
    const wedges: SgWedge[] = statuses.filter((s) => s.listings > 0).map((s) => {
      const end = angle - (Math.PI * s.listings) / total;
      const wedge: SgWedge = {
        key: s.key,
        label: s.label,
        listings: s.listings,
        units: s.units,
        d: `M${cx} ${cy} L${pt(R, angle)} A${R} ${R} 0 0 1 ${pt(R, end)} Z`,
        fill: SG_FILL[s.key] ?? COLORS[s.key] ?? '#6E7681',
        color: COLORS[s.key] ?? '#6E7681',
        aria: `${s.label}: ${number(s.units)} units in stock, ${number(s.listings)} ${s.listings === 1 ? 'listing' : 'listings'}`,
        mid: (angle + end) / 2,
      };
      angle = end;
      return wedge;
    });

    // Healthy keeps a tag outside the edge: a dot at the middle of its slice, a line straight up, the tag above,
    // high enough to clear the half circle. Near the top (no room above) it sits on the slice instead.
    const tags: { key: string; x: number; y: number; text: string; color: string; outside: boolean }[] = [];
    let lead: { d: string; x: string; y: string } | null = null;
    const inside = (w: SgWedge) => ({
      key: w.key,
      x: ((cx + R * 0.64 * Math.cos(w.mid)) / 400) * 100,
      y: ((cy - R * 0.64 * Math.sin(w.mid)) / 202) * 100,
      text: `${number(w.units)} units`,
      color: w.color,
      outside: false,
    });
    const healthy = wedges.find((w) => w.key === 'healthy');
    if (healthy) {
      const text = `${number(healthy.units)} units`;
      const half = (26 + text.length * 7) / 2 / 1.1; // the tag's half width in chart units (chart drawn at about 440px)
      const bx = cx + R * Math.cos(healthy.mid);
      const by = cy - R * Math.sin(healthy.mid);
      const edge = Math.min(Math.abs(bx + half - cx), R);
      const top = Math.min(by - 14, cy - Math.sqrt(R * R - edge * edge) - 8);
      if (healthy.mid > (2 * Math.PI) / 3 && top > 24) {
        lead = { d: `M${bx.toFixed(1)} ${by.toFixed(1)}V${top.toFixed(1)}`, x: bx.toFixed(1), y: by.toFixed(1) };
        tags.push({ key: 'healthy', x: (bx / 400) * 100, y: (top / 202) * 100, text, color: healthy.color, outside: true });
      } else {
        tags.push(inside(healthy));
      }
    }
    const hovered = wedges.find((w) => w.key === hover && w.key !== 'healthy');
    if (hovered) tags.push(inside(hovered));

    // The total's glass border takes the colour of the slice right behind each point (same centre as the chart).
    let from = 0;
    const stops = wedges.map((w) => {
      const to = from + (180 * w.listings) / total;
      const stop = `${w.color} ${from.toFixed(2)}deg ${to.toFixed(2)}deg`;
      from = to;
      return stop;
    });
    const ring = stops.length
      ? `conic-gradient(from 270deg at 50% 100%, ${stops.join(', ')}, ${wedges[wedges.length - 1].color} 180deg 360deg)`
      : this.light() ? 'linear-gradient(#D5D8DE, #D5D8DE)' : 'linear-gradient(#2a2a2a, #2a2a2a)';

    return {
      wedges,
      hover,
      tags,
      lead,
      ring,
      totalText: number(inv.totalStock),
      aria: `Stock by status: ${wedges.map((w) => `${w.label} ${number(w.units)} units`).join(', ')}`,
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

  /** Units sold vs the calendar month before, with the same rules as monthChange. */
  private unitsChange(m: SalesMonth): MonthChange {
    if (m.partial) return { pct: null, label: 'Partial' };
    const months = this.data()?.months ?? [];
    if (months[0]?.monthKey === m.monthKey) return { pct: null, label: 'First month' };
    const previous = months.find((x) => x.monthKey === this.previousMonthKey(m.monthKey));
    if (!previous || previous.partial || previous.units <= 0) return { pct: null, label: 'Not compared' };
    return { pct: Math.round(((m.units - previous.units) / previous.units) * 1000) / 10, label: '' };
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
    inject(DestroyRef).onDestroy(() => {
      clearTimeout(this.introTimer);
      clearTimeout(this.sgTimer);
      clearTimeout(this.adsTimer);
      clearTimeout(this.pdaTimer);
      clearTimeout(this.holdTimer);
      this.disarmSgMotion();
    });
    effect(() => {
      const brand = this.ui.focusedBrand();
      untracked(() => {
        this.selectedMonth.set(''); // a new brand starts on its latest upload
        this.viewYear.set(null);
        this.dayView.set(false);
        this.pickedDay.set('');
        this.pdaPick.set(null);
        this.pdaPhase.set('');
        void this.loadPhotos(brand);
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

  /** Figures already fetched this visit, per brand and month ('' = latest upload), so going back to a month is instant. */
  private readonly cache = new Map<string, BrandOverview>();
  private prefetching = '';
  /** The month being fetched after a click (cards stay as they are; a small "Loading" sign shows instead of dimming). */
  readonly monthPending = signal('');
  readonly monthPendingLabel = computed(() => {
    const key = this.monthPending();
    return key ? this.data()?.months.find((m) => m.monthKey === key)?.label ?? key : '';
  });

  private async load(brand: string, month: string) {
    const id = ++this.requestId;
    this.error.set('');
    this.monthPending.set('');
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
    const cached = this.cache.get(`${brand}\u0000${month}`);
    if (cached) {
      // seen before: swap at once, no loading state at all
      if (!this.data()) this.playIntro();
      this.data.set(cached);
      this.loadedMonth.set(month);
      if (!month) this.latestPeriod.set(this.latestPeriodOf(cached));
      this.loading.set(false);
      return;
    }
    // A month change with figures already on screen keeps them fully visible; only a first load dims the cards.
    const switching = !!this.data();
    if (switching) this.monthPending.set(month);
    else this.loading.set(true);
    try {
      const result = await this.api.brandOverview(brand, month);
      this.cache.set(`${brand}\u0000${month}`, result);
      if (id === this.requestId) {
        if (!this.data()) this.playIntro(); // a brand's first figures: play the entrance (not on a month change)
        this.data.set(result);
        this.loadedMonth.set(month);
        if (!month) this.latestPeriod.set(this.latestPeriodOf(result));
        void this.prefetch(brand);
      }
    } catch (error) {
      if (id === this.requestId) {
        this.error.set(error instanceof Error ? error.message : 'The request failed.');
        this.selectedMonth.set(this.loadedMonth()); // the dropdown goes back to what is still on screen
      }
    } finally {
      if (id === this.requestId) {
        this.loading.set(false);
        this.monthPending.set('');
      }
    }
  }

  /**
   * Fetches the months on the chart in the background, nearest to the one on screen first, one at a time, so a
   * click on a bar or a month usually shows its figures instantly. Stops when the brand changes.
   */
  private async prefetch(brand: string) {
    if (this.prefetching === brand) return;
    this.prefetching = brand;
    try {
      await new Promise((resolve) => setTimeout(resolve, 600)); // let the page settle first
      const months = this.data()?.months ?? [];
      const here = Math.max(0, months.findIndex((m) => m.monthKey === this.loadedMonth()));
      const keys = months.map((m, i) => ({ key: m.monthKey, d: Math.abs(i - (this.loadedMonth() ? here : months.length - 1)) }))
        .sort((a, b) => a.d - b.d).slice(0, 13).map((m) => m.key);
      for (const key of keys) {
        if (this.brand() !== brand) return;
        if (this.cache.has(`${brand}\u0000${key}`)) continue;
        try {
          this.cache.set(`${brand}\u0000${key}`, await this.api.brandOverview(brand, key));
        } catch {
          return; // a failing server: stop quietly, clicks still fetch on demand
        }
      }
    } finally {
      if (this.prefetching === brand) this.prefetching = '';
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

  async openFullReport() {
    const brand = this.brand();
    if (!brand) return;
    this.repOpen.set(true);
    if (this.repFor === brand && this.repHtml()) return;
    this.repFor = brand;
    this.repHtml.set(''); this.repError.set(''); this.repPeriod.set('');
    try {
      const d = await this.api.brandReport(brand, [], false);
      if (this.repFor !== brand) return;
      const picked = d.availableMonths.filter((m) => d.selectedMonths.includes(m.monthKey));
      const short = (k: string) => SHORT_MONTHS[Number(k.slice(5, 7)) - 1];
      this.repPeriod.set(picked.length ? (picked.length === 1 ? `${short(picked[0].monthKey)} ${picked[0].monthKey.slice(0, 4)}` : `${short(picked[0].monthKey)}–${short(picked[picked.length - 1].monthKey)} ${picked[picked.length - 1].monthKey.slice(0, 4)}`) : '');
      this.repHtml.set(renderReport(d, { sections: {}, includeProfit: false, inputs: emptyInputs() }));
    } catch (error) {
      if (this.repFor === brand) { this.repError.set(error instanceof Error ? error.message : 'The report could not be made.'); this.repFor = ''; }
    }
  }

  exportFullReport() {
    const html = this.repHtml();
    if (html) openReportWindow(html, reportFileName(this.brand(), this.repPeriod()));
  }

  @HostListener('document:keydown.escape')
  closeFullReport() { this.repOpen.set(false); }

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


  // ---- Pro + Dark Products shelf: glass tabs (top products, best sellers in stock) and the product PDA ----

  private readonly auth = inject(AuthService);
  /** Product photos of the shown brand: lower-case product name -> version (changes when a photo is replaced). */
  readonly photos = signal<Map<string, { product: string; v: string }>>(new Map());
  readonly pda = computed(() => this.pdaView());
  readonly pdaPhase = signal<'' | 'boot' | 'live' | 'off'>('');
  readonly pdaOrigin = signal('50% 50%');
  readonly menu = signal<{ x: number; y: number } | null>(null);
  readonly photoMode = signal<'hg' | 'tc'>('hg');
  readonly photoNote = signal('');
  /** Seven copies of the cleaver outline, 2px apart in depth, so the wireframe reads as a solid knife while it turns. */
  readonly knifeLayers = [-6, -4, -2, 0, 2, 4, 6];
  private readonly pdaPick = signal<{ shelf: 't' | 'l'; i: number } | null>(null);
  readonly pdaKey = computed(() => {
    const p = this.pdaPick();
    return p && this.pdaPhase() !== 'off' ? p.shelf + p.i : '';
  });
  private pdaTimer: ReturnType<typeof setTimeout> | undefined;
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private photoBrand = '';

  readonly canPhoto = computed(() => this.auth.can('upload'));
  readonly shelfPeriod = computed(() => (this.loadedMonth() ? this.monthLabel(this.loadedMonth()) : this.latestPeriod() || 'latest upload'));

  /** Shelf name: without the brand in front and without a pack size in brackets at the end (the PDA shows the full name). */
  private shortName(name: string) {
    const brand = (this.data()?.brand || '').trim();
    let out = name.trim();
    if (brand && out.toLowerCase().startsWith(brand.toLowerCase() + ' ')) out = out.slice(brand.length + 1);
    out = out.replace(/\s*\([^)]*\)\s*$/, '');
    return out || name;
  }

  /** Font size that keeps the name on one line down the 150px tab (Geist Mono glyph ~0.64em with its spacing). */
  private tabFont(text: string) {
    return Math.max(6, Math.min(12.5, 150 / (Math.max(1, text.length) * 0.64)));
  }

  /** Days of stock at the last 30 days' pace: 60+ healthy, 15 to 60 reorder now, under 15 reorder urgently. */
  private cover(stock: number, sold30: number) {
    const days = sold30 > 0 ? stock / (sold30 / 30) : Infinity;
    const light = this.light();
    if (days >= 60) return { days, label: 'Healthy', color: light ? '#108A5E' : '#009E73' };
    if (days >= 15) return { days, label: 'Reorder now', color: light ? '#C79300' : '#F0E442' };
    return { days, label: 'Reorder urgently', color: light ? '#D2560A' : '#E69F00' };
  }

  readonly topTabs = computed(() => {
    const list = this.data()?.sales?.topProducts ?? [];
    const max = Math.max(1, ...list.map((p) => p.revenue));
    return list.map((p, i) => {
      const short = this.shortName(p.productName);
      return {
        full: p.productName, short, fs: this.tabFont(short), val: this.compactMoney(p.revenue),
        fill: Math.round((p.revenue / max) * 100),
        aria: `Top product ${i + 1}: ${p.productName}, ${money(p.revenue, 0)}. Open details`,
      };
    });
  });

  readonly lowTabs = computed(() => {
    const list = this.data()?.inventory?.topSellers ?? [];
    const max = Math.max(1, ...list.map((p) => p.unitsSold30));
    return list.map((p, i) => {
      const short = this.shortName(p.productName);
      return {
        full: p.productName, short, fs: this.tabFont(short), val: `${number(p.unitsSold30)} sold`,
        fill: Math.round((p.unitsSold30 / max) * 100), color: this.cover(p.stock, p.unitsSold30).color,
        aria: `Best seller ${i + 1}: ${p.productName}, ${number(p.unitsSold30)} sold, ${number(p.stock)} in stock. Open details`,
      };
    });
  });

  private pdaView() {
    const pick = this.pdaPick();
    const d = this.data();
    if (!pick || !d) return null;
    const top = d.sales?.topProducts ?? [];
    const low = d.inventory?.topSellers ?? [];
    const key = (n: string) => n.trim().toLowerCase();
    const photo = (name: string) => {
      const p = this.photos().get(key(name));
      return p ? this.api.productPhotoUrl(d.brand, p.product, p.v) : '';
    };
    const rank2 = String(pick.i + 1).padStart(2, '0');
    if (pick.shelf === 't') {
      const p = top[pick.i];
      if (!p) return null;
      const pct = Math.round((p.revenue / Math.max(1, top[0].revenue)) * 100);
      const twin = low.findIndex((x) => key(x.productName) === key(p.productName));
      const photoUrl = photo(p.productName);
      return {
        shelf: 'Top products', feed: 'sales', rank2, full: p.productName, photoUrl,
        knife: !photoUrl && /knife|cleaver/i.test(p.productName),
        scanTag: this.scanTag(photoUrl, p.productName),
        rows: [{ k: 'Revenue', v: money(p.revenue, 0) }, { k: 'Units sold', v: number(p.units) }, { k: 'Share of revenue', v: `${p.sharePct}%` }],
        status: '', statusColor: '',
        barLab: 'Vs top product', barVal: `${pct}%`, barPct: pct, barAria: `${pct}% of the number one product`,
        price: p.units > 0 ? money(p.revenue / p.units, 0) : '-',
        twinLabel: twin >= 0 ? `Also #${twin + 1} best seller` : '', twinShelf: 'l' as const, twinIndex: twin,
        go: 'Open in Sales', goLink: '/sales-performance',
      };
    }
    const p = low[pick.i];
    if (!p) return null;
    const c = this.cover(p.stock, p.unitsSold30);
    const days = Number.isFinite(c.days) ? Math.round(c.days) : null;
    const pct = days === null ? 100 : Math.min(100, Math.round((days / 60) * 100));
    const twin = top.findIndex((x) => key(x.productName) === key(p.productName));
    const photoUrl = photo(p.productName);
    return {
      shelf: 'Best sellers in stock', feed: 'stock', rank2, full: p.productName, photoUrl,
      knife: !photoUrl && /knife|cleaver/i.test(p.productName),
      scanTag: this.scanTag(photoUrl, p.productName),
      rows: [{ k: 'Sold, 30 days', v: number(p.unitsSold30) }, { k: 'In stock', v: number(p.stock) }, { k: 'Days of stock', v: days === null ? 'No sales' : number(days) }],
      status: c.label, statusColor: c.color,
      barLab: 'Days of stock vs 60-day target', barVal: days === null ? '-' : `${days} / 60`, barPct: pct,
      barAria: days === null ? 'No sales in the last 30 days' : `${days} days of stock, target 60`,
      price: p.price ? money(p.price, 0) : '-',
      twinLabel: twin >= 0 ? `Also #${twin + 1} top product` : '', twinShelf: 't' as const, twinIndex: twin,
      go: 'Open in Inventory', goLink: '/inventory',
    };
  }

  private scanTag(photoUrl: string, name: string) {
    if (photoUrl) return 'Item scan // product photo';
    if (/knife|cleaver/i.test(name)) return 'Item scan // cleaver, 3D wireframe';
    return this.canPhoto() ? 'Item scan // right-click to add a photo' : 'Item scan // no photo yet';
  }

  /** Opens the PDA from a tab: it flies out of that tab, boots (screen on, three lines, loader), then shows the product. */
  openPda(shelf: 't' | 'l', i: number, event?: Event) {
    clearTimeout(this.holdTimer);
    clearTimeout(this.pdaTimer);
    const tab = event?.currentTarget as HTMLElement | undefined;
    const card = tab?.closest('.ps-card') as HTMLElement | null;
    if (tab && card) {
      const c = card.getBoundingClientRect();
      const r = tab.getBoundingClientRect();
      // the PDA box is 90% x 70% of the card, from 5% / 15%
      const ox = ((r.left + r.width / 2 - c.left - c.width * 0.05) / (c.width * 0.9)) * 100;
      const oy = ((r.top + r.height / 2 - c.top - c.height * 0.15) / (c.height * 0.7)) * 100;
      this.pdaOrigin.set(`${ox.toFixed(1)}% ${oy.toFixed(1)}%`);
    } else {
      this.pdaOrigin.set('50% 50%');
    }
    this.menu.set(null);
    this.photoNote.set('');
    this.pdaPick.set({ shelf, i });
    const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.pdaPhase.set(reduce ? 'live' : 'boot');
    if (!reduce) {
      this.pdaTimer = setTimeout(() => {
        this.pdaPhase.set('live');
        setTimeout(() => (document.querySelector('.ps-x') as HTMLElement | null)?.focus(), 0);
      }, 1800);
    }
  }

  /** Hovering a tab fills its glass; when full (1.25s) the PDA opens by itself. Leaving earlier cancels it. */
  holdTab(shelf: 't' | 'l', i: number, event: Event) {
    clearTimeout(this.holdTimer);
    if (this.pdaPick()) return;
    const target = event.currentTarget;
    this.holdTimer = setTimeout(() => this.openPda(shelf, i, { currentTarget: target } as unknown as Event), 1250);
  }

  letGoTab() {
    clearTimeout(this.holdTimer);
  }

  jumpPda(shelf: 't' | 'l', i: number) {
    if (i < 0) return;
    this.menu.set(null);
    this.photoNote.set('');
    this.pdaPick.set({ shelf, i });
  }

  closePda() {
    if (!this.pdaPick() || this.pdaPhase() === 'off') return;
    clearTimeout(this.pdaTimer);
    this.menu.set(null);
    this.pdaPhase.set('off');
    this.pdaTimer = setTimeout(() => {
      this.pdaPick.set(null);
      this.pdaPhase.set('');
    }, 520);
  }

  /** Right-click on the scan panel: a small menu to upload, show or remove the product photo (people who may upload). */
  photoMenu(event: MouseEvent) {
    if (!this.canPhoto()) return;
    event.preventDefault();
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.menu.set({
      x: Math.max(4, Math.min(event.clientX - box.left, box.width - 200)),
      y: Math.max(4, Math.min(event.clientY - box.top, box.height - 110)),
    });
  }

  togglePhotoMode() {
    this.photoMode.update((m) => (m === 'hg' ? 'tc' : 'hg'));
    this.menu.set(null);
  }

  async photoChosen(event: Event, product: string) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    const brand = this.data()?.brand;
    if (!file || !brand) return;
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { this.photoNote.set('Use a JPEG, PNG or WebP photo'); return; }
    if (file.size > 5 * 1024 * 1024) { this.photoNote.set('A photo can be at most 5 MB'); return; }
    this.photoNote.set('Uploading photo …');
    try {
      const saved = await this.api.uploadProductPhoto(brand, product, file);
      const next = new Map(this.photos());
      next.set(saved.product.trim().toLowerCase(), saved);
      this.photos.set(next);
      this.photoNote.set('');
    } catch (err) {
      this.photoNote.set(err instanceof Error ? err.message : 'The photo could not be saved');
    }
  }

  async removePhoto(product: string) {
    const brand = this.data()?.brand;
    this.menu.set(null);
    if (!brand) return;
    try {
      await this.api.removeProductPhoto(brand, product);
      const next = new Map(this.photos());
      next.delete(product.trim().toLowerCase());
      this.photos.set(next);
    } catch (err) {
      this.photoNote.set(err instanceof Error ? err.message : 'The photo could not be removed');
    }
  }

  /** Which products of the brand have a photo (once per brand; uploads and removals update the map in place). */
  private async loadPhotos(brand: string) {
    if (!brand || brand === this.photoBrand) return;
    this.photoBrand = brand;
    this.photos.set(new Map());
    try {
      const res = await this.api.productPhotos(brand);
      if (this.photoBrand !== brand) return;
      this.photos.set(new Map(res.photos.map((p) => [p.product.trim().toLowerCase(), p])));
    } catch {
      // No photos table yet (db/product-photos.sql not run) or offline: the shelf just shows the wireframes.
    }
  }

  dateText(date: string | null) {
    return date ? this.formatDate(date) : '';
  }

  private formatDate(date: string) {
    const [year, month, day] = date.split('-').map(Number);
    return year && month && day ? `${day} ${SHORT_MONTHS[month - 1]} ${year}` : date;
  }
}
