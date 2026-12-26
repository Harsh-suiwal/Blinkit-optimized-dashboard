import { Component, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../core/auth.service';
import { MvBusyDirective } from '../shared/mv-busy.directive';
import { MvRollComponent } from '../shared/mv-roll.component';
import { ApiService } from '../core/api.service';
import { money, number, shortDate } from '../core/formatters';
import { BrandOverview, SalesMonth } from '../core/models';
import { usePageNote } from '../core/page-note';
import { UiStateService } from '../core/ui-state.service';
import { SleekOverviewComponent } from './sleek-overview.component';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** A card's second line: a change vs last month (up / down) or a plain note. */
interface KpiNote { text: string; tone: '' | 'up' | 'down'; }

/**
 * One brand's dashboard for client meetings: headline numbers, monthly revenue, top cities,
 * top products and best sellers, for the brand picked in the sidebar. Shows no other brand.
 * Every headline card opens its detail page.
 */
@Component({
  selector: 'app-brand-overview-page',
  imports: [RouterLink, MvRollComponent, MvBusyDirective, SleekOverviewComponent],
  template: `
    @if (ui.modern()) {
    <!-- ===== Modern v3 Overview (Dec 2026): greeting, revenue card, top cities, ROAS gauge, stock donut, best sellers ===== -->
    <div class="mv-page mv-ov">
      <section class="mv-greet mv-chrome">
        <div class="mv-greet-txt mv-rise">
          <h1>Hello, {{ firstName() }}!</h1>
          @if (brand()) { <p>Here's how <b>{{ brand() }}</b> is doing on Blinkit {{ loadedMonth() ? 'in ' + monthLabel(loadedMonth()) : 'this month' }}.</p> }
          @else { <p>Pick a brand to see how it is doing on Blinkit.</p> }
        </div>
        @if (data()) {
          <label class="mv-pill mv-month" title="Month shown">
            <span class="mv-pill-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h16"/></svg></span>
            <mv-roll [v]="monthPillLabel()" />
            <svg class="mv-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6l6 -6"/></svg>
            <select class="mv-overlay" aria-label="Month shown" [value]="selectedMonth()" (change)="selectMonth($event)">
              <option value="" [selected]="selectedMonth() === ''">{{ latestOptionLabel() }}</option>
              @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ m.label }}{{ m.partial ? ' (partial)' : '' }}</option> }
            </select>
          </label>
          <a class="mv-pill mv-black" routerLink="/reports" mvBusy><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg><span>Full report</span></a>
        }
      </section>
      @if (error()) { <p class="mv-error">{{ error() }}</p> }

      @if (!brand()) {
        <section class="mv-card mv-empty">
          <h2>Choose a brand to open its dashboard</h2>
          @if (brands().length) {
            <div class="mv-chips">@for (name of brands(); track name) { <button type="button" class="mv-pill" (click)="ui.setBrand(name)">{{ name }}</button> }</div>
          } @else { <p class="mv-muted">No brands yet. Upload a sales, inventory or campaign report first.</p> }
        </section>
      } @else if (!data()) {
        <section class="mv-ov-grid" aria-busy="true">
          <div class="mv-card mv-hero mv-wait"></div><div class="mv-card mv-dark mv-wait"></div>
          <div class="mv-card mv-wait"></div><div class="mv-card mv-wait"></div><div class="mv-card mv-wait"></div>
        </section>
      } @else {
        @if (data(); as d) {
        <section class="mv-ov-grid" [class.mv-refresh]="loading()">
          <!-- Revenue: 3 pastel tiles + this year vs last year -->
          <div class="mv-card mv-hero">
            <div class="mv-tiles">
              <a class="mv-tile mv-sk mv-lav" routerLink="/sales-performance" style="--d:.05s">
                <span class="mv-tile-lbl"><i aria-hidden="true">₹</i>Revenue</span>
                <span class="mv-tile-row"><b><mv-roll [v]="d.sales ? money(d.sales.totalRevenue, 0) : '-'" /></b>@if (revenueNote().tone) {<em><mv-roll [v]="mvPill(revenueNote())" /></em>}</span>
              </a>
              <a class="mv-tile mv-sk mv-pink" routerLink="/sales-performance" style="--d:.12s">
                <span class="mv-tile-lbl"><i aria-hidden="true">#</i>Units sold</span>
                <span class="mv-tile-row"><b><mv-roll [v]="d.sales ? number(d.sales.totalUnits) : '-'" /></b>@if (unitsNote().tone) {<em><mv-roll [v]="mvPill(unitsNote())" /></em>}</span>
              </a>
              <a class="mv-tile mv-sk mv-blue" routerLink="/campaign-analysis" style="--d:.19s">
                <span class="mv-tile-lbl"><i aria-hidden="true">Ad</i>Ad spend</span>
                <span class="mv-tile-row"><b><mv-roll [v]="d.campaign ? money(d.campaign.adSpend, 0) : '-'" /></b>@if (d.campaign?.roas) {<em><mv-roll [v]="d.campaign?.roas + 'x ROAS'" /></em>}</span>
              </a>
            </div>
            <div class="mv-chart">
              <div class="mv-head">
                <h2>Revenue by month</h2>
                <div class="mv-seg" role="group" aria-label="Months shown" [style.--i]="mvRanges.indexOf(mvRange())" [style.--n]="mvRanges.length">
                  <i class="mv-seg-ind" aria-hidden="true"></i>
                  @for (r of mvRanges; track r) { <button type="button" [class.on]="mvRange() === r" [attr.aria-pressed]="mvRange() === r" (click)="mvRange.set(r)">{{ r }}</button> }
                </div>
              </div>
              @if (mvChart(); as c) {
                <div class="mv-plot">
                  <div class="mv-yaxis" aria-hidden="true">@for (t of c.ticks; track mvRange() + $index) { <span [style.top.%]="t.pos">{{ money(t.value, 0) }}</span> }</div>
                  <div class="mv-plot-main">
                    <div class="mv-plot-area" (mouseleave)="mvHover.set(-1)">
                      <svg viewBox="0 0 640 200" preserveAspectRatio="none" role="img" [attr.aria-label]="c.label">
                        <defs><linearGradient id="mvfade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8F8BD3" stop-opacity=".28"/><stop offset="1" stop-color="#8F8BD3" stop-opacity="0"/></linearGradient></defs>
                        <path class="mv-grid" d="M0 5H640M0 52.5H640M0 100H640M0 147.5H640M0 195H640"/>
                        @for (k of [mvRange() + d.brand]; track k) {
                          <g class="mv-draw">
                            <path class="mv-fill" [attr.d]="c.fill" fill="url(#mvfade)"/>
                            @if (c.prev) { <path class="mv-l2" [attr.d]="c.prev"/> }
                            <path class="mv-l1" [attr.d]="c.cur"/>
                          </g>
                        }
                        <path class="mv-guide" [attr.d]="'M' + c.hover.x + ' ' + c.hover.y + 'V195'"/>
                      </svg>
                      <span class="mv-dot" [style.left.%]="c.hover.xp" [style.top.%]="c.hover.yp"></span>
                      <div class="mv-tip" [class.right]="c.hover.xp < 40" [style.left.%]="c.hover.xp">
                        <div class="mv-tip-m">{{ c.hover.label }}</div>
                        <div class="mv-tip-v"><i></i>{{ money(c.hover.value, 0) }} <small>{{ c.hover.year }}</small></div>
                        @if (c.hover.prev !== null) { <div class="mv-tip-p"><i></i>{{ money(c.hover.prev, 0) }} <small>{{ c.hover.year - 1 }}</small></div> }
                      </div>
                      <div class="mv-hit" [style.grid-template-columns]="'repeat(' + c.points.length + ', 1fr)'">
                        @for (p of c.points; track p.key; let i = $index) { <span (mouseenter)="mvHover.set(i)"></span> }
                      </div>
                    </div>
                    <div class="mv-xaxis" aria-hidden="true" [style.grid-template-columns]="'repeat(' + c.points.length + ', minmax(0, 1fr))'">
                      @for (p of c.points; track mvRange() + p.key) { <span>{{ p.tick }}</span> }
                    </div>
                  </div>
                </div>
              } @else {
                <p class="mv-muted mv-center">Upload sales reports for a few months to see the trend.</p>
              }
            </div>
          </div>

          <!-- Top cities: bubbles sized by rank, all five in a moving strip -->
          <div class="mv-card mv-dark mv-cities">
            <div class="mv-head"><h2>Top cities</h2><a class="mv-pill mv-white" routerLink="/sales-performance">See all</a></div>
            @if (mvBubbles().length) {
              <div class="mv-bubbles" role="img" [attr.aria-label]="mvCitiesLabel()">
                @for (b of mvBubbles(); track b.name) {
                  <div class="mv-bub" [class.mv-gold]="$first" [title]="b.title" [style.left.px]="b.x" [style.top.px]="b.y" [style.width.px]="b.s" [style.height.px]="b.s" [style.background]="b.bg" [style.--d]="b.d" aria-hidden="true">
                    <span class="mv-bub-v" [style.font-size.px]="b.fs">{{ b.share }}</span><span class="mv-bub-n" [style.font-size.px]="b.ns">{{ b.name }}</span>
                  </div>
                }
              </div>
              <div class="mv-marq-wrap" aria-hidden="true"><div class="mv-marq">
                @for (c of mvChips(); track $index) { <span class="mv-mchip"><i [style.background]="c.bg">{{ c.share }}</i>{{ c.name }} · {{ c.value }}</span> }
              </div></div>
            } @else { <p class="mv-muted mv-center">No sales report yet.</p> }
          </div>

          <!-- Ads: ROAS gauge -->
          <a class="mv-card mv-ads" routerLink="/campaign-analysis">
            <div class="mv-head"><h2>Ads</h2><span class="mv-tag mv-tag-black">{{ d.campaign ? d.campaign.periodLabel : 'Return on ad spend' }}</span></div>
            @if (d.campaign; as c) {
              <div class="mv-gauge">
                <svg viewBox="0 0 240 132" role="img" [attr.aria-label]="'Return on ad spend ' + (c.roas ?? 'n/a') + 'x'">
                  <defs><linearGradient id="mvg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7FA6F5"/><stop offset="1" stop-color="#2F5FD0"/></linearGradient></defs>
                  <path d="M20 120A100 100 0 0 1 220 120" fill="none" stroke="rgba(255,255,255,.7)" stroke-width="20" stroke-linecap="round"/>
                  <path class="mv-gauge-arc" [style.stroke-dasharray]="mvGauge() + ' 400'" d="M20 120A100 100 0 0 1 220 120" fill="none" stroke="url(#mvg)" stroke-width="20" stroke-linecap="round"/>
                </svg>
                <div class="mv-gauge-v"><mv-roll [v]="c.roas === null ? 'n/a' : c.roas + 'x'" /></div>
              </div>
              <div class="mv-mini2">
                <div><span>Spent</span><b><mv-roll [v]="money(c.adSpend, 0)" /></b></div>
                <div><span>Sales from ads</span><b><mv-roll [v]="money(c.sales, 0)" /></b></div>
              </div>
            } @else { <p class="mv-muted mv-center">{{ loadedMonth() ? 'No ads data for ' + monthLabel(loadedMonth()) : 'No campaign report yet' }}</p> }
          </a>

          <!-- Stock: donut of listings + the products running out first -->
          <div class="mv-card mv-stock">
            <div class="mv-head"><h2>Stock</h2>@if (d.inventory; as inv) { <span class="mv-tag" [class.mv-tag-red]="inv.outOfStock + inv.lowStock > 0" [class.mv-tag-green]="inv.outOfStock + inv.lowStock === 0">{{ inv.outOfStock + inv.lowStock > 0 ? (inv.outOfStock + inv.lowStock) + ' need you' : 'All good' }}</span> }</div>
            @if (d.inventory; as inv) {
              <div class="mv-stock-body">
                <a class="mv-donut" routerLink="/inventory">
                  <svg viewBox="0 0 156 156" role="img" [attr.aria-label]="mvDonutLabel()">
                    <g class="mv-spin">@for (s of mvDonut(); track s.t) { <circle class="mv-seg-c" cx="78" cy="78" r="62" fill="none" [attr.stroke]="s.c" stroke-width="18" [attr.stroke-dasharray]="s.da" [attr.stroke-dashoffset]="s.off"><title>{{ s.t }}</title></circle> }</g>
                  </svg>
                  <span class="mv-donut-c"><b><mv-roll [v]="number(inv.productCount)" /></b><small>products</small></span>
                </a>
                <div class="mv-alerts">
                  @for (a of mvAlerts(); track a.name) {
                    <a class="mv-alert" routerLink="/inventory" [style.background]="a.tint" [title]="a.full">
                      <span class="mv-av" [style.color]="a.fg">{{ a.init }}</span>
                      <span class="mv-alert-t"><b>{{ a.name }}</b><small [style.color]="a.fg">{{ a.tag }}</small></span>
                    </a>
                  } @empty { <p class="mv-muted">Every best seller has stock for 2 weeks or more.</p> }
                </div>
              </div>
            } @else { <p class="mv-muted mv-center">No stock report has been uploaded yet.</p> }
          </div>

          <!-- Best sellers podium -->
          <div class="mv-card mv-podium-card">
            <div class="mv-head"><h2>Best sellers</h2><a class="mv-pill" routerLink="/sales-performance">See all</a></div>
            @if (mvPodium().length) {
              <div class="mv-podium">
                @for (p of mvPodium(); track p.name) {
                  <div class="mv-pod-col" [title]="p.full">
                    @if (p.first) { <svg class="mv-crown" width="26" height="20" viewBox="0 0 26 20" aria-hidden="true"><path d="M2 17L4 5l6 6l3 -9l3 9l6 -6l2 12z" fill="#FFD84D" stroke="#C99A00" stroke-width="1.2" stroke-linejoin="round"/></svg> }
                    <span class="mv-pod-av" [style.background]="p.bg">{{ p.init }}</span>
                    <span class="mv-pod-n">{{ p.name }}</span>
                    <span class="mv-pod-u">{{ p.units }} sold</span>
                    <div class="mv-pod" [class.mv-pod-1]="p.first" [style.height.px]="p.h" [style.--d]="p.d">
                      <b>{{ p.rank }}</b><small><mv-roll [v]="p.rev" /></small>
                    </div>
                  </div>
                }
              </div>
            } @else { <p class="mv-muted mv-center">No sales report yet.</p> }
          </div>
        </section>
        }
      }
    </div>
    } @else if (ui.sleek() && brand()) {
    <!-- Sleek look (Dec 2026): same data, its own cards. -->
    <app-sleek-overview [brand]="brand()" [data]="data()" [loading]="loading()" [error]="error()" [selectedMonth]="selectedMonth()" [loadedMonth]="loadedMonth()"
      [monthOptions]="monthOptions()" [trendMonths]="trendMonths()" (monthChange)="pickMonth($event)" />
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
        <section class="kpi-row" aria-label="Headline numbers" [class.is-loading]="loading()">
          <a class="card overview-card-link" routerLink="/sales-performance" title="Open sales">
            <div class="card-label">Revenue</div>
            <div class="card-value">{{ d.sales ? money(d.sales.totalRevenue, 0) : '-' }}</div>
            <span class="kpi-note" [class.up]="revenueNote().tone === 'up'" [class.down]="revenueNote().tone === 'down'">{{ revenueNote().text }}</span>
          </a>
          <a class="card overview-card-link" routerLink="/sales-performance" title="Open sales">
            <div class="card-label">Units sold</div>
            <div class="card-value">{{ d.sales ? number(d.sales.totalUnits) : '-' }}</div>
            <span class="kpi-note" [class.up]="unitsNote().tone === 'up'" [class.down]="unitsNote().tone === 'down'">{{ unitsNote().text }}</span>
          </a>
          <a class="card overview-card-link" routerLink="/inventory" title="Open stock">
            <div class="card-label">Units in stock <span class="stock-tag">Current stock</span></div>
            <div class="card-value">{{ d.inventory ? number(d.inventory.totalStock) : '-' }}</div>
            @if (d.inventory; as inv) {
              <span class="kpi-note" [class.down]="inv.outOfStock > 0" [class.up]="inv.outOfStock === 0">{{ inv.outOfStock > 0 ? number(inv.outOfStock) + ' out of stock' : 'Nothing out of stock' }}</span>
            } @else {
              <span class="kpi-note">No stock report yet</span>
            }
          </a>
          <a class="card overview-card-link" routerLink="/campaign-analysis" title="Open advertising">
            <div class="card-label">Return on ad spend</div>
            <div class="card-value">{{ d.campaign ? (d.campaign.roas === null ? 'n/a' : d.campaign.roas + 'x') : '-' }}</div>
            @if (d.campaign; as c) {
              <span class="kpi-note">{{ money(c.adSpend, 0) }} spent in {{ c.periodLabel }}</span>
            } @else {
              <span class="kpi-note">{{ loadedMonth() ? 'No ads data for ' + monthLabel(loadedMonth()) : 'No campaign report yet' }}</span>
            }
          </a>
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
        </section>

        <section class="overview-panels">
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
        </section>

        @if (d.campaign; as c) {
          @if (c.bestCampaign; as best) {
            <p class="overview-note-row">Best campaign in {{ c.periodLabel }}: <strong>{{ best.name }}</strong>, returning {{ best.roas }}x its spend.</p>
          }
        }
        <div class="overview-end" aria-hidden="true"></div>
      }
    }
    }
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

  // ===== Modern v3 (Dec 2026) =====
  readonly auth = inject(AuthService);
  /** First name of the signed-in person: first word of their name, else the part of the email before the @. */
  readonly firstName = computed(() => {
    const u = this.auth.user();
    return (u?.name || '').trim().split(/\s+/)[0] || (u?.email || '').split('@')[0] || 'there';
  });
  readonly monthPillLabel = computed(() => (this.selectedMonth() ? this.monthLabel(this.selectedMonth()) : this.latestPeriod() || 'Latest upload'));
  readonly mvRanges = ['6M', '12M', 'All'] as const;
  readonly mvRange = signal<'6M' | '12M' | 'All'>('12M');
  readonly mvHover = signal(-1);

  /** "+9.5% vs Oct" -> "↗ 9.5%" for the black pill on a tile. */
  mvPill(n: KpiNote) {
    const pct = n.text.replace(/^[+-]/, '').replace(/ vs .*/, '');
    return (n.tone === 'up' ? '↗ ' : n.tone === 'down' ? '↘ ' : '') + pct;
  }

  /** Revenue by month: this year's line, the same months a year earlier as the faint line (not on All), full rupee axis. */
  readonly mvChart = computed(() => {
    const all = this.data()?.months ?? [];
    if (all.length < 2) return null;
    const range = this.mvRange();
    const shown = range === 'All' ? all : all.slice(-(range === '6M' ? 6 : 12));
    if (shown.length < 2) return null;
    const byKey = new Map(all.map((m) => [m.monthKey, m.revenue]));
    const prev = shown.map((m) => (range === 'All' ? null : byKey.get(`${Number(m.monthKey.slice(0, 4)) - 1}${m.monthKey.slice(4)}`) ?? null));
    const max = Math.max(1, ...shown.map((m) => m.revenue), ...prev.map((v) => v ?? 0));
    const mag = Math.pow(10, Math.floor(Math.log10(max / 4)));
    const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s * 4 >= max) ?? 10 * mag;
    const top = step * 4;
    const n = shown.length;
    const X = (i: number) => (640 * i) / (n - 1);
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
      return { key: m.monthKey, tick: i % every === 0 ? SHORT_MONTHS[mm - 1] + (n > 12 ? ` ${m.monthKey.slice(2, 4)}` : '') : '' };
    });
    const picked = shown.findIndex((m) => m.monthKey === this.loadedMonth());
    const hi = this.mvHover() >= 0 && this.mvHover() < n ? this.mvHover() : picked >= 0 ? picked : n - 1;
    const hm = shown[hi];
    const hover = {
      x: pts[hi].x.toFixed(1), y: pts[hi].y.toFixed(1), xp: (pts[hi].x / 640) * 100, yp: (pts[hi].y / 200) * 100,
      label: hm.label.split(' ')[0], value: hm.revenue, prev: prev[hi], year: Number(hm.monthKey.slice(0, 4)),
    };
    return {
      cur, fill: `${cur}L${X(n - 1).toFixed(1)} 195L0 195Z`, prev: prevPath, points, hover,
      ticks: [4, 3, 2, 1, 0].map((k) => ({ value: (top * k) / 4, pos: ((5 + 190 * (1 - k / 4)) / 200) * 100 })),
      label: shown.map((m) => `${m.label}: ${money(m.revenue, 0)}`).join('; '),
    };
  });

  /** Top cities as bubbles: size by rank, the biggest glows gold. Slots fit the 400px card. */
  readonly mvBubbles = computed(() => {
    const slots = [
      { s: 124, x: 14, y: 6, fs: 30, ns: 13, bg: '#FFD84D', d: '0s' },
      { s: 104, x: 150, y: 0, fs: 26, ns: 12, bg: '#F7D6DF', d: '-1.2s' },
      { s: 88, x: 266, y: 52, fs: 22, ns: 11.5, bg: '#CFDCF4', d: '-2.4s' },
      { s: 74, x: 128, y: 118, fs: 19, ns: 11, bg: '#DCEFE4', d: '-3.1s' },
      { s: 64, x: 222, y: 148, fs: 17, ns: 10, bg: '#F6E7C8', d: '-1.8s' },
      { s: 52, x: 40, y: 148, fs: 14, ns: 10, bg: '#D9D6F5', d: '-4s' },
    ];
    return (this.data()?.sales?.topCities ?? []).slice(0, slots.length).map((c, i) => ({
      ...slots[i], name: c.city, share: `${Math.round(c.sharePct)}%`, title: `${c.city}: ${money(c.revenue, 0)}, ${c.sharePct}% of revenue`,
    }));
  });
  readonly mvCitiesLabel = computed(() => (this.data()?.sales?.topCities ?? []).map((c) => `${c.city} ${c.sharePct}%`).join(', ') + ' of revenue');
  /** The moving strip under the bubbles: every top city with its revenue, twice so the loop is seamless. */
  readonly mvChips = computed(() => {
    const tints = ['#FFD84D', '#F7D6DF', '#CFDCF4', '#DCEFE4', '#F6E7C8', '#D9D6F5'];
    const chips = (this.data()?.sales?.topCities ?? []).map((c, i) => ({ name: c.city, share: `${Math.round(c.sharePct)}%`, value: this.compactMoney(c.revenue), bg: tints[i % tints.length] }));
    return [...chips, ...chips, ...chips];
  });
  /** Gauge arc length: 5x ROAS fills the half circle (314 = its length). */
  readonly mvGauge = computed(() => Math.round((Math.min(5, Math.max(0, this.data()?.campaign?.roas ?? 0)) / 5) * 314));
  /** Listings by stock state (the overview only knows in stock / low / out). */
  readonly mvDonut = computed(() => {
    const inv = this.data()?.inventory;
    if (!inv || !inv.listingCount) return [];
    const ok = Math.max(0, inv.listingCount - inv.lowStock - inv.outOfStock);
    const parts: [string, number, string][] = [['In stock', ok, '#2E9E6A'], ['Running low', inv.lowStock, '#E8A317'], ['Out of stock', inv.outOfStock, '#D64545']];
    const C = 2 * Math.PI * 62;
    const gap = parts.filter((p) => p[1] > 0).length > 1 ? 3 : 0;
    let acc = 0;
    return parts.filter((p) => p[1] > 0).map(([t, n, c]) => {
      const len = (n / inv.listingCount) * C;
      const seg = { c, t: `${t}: ${n} ${n === 1 ? 'listing' : 'listings'}`, da: `${Math.max(len - gap, 1).toFixed(1)} ${C.toFixed(1)}`, off: (-acc).toFixed(1) };
      acc += len;
      return seg;
    });
  });
  readonly mvDonutLabel = computed(() => `${this.data()?.inventory?.listingCount ?? 0} listings: ` + this.mvDonut().map((s) => s.t).join(', '));
  /** The 3 best sellers that run out first (days of stock at the last 30 days' pace), under 30 days only. */
  readonly mvAlerts = computed(() => {
    const sellers = this.data()?.inventory?.topSellers ?? [];
    return sellers
      .filter((p) => p.unitsSold30 > 0)
      .map((p) => ({ p, days: p.stock / (p.unitsSold30 / 30) }))
      .filter((x) => x.days < 30)
      .sort((a, b) => a.days - b.days)
      .slice(0, 3)
      .map(({ p, days }) => {
        const out = p.stock <= 0;
        const d = Math.max(1, Math.round(days));
        const tone = out ? ['#FDE8E8', '#B42318'] : days < 15 ? ['#FDEBDD', '#A8430A'] : ['#FBF1D3', '#7A5900'];
        return {
          name: this.shortName(p.productName), full: p.productName, init: this.initials(p.productName),
          tag: out ? 'Out of stock' : `${d} ${d === 1 ? 'day' : 'days'} of stock left`, tint: tone[0], fg: tone[1],
        };
      });
  });
  /** Best sellers podium: 2nd, 1st, 3rd by revenue. */
  readonly mvPodium = computed(() => {
    const top = (this.data()?.sales?.topProducts ?? []).slice(0, 3);
    const look = [
      { bg: '#D9D6F5', h: 124, d: '.1s' },
      { bg: '#F7D6DF', h: 92, d: '.25s' },
      { bg: '#CFDCF4', h: 70, d: '.4s' },
    ];
    const ranked = top.map((p, i) => ({
      rank: String(i + 1), first: i === 0, name: this.shortName(p.productName), full: `${p.productName}: ${money(p.revenue, 0)}`,
      init: this.initials(p.productName), units: number(p.units), rev: this.compactMoney(p.revenue), ...look[i],
    }));
    return ranked.length === 3 ? [ranked[1], ranked[0], ranked[2]] : ranked;
  });

  /** "Stainless Steel Spoon Set of 6" -> "Stainless Steel Spoon" (first 3 words). */
  shortName(name: string) {
    const words = name.replace(/\(.*?\)/g, '').trim().split(/\s+/);
    return words.slice(0, 3).join(' ');
  }

  initials(name: string) {
    const words = name.replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
    return ((words[0]?.[0] ?? '?') + (words[1]?.[0] ?? '')).toUpperCase();
  }

  constructor() {
    effect(() => {
      const brand = this.ui.focusedBrand();
      untracked(() => {
        // A new brand starts on its latest upload (Sleek: on the month picked here, on Sales or on Advertising, if any).
        const month = this.ui.sleek() ? this.ui.pickedMonth() : '';
        this.selectedMonth.set(month);
        void this.load(brand, month);
      });
    });
    usePageNote(() => {
      const d = this.data();
      const dates = [['sales', d?.sales?.date], ['ads', d?.campaign?.date], ['stock', d?.inventory?.date]].filter(([, date]) => date);
      return dates.length ? `Last updated: ${dates.map(([name, date], i) => `${name} ${shortDate(date, i === dates.length - 1)}`).join(', ')}` : '';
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
      let result = await this.api.brandOverview(brand, month);
      if (this.ui.sleek() && id === this.requestId) {
        const own = this.sleekMonth(result, month);
        if (own !== month) {
          month = own;
          result = await this.api.brandOverview(brand, month);
          if (id === this.requestId) this.selectedMonth.set(month);
        }
      }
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
    this.showMonth((event.target as HTMLSelectElement).value);
  }

  /**
   * Sleek shows one month everywhere on the page. A picked month this brand has no sales for gives way to the latest
   * upload, and the latest upload is read as its own month when the newest ads report is for another one.
   */
  private sleekMonth(d: BrandOverview, month: string) {
    if (month) return d.months.some((m) => m.monthKey === month) ? month : '';
    const latest = d.sales?.to?.slice(0, 7) ?? '';
    return d.campaign && d.campaign.periodKey !== latest && d.months.some((m) => m.monthKey === latest) ? latest : '';
  }

  /** Sleek: the month picked here is also the one Sales and Advertising open on. */
  pickMonth(month: string) {
    this.ui.pickedMonth.set(month);
    this.showMonth(month);
  }

  showMonth(month: string) {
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