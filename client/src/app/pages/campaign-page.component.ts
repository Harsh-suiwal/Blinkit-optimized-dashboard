import { Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MvRollComponent } from '../shared/mv-roll.component';
import { MvBusyDirective } from '../shared/mv-busy.directive';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { AdStockCheck, buildAdStockCheck, buildNonPerforming, NonPerformingCheck, readHiddenFeeders } from '../core/ad-stock-check';
import { selectionTotals } from '../core/campaign-selection';
import { adsCoverage, brandFor, compareValues, dayRange, money, monthOption, number, shortDate } from '../core/formatters';
import {
  CampaignBrandRow, CampaignDailyPoint, CampaignDailyRow, CampaignKeywords, CampaignPeriod, CampaignRow, CampaignSheetFilter,
  CampaignSheetType, CampaignSummary, CampaignTargetingRow, CampaignUploadPlanItem, CampaignUploadPreview, CampaignUploadResult,
  ProductRow,
} from '../core/models';
import { usePageNote } from '../core/page-note';
import { UiStateService } from '../core/ui-state.service';
import { BrandFilterComponent, mergeKnownBrands } from '../shared/brand-filter.component';
import { BrandNoDataComponent } from '../shared/brand-no-data.component';
import { ClearDataDialogComponent } from '../shared/clear-data-dialog.component';
import { dayLabels } from '../shared/day-axis';
import { UploadBoxComponent, UploadContext, UploadResult, UploadRun } from '../shared/upload-box.component';

/** One campaign (by name) waiting for a brand; detail lists the sheet(s) and ID(s) it appears under. */
interface UnresolvedItem { campaignName: string; detail: string; }

/** The three columns that can show direct / indirect, the table's two edges, and the right-click menu they open. */
type SplitKey = 'atc' | 'qtySold' | 'sales';
type MenuKind = 'left' | 'right' | SplitKey;
type TrendKey = 'adSpend' | 'impressions' | 'atc' | 'qtySold' | 'sales' | 'roas';
/** A number column of the campaign table: what it shows, and the value it sorts by (null sorts last). */
interface NumCol { key: string; label: string; splittable?: boolean; cell: (row: CampaignRow) => string; value: (row: CampaignRow) => number | null; }

const SHEET_LABELS: Record<CampaignSheetFilter, string> = {
  ALL: 'All',
  PRODUCT_BOOSTING: 'Product Boosting',
  PRODUCT_RECOMMENDATION: 'Product Recommendation',
};

@Component({
  selector: 'app-campaign-page',
  imports: [FormsModule, BrandFilterComponent, BrandNoDataComponent, ClearDataDialogComponent, UploadBoxComponent, MvRollComponent, MvBusyDirective],
  template: `
    @if (ui.modern()) {
    <section class="mv-titlebar mv-chrome">
      <div class="mv-title"><h1>Advertising</h1><p>{{ lastUpdated() }}</p></div>
      @if (!noBrandData()) {
        <label class="mv-search"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="M21 21l-6 -6"/></svg><input type="search" aria-label="Search campaigns" placeholder="Search campaign" [ngModel]="query()" (ngModelChange)="query.set($event)"></label>
        <div class="mv-strip" role="tablist" aria-label="Campaign type">@for (tab of sheetTabs; track tab) { <button type="button" role="tab" [class.on]="sheetType() === tab" [attr.aria-selected]="sheetType() === tab" (click)="changeSheetType(tab)">{{ sheetLabel(tab) }}</button> }</div>
        <label class="mv-pill mv-month" title="Period"><span class="mv-pill-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h16"/></svg></span><mv-roll [v]="periodLabel()" /><svg class="mv-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6l6 -6"/></svg>
          <select class="mv-overlay" aria-label="Period" [ngModel]="selectedPeriod()" (ngModelChange)="changePeriod($event)">@for (period of periods(); track period.periodKey) { <option [value]="period.periodKey">{{ period.periodLabel }}</option> }</select>
        </label>
      }
      @if (canUpload()) { <app-upload-box label="Upload Campaign Sheet" accept=".xls,.xlsx" [run]="uploadRun" /> }
      @if (isAdmin()) { <button type="button" class="mv-act mv-red" title="Clear data" aria-label="Clear data" (click)="clearOpen.set(true)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12"/><path d="M9 7v-3h6v3"/></svg></button> }
      @if (!ui.presenting()) { <button type="button" class="mv-act mv-green" mvBusy title="Get sheet" aria-label="Get sheet" (click)="exportCampaign()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg></button> }
    </section>
    } @else {
    <header class="topbar">
      <div class="topbar-left"><div><h1>Advertising</h1><span class="muted">{{ lastUpdated() }}</span></div>@if (ui.sleek() && adsDays(); as p) { <span class="sk-period"><b>{{ periodLabel() }}</b> {{ p.short }} - {{ p.note }}</span> }</div>
      <div class="topbar-right">
        @if (canUpload()) { <app-upload-box label="Upload Campaign Sheet" accept=".xls,.xlsx" [run]="uploadRun" /> }
        @if (!ui.presenting()) { <button class="secondary-btn sk-sheet" (click)="exportCampaign()">Get Sheet</button> }
        @if (isAdmin()) { <button class="secondary-btn danger-btn" (click)="clearOpen.set(true)">{{ ui.sleek() ? '' : '🗑️ ' }}Clear Data</button> }
      </div>
    </header>
    <div class="upload-status" [class.success]="statusType() === 'success'" [class.error]="statusType() === 'error'">{{ status() }}</div>
    }
    @if (pendingUpload(); as pending) {
      <section class="controls unresolved-panel">
        @if (currentItem(); as item) {
          <p><strong>Campaign {{ queueIndex() + 1 }} of {{ pending.items.length }}</strong> has no recognisable brand:</p>
          <p>{{ item.campaignName }} <span class="muted">({{ item.detail }})</span></p>
          <label for="queueBrand">Brand for this campaign</label>
          <input id="queueBrand" list="queueBrandOptions" [(ngModel)]="queueInput" (keydown.enter)="queueNext()" placeholder="Pick or type a brand">
          <datalist id="queueBrandOptions">@for (b of queueSuggestions(); track b) { <option [value]="b"></option> }</datalist>
          <button class="upload-btn" [disabled]="!queueInput.trim()" (click)="queueNext()">Next</button>
          <button class="secondary-btn" (click)="queueSkip()">Skip (keep Unknown)</button>
          <button class="secondary-btn" [disabled]="!queueInput.trim()" (click)="queueApplyRest()">Apply to all remaining ({{ pending.items.length - queueIndex() }})</button>
          <button class="secondary-btn" [disabled]="queueIndex() === 0" (click)="queueBack()">Back</button>
          <button class="secondary-btn" (click)="cancelPendingUpload()">Cancel</button>
        } @else {
          <p><strong>All {{ pending.items.length }} campaign(s) reviewed.</strong></p>
          <ul>@for (item of pending.items; track item.campaignName) { <li>{{ item.campaignName }} -> <strong>{{ labelFor(item.campaignName) || 'Unknown' }}</strong></li> }</ul>
          <button class="upload-btn" (click)="confirmPendingUpload()">Upload</button>
          <button class="secondary-btn" (click)="queueBack()">Back</button>
          <button class="secondary-btn" (click)="cancelPendingUpload()">Cancel</button>
        }
      </section>
    }

    @if (noBrandData()) {
      <app-brand-no-data tab="advertising" [brand]="ui.focusedBrand()" [canUpload]="canUpload()" />
    } @else {
    @if (!ui.modern()) {
    <section class="controls campaign-controls">
      <label class="filter-label" for="periodSelect">Period</label>
      <select id="periodSelect" [ngModel]="selectedPeriod()" (ngModelChange)="changePeriod($event)">@for (period of periods(); track period.periodKey) { <option [value]="period.periodKey">{{ periodName(period) }}</option> }</select>
      <div class="sheet-tabs" role="tablist">@for (tab of sheetTabs; track tab) { <button type="button" role="tab" class="sheet-tab" [class.active]="sheetType() === tab" (click)="changeSheetType(tab)">{{ sheetLabel(tab) }}</button> }</div>
      <input id="campaignSearch" type="search" aria-label="Search campaigns" [ngModel]="query()" (ngModelChange)="query.set($event)" placeholder="Search campaign...">    </section>
    }

    @if (brandChips().length && !ui.focusedBrand()) {
      <section class="brand-bar"><app-brand-filter [brands]="brandChips()" [selected]="ui.focusedBrand()" (select)="ui.setBrand($event)" /></section>
    }
    @if (hasUnknownBrand() && canUpload() && !ui.focusedBrand()) {
      <p class="muted brand-note">Some campaigns couldn't be matched to a brand ("Unknown"). Teach the resolver with <code>POST /api/brand-alias</code> or by editing <code>data/brandAliases.json</code>, then re-upload.</p>
    }
    @if (focusNote()) { <p class="muted brand-note">{{ focusNote() }}</p> }

    @if (selection().count) { <p class="ad-scope-note">Showing {{ selection().count }} of {{ scopeTotal() }} ads</p> }
    @if (ui.modern()) {
    <!-- Modern: ROAS gauge, spend vs sales by day, wasted spend -->
    <section class="mv-ads-top">
      <div class="mv-card mv-ads mv-roas">
        <div class="mv-head"><h2>ROAS</h2><span class="mv-tag mv-tag-black"><mv-roll [v]="number(totals().totalUnits)" /> sold</span></div>
        <div class="mv-gauge">
          <svg viewBox="0 0 240 132" role="img" [attr.aria-label]="'Return on ad spend ' + roas(totals().overallRoas)">
            <defs><linearGradient id="mvag" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#7FA6F5"/><stop offset="1" stop-color="#2F5FD0"/></linearGradient></defs>
            <path d="M20 120A100 100 0 0 1 220 120" fill="none" stroke="rgba(255,255,255,.7)" stroke-width="20" stroke-linecap="round"/>
            <path class="mv-gauge-arc" [style.stroke-dasharray]="gaugeDash() + ' 400'" d="M20 120A100 100 0 0 1 220 120" fill="none" stroke="url(#mvag)" stroke-width="20" stroke-linecap="round"/>
          </svg>
          <div class="mv-gauge-v"><mv-roll [v]="roas(totals().overallRoas)" /></div>
        </div>
        <div class="mv-mini2">
          <div><span>Spent</span><b><mv-roll [v]="money(totals().totalAdSpend, 0)" /></b></div>
          <div><span>Sales</span><b><mv-roll [v]="money(totals().totalSales, 0)" /></b></div>
        </div>
      </div>
      <div class="mv-card mv-daily">
        <div class="mv-head"><h2>Spend vs sales, daily</h2><span class="mv-key"><i class="mv-key-bar"></i>Spend</span><span class="mv-key"><i class="mv-key-line"></i>Sales</span></div>
        @if (dailyChart(); as c) {
          <div class="mv-dplot">
            <div class="mv-dy" aria-hidden="true"><span style="top:0">{{ money(c.top, 0) }}</span><span style="top:50%">{{ money(c.top / 2, 0) }}</span><span style="top:100%">₹0</span></div>
            <div class="mv-dmain">
              <div class="mv-darea">
                <svg viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true">
                  <defs><linearGradient id="mvsf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8F8BD3" stop-opacity=".25"/><stop offset="1" stop-color="#8F8BD3" stop-opacity="0"/></linearGradient></defs>
                  @for (k of [c.key]; track k) { <g class="mv-draw"><path [attr.d]="c.area" fill="url(#mvsf)"/><path [attr.d]="c.line" fill="none" stroke="#6E6AC0" stroke-width="2.6" vector-effect="non-scaling-stroke"/></g> }
                </svg>
                <div class="mv-dcols" role="img" [attr.aria-label]="c.label">
                  @for (d of c.days; track d.date; let i = $index) {
                    <div class="mv-dcol">
                      <i class="mv-dbar" [style.height.%]="d.h" [style.--d]="(i * 0.02) + 's'"></i>
                      <span class="mv-ddot" [style.bottom.%]="d.sy"></span>
                      <div class="mv-dtip"><div class="mv-tip-m">{{ d.label }}</div><div class="mv-tip-v"><i></i>{{ money(d.sales, 0) }} sales</div><div class="mv-tip-p"><i style="background:#F2A7BC"></i>{{ money(d.spend, 0) }} spent</div></div>
                    </div>
                  }
                </div>
              </div>
              <div class="mv-dx" aria-hidden="true">@for (d of c.days; track d.date) { <span>{{ d.tick }}</span> }</div>
            </div>
          </div>
        } @else { <p class="mv-muted mv-center">No daily data for this period.</p> }
      </div>
      <div class="mv-card mv-dark mv-wasted">
        <div class="mv-head"><h2>Wasted ad spend</h2></div>
        @if (wasteTiles(); as t) {
          <div class="mv-wasted-v"><mv-roll [v]="money(t.total, 0)" /></div>
          <div class="mv-wasted-bar"><i [style.width.%]="t.sharePct ?? 0"></i></div>
          <p class="mv-muted">{{ t.sharePct === null ? 'n/a' : t.sharePct + '%' }} of {{ money(t.spend, 0) }} spent</p>
          <div class="mv-wasted-rows">
            <div><span>Out-of-stock products</span><b>{{ stockRows().length ? money(t.outSpend, 0) : 'n/a' }}</b></div>
            <div><span>Weak keywords</span><b>{{ money(t.keywordSpend, 0) }}</b></div>
            <div><span>Weak campaigns</span><b>{{ money(t.campaignSpend, 0) }}</b></div>
          </div>
          <a class="mv-pill mv-white" href="#adWasteTitle">See details</a>
        }
      </div>
    </section>
    } @else {
    <section class="cards campaign-kpis ad-kpis">
      <div class="card"><div class="card-label">Total Ad Spend</div><div class="card-value">{{ rupees(totals().totalAdSpend) }}</div></div>
      <div class="card"><div class="card-label">Impressions</div><div class="card-value">{{ number(totals().totalImpressions) }}</div></div>
      <div class="card"><div class="card-label">Add to Cart</div><div class="card-value">{{ number(totals().totalAtc) }}</div></div>
      <div class="card"><div class="card-label">Qty Sold</div><div class="card-value">{{ number(totals().totalUnits) }}</div></div>
      <div class="card"><div class="card-label">Total Sales</div><div class="card-value">{{ rupees(totals().totalSales) }}</div></div>
      <div class="card"><div class="card-label">Overall ROAS</div><div class="card-value">{{ roas(totals().overallRoas) }}</div></div>
      <div class="card"><div class="card-label">New Users</div><div class="card-value">{{ number(totals().totalNewUsers) }}</div></div>
    </section>

    <section class="ad-trend">
      <div class="ad-trend-head">
        <h2 class="section-title">Trends <span class="muted">daily @if (selection().count) { - {{ selection().count }} selected }</span></h2>
        <div class="ad-trend-pills" role="group" aria-label="Metrics to draw (tick several to compare)">@for (metric of trendMetrics; track metric.key) { <button type="button" class="ad-pill" [class.active]="isTrendOn(metric.key)" [attr.aria-pressed]="isTrendOn(metric.key)" [style.--pill]="trendColor(metric)" title="Click to show or hide this line" (click)="toggleTrend(metric.key)"><span class="ad-swatch" [style.background]="trendColor(metric)"></span>{{ metric.label }}</button> }</div>
      </div>
      <div class="ad-trend-body">
        <div class="ad-trend-chart">
          @if (trend(); as t) {
            <div class="ad-plot" #plot role="img" [attr.aria-label]="'Daily ' + t.label">
              @for (tick of t.ticks; track $index) { <span class="ad-gridline" [style.top.%]="tick.y"></span> }
              <!-- The line is drawn in real screen pixels (the box is measured), with an ordinary stroke: nothing here depends on a browser-specific SVG feature. -->
              <svg [attr.viewBox]="'0 0 ' + plotSize().w + ' ' + plotSize().h" preserveAspectRatio="none" aria-hidden="true">
                @if (ui.sleek()) { @for (line of smoothLines(); track line.key) { @if (line.area) { <path class="sk-area" [style.fill]="line.color" [attr.d]="line.area" /> } <path class="ad-line" pathLength="1" [style.stroke]="line.color" [attr.d]="line.d" /> } }
                @else { @for (line of trendLines(); track line.key) { <polyline class="ad-line" [style.stroke]="line.color" [attr.points]="line.points" /> } }
              </svg>
              @for (tick of t.ticks; track $index) { <span class="ad-axis ad-axis-y" [style.top.%]="tick.y">{{ tick.label }}</span> }
              @if (ui.sleek()) { @for (label of t.dayLabels; track label.text) { <span class="ad-axis ad-axis-x sk-day-label" [class.odd]="label.odd" [class.rare]="label.rare" [style.left.%]="label.x">{{ label.text }}</span> } }
              @else { @for (label of t.labels; track $index) { <span class="ad-axis ad-axis-x" [style.left.%]="label.x">{{ label.text }}</span> } }
              @for (dot of t.dots; track $index) { <span class="ad-dot" [style.left.%]="dot.x" [style.top.%]="dot.y" [style.--dot]="dot.color" [title]="dot.title"></span> }
            </div>
            @if (t.multi) { <p class="muted ad-trend-note">Each line is normalized to its peak for trend comparison; hover over a point to view the actual value.</p> }
          } @else { <p class="muted">No daily data to chart for this period.</p> }
        </div>
        <aside class="ad-trend-side">
          @if (totals().bestCampaign; as best) {
            <div class="ad-side-item"><span class="dot dot-top"></span><div class="ad-side-text"><span class="ad-side-label">Best campaign</span><span class="ad-side-name" [title]="best.name">{{ best.name }}</span></div><strong class="ad-side-value ad-good">{{ roas(best.roas) }}</strong></div>
          } @else { <span class="muted">No campaign with spend yet.</span> }
          @if (totals().worstCampaign; as worst) {
            <div class="ad-side-item"><span class="dot dot-low"></span><div class="ad-side-text"><span class="ad-side-label">Needs attention</span><span class="ad-side-name" [title]="worst.name">{{ worst.name }}</span></div><strong class="ad-side-value ad-bad">{{ roas(worst.roas) }}</strong></div>
          }
        </aside>
      </div>
    </section>

    }
    <section class="legend"><span class="legend-item"><span class="dot dot-top"></span> Top 25%</span><span class="legend-item"><span class="dot dot-low"></span> Bottom 25%</span><span class="legend-item muted">Click a campaign for its keyword/category breakdown and daily trend.</span></section>
    @if (selection().count) {
      <section class="selection-bar" aria-live="polite">
        <strong>{{ selection().count }} of {{ scopeTotal() }} ads selected</strong>
        <label class="ad-apply" title="Keep these ads selected after the Select Ads column is hidden"><input type="checkbox" [checked]="applySelection()" (change)="setApply($any($event.target).checked)"> Apply</label>
        <button type="button" class="secondary-btn" (click)="clearSelection()">Clear selection</button>
      </section>
    }
    <section class="table-wrap">
      @if (ui.sleek()) { <div class="sk-table-head"><h3>Campaigns</h3><span class="sk-table-note">Click a campaign for its keyword/category breakdown and daily trend.</span><span class="legend-item"><span class="dot dot-top"></span> Top 25%</span><span class="legend-item"><span class="dot dot-low"></span> Bottom 25%</span></div> }
      <table id="campaignListTable" [class.has-select]="showSelect()"><thead><tr>
        <th class="select-col" [class.col-hidden]="!showSelect()"><input type="checkbox" [checked]="allShownSelected()" [indeterminate]="selectedRows().length > 0 && !allShownSelected()" (change)="toggleSelectAll()" aria-label="Select all campaigns shown"></th>
        <th class="ad-edge ad-edge-left" [class.open]="showSelect()" aria-label="Select Ads" (click)="toggleSelectColumn()" (contextmenu)="openMenu($event, 'left')" (mouseenter)="showTip($event, 'Select Ads')" (mouseleave)="hideTip()">{{ showSelect() ? '→' : '←' }}</th>
        <th [style.width.px]="w('campaignName')" [style.min-width.px]="w('campaignName')" [style.max-width.px]="w('campaignName')" [class.ad-clip]="w('campaignName') !== null" (click)="sortBy('campaignName')">Campaign {{ sortIndicator('campaignName') }}<span class="col-resize" title="Drag to resize, double-click to reset" (mousedown)="startResize($event, 'campaignName')" (click)="$event.stopPropagation()" (dblclick)="resetWidth($event, 'campaignName')"></span></th>
        <th [style.width.px]="w('brandName')" [style.min-width.px]="w('brandName')" [style.max-width.px]="w('brandName')" [class.ad-clip]="w('brandName') !== null" (click)="sortBy('brandName')">Brand {{ sortIndicator('brandName') }}<span class="col-resize" title="Drag to resize, double-click to reset" (mousedown)="startResize($event, 'brandName')" (click)="$event.stopPropagation()" (dblclick)="resetWidth($event, 'brandName')"></span></th>
        <th [style.width.px]="w('sheetType')" [style.min-width.px]="w('sheetType')" [style.max-width.px]="w('sheetType')" [class.ad-clip]="w('sheetType') !== null" (click)="sortBy('sheetType')">Type {{ sortIndicator('sheetType') }}<span class="col-resize" title="Drag to resize, double-click to reset" (mousedown)="startResize($event, 'sheetType')" (click)="$event.stopPropagation()" (dblclick)="resetWidth($event, 'sheetType')"></span></th>
        <th [style.width.px]="w('targeting')" [style.min-width.px]="w('targeting')" [style.max-width.px]="w('targeting')" [class.ad-clip]="w('targeting') !== null">Targeting<span class="col-resize" title="Drag to resize, double-click to reset" (mousedown)="startResize($event, 'targeting')" (click)="$event.stopPropagation()" (dblclick)="resetWidth($event, 'targeting')"></span></th>
        @for (col of numCols(); track col.key) {
          <th class="num" [style.width.px]="w(col.key)" [style.min-width.px]="w(col.key)" [style.max-width.px]="w(col.key)" [class.ad-clip]="w(col.key) !== null" (click)="sortBy(col.key)" (contextmenu)="headerMenu($event, col)" (mouseenter)="col.splittable ? showTip($event, 'Open menu') : null" (mouseleave)="hideTip()">{{ col.label }} {{ sortIndicator(col.key) }}<span class="col-resize" title="Drag to resize, double-click to reset" (mousedown)="startResize($event, col.key)" (click)="$event.stopPropagation()" (dblclick)="resetWidth($event, col.key)"></span></th>
        }
        <th class="ad-edge ad-edge-right" [class.open]="anyExtra()" aria-label="Show more" (click)="toggleExtras()" (contextmenu)="openMenu($event, 'right')" (mouseenter)="showTip($event, 'Show more')" (mouseleave)="hideTip()">{{ anyExtra() ? '←' : '→' }}</th>
      </tr></thead><tbody>
        @for (row of displayedRows(); track rowKey(row); let index = $index) {
          <tr class="clickable" [class.row-top]="row.tier === 'top'" [class.row-low]="row.tier === 'low'" [class.row-selected]="isSelected(row)" (click)="toggleExpand(row)">
            <td class="select-col" [class.col-hidden]="!showSelect()" (click)="$event.stopPropagation()"><input type="checkbox" [checked]="isSelected(row)" (change)="toggleSelect(row)" [attr.aria-label]="'Select ' + row.campaignName"></td>
            <td>{{ index + 1 }}</td>
            <td [title]="row.campaignName" [style.max-width.px]="w('campaignName')" [class.ad-clip]="w('campaignName') !== null">{{ row.campaignName }}</td>
            <td [style.max-width.px]="w('brandName')" [class.ad-clip]="w('brandName') !== null">{{ row.brandName }}</td>
            <td [style.max-width.px]="w('sheetType')" [class.ad-clip]="w('sheetType') !== null">{{ sheetLabel(row.sheetType) }}</td>
            <td [style.max-width.px]="w('targeting')" [class.ad-clip]="w('targeting') !== null">{{ row.targetingTypes.join(', ') }}</td>
            @for (col of numCols(); track col.key) { <td class="num" [class.sk-roas]="col.key === 'roas'" [style.max-width.px]="w(col.key)" [class.ad-clip]="w(col.key) !== null">{{ col.cell(row) }}</td> }
            <td (click)="$event.stopPropagation()">@if (isAdmin()) { <button class="delete-btn" [class.confirming]="pendingDelete() === rowKey(row)" (click)="deleteCampaign(row)">{{ pendingDelete() === rowKey(row) ? 'Confirm?' : '🗑️' }}</button> }</td>
          </tr>
          @if (expandedKey() === rowKey(row)) {
            <tr class="detail-row"><td colspan="24">
              @if (detailLoading()) { <span class="muted">Loading…</span> } @else {
                <div class="detail-grid">
                  <div>
                    <h3 class="section-title">Daily spend vs sales</h3>
                    <svg class="sparkline" viewBox="0 0 300 70" preserveAspectRatio="none" role="img" aria-label="Daily spend and sales">
                      <polyline class="spark-sales" [attr.points]="sparkPoints(detailDaily(), 'sales')" /><polyline class="spark-spend" [attr.points]="sparkPoints(detailDaily(), 'adSpend')" />
                    </svg>
                    <div class="spark-legend"><span class="spark-key spark-key-sales">Sales</span><span class="spark-key spark-key-spend">Ad spend</span><span class="muted">{{ detailDaily().length }} days</span></div>
                  </div>
                  <div>
                    <h3 class="section-title">Targeting breakdown</h3>
                    <table class="detail-table"><thead><tr><th>Type</th><th>Keyword / category</th><th class="num">Spend</th><th class="num">Sales</th><th class="num">ROAS</th><th class="num">Impr.</th><th class="num">ATC</th><th class="num">Qty</th></tr></thead><tbody>
                      @for (t of detailTargeting(); track t.targetingType + '|' + t.targetingValue) { <tr><td>{{ t.targetingType }}</td><td>{{ t.targetingValue || '-' }}</td><td class="num">{{ money(t.adSpend) }}</td><td class="num">{{ money(t.sales) }}</td><td class="num">{{ roas(t.roas) }}</td><td class="num">{{ number(t.impressions) }}</td><td class="num">{{ number(t.atc) }}</td><td class="num">{{ number(t.qtySold) }}</td></tr> }
                    </tbody></table>
                  </div>
                </div>
              }
            </td></tr>
          }
        }
      </tbody></table>
      @if (!displayedRows().length) { <p class="muted">{{ emptyMessage() }}</p> }
    </section>

    <section class="ad-waste" aria-labelledby="adWasteTitle">
      <h2 id="adWasteTitle" class="section-title">Wasted ad spend <span class="muted">{{ ui.sleek() && adsDays() ? adsDays()!.days : periodLabel() }} ads @if (stockDate()) { · stock from {{ ui.sleek() ? shortDate(stockDate(), true) : stockDate() }} } @if (selection().count) { · {{ selection().count }} selected }</span></h2>
      @if (wasteTiles(); as t) {
        <div class="cards ad-waste-cards">
          <div class="card"><div class="card-label">Total wasted</div><div class="card-value" [class.ad-bad]="t.total > 0">{{ rupees(t.total) }}</div><div class="ad-waste-sub">{{ t.sharePct === null ? 'n/a' : t.sharePct + '%' }} of {{ rupees(t.spend) }} spent</div></div>
          <div class="card"><div class="card-label">On out-of-stock products</div><div class="card-value">{{ stockRows().length ? rupees(t.outSpend) : 'n/a' }}</div><div class="ad-waste-sub">@if (stockRows().length) { Out of stock in every feeder · {{ t.products }} {{ t.products === 1 ? 'product' : 'products' }} short @if (t.partlyOutSpend > 0) { · {{ rupees(t.partlyOutSpend) }} more on products out in some feeders } } @else { No stock report yet }</div></div>
          <div class="card"><div class="card-label">On non-performing keywords</div><div class="card-value">{{ rupees(t.keywordSpend) }}</div><div class="ad-waste-sub">{{ t.keywordCount }} {{ t.keywordCount === 1 ? 'keyword or category' : 'keywords or categories' }}</div></div>
          <div class="card"><div class="card-label">On non-performing campaigns</div><div class="card-value">{{ rupees(t.campaignSpend) }}</div><div class="ad-waste-sub">{{ t.campaignCount }} {{ t.campaignCount === 1 ? 'campaign' : 'campaigns' }}</div></div>
        </div>
      }
      <div class="ad-waste-tabs" role="tablist">
        <button type="button" role="tab" class="sheet-tab" [class.active]="wasteTab() === 'stock'" [attr.aria-selected]="wasteTab() === 'stock'" (click)="wasteTab.set('stock')">Out of stock ({{ waste().products.length }})</button>
        <button type="button" role="tab" class="sheet-tab" [class.active]="wasteTab() === 'perf'" [attr.aria-selected]="wasteTab() === 'perf'" (click)="wasteTab.set('perf')">Non-performing ({{ nonPerforming().rows.length }})</button>
      </div>
      @if (wasteTab() === 'stock') {
        @if (!stockRows().length) {
          <p class="muted">Upload a stock report to check this period's ad spend against stock.</p>
        } @else {
          @let w = waste();
            @if (w.products.length) {
              <div class="ad-waste-scroll">
                <table class="ad-waste-table"><thead><tr><th>Product</th><th>Feeder (cities)</th><th>Stock status</th><th>Ad spend</th><th>Action</th></tr></thead><tbody>
                  @for (product of w.products; track product.brandName + '|' + product.productName) {
                    @for (loc of product.locations; track loc.warehouseName; let first = $first) {
                      <tr [class.ad-waste-group]="first">
                        @if (first) {
                          <td class="ad-waste-product" [attr.rowspan]="product.locations.length"><div>{{ ui.productName(product.productName) }}</div><div class="muted ad-waste-meta">{{ product.outEverywhere ? 'Out of stock in every feeder' : product.locations.length + ' of ' + (product.locations.length + product.okCount) + ' feeders short' }}</div></td>
                        }
                        <td [title]="loc.warehouseName"><div>{{ loc.label }}</div>@if (loc.cities) { <div class="muted ad-waste-meta">{{ loc.cities }}</div> }</td>
                        <td class="ad-waste-center"><span class="status-pill" [class]="'status-' + loc.health.key" [title]="loc.health.tip">{{ loc.health.label }}</span></td>
                        @if (first) {
                          <td class="ad-waste-center" [attr.rowspan]="product.locations.length" [title]="product.campaigns.join(', ')"><div>{{ money(product.adSpend) }}</div><div class="muted ad-waste-meta">{{ product.campaigns.length }} {{ product.campaigns.length === 1 ? 'campaign' : 'campaigns' }}</div></td>
                        }
                        <td class="ad-waste-center"><span class="ad-waste-action" [class.ad-bad]="loc.kind === 'out'">{{ loc.action }}</span></td>
                      </tr>
                    }
                  }
                </tbody></table>
              </div>
              <p class="muted ad-waste-note">Blinkit's ad report has no city, so each product's ad spend is shown once, beside the feeders where its stock is short. Status follows the Stock tab's rule (60 days of stock).</p>
            } @else {
              <p class="muted">No ad spend went to a product that is out of stock or low.</p>
            }
            @if (w.unlinked.length) {
              <details class="ad-waste-unlinked">
                <summary>{{ w.unlinked.length }} {{ w.unlinked.length === 1 ? 'campaign' : 'campaigns' }} ({{ money(w.unlinkedSpend) }}) could not be linked to a product by name, so they are not counted above</summary>
                <ul>@for (item of w.unlinked; track item.campaignName) { <li><span>{{ item.campaignName }}</span> <span class="muted">{{ money(item.adSpend) }} · {{ item.reason }}</span></li> }</ul>
              </details>
            }
            @if (w.hiddenFeeders) { <p class="muted ad-waste-note">{{ w.hiddenFeeders }} {{ w.hiddenFeeders === 1 ? 'feeder' : 'feeders' }} switched off on the Stock tab {{ w.hiddenFeeders === 1 ? 'is' : 'are' }} left out.</p> }
        }
      } @else {
        @let np = nonPerforming();
        @if (np.rows.length) {
          <div class="ad-waste-scroll">
            <table class="ad-waste-table"><thead><tr><th>Keyword / campaign</th><th>Campaign</th><th>Spend</th><th>Units sold</th><th>ROAS</th><th>Why</th><th>Action</th></tr></thead><tbody>
              @for (row of np.rows; track row.key) {
                <tr [class.ad-waste-campaign-row]="row.kind === 'campaign'">
                  <td class="ad-waste-product"><div>{{ row.name }} @if (row.detail) { <span class="muted ad-waste-meta">{{ row.detail }}</span> }</div></td>
                  <td [title]="row.campaignName">{{ row.kind === 'campaign' ? '-' : row.campaignName }}</td>
                  <td class="ad-waste-center">{{ money(row.adSpend) }}</td>
                  <td class="ad-waste-center">{{ number(row.qtySold) }}</td>
                  <td class="ad-waste-center">{{ roas(row.roas) }}</td>
                  <td class="ad-waste-why">{{ row.why }}</td>
                  <td class="ad-waste-center"><span class="ad-waste-action" [class.ad-bad]="row.stop" [class.ad-warn]="!row.stop">{{ row.action }}</span></td>
                </tr>
              }
            </tbody></table>
          </div>
        } @else {
          <p class="muted">No keyword or campaign is below the {{ np.targetRoas }}x benchmark after spending ₹{{ np.minSpend }}.</p>
        }
        <p class="muted ad-waste-note">Non-performing = spent at least ₹{{ np.minSpend }} and no sales or ROAS below the {{ np.targetRoas }}x benchmark (the same rules as the Reports keyword scorecard). A whole campaign is one row only when none of its keywords reach the benchmark; otherwise only its weak keywords are listed. Campaigns of products out of stock everywhere are counted under Out of stock, not here.</p>
      }
    </section>

    @if (brandSummaries().length > 1 && !ui.focusedBrand()) {
      <section class="table-wrap">
        <h2 class="section-title">Brand Performance <span class="muted">(click a brand to drill in; tick 2+ to compare)</span></h2>
        <table id="brandTable"><thead><tr><th></th>
          <th (click)="sortBrands('brandName')">Brand {{ brandIndicator('brandName') }}</th>
          @for (col of brandColumns; track col.key) { <th class="num" (click)="sortBrands(col.key)">{{ col.label }} {{ brandIndicator(col.key) }}</th> }
        </tr></thead><tbody>
          @for (brand of sortedBrands(); track brand.brandName) {
            <tr class="clickable" [class.row-selected]="isFocusedBrand(brand.brandName)" (click)="ui.setBrand(brand.brandName)">
              <td (click)="$event.stopPropagation()"><input type="checkbox" [checked]="compareSet().has(brand.brandName)" (change)="toggleCompare(brand.brandName)" aria-label="Compare {{ brand.brandName }}"></td>
              <td>{{ brand.brandName }}</td>
              <td class="num">{{ money(brand.adSpend) }}</td><td class="num">{{ money(brand.sales) }}</td><td class="num">{{ roas(brand.roas) }}</td>
              <td class="num">{{ number(brand.impressions) }}</td><td class="num">{{ number(brand.atc) }}</td><td class="num">{{ number(brand.qtySold) }}</td><td class="num">{{ brand.campaignCount }}</td>
            </tr>
          }
        </tbody></table>
      </section>
    }
    @if (comparedBrands().length > 1) {
      <section class="compare-card">
        <h2 class="section-title">Brand Comparison</h2>
        <table><thead><tr><th>Metric</th>@for (brand of comparedBrands(); track brand.brandName) { <th class="num">{{ brand.brandName }}</th> }</tr></thead><tbody>
          @for (metric of compareMetrics; track metric.label) { <tr><td>{{ metric.label }}</td>@for (brand of comparedBrands(); track brand.brandName) { <td class="num">{{ metric.format(brand) }}</td> }</tr> }
        </tbody></table>
      </section>
    }


    }
    @if (menu(); as m) {
      <div class="ad-menu" role="menu" [style.left.px]="m.x" [style.top.px]="m.y" (click)="$event.stopPropagation()" (contextmenu)="$event.preventDefault(); $event.stopPropagation()">
        @if (m.kind === 'left') {
          <label><input type="checkbox" [checked]="showSelect()" (change)="setShowSelect($any($event.target).checked)"> Select Ads</label>
        } @else if (m.kind === 'right') {
          <div class="ad-menu-title">Show more</div>
          <label><input type="checkbox" [checked]="extraCols().perUnit" (change)="setExtra('perUnit', $any($event.target).checked)"> Spend per unit sold</label>
          <label><input type="checkbox" [checked]="extraCols().perUser" (change)="setExtra('perUser', $any($event.target).checked)"> Spend per new user</label>
        } @else {
          <label><input type="checkbox" [checked]="menuSplitOn()" (change)="setMenuSplit($any($event.target).checked)"> Show direct / indirect</label>
        }
      </div>
    }
    @if (tip(); as hint) { <div class="ad-tip" role="tooltip" [style.left.px]="hint.x" [style.top.px]="hint.y">{{ hint.text }}</div> }
    @if (clearOpen()) {
      <app-clear-data-dialog scope="campaign" note="Applies to every month." [brands]="allBrands()" [initialBrand]="ui.focusedBrand()" (confirm)="clearData($event)" (cancel)="clearOpen.set(false)" />
    }
  `,
})
export class CampaignPageComponent implements OnInit, OnDestroy {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly ui = inject(UiStateService);

  readonly sheetTabs: CampaignSheetFilter[] = ['ALL', 'PRODUCT_BOOSTING', 'PRODUCT_RECOMMENDATION'];
  readonly trendMetrics: { key: TrendKey; label: string; color: string }[] = [
    { key: 'adSpend', label: 'Spend', color: '#ef4444' }, { key: 'impressions', label: 'Impressions', color: '#3b82f6' },
    { key: 'atc', label: 'ATC', color: '#f59e0b' }, { key: 'qtySold', label: 'Qty Sold', color: '#8b5cf6' },
    { key: 'sales', label: 'Sales', color: '#10b981' }, { key: 'roas', label: 'ROAS', color: '#06b6d4' },
  ];
  readonly brandColumns: { key: keyof CampaignBrandRow; label: string }[] = [
    { key: 'adSpend', label: 'Spend' }, { key: 'sales', label: 'Sales' }, { key: 'roas', label: 'ROAS' },
    { key: 'impressions', label: 'Impressions' }, { key: 'atc', label: 'ATC' }, { key: 'qtySold', label: 'Qty Sold' }, { key: 'campaignCount', label: 'Campaigns' },
  ];
  readonly compareMetrics: { label: string; format: (b: CampaignBrandRow) => string }[] = [
    { label: 'Ad spend', format: (b) => money(b.adSpend) }, { label: 'Sales', format: (b) => money(b.sales) },
    { label: 'ROAS', format: (b) => this.roas(b.roas) }, { label: 'Direct ROAS', format: (b) => this.roas(b.directRoas) },
    { label: 'Impressions', format: (b) => number(b.impressions) },
    { label: 'ATC (direct / indirect)', format: (b) => `${number(b.directAtc)} / ${number(b.indirectAtc)}` },
    { label: 'Qty sold (direct / indirect)', format: (b) => `${number(b.directQtySold)} / ${number(b.indirectQtySold)}` },
    { label: 'New users', format: (b) => number(b.newUsersAcquired) }, { label: 'Campaigns', format: (b) => String(b.campaignCount) },
  ];

  readonly rows = signal<CampaignRow[]>([]);
  /** Per campaign per day, for the trend chart. */
  readonly daily = signal<CampaignDailyPoint[]>([]);
  /** Metrics drawn on the chart; any mix can be on at once (at least one stays on). */
  readonly trendOn = signal<TrendKey[]>(['adSpend']);
  /** Left edge: the tick-box column, hidden until asked for. Apply keeps the ticks when it is hidden again. */
  readonly showSelect = signal(false);
  readonly applySelection = signal(false);
  /** Right edge: the two optional columns at the end of the table. */
  readonly extraCols = signal<{ perUnit: boolean; perUser: boolean }>({ perUnit: false, perUser: false });
  readonly anyExtra = computed(() => this.extraCols().perUnit || this.extraCols().perUser);
  /** ATC, Qty and Sales show one merged number unless direct / indirect is ticked for that column. */
  readonly split = signal<Record<SplitKey, boolean>>({ atc: false, qtySold: false, sales: false });
  /** The open right-click menu. It stays open while you tick inside it and closes on any click outside it, Esc, or a page scroll. */
  readonly menu = signal<{ kind: MenuKind; x: number; y: number } | null>(null);
  readonly tip = signal<{ text: string; x: number; y: number } | null>(null);
  /** Column widths set by dragging a header line (px); a column not listed sizes itself. Reset on reload. */
  readonly colWidths = signal<Record<string, number>>({});
  readonly brandSummaries = signal<CampaignBrandRow[]>([]);
  readonly allBrands = signal<string[]>([]);
  readonly clearOpen = signal(false);
  readonly periods = signal<CampaignPeriod[]>([]);
  readonly selectedPeriod = signal('');
  /** What the last load found for the picked brand: does it have campaign data in any period or sheet type? */
  private readonly brandScan = signal<{ brand: string; hasData: boolean } | null>(null);
  /** A brand is picked and it has no campaign data anywhere: the page shows the "no data" page instead of empty cards and tables. */
  readonly noBrandData = computed(() => {
    const brand = this.ui.focusedBrand();
    const scan = this.brandScan();
    return !!brand && !!scan && scan.brand === brand && !scan.hasData;
  });
  readonly sheetType = signal<CampaignSheetFilter>('ALL');
  readonly query = signal('');
  readonly lastUpdated = signal('No campaign report uploaded yet');
  readonly status = signal('');
  // Upload waiting while the admin labels, one campaign at a time, the campaigns that resolve to "Unknown".
  readonly pendingUpload = signal<{ file: File; items: UnresolvedItem[] } | null>(null);
  readonly queueIndex = signal(0);
  readonly queueLabels = signal<Record<string, string>>({}); // campaign name -> brand
  queueInput = '';
  readonly currentItem = computed(() => this.pendingUpload()?.items[this.queueIndex()] ?? null);
  readonly queueSuggestions = computed(() =>
    Array.from(new Set([...Object.values(this.queueLabels()), ...this.brandOptions()])).filter((b) => b && b !== 'Unknown').sort());
  readonly brandOptions = computed(() => Array.from(new Set([...this.allBrands(), ...this.knownBrands()].filter((b) => b && b !== 'Unknown'))).sort());
  readonly statusType = signal<'success' | 'error' | ''>('');
  readonly pendingDelete = signal<string | null>(null);
  readonly sortKey = signal<string>('roas');
  readonly sortAsc = signal(false);
  readonly brandSortKey = signal<keyof CampaignBrandRow>('adSpend');
  readonly brandSortAsc = signal(false);
  readonly compareSet = signal<Set<string>>(new Set());
  /** Campaigns ticked in the table (by rowKey). Cleared whenever the list is reloaded. */
  readonly selectedKeys = signal<Set<string>>(new Set());
  readonly selectedRows = computed(() => this.productMatch().rows.filter((row) => this.selectedKeys().has(this.rowKey(row))));
  readonly selection = computed(() => selectionTotals(this.selectedRows()));
  readonly allShownSelected = computed(() => this.displayedRows().length > 0 && this.displayedRows().every((row) => this.selectedKeys().has(this.rowKey(row))));
  /** What the cards, the trend chart and its legend describe: the ticked campaigns, or all of them when none is ticked. */
  readonly scopeRows = computed(() => (this.selectedRows().length ? this.selectedRows() : this.productMatch().rows));
  readonly scopeTotal = computed(() => this.productMatch().rows.length);
  readonly expandedKey = signal<string | null>(null);
  readonly detailLoading = signal(false);
  readonly detailTargeting = signal<CampaignTargetingRow[]>([]);
  readonly detailDaily = signal<CampaignDailyRow[]>([]);
  /** Wasted ad spend: the latest stock rows for the brand in view, cross-checked with the campaigns in scope (ticked, or all shown). */
  readonly stockRows = signal<ProductRow[]>([]);
  readonly stockDate = signal('');
  readonly hiddenFeeders = signal<string[]>([]);
  readonly waste = computed<AdStockCheck>(() => buildAdStockCheck(this.scopeRows(), this.stockRows(), this.hiddenFeeders()));
  /** Keyword / campaign verdicts for the period on screen (GET /api/campaign-keywords), and which list is open. */
  readonly keywordData = signal<CampaignKeywords | null>(null);
  readonly wasteTab = signal<'stock' | 'perf'>('stock');
  readonly nonPerforming = computed<NonPerformingCheck>(() =>
    buildNonPerforming(this.scopeRows(), this.keywordData(), this.stockRows().length ? this.waste().outCampaignKeys : []));
  /** The four tiles. Total wasted = out of stock everywhere + non-performing (no spend is counted twice). */
  readonly wasteTiles = computed(() => {
    const w = this.waste();
    const np = this.nonPerforming();
    const outSpend = this.stockRows().length ? w.outSpend : 0;
    const total = Math.round((outSpend + np.keywordSpend + np.campaignSpend) * 100) / 100;
    return {
      total, spend: w.totalSpend, sharePct: w.totalSpend > 0 ? Math.round((total / w.totalSpend) * 1000) / 10 : null,
      outSpend, partlyOutSpend: w.partlyOutSpend, products: w.products.length,
      keywordSpend: np.keywordSpend, keywordCount: np.keywordCount, campaignSpend: np.campaignSpend, campaignCount: np.campaignCount,
    };
  });
  private readonly period = computed(() => this.periods().find((p) => p.periodKey === this.selectedPeriod()));
  readonly periodLabel = computed(() => this.period()?.periodLabel ?? '');
  /** Sleek: the days the ads report on screen covers, and how much of its month that is. */
  readonly adsDays = computed(() => {
    const p = this.period();
    return p?.from ? { ...adsCoverage(p.from, p.to, p.missingDays), short: dayRange(p.from, p.to) } : null;
  });

  // Product focus matches by campaign name; brand focus is resolved server-side.
  private readonly productMatch = computed(() => {
    const product = this.ui.focusedProduct().trim().toLowerCase();
    if (!product) return { rows: this.rows(), note: '' };
    const matching = this.rows().filter((row) => row.campaignName.toLowerCase().includes(product));
    return matching.length
      ? { rows: matching, note: `Showing campaigns matching "${this.ui.focusedProduct()}".` }
      : { rows: this.rows(), note: `No campaign explicitly mentions "${this.ui.focusedProduct()}" - showing all campaigns instead.` };
  });
  readonly focusNote = computed(() => this.productMatch().note);
  readonly knownBrands = signal<string[]>([]);
  readonly brandChips = computed(() => mergeKnownBrands(this.brandSummaries().map((brand) => ({ brandName: brand.brandName, value: brand.adSpend })), this.knownBrands()));
  readonly hasUnknownBrand = computed(() => this.brandSummaries().some((brand) => brandFor(brand) === 'Unknown'));
  readonly displayedRows = computed(() => {
    const query = this.query().trim().toLowerCase();
    const values = this.productMatch().rows.filter((row) =>
      !query || row.campaignName.toLowerCase().includes(query) || row.brandName.toLowerCase().includes(query) || row.targetingTypes.some((t) => t.toLowerCase().includes(query)));
    const direction = this.sortAsc() ? 1 : -1;
    const key = this.sortKey();
    const col = this.numCols().find((c) => c.key === key);
    if (!col) return [...values].sort((a, b) => direction * compareValues(a, b, key as keyof CampaignRow));
    return [...values].sort((a, b) => {
      const left = col.value(a);
      const right = col.value(b);
      if (left === right) return 0;
      if (left === null) return 1; // no value sorts last either way
      if (right === null) return -1;
      return direction * (left - right);
    });
  });
  /** Number columns in Blinkit's order (Spend, Impressions, ATC, then ours), plus the optional ones from the right edge. */
  readonly numCols = computed<NumCol[]>(() => {
    const split = this.split();
    const extra = this.extraCols();
    const cols: NumCol[] = [
      { key: 'adSpend', label: 'Spend', cell: (r) => money(r.adSpend), value: (r) => r.adSpend },
      { key: 'impressions', label: 'Impressions', cell: (r) => number(r.impressions), value: (r) => r.impressions },
      { key: 'atc', label: split.atc ? 'ATC (D / I)' : 'ATC', splittable: true, value: (r) => r.atc,
        cell: (r) => (split.atc ? `${number(r.directAtc)} / ${number(r.indirectAtc)}` : number(r.atc)) },
      { key: 'qtySold', label: split.qtySold ? 'Qty (D / I)' : 'Qty', splittable: true, value: (r) => r.qtySold,
        cell: (r) => (split.qtySold ? `${number(r.directQtySold)} / ${number(r.indirectQtySold)}` : number(r.qtySold)) },
      { key: 'sales', label: split.sales ? 'Sales (D / I)' : 'Sales', splittable: true, value: (r) => r.sales,
        cell: (r) => (split.sales ? `${money(r.directSales)} / ${money(r.indirectSales)}` : money(r.sales)) },
      { key: 'roas', label: 'ROAS', cell: (r) => this.roas(r.roas), value: (r) => r.roas },
      { key: 'newUsersAcquired', label: 'New Users', cell: (r) => number(r.newUsersAcquired), value: (r) => r.newUsersAcquired },
    ];
    // Spend per unit sold / per new user; "n/a" when nothing was sold or no new user came.
    const per = (spend: number, count: number) => (count > 0 ? Math.round((spend / count) * 100) / 100 : null);
    if (extra.perUnit) cols.push({ key: 'spendPerUnit', label: 'Spend / unit', cell: (r) => money(per(r.adSpend, r.qtySold)), value: (r) => per(r.adSpend, r.qtySold) });
    if (extra.perUser) cols.push({ key: 'spendPerNewUser', label: 'Spend / new user', cell: (r) => money(per(r.adSpend, r.newUsersAcquired)), value: (r) => per(r.adSpend, r.newUsersAcquired) });
    return cols;
  });
  readonly totals = computed<CampaignSummary>(() => this.summarise(this.scopeRows()));
  /** The trend chart: one point per day for the campaigns in scope. Positions are percentages of the plot box (0 to 100); the
   *  labels and dots are placed by percentage, and trendLines() turns the same points into pixels for the line. Null when there is nothing to draw. */
  // ===== Modern v3 (Dec 2026) =====
  /** ROAS gauge: 5x fills the half circle (314 = its length). */
  readonly gaugeDash = computed(() => Math.round((Math.min(5, Math.max(0, this.totals().overallRoas ?? 0)) / 5) * 314));
  /** Spend bars with the sales line over them, one column per day, for the campaigns in scope. */
  readonly dailyChart = computed(() => {
    const keys = new Set(this.scopeRows().map((row) => this.rowKey(row)));
    const byDate = new Map<string, { spend: number; sales: number }>();
    for (const p of this.daily()) {
      if (!keys.has(p.key)) continue;
      const d = byDate.get(p.date) ?? { spend: 0, sales: 0 };
      d.spend += p.adSpend; d.sales += p.sales;
      byDate.set(p.date, d);
    }
    const dates = Array.from(byDate.keys()).sort();
    if (!dates.length) return null;
    const max = Math.max(1, ...dates.map((d) => Math.max(byDate.get(d)!.spend, byDate.get(d)!.sales)));
    const mag = Math.pow(10, Math.floor(Math.log10(max / 2)));
    const top = ([1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x * 2 >= max) ?? 10 * mag) * 2;
    const n = dates.length;
    const every = Math.ceil(n / 12);
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const days = dates.map((date, i) => {
      const v = byDate.get(date)!;
      const [, m, dd] = date.split('-').map(Number);
      return { date, spend: v.spend, sales: v.sales, h: (v.spend / top) * 100, sy: (v.sales / top) * 100, label: `${dd} ${MONTHS[m - 1]}`, tick: i % every === 0 ? `${dd} ${MONTHS[m - 1]}` : '' };
    });
    const X = (i: number) => ((i + 0.5) / n) * 1000;
    const pts = days.map((d, i) => ({ x: X(i), y: 100 - d.sy }));
    const line = pts.reduce((acc, q, i) => {
      if (i === 0) return `M${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
      const p = pts[i - 1];
      const mx = ((p.x + q.x) / 2).toFixed(1);
      return `${acc}C${mx} ${p.y.toFixed(1)} ${mx} ${q.y.toFixed(1)} ${q.x.toFixed(1)} ${q.y.toFixed(1)}`;
    }, '');
    return {
      top, days, line, area: `${line}L${pts[n - 1].x.toFixed(1)} 100L${pts[0].x.toFixed(1)} 100Z`, key: `${this.selectedPeriod()}|${this.sheetType()}|${n}`,
      label: `Daily ad spend and sales, ${days[0].label} to ${days[n - 1].label}`,
    };
  });

  readonly trend = computed(() => {
    const keys = new Set(this.scopeRows().map((row) => this.rowKey(row)));
    const byDate = new Map<string, { adSpend: number; sales: number; impressions: number; atc: number; qtySold: number }>();
    for (const point of this.daily()) {
      if (!keys.has(point.key)) continue;
      const day = byDate.get(point.date) ?? { adSpend: 0, sales: 0, impressions: 0, atc: 0, qtySold: 0 };
      day.adSpend += point.adSpend; day.sales += point.sales; day.impressions += point.impressions; day.atc += point.atc; day.qtySold += point.qtySold;
      byDate.set(point.date, day);
    }
    const on = this.trendMetrics.filter((m) => this.trendOn().includes(m.key));
    const dates = Array.from(byDate.keys()).sort();
    if (!dates.length || !on.length) return null;
    const multi = on.length > 1;
    // ROAS for a day is that day's sales / spend (recomputed from the sums, never averaged).
    const valueOf = (key: TrendKey, date: string) => {
      const t = byDate.get(date)!;
      return key === 'roas' ? (t.adSpend > 0 ? t.sales / t.adSpend : 0) : t[key];
    };
    // Sleek places every day by its date, from the first to the last day of the report, so a day without data leaves a gap in
    // the dots instead of moving the rest together.
    const period = this.ui.sleek() ? this.period() : undefined;
    const dayOf = (date: string) => Number(date.slice(8, 10));
    const firstDay = dayOf(period?.from ?? dates[0]);
    const lastDay = dayOf(period?.to ?? dates[dates.length - 1]);
    const x = (i: number) => {
      const [at, span] = this.ui.sleek() ? [dayOf(dates[i]) - firstDay, lastDay - firstDay] : [i, dates.length - 1];
      return Math.round((span <= 0 ? 50 : (at / span) * 100) * 100) / 100;
    };
    const fmt = (key: TrendKey, value: number) => (key === 'adSpend' || key === 'sales' ? money(value, 0) : key === 'roas' ? this.roas(Math.round(value * 100) / 100) : number(value));
    const trim = (n: number) => String(Math.round(n * 100) / 100);
    const shortOf = (key: TrendKey, value: number) => {
      if (this.ui.sleek()) return fmt(key, value); // Sleek writes every number in full
      const text = value >= 100000 ? `${trim(value / 100000)}L` : value >= 1000 ? `${trim(value / 1000)}K` : trim(value);
      return key === 'adSpend' || key === 'sales' ? `₹${text}` : key === 'roas' ? `${text}x` : text;
    };
    // One metric: its own real scale. Several: each line is scaled to its own peak, so the left scale reads in % of peak.
    const series = on.map((m) => {
      const values = dates.map((d) => valueOf(m.key, d));
      const top = this.niceCeiling(Math.max(...values));
      return { ...m, color: this.trendColor(m), values, top, y: (value: number) => Math.round((100 - (value / top) * 100) * 100) / 100 };
    });
    const first = series[0];
    return {
      label: series.map((s) => s.label).join(', '),
      multi,
      series: series.map((s) => ({ key: s.key, color: s.color, ys: s.values.map((v) => s.y(v)) })),
      dots: series.flatMap((s) => s.values.map((v, i) => ({ x: x(i), y: s.y(v), color: s.color, title: `${s.label} · ${this.dayLabel(dates[i])}: ${fmt(s.key, v)}` }))),
      ticks: [0, 1, 2, 3, 4].map((i) => ({ y: first.y((first.top * i) / 4), label: multi ? `${i * 25}%` : shortOf(first.key, (first.top * i) / 4) })),
      xs: dates.map((_, i) => x(i)),
      labels: dates.map((d, i) => ({ x: x(i), text: this.dayLabel(d) })).filter((_, i) => i % Math.max(1, Math.ceil(dates.length / 8)) === 0),
      dayLabels: dayLabels(firstDay, lastDay, shortDate(dates[0]).split(' ')[1]),
    };
  });
  /** The chart's plot box on screen, in CSS pixels. Starts at a sensible size and is corrected as soon as the box is measured. */
  private readonly plot = viewChild<ElementRef<HTMLElement>>('plot');
  readonly plotSize = signal({ w: 800, h: 160 }, { equal: (a, b) => a.w === b.w && a.h === b.h });
  /** Each drawn metric's line in those pixels, e.g. "0,120 72.5,96". */
  readonly trendLines = computed(() => {
    const t = this.trend();
    if (!t) return [];
    const { w, h } = this.plotSize();
    return t.series.map((s) => ({ key: s.key, color: s.color, points: s.ys.map((y, i) => `${Math.round(t.xs[i] * w) / 100},${Math.round(y * h) / 100}`).join(' ') }));
  });
  // ===== Sleek (Dec 2026): its own line colours, and soft curves with a light fill instead of straight lines =====
  private readonly sleekColors: Partial<Record<TrendKey, string>> = { adSpend: '#FE974A', impressions: '#50B4FF', atc: '#E0A100', qtySold: '#8B6CF0', sales: '#2BC48A', roas: '#0063FF' };
  trendColor(metric: { key: TrendKey; color: string }) { return this.ui.sleek() ? this.sleekColors[metric.key] ?? metric.color : metric.color; }
  readonly smoothLines = computed(() => {
    const lines = this.trendLines();
    const { h } = this.plotSize();
    return lines.map((line) => {
      const points = line.points.split(' ').map((pair) => pair.split(',').map(Number));
      const d = this.curve(points);
      return { key: line.key, color: line.color, d, area: lines.length === 1 && points.length > 1 ? `${d}L${points[points.length - 1][0]} ${h}L${points[0][0]} ${h}Z` : '' };
    });
  });
  /** A curve through every point that never swings past them (the control points stay level with the points at a peak or a dip). */
  private curve(points: number[][]) {
    const slope = (i: number) => {
      if (i === 0 || i === points.length - 1) return 0;
      const before = (points[i][1] - points[i - 1][1]) / (points[i][0] - points[i - 1][0] || 1);
      const after = (points[i + 1][1] - points[i][1]) / (points[i + 1][0] - points[i][0] || 1);
      return before * after <= 0 ? 0 : (2 * before * after) / (before + after);
    };
    return points.map(([x, y], i) => {
      if (i === 0) return `M${x} ${y}`;
      const [px, py] = points[i - 1];
      const third = (x - px) / 3;
      return `C${(px + third).toFixed(1)} ${(py + slope(i - 1) * third).toFixed(1)} ${(x - third).toFixed(1)} ${(y - slope(i) * third).toFixed(1)} ${x} ${y}`;
    }).join('');
  }
  isTrendOn(key: TrendKey) { return this.trendOn().includes(key); }
  toggleTrend(key: TrendKey) {
    const current = this.trendOn();
    if (current.includes(key)) {
      if (current.length === 1) return; // at least one line stays on
      this.trendOn.set(current.filter((k) => k !== key));
    } else {
      this.trendOn.set([...current, key]);
    }
  }
  readonly sortedBrands = computed(() => {
    const direction = this.brandSortAsc() ? 1 : -1;
    return [...this.brandSummaries()].sort((a, b) => direction * compareValues(a, b, this.brandSortKey()));
  });
  readonly comparedBrands = computed(() => this.sortedBrands().filter((brand) => this.compareSet().has(brand.brandName)));
  readonly emptyMessage = computed(() => {
    if (!this.periods().length) return 'No campaign data yet. Upload the Blinkit campaign export (.xls or .xlsx) to get started.';
    const brand = this.ui.focusedBrand();
    return brand ? `No campaigns found for brand "${brand}" in this period.` : 'No campaigns match the current filters.';
  });

  readonly money = money;
  readonly number = number;
  private initialized = false;
  private timer?: ReturnType<typeof setTimeout>;
  private undoStack: { periodKey: string; undoToken: string }[] = [];
  private resizing: { key: string; startX: number; startWidth: number; zoom: number } | null = null;
  private justResized = false;

  constructor() {
    usePageNote(() => this.lastUpdated());
    effect(() => {
      this.ui.focusedBrand();
      if (this.initialized) void this.load(this.selectedPeriod() || undefined);
    });
    // Keep plotSize equal to the chart box on screen, so the line is drawn in real pixels.
    effect((onCleanup) => {
      const box = this.plot()?.nativeElement;
      if (!box) return;
      const measure = () => {
        const w = box.clientWidth;
        const h = box.clientHeight;
        if (w > 0 && h > 0) this.plotSize.set({ w, h });
      };
      measure();
      if (typeof ResizeObserver === 'undefined') {
        // Very old browser: measure again when the window changes size.
        window.addEventListener('resize', measure);
        onCleanup(() => window.removeEventListener('resize', measure));
        return;
      }
      const observer = new ResizeObserver(measure);
      observer.observe(box);
      onCleanup(() => observer.disconnect());
    });
  }

  async ngOnInit() {
    // Sleek opens on the month picked on Overview or Sales. Set before the brand effect's first run, which loads this period too.
    if (this.ui.sleek()) this.selectedPeriod.set(this.ui.pickedMonth());
    this.initialized = true;
    await this.load(this.selectedPeriod() || undefined);
  }
  ngOnDestroy() { this.stopResize(); }
  isAdmin() { return this.auth.can('deleteData'); }
  canUpload() { return this.auth.can('upload'); }
  sheetLabel(type: CampaignSheetFilter) { return SHEET_LABELS[type] ?? type; }
  rowKey(row: CampaignRow) { return `${row.sheetType}|${row.campaignId}`; }
  isFocusedBrand(name: string) { return this.ui.focusedBrand().toLowerCase() === name.toLowerCase(); }
  roas(value: number | null | undefined) { return value === null || value === undefined ? 'n/a' : `${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}x`; }
  sortBy(key: string) {
    if (this.justResized) return; // the click that ends a column drag is not a sort
    this.sortAsc.set(this.sortKey() === key ? !this.sortAsc() : true);
    this.sortKey.set(key);
  }
  sortIndicator(key: string) { return this.sortKey() === key ? (this.sortAsc() ? '↑' : '↓') : ''; }
  sortBrands(key: keyof CampaignBrandRow) { this.brandSortAsc.set(this.brandSortKey() === key ? !this.brandSortAsc() : true); this.brandSortKey.set(key); }
  brandIndicator(key: keyof CampaignBrandRow) { return this.brandSortKey() === key ? (this.brandSortAsc() ? '↑' : '↓') : ''; }

  isSelected(row: CampaignRow) { return this.selectedKeys().has(this.rowKey(row)); }

  toggleSelect(row: CampaignRow) {
    const key = this.rowKey(row);
    this.selectedKeys.update((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next; });
  }

  /** Ticks every campaign shown (after the search), or clears them when they are all ticked already. */
  toggleSelectAll() {
    const shown = this.displayedRows().map((row) => this.rowKey(row));
    this.selectedKeys.update((current) => {
      const next = new Set(current);
      if (shown.every((key) => next.has(key))) shown.forEach((key) => next.delete(key));
      else shown.forEach((key) => next.add(key));
      return next;
    });
  }

  clearSelection() { this.selectedKeys.set(new Set()); }

  // --- Left edge: the tick-box column ---
  toggleSelectColumn() { this.setShowSelect(!this.showSelect()); }

  /** Hiding the tick-box column clears the ticks, unless Apply is on. */
  setShowSelect(show: boolean) {
    this.showSelect.set(show);
    if (!show && !this.applySelection()) this.clearSelection();
  }

  /** Apply keeps the ticked ads after the column is hidden; turning it off while the column is hidden clears them. */
  setApply(on: boolean) {
    this.applySelection.set(on);
    if (!on && !this.showSelect()) this.clearSelection();
  }

  // --- Right edge: the optional columns ---
  /** A click on the right edge shows both optional columns, or hides whichever are showing. */
  toggleExtras() {
    const show = !this.anyExtra();
    this.extraCols.set({ perUnit: show, perUser: show });
    this.dropStaleSort();
  }

  setExtra(key: 'perUnit' | 'perUser', on: boolean) {
    this.extraCols.update((current) => ({ ...current, [key]: on }));
    this.dropStaleSort();
  }

  /** The direct / indirect tick of the header menu that is open (ATC, Qty or Sales). */
  menuSplitOn() {
    const kind = this.menu()?.kind;
    return kind === 'atc' || kind === 'qtySold' || kind === 'sales' ? this.split()[kind] : false;
  }

  setMenuSplit(on: boolean) {
    const kind = this.menu()?.kind;
    if (kind !== 'atc' && kind !== 'qtySold' && kind !== 'sales') return;
    this.split.update((current) => ({ ...current, [kind]: on }));
  }

  /** If the table was sorted by an optional column that is now hidden, go back to the default sort. */
  private dropStaleSort() {
    const key = this.sortKey();
    if ((key === 'spendPerUnit' || key === 'spendPerNewUser') && !this.numCols().some((col) => col.key === key)) {
      this.sortKey.set('roas');
      this.sortAsc.set(false);
    }
  }

  // --- Right-click menus (left edge, right edge, and the ATC / Qty / Sales headers) ---
  openMenu(event: MouseEvent, kind: MenuKind) {
    event.preventDefault();
    event.stopPropagation();
    this.hideTip();
    const zoom = this.cssZoom(event.currentTarget);
    const x = Math.max(8, Math.min(event.clientX, window.innerWidth - 240)) / zoom;
    const y = Math.max(8, Math.min(event.clientY, window.innerHeight - 130)) / zoom;
    this.menu.set({ kind, x, y });
  }

  /** Right-click on a number header: only ATC, Qty and Sales have a menu; the others keep the browser's own. */
  headerMenu(event: MouseEvent, col: NumCol) {
    if (col.splittable) this.openMenu(event, col.key as SplitKey);
  }

  /** A menu never sticks: any click or right-click outside it, Esc, a page scroll or a window resize closes it. */
  @HostListener('document:click')
  @HostListener('document:contextmenu')
  @HostListener('document:keydown.escape')
  @HostListener('window:scroll')
  @HostListener('window:resize')
  closeMenu() { if (this.menu()) this.menu.set(null); }

  showTip(event: MouseEvent, text: string) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const zoom = this.cssZoom(event.currentTarget);
    this.tip.set({ text, x: Math.round((box.left + box.width / 2) / zoom), y: Math.round((box.top - 6) / zoom) });
  }

  hideTip() { if (this.tip()) this.tip.set(null); }

  // --- Column widths (drag the line at the right of a header) ---
  w(key: string) { return this.colWidths()[key] ?? null; }

  startResize(event: MouseEvent, key: string) {
    event.preventDefault();
    event.stopPropagation();
    const header = (event.currentTarget as HTMLElement).parentElement;
    if (!header) return;
    this.resizing = { key, startX: event.clientX, startWidth: header.getBoundingClientRect().width, zoom: this.cssZoom(header) };
    document.addEventListener('mousemove', this.onResizeMove);
    document.addEventListener('mouseup', this.onResizeEnd);
  }

  resetWidth(event: MouseEvent, key: string) {
    event.stopPropagation();
    this.colWidths.update((current) => { const next = { ...current }; delete next[key]; return next; });
  }

  private readonly onResizeMove = (event: MouseEvent) => {
    const drag = this.resizing;
    if (!drag) return;
    const width = Math.max(48, Math.round((drag.startWidth + event.clientX - drag.startX) / drag.zoom));
    this.colWidths.update((current) => ({ ...current, [drag.key]: width }));
  };

  private readonly onResizeEnd = () => {
    this.stopResize();
    this.justResized = true;
    setTimeout(() => { this.justResized = false; });
  };

  private stopResize() {
    this.resizing = null;
    document.removeEventListener('mousemove', this.onResizeMove);
    document.removeEventListener('mouseup', this.onResizeEnd);
  }

  /** Presentation mode zooms the page; screen positions must be divided by that zoom before they are used as CSS px. */
  private cssZoom(target: EventTarget | null) {
    const zoom = (target as (Element & { currentCSSZoom?: number }) | null)?.currentCSSZoom;
    return typeof zoom === 'number' && zoom > 0 ? zoom : 1;
  }

  /** Rounds a chart maximum up to a tidy number (1, 2, 4, 5, 8 or 10 times a power of ten) so the axis reads cleanly. */
  private niceCeiling(value: number) {
    if (!(value > 0)) return 1;
    const power = 10 ** Math.floor(Math.log10(value));
    const n = value / power;
    return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 4 ? 4 : n <= 5 ? 5 : n <= 8 ? 8 : 10) * power;
  }

  /** "2026-11-03" -> "03 Nov". */
  private dayLabel(date: string) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!match) return date;
    return `${match[3]} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(match[2]) - 1] ?? ''}`.trim();
  }

  toggleCompare(name: string) {
    this.compareSet.update((current) => { const next = new Set(current); if (!next.delete(name)) next.add(name); return next; });
  }

  /** SVG polyline points for one metric; spend and sales share one scale so they compare. */
  sparkPoints(daily: CampaignDailyRow[], key: 'sales' | 'adSpend') {
    if (daily.length < 2) return '';
    const max = Math.max(1, ...daily.map((d) => Math.max(d.sales, d.adSpend)));
    return daily.map((d, i) => `${((i / (daily.length - 1)) * 300).toFixed(1)},${(66 - (d[key] / max) * 62).toFixed(1)}`).join(' ');
  }

  /** A period in the list. Sleek says which days its report covers. */
  periodName(period: CampaignPeriod) { return this.ui.sleek() ? monthOption({ label: period.periodLabel, from: period.from, to: period.to }) : period.periodLabel; }
  /** Sleek writes the headline amounts in whole rupees, so the same amount reads the same on every tab. */
  rupees(value: number) { return money(value, this.ui.sleek() ? 0 : 2); }
  readonly shortDate = shortDate;

  async changePeriod(periodKey: string) { this.ui.pickedMonth.set(periodKey); this.collapse(); await this.load(periodKey, false); }
  async changeSheetType(type: CampaignSheetFilter) { this.sheetType.set(type); this.collapse(); await this.load(this.selectedPeriod() || undefined, false); }

  async toggleExpand(row: CampaignRow) {
    const key = this.rowKey(row);
    if (this.expandedKey() === key) { this.collapse(); return; }
    this.expandedKey.set(key);
    this.detailLoading.set(true);
    try {
      const detail = await this.api.campaignDetail(this.selectedPeriod(), row.sheetType, row.campaignId);
      if (this.expandedKey() !== key) return;
      this.detailTargeting.set(detail.targeting);
      this.detailDaily.set(detail.daily);
    } catch (error) { this.setStatus(this.message(error), 'error'); this.collapse(); }
    finally { if (this.expandedKey() === key) this.detailLoading.set(false); }
  }

  async exportCampaign() {
    if (!this.selectedPeriod()) { this.setStatus('Upload a campaign report first.', 'error'); return; }
    const query = new URLSearchParams({ periodKey: this.selectedPeriod() });
    if (this.ui.focusedBrand()) query.set('brand', this.ui.focusedBrand());
    if (this.sheetType() !== 'ALL') query.set('sheetType', this.sheetType());
    try {
      await this.api.download(`/api/export-campaign?${query}`, 'Campaign_Analysis.xlsx');
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  private readonly uploadBox = viewChild(UploadBoxComponent);

  /** Used by the shared upload box: first a dry run (check campaigns and brands), then the real save. */
  readonly uploadRun: UploadRun = async (file, ctx) => {
    ctx.step('Checking campaigns and brands');
    const preview = await this.api.previewCampaignUpload(file, {}, ctx.options);
    if (preview.unresolved?.length) {
      // Label the unknown campaigns first; the replace warning is shown afterwards, with the chosen brands applied.
      this.startQueue(file, preview.unresolved);
      this.setStatus('Choose a brand for each unrecognised campaign below.', '');
      return { type: 'handoff', text: '' };
    }
    return this.confirmAndUpload(file, preview, {}, ctx);
  };

  labelFor(campaignName: string) { return this.queueLabels()[campaignName] ?? ''; }

  private startQueue(file: File, unresolved: CampaignUploadPreview['unresolved']) {
    const byName = new Map<string, string[]>();
    for (const c of unresolved) {
      const where = byName.get(c.campaignName) ?? [];
      where.push(`${this.sheetLabel(c.sheetType)}, ID ${c.campaignId}`);
      byName.set(c.campaignName, where);
    }
    const items: UnresolvedItem[] = Array.from(byName, ([campaignName, where]) => ({ campaignName, detail: where.join(' | ') }));
    this.queueLabels.set({});
    this.pendingUpload.set({ file, items });
    this.showQueueItem(0);
  }

  private showQueueItem(index: number) {
    this.queueIndex.set(index);
    const item = this.pendingUpload()?.items[index];
    this.queueInput = item ? this.labelFor(item.campaignName) : '';
  }

  queueNext() {
    const item = this.currentItem();
    const brand = this.queueInput.trim();
    if (!item || !brand) return;
    this.queueLabels.update((labels) => ({ ...labels, [item.campaignName]: brand }));
    this.showQueueItem(this.queueIndex() + 1);
  }

  queueSkip() {
    const item = this.currentItem();
    if (!item) return;
    this.queueLabels.update((labels) => { const next = { ...labels }; delete next[item.campaignName]; return next; });
    this.showQueueItem(this.queueIndex() + 1);
  }

  /** Gives the typed brand to this campaign and every one after it in the queue. */
  queueApplyRest() {
    const pending = this.pendingUpload();
    const brand = this.queueInput.trim();
    if (!pending || !brand) return;
    const labels = { ...this.queueLabels() };
    for (const item of pending.items.slice(this.queueIndex())) labels[item.campaignName] = brand;
    this.queueLabels.set(labels);
    this.showQueueItem(pending.items.length);
  }

  queueBack() {
    if (this.queueIndex() > 0) this.showQueueItem(this.queueIndex() - 1);
  }

  async confirmPendingUpload() {
    const pending = this.pendingUpload();
    if (!pending) return;
    const labels = this.queueLabels();
    this.pendingUpload.set(null);
    this.setStatus('', '');
    await this.uploadBox()?.startWith(pending.file, async (file, ctx) => {
      ctx.step('Checking campaigns and brands');
      const preview = await this.api.previewCampaignUpload(file, labels, ctx.options);
      return this.confirmAndUpload(file, preview, labels, ctx);
    });
  }

  cancelPendingUpload() {
    this.pendingUpload.set(null);
    this.queueLabels.set({});
    this.setStatus('Upload cancelled.', '');
  }

  private async confirmAndUpload(file: File, preview: CampaignUploadPreview, labels: Record<string, string>, ctx: UploadContext): Promise<UploadResult> {
    const warning = this.replaceWarning(preview.plan);
    if (warning) {
      ctx.step('Confirming what will be replaced');
      if (!window.confirm(warning)) return { type: 'cancelled', text: 'Upload cancelled. Nothing was saved.' };
    }
    ctx.step('Saving');
    return this.doUpload(file, labels, ctx);
  }

  private async doUpload(file: File, campaignBrands: Record<string, string>, ctx: UploadContext): Promise<UploadResult> {
    const result: CampaignUploadResult = await this.api.uploadCampaign(file, campaignBrands, ctx.options);
    if (result.duplicate) return { type: 'duplicate', text: 'This exact file was already uploaded today - nothing changed.' };
    const notes = [
      result.skippedRows ? `${result.skippedRows} row(s) skipped (missing date, campaign ID or name)` : '',
      result.unrecognisedSheets?.length ? `sheet(s) not recognised: ${result.unrecognisedSheets.join(', ')}` : '',
    ].filter(Boolean);
    this.ui.refreshLookups();
    await this.load(result.latestPeriodKey);
    return {
      type: 'success',
      text: `Uploaded successfully - ${result.rowCount} daily rows across ${result.periodKeys.length} period(s) and ${result.sheetTypes.length} sheet type(s).`,
      note: notes.length ? `Note: ${notes.join('; ')}.` : undefined,
    };
  }

  /** Deletes one brand's campaign data across all months (or everything when brand is empty). */
  async clearData(brand: string) {
    this.clearOpen.set(false);
    try {
      await this.api.clearCampaignData(brand || undefined);
      this.ui.refreshLookups();
      this.undoStack = [];
      this.collapse();
      await this.load();
      this.setStatus(brand ? `Campaign data for ${brand} cleared.` : 'All campaign data cleared.', 'success');
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  async deleteCampaign(row: CampaignRow) {
    const key = this.rowKey(row);
    if (this.pendingDelete() !== key) {
      this.pendingDelete.set(key);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.pendingDelete.set(null), 3000);
      return;
    }
    clearTimeout(this.timer);
    this.pendingDelete.set(null);
    try {
      const result = await this.api.deleteCampaign(this.selectedPeriod(), row.sheetType, row.campaignId, this.ui.focusedBrand());
      this.undoStack.push({ periodKey: this.selectedPeriod(), undoToken: result.undoToken });
      if (this.undoStack.length > 15) this.undoStack.shift();
      this.collapse();
      await this.load(this.selectedPeriod());
      this.setStatus('Campaign deleted. Press Ctrl+Z to undo.', 'success');
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  @HostListener('document:keydown', ['$event'])
  async undo(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== 'z' || this.isTyping(event.target)) return;
    const record = this.undoStack[this.undoStack.length - 1];
    if (!record || record.periodKey !== this.selectedPeriod()) return;
    event.preventDefault();
    this.undoStack.pop();
    try {
      await this.api.restoreCampaign(record.undoToken, this.ui.focusedBrand());
      await this.load(record.periodKey);
      this.setStatus('Restored.', 'success');
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  /**
   * `scan` (the default) also answers, when a brand is picked and nothing shows, whether that brand has campaign data in ANY
   * period or sheet type: if it does, the newest such period is shown; if not, `noBrandData` turns on. The period and sheet
   * pickers pass false, because the person chose what to look at.
   */
  private async load(periodKey?: string, scan = true) {
    try {
      const data = await this.api.campaignData(periodKey, this.ui.focusedBrand(), this.sheetType());
      this.periods.set(data.periods || []);
      this.selectedPeriod.set(data.periodKey || data.latestPeriodKey || '');
      this.rows.set(data.campaigns || []);
      this.daily.set(data.daily || []);
      this.selectedKeys.set(new Set());
      this.brandSummaries.set(data.brandSummaries || []);
      this.allBrands.set(data.allBrands || []);
      this.knownBrands.set((await this.api.brandNames()).brands);
      this.lastUpdated.set(data.date ? `Last updated: ${data.date}` : 'No campaign report uploaded yet');
      await this.loadKeywords();
      if (scan) await this.loadStock();
      if (scan) {
        const brand = this.ui.focusedBrand();
        if (!brand) this.brandScan.set(null);
        else if (this.rows().length) this.brandScan.set({ brand, hasData: true });
        else {
          const found = await this.findBrandData(data.periods || []);
          this.brandScan.set({ brand, hasData: found !== null });
          if (found !== null && found !== this.selectedPeriod()) await this.load(found, false);
        }
      }
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  /** Keyword and campaign verdicts for the period, brand and sheet type on screen. A failure only empties the Non-performing list. */
  private async loadKeywords() {
    const periodKey = this.selectedPeriod();
    if (!periodKey) { this.keywordData.set(null); return; }
    try {
      this.keywordData.set(await this.api.campaignKeywords(periodKey, this.ui.focusedBrand(), this.sheetType()));
    } catch {
      this.keywordData.set(null);
    }
  }

  /** Latest stock for the brand in view (all brands when none is picked). A failure only empties the wasted ad spend section. */
  private async loadStock() {
    const brand = this.ui.focusedBrand();
    try {
      const data = await this.api.products(brand || undefined);
      if (brand !== this.ui.focusedBrand()) return; // the brand changed while loading
      this.stockRows.set(data.rows || []);
      this.stockDate.set((brand && data.brandUploads?.[brand]?.date) || data.date || '');
    } catch {
      this.stockRows.set([]);
      this.stockDate.set('');
    }
    this.hiddenFeeders.set(readHiddenFeeders());
  }

  /** The newest period (the one on screen first) in which the picked brand has campaigns, in any sheet type; null when it has none at all. */
  private async findBrandData(periods: CampaignPeriod[]): Promise<string | null> {
    const brand = this.ui.focusedBrand();
    const shown = this.selectedPeriod();
    const keys = [shown, ...periods.map((period) => period.periodKey).sort().reverse().filter((key) => key !== shown)].filter(Boolean);
    for (const key of keys) {
      const data = await this.api.campaignData(key, brand, 'ALL');
      if (data.campaigns?.length) return key;
    }
    return null;
  }

  /** KPI totals over the rows on screen. Sums are additive; ratios are recomputed, never averaged. */
  private summarise(rows: CampaignRow[]): CampaignSummary {
    const sum = (pick: (row: CampaignRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
    const spend = sum((r) => r.adSpend);
    const sales = sum((r) => r.sales);
    const ranked = rows.filter((row) => row.adSpend > 0 && row.roas !== null);
    const best = ranked.reduce<CampaignRow | null>((acc, row) => !acc || (row.roas ?? 0) > (acc.roas ?? 0) ? row : acc, null);
    const worst = ranked.reduce<CampaignRow | null>((acc, row) => !acc || (row.roas ?? 0) < (acc.roas ?? 0) ? row : acc, null);
    return {
      totalAdSpend: spend,
      totalSales: sales,
      overallRoas: spend > 0 ? Math.round((sales / spend) * 100) / 100 : null,
      directRoas: spend > 0 ? Math.round((sum((r) => r.directSales) / spend) * 100) / 100 : null,
      totalUnits: sum((r) => r.qtySold),
      totalCampaigns: rows.length,
      bestCampaign: best ? { name: best.campaignName, roas: best.roas ?? 0 } : null,
      worstCampaign: worst && worst !== best ? { name: worst.campaignName, roas: worst.roas ?? 0 } : null,
      totalImpressions: sum((r) => r.impressions),
      totalAtc: sum((r) => r.atc),
      totalDirectAtc: sum((r) => r.directAtc),
      totalIndirectAtc: sum((r) => r.indirectAtc),
      totalNewUsers: sum((r) => r.newUsersAcquired),
    };
  }

  /** Confirmation text when an upload would overwrite stored data; empty when nothing is replaced. */
  private replaceWarning(plan: CampaignUploadPlanItem[]) {
    const replacing = plan.filter((item) => item.existing);
    if (!replacing.length) return '';
    const lines = replacing.map((item) => {
      const shrinks = item.incoming.rowCount < (item.existing?.rowCount ?? 0) ? '  (FEWER rows than stored!)' : '';
      const removed = (item.removedCampaigns ?? []).length
        ? `\n    Removed (not in this file): ${item.removedCampaigns.map((c) => `${c.campaignName} (ID ${c.campaignId})`).join(', ')}`
        : '';
      return `- ${item.periodLabel} / ${this.sheetLabel(item.sheetType)} / ${item.brandName}: ${item.existing?.rowCount} rows (${item.existing?.from} to ${item.existing?.to}) -> ${item.incoming.rowCount} rows (${item.incoming.from} to ${item.incoming.to})${shrinks}${removed}`;
    });
    return `This upload replaces data already stored:\n\n${lines.join('\n')}\n\nContinue?`;
  }

  private collapse() { this.expandedKey.set(null); this.detailTargeting.set([]); this.detailDaily.set([]); }
  private setStatus(value: string, type: 'success' | 'error' | '') { this.status.set(value); this.statusType.set(type); }
  private message(error: unknown) { return error instanceof Error ? error.message : 'The request failed.'; }
  private isTyping(target: EventTarget | null) { const tag = (target as HTMLElement | null)?.tagName; return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'; }
}
