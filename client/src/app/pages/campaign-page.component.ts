import { Component, ElementRef, HostListener, OnDestroy, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { AdStockCheck, buildAdStockCheck, buildNonPerforming, NonPerformingCheck, readHiddenFeeders } from '../core/ad-stock-check';
import { selectionTotals } from '../core/campaign-selection';
import { brandFor, compareValues, money, number } from '../core/formatters';
import {
  CampaignBrandRow, CampaignDailyPoint, CampaignDailyRow, CampaignKeywords, CampaignPeriod, CampaignRow, CampaignSheetFilter,
  CampaignSheetType, CampaignSummary, CampaignTargetingRow, CampaignUploadPlanItem, CampaignUploadPreview, CampaignUploadResult,
  ProductRow,
} from '../core/models';
import { UiStateService } from '../core/ui-state.service';
import { BrandFilterComponent, mergeKnownBrands } from '../shared/brand-filter.component';
import { BrandNoDataComponent } from '../shared/brand-no-data.component';
import { ClearDataDialogComponent } from '../shared/clear-data-dialog.component';
import { MdCountDirective } from '../shared/md-count.directive';
import { MdGlideDirective } from '../shared/md-glide.directive';
import { UploadBoxComponent, UploadContext, UploadResult, UploadRun } from '../shared/upload-box.component';

/** One campaign (by name) waiting for a brand; detail lists the sheet(s) and ID(s) it appears under. */
interface UnresolvedItem { campaignName: string; detail: string; }

/** The three columns that can show direct / indirect, the table's two edges, and the right-click menu they open. */
type SplitKey = 'atc' | 'qtySold' | 'sales';
type MenuKind = 'left' | 'right' | SplitKey;
type TrendKey = 'adSpend' | 'impressions' | 'atc' | 'qtySold' | 'sales' | 'roas';
const r1 = (n: number) => Math.round(n * 10) / 10;
/** Tangents for evenly spaced points, the same monotone rule smoothPath uses, so crossings sit exactly on the drawn curves. */
function hermiteTangents(ys: number[]): number[] {
  const n = ys.length;
  const m: number[] = [];
  for (let i = 0; i < n - 1; i++) m.push(ys[i + 1] - ys[i]);
  const t: number[] = new Array(n).fill(0);
  if (n < 2) return t;
  t[0] = m[0];
  t[n - 1] = m[n - 2];
  for (let i = 1; i < n - 1; i++) t[i] = m[i - 1] * m[i] <= 0 ? 0 : 2 / (1 / m[i - 1] + 1 / m[i]);
  return t;
}
/** The curve's height between point i and i + 1, u from 0 to 1. */
function hermiteAt(ys: number[], tan: number[], i: number, u: number): number {
  const u2 = u * u;
  const u3 = u2 * u;
  return (2 * u3 - 3 * u2 + 1) * ys[i] + (u3 - 2 * u2 + u) * tan[i] + (-2 * u3 + 3 * u2) * ys[i + 1] + (u3 - u2) * tan[i + 1];
}
/** A smooth SVG path through every point (monotone cubic, Fritsch-Carlson): it bends gently between days but never
 *  overshoots, so a line never dips below zero or peaks above a real value. Points must run left to right. */
function smoothPath(pts: [number, number][]): string {
  const n = pts.length;
  if (!n) return '';
  if (n === 1) return `M${r1(pts[0][0])},${r1(pts[0][1])}`;
  const dx: number[] = [];
  const slope: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    dx.push(pts[i + 1][0] - pts[i][0] || 1e-6);
    slope.push((pts[i + 1][1] - pts[i][1]) / dx[i]);
  }
  const tan: number[] = new Array(n);
  tan[0] = slope[0];
  tan[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i++) {
    tan[i] = slope[i - 1] * slope[i] <= 0 ? 0 : (3 * (dx[i - 1] + dx[i])) / ((2 * dx[i] + dx[i - 1]) / slope[i - 1] + (dx[i] + 2 * dx[i - 1]) / slope[i]);
  }
  let d = `M${r1(pts[0][0])},${r1(pts[0][1])}`;
  for (let i = 0; i < n - 1; i++) {
    const h = dx[i] / 3;
    d += ` C${r1(pts[i][0] + h)},${r1(pts[i][1] + h * tan[i])} ${r1(pts[i + 1][0] - h)},${r1(pts[i + 1][1] - h * tan[i + 1])} ${r1(pts[i + 1][0])},${r1(pts[i + 1][1])}`;
  }
  return d;
}
/** A number column of the campaign table: what it shows, and the value it sorts by (null sorts last). */
interface NumCol { key: string; label: string; splittable?: boolean; cell: (row: CampaignRow) => string; value: (row: CampaignRow) => number | null; }

const SHEET_LABELS: Record<CampaignSheetFilter, string> = {
  ALL: 'All',
  PRODUCT_BOOSTING: 'Product Boosting',
  PRODUCT_RECOMMENDATION: 'Product Recommendation',
};

@Component({
  selector: 'app-campaign-page',
  imports: [FormsModule, BrandFilterComponent, BrandNoDataComponent, ClearDataDialogComponent, UploadBoxComponent, MdCountDirective, MdGlideDirective],
  template: `
    <header class="topbar">
      <div class="topbar-left"><div><h1>@if (modern()) { <span class="md-qwrap"><span class="md-q">Advertising</span></span> } @else { Advertising }</h1>@if (!modern()) { <span class="muted">{{ lastUpdated() }}</span> }</div>
        @if (modern() && !noBrandData()) {
          <!-- Modern: search and the sheet tabs sit in the title row -->
          <input id="campaignSearch" data-mdx="hsearch" type="search" aria-label="Search campaigns" [ngModel]="query()" (ngModelChange)="query.set($event)" placeholder="Search campaign">
          <div class="sheet-tabs" role="tablist" mdxGlide>@for (tab of sheetTabs; track tab) { <button type="button" role="tab" class="sheet-tab" [class.active]="sheetType() === tab" (click)="changeSheetType(tab)">{{ sheetLabel(tab) }}</button> }</div>
        }
      </div>
      <div class="topbar-right">
        @if (modern()) {
          @if (!noBrandData() && periods().length) {
            <div class="md-fstrip" role="group" aria-label="Filters">
              <label class="md-fic" [title]="'Period: ' + periodLabelOf(selectedPeriod())">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h16"/></svg>
                <select id="periodSelect" aria-label="Period" [ngModel]="selectedPeriod()" (ngModelChange)="changePeriod($event)">@for (period of periods(); track period.periodKey) { <option [value]="period.periodKey">{{ period.periodLabel }}</option> }</select>
              </label>
            </div>
          }
          @if (canUpload()) { <app-upload-box label="Upload Campaign Sheet" accept=".xls,.xlsx" [run]="uploadRun" /> }
          @if (isAdmin()) { <button type="button" class="md-ibtn" title="Clear data" aria-label="Clear data" (click)="clearOpen.set(true)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12"/><path d="M9 7v-3h6v3"/></svg></button> }
          @if (!ui.presenting()) { <button type="button" class="md-blackbtn mdx-icondl" title="Get sheet" aria-label="Get sheet" (click)="exportCampaign()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg></button> }
        } @else {
        @if (canUpload()) { <app-upload-box label="Upload Campaign Sheet" accept=".xls,.xlsx" [run]="uploadRun" /> }
        @if (!ui.presenting()) { <button class="secondary-btn" (click)="exportCampaign()">Get Sheet</button> }
        @if (isAdmin()) { <button class="secondary-btn danger-btn" (click)="clearOpen.set(true)">🗑️ Clear Data</button> }
        }
      </div>
    </header>
    <div class="upload-status" [class.success]="statusType() === 'success'" [class.error]="statusType() === 'error'">{{ status() }}</div>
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
    @if (!modern()) {
    <section class="controls campaign-controls">
      <label class="filter-label" for="periodSelect">Period</label>
      <select id="periodSelect" [ngModel]="selectedPeriod()" (ngModelChange)="changePeriod($event)">@for (period of periods(); track period.periodKey) { <option [value]="period.periodKey">{{ period.periodLabel }}</option> }</select>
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
    <section class="cards campaign-kpis ad-kpis" [class.mdx-kpis]="modern()">
      <div class="card"><div class="card-label">Total Ad Spend</div><div class="card-value" [mdxCount]="money(totals().totalAdSpend)"></div></div>
      @if (!modern()) {
      <div class="card"><div class="card-label">Impressions</div><div class="card-value">{{ number(totals().totalImpressions) }}</div></div>
      <div class="card"><div class="card-label">Add to Cart</div><div class="card-value">{{ number(totals().totalAtc) }}</div></div>
      }
      <div class="card"><div class="card-label">Qty Sold</div><div class="card-value" [mdxCount]="number(totals().totalUnits)"></div></div>
      <div class="card"><div class="card-label">Total Sales</div><div class="card-value" [mdxCount]="money(totals().totalSales)"></div></div>
      <div class="card"><div class="card-label">Overall ROAS</div><div class="card-value" [mdxCount]="roas(totals().overallRoas)"></div></div>
      @if (!modern()) { <div class="card"><div class="card-label">New Users</div><div class="card-value">{{ number(totals().totalNewUsers) }}</div></div> }
    </section>

    <section class="ad-trend">
      <div class="ad-trend-head">
        <h2 class="section-title">Trends <span class="muted">daily @if (selection().count) { - {{ selection().count }} selected }</span></h2>
        <div class="ad-trend-pills" role="group" aria-label="Metrics to draw (tick several to compare)">@for (metric of trendMetrics; track metric.key) { <button type="button" class="ad-pill" [class.active]="isTrendOn(metric.key)" [attr.aria-pressed]="isTrendOn(metric.key)" [style.--pill]="metric.color" title="Click to show or hide this line" (click)="toggleTrend(metric.key)"><span class="ad-swatch" [style.background]="metric.color"></span>{{ metric.label }}</button> }</div>
      </div>
      <div class="ad-trend-body">
        <div class="ad-trend-chart">
          @if (trend(); as t) {
            <!-- Smooth line(s) with a soft fade under each, drawn in real screen pixels (the box is measured). Hover, or focus and
                 use the arrow keys, to read the day's real values in a small card that follows the pointer. Drag across the
                 chart to zoom into those days (again and again, down to two days); Escape, dragging across the whole chart,
                 or 2.8s with the pointer away from the chart goes back to the full period. -->
            @if (trendZoomed()) {
              <div class="ad-zoom-chip" aria-live="polite"><span>{{ zoomLabel() }}</span><button type="button" class="ad-zoom-reset" (click)="resetZoom()">Show all days</button></div>
            }
            <div class="ad-plot" #plot tabindex="0" role="img" [class.ad-dragging]="brush()" [attr.aria-label]="'Daily ' + t.label + (hoverTip() ? '. ' + hoverTip()!.aria : '') + '. Drag across the chart to zoom in, Escape to zoom out.'" (mousedown)="brushStart($event)" (mousemove)="trendPointer($event)" (mouseenter)="cancelZoomIdle()" (mouseleave)="trendLeave()" (blur)="trendHover.set(-1)" (keydown)="trendKey($event)">
              @for (tick of t.ticks; track $index) { <span class="ad-gridline" [class.ad-gridline-base]="$index === 0" [style.top.%]="tick.y"></span> }
              <svg [attr.viewBox]="'0 0 ' + plotSize().w + ' ' + plotSize().h" preserveAspectRatio="none" aria-hidden="true">
                <defs><clipPath id="adplot-clip"><rect x="0" y="-12" [attr.width]="plotSize().w" [attr.height]="plotSize().h + 24" /></clipPath>@for (line of trendLines(); track line.key) { <linearGradient [attr.id]="'adfill-' + line.key" x1="0" x2="0" [attr.y1]="line.peak" [attr.y2]="plotSize().h" gradientUnits="userSpaceOnUse"><stop offset="0" class="ad-fill-top" [class.ad-fill-multi]="t.multi" [style.stop-color]="line.color" /><stop offset="0.55" class="ad-fill-mid" [class.ad-fill-multi]="t.multi" [style.stop-color]="line.color" /><stop offset="1" [style.stop-color]="line.color" stop-opacity="0" /></linearGradient> }</defs>
                <g clip-path="url(#adplot-clip)">
                  @for (line of trendLines(); track line.key) { <path class="ad-area" [attr.d]="line.area" [attr.fill]="'url(#adfill-' + line.key + ')'" /> }
                  @for (line of trendLines(); track line.key) { <path class="ad-line" pathLength="1" [style.stroke]="line.color" [style.color]="line.color" [attr.d]="line.d" /> }
                </g>
              </svg>
              @for (tick of t.ticks; track $index) { <span class="ad-axis ad-axis-y" [style.top.%]="tick.y">{{ tick.label }}</span> }
              @for (label of trendLabels(); track label.i) { <span class="ad-axis ad-axis-x" [style.left.%]="label.x">{{ label.text }}</span> }
              @if (brush(); as b) { <span class="ad-brush" [style.left.%]="b.left" [style.width.%]="b.width"></span> }
              <!-- Where two lines cross: a small ring; hover it for the two lines' values there. -->
              @for (c of crossMarks(); track c.id) { <span class="ad-cross-mark" [class.on]="crossHover() === c.id" [style.left.%]="c.x" [style.top.%]="c.y" (mouseenter)="crossHover.set(c.id)" (mouseleave)="crossHover.set('')"></span> }
              @if (crossTip(); as ct) {
                <div class="ad-tip ad-tip-cross" [class.ad-tip-flip]="ct.flip" [style.left.%]="ct.flip ? null : ct.x" [style.right.%]="ct.flip ? 100 - ct.x : null" aria-hidden="true">
                  <div class="ad-tip-date">{{ ct.date }}</div>
                  <div class="ad-tip-title">{{ ct.title }}</div>
                  @for (row of ct.rows; track row.key) { <div class="ad-tip-row"><i [style.background]="row.color"></i><span>{{ row.label }}</span><b>{{ row.value }}</b></div> }
                </div>
              }
              @if (hoverTip(); as tip) {
                <span class="ad-cross" [style.left.%]="tip.x"></span>
                @for (dot of tip.dots; track dot.key) { <span class="ad-dot" [style.left.%]="tip.x" [style.top.%]="dot.y" [style.--dot]="dot.color"></span> }
                <div class="ad-tip" [class.ad-tip-flip]="tip.flip" [style.left.%]="tip.flip ? null : tip.x" [style.right.%]="tip.flip ? 100 - tip.x : null" aria-hidden="true">
                  <div class="ad-tip-date">{{ tip.date }}</div>
                  @if (tip.single; as one) {
                    <div class="ad-tip-big">{{ one.value }}</div>
                    @if (one.change) { <div class="ad-tip-change" [class.ad-up]="one.tone === 'up'" [class.ad-down]="one.tone === 'down'">{{ one.change }}</div> }
                  } @else {
                    @for (row of tip.rows; track row.key) { <div class="ad-tip-row"><i [style.background]="row.color"></i><span>{{ row.label }}</span><b>{{ row.value }}</b></div> }
                  }
                </div>
              }
            </div>
            @if (t.multi) { <p class="muted ad-trend-note">Each line scaled to its own peak · hover for real values</p> }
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

    <section class="legend" [hidden]="modern()"><span class="legend-item"><span class="dot dot-top"></span> Top 25%</span><span class="legend-item"><span class="dot dot-low"></span> Bottom 25%</span><span class="legend-item muted">Click a campaign for its keyword/category breakdown and daily trend.</span></section>
    @if (selection().count) {
      <section class="selection-bar" aria-live="polite">
        <strong>{{ selection().count }} of {{ scopeTotal() }} ads selected</strong>
        <label class="ad-apply" title="Keep these ads selected after the Select Ads column is hidden"><input type="checkbox" [checked]="applySelection()" (change)="setApply($any($event.target).checked)"> Apply</label>
        <button type="button" class="secondary-btn" (click)="clearSelection()">Clear selection</button>
      </section>
    }
    <section class="table-wrap">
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
            @for (col of numCols(); track col.key) { <td class="num" [style.max-width.px]="w(col.key)" [class.ad-clip]="w(col.key) !== null">{{ col.cell(row) }}</td> }
            <td (click)="$event.stopPropagation()">@if (isAdmin()) { <button class="delete-btn" [class.confirming]="pendingDelete() === rowKey(row)" (click)="deleteCampaign(row)">{{ pendingDelete() === rowKey(row) ? 'Confirm?' : '🗑️' }}</button> }</td>
          </tr>
          @if (expandedKey() === rowKey(row)) {
            <tr class="detail-row"><td colspan="24">
              @if (detailLoading()) { <span class="muted">Loading…</span> } @else {
                <div class="detail-grid">
                  <div>
                    <h3 class="section-title">Daily spend vs sales</h3>
                    <svg class="sparkline" viewBox="0 0 300 70" preserveAspectRatio="none" role="img" aria-label="Daily spend and sales">
                      <path class="spark-sales" [attr.d]="sparkPath(detailDaily(), 'sales')" /><path class="spark-spend" [attr.d]="sparkPath(detailDaily(), 'adSpend')" />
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
      <h2 id="adWasteTitle" class="section-title">Wasted ad spend <span class="muted">{{ periodLabel() }} ads @if (stockDate()) { · stock from {{ stockDate() }} } @if (selection().count) { · {{ selection().count }} selected }</span></h2>
      @if (wasteTiles(); as t) {
        <div class="cards ad-waste-cards">
          <div class="card"><div class="card-label">Total wasted</div><div class="card-value" [class.ad-bad]="t.total > 0">{{ money(t.total) }}</div><div class="ad-waste-sub">{{ t.sharePct === null ? 'n/a' : t.sharePct + '%' }} of {{ money(t.spend) }} spent</div></div>
          <div class="card"><div class="card-label">On out-of-stock products</div><div class="card-value">{{ stockRows().length ? money(t.outSpend) : 'n/a' }}</div><div class="ad-waste-sub">@if (stockRows().length) { Out of stock in every feeder · {{ t.products }} {{ t.products === 1 ? 'product' : 'products' }} short @if (t.partlyOutSpend > 0) { · {{ money(t.partlyOutSpend) }} more on products out in some feeders } } @else { No stock report yet }</div></div>
          <div class="card"><div class="card-label">On non-performing keywords</div><div class="card-value">{{ money(t.keywordSpend) }}</div><div class="ad-waste-sub">{{ t.keywordCount }} {{ t.keywordCount === 1 ? 'keyword or category' : 'keywords or categories' }}</div></div>
          <div class="card"><div class="card-label">On non-performing campaigns</div><div class="card-value">{{ money(t.campaignSpend) }}</div><div class="ad-waste-sub">{{ t.campaignCount }} {{ t.campaignCount === 1 ? 'campaign' : 'campaigns' }}</div></div>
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
                          <td class="ad-waste-product" [attr.rowspan]="product.locations.length"><div>{{ product.productName }}</div><div class="muted ad-waste-meta">{{ product.outEverywhere ? 'Out of stock in every feeder' : product.locations.length + ' of ' + (product.locations.length + product.okCount) + ' feeders short' }}</div></td>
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
    // Colours come from style.css (--trend-*: one calm set for light, one for dark, checked for colour-blind contrast in this order).
    { key: 'adSpend', label: 'Spend', color: 'var(--trend-spend, #257de0)' }, { key: 'sales', label: 'Sales', color: 'var(--trend-sales, #00b894)' },
    { key: 'roas', label: 'ROAS', color: 'var(--trend-roas, #f47230)' }, { key: 'impressions', label: 'Impressions', color: 'var(--trend-impressions, #6a4ce2)' },
    { key: 'atc', label: 'ATC', color: 'var(--trend-atc, #f2a600)' }, { key: 'qtySold', label: 'Qty Sold', color: 'var(--trend-qty, #ee7fac)' },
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
  readonly modern = computed(() => this.ui.look() === 'modern');
  periodLabelOf(key: string) { return this.periods().find((p) => p.periodKey === key)?.periodLabel ?? key; }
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
  readonly periodLabel = computed(() => this.periods().find((p) => p.periodKey === this.selectedPeriod())?.periodLabel ?? '');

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
    const x = (i: number) => Math.round((dates.length === 1 ? 50 : (i / (dates.length - 1)) * 100) * 100) / 100;
    const fmt = (key: TrendKey, value: number) => (key === 'adSpend' || key === 'sales' ? money(value, 0) : key === 'roas' ? this.roas(Math.round(value * 100) / 100) : number(value));
    const trim = (n: number) => String(Math.round(n * 100) / 100);
    const shortOf = (key: TrendKey, value: number) => {
      const text = value >= 100000 ? `${trim(value / 100000)}L` : value >= 1000 ? `${trim(value / 1000)}K` : trim(value);
      return key === 'adSpend' || key === 'sales' ? `₹${text}` : key === 'roas' ? `${text}x` : text;
    };
    // One metric: its own real scale. Several: each line is scaled to its own peak, so the left scale reads in % of peak.
    const series = on.map((m) => {
      const values = dates.map((d) => valueOf(m.key, d));
      const top = this.niceCeiling(Math.max(...values));
      return { ...m, values, top, y: (value: number) => Math.round((100 - (value / top) * 100) * 100) / 100 };
    });
    const first = series[0];
    return {
      label: series.map((s) => s.label).join(', '),
      multi,
      series: series.map((s) => ({ key: s.key, label: s.label, color: s.color, values: s.values, ys: s.values.map((v) => s.y(v)), text: s.values.map((v) => fmt(s.key, v)), format: (v: number) => fmt(s.key, v) })),
      dates,
      ticks: [0, 1, 2, 3, 4].map((i) => ({ y: first.y((first.top * i) / 4), label: multi ? `${i * 25}%` : shortOf(first.key, (first.top * i) / 4) })),
      xs: dates.map((_, i) => x(i)),
    };
  });
  /** The chart's plot box on screen, in CSS pixels. Starts at a sensible size and is corrected as soon as the box is measured. */
  private readonly plot = viewChild<ElementRef<HTMLElement>>('plot');
  readonly plotSize = signal({ w: 800, h: 160 }, { equal: (a, b) => a.w === b.w && a.h === b.h });
  /** Each drawn metric as a smooth path in those pixels, the same path closed down to the baseline for its fade, and the
   *  line's highest point (where its fade starts). */
  readonly trendLines = computed(() => {
    const t = this.trend();
    if (!t) return [];
    const { w, h } = this.plotSize();
    const { lo, hi } = this.trendView();
    // x in pixels for the days in view; days outside run off the edges and are clipped, so the curve between two days
    // keeps exactly its shape however far you zoom in.
    const px = (i: number) => (t.dates.length === 1 ? 50 : this.xPct(i, lo, hi)) * w / 100;
    return t.series.map((s) => {
      const pts = s.ys.map((y, i): [number, number] => [px(i), (y * h) / 100]);
      const d = pts.length === 1 ? `M${pts[0][0] - 3},${pts[0][1]} H${pts[0][0] + 3}` : smoothPath(pts);
      const area = pts.length === 1 ? '' : `${d} L${r1(pts[pts.length - 1][0])},${h} L${r1(pts[0][0])},${h} Z`;
      return { key: s.key, color: s.color, d, area, peak: r1(Math.min(...pts.map((p) => p[1]))) };
    });
  });
  /** The day under the pointer (or picked with the arrow keys), -1 for none. */
  readonly trendHover = signal(-1);
  /** Crossing points between drawn lines (only when several are on), worked out on the same smooth curves that are drawn. */
  private readonly crossings = computed(() => {
    const t = this.trend();
    if (!t || !t.multi || t.dates.length < 2) return [];
    const out: { id: string; a: number; b: number; i: number; u: number; y: number }[] = [];
    const curves = t.series.map((s) => ({ ys: s.ys, tan: hermiteTangents(s.ys) }));
    for (let a = 0; a < curves.length; a++) {
      for (let b = a + 1; b < curves.length; b++) {
        const A = curves[a];
        const B = curves[b];
        const f = (i: number, u: number) => hermiteAt(A.ys, A.tan, i, u) - hermiteAt(B.ys, B.tan, i, u);
        for (let i = 0; i < t.dates.length - 1; i++) {
          const steps = 12;
          let u0 = 0;
          let f0 = f(i, 0);
          for (let k = 1; k <= steps; k++) {
            const u1 = k / steps;
            const f1 = f(i, u1);
            const touch = f0 === 0 && (i > 0 || k === 1) && k === 1;
            if (touch || f0 * f1 < 0) {
              let lo = u0;
              let hi = u1;
              if (!touch) for (let n = 0; n < 14; n++) { const mid = (lo + hi) / 2; if (f(i, lo) * f(i, mid) <= 0) hi = mid; else lo = mid; }
              const u = touch ? 0 : (lo + hi) / 2;
              out.push({ id: `${a}-${b}-${i}-${k}`, a, b, i, u, y: hermiteAt(A.ys, A.tan, i, u) });
            }
            u0 = u1;
            f0 = f1;
          }
        }
      }
    }
    return out;
  });
  /** The crossing rings for the days in view, in % of the plot box. */
  readonly crossMarks = computed(() => {
    if (this.brush()) return [];
    const { lo, hi } = this.trendView();
    return this.crossings()
      .filter((c) => c.i + c.u >= lo - 1e-6 && c.i + c.u <= hi + 1e-6)
      .map((c) => ({ id: c.id, x: this.xPct(c.i + c.u, lo, hi), y: c.y }));
  });
  /** The crossing under the pointer ('' for none). */
  readonly crossHover = signal('');
  /** The card for a crossing: which two lines, between which days, and each line's value there (read off the curve, so "≈"). */
  readonly crossTip = computed(() => {
    const t = this.trend();
    const id = this.crossHover();
    const c = id ? this.crossings().find((k) => k.id === id) : undefined;
    if (!t || !c) return null;
    const { lo, hi } = this.trendView();
    const x = this.xPct(c.i + c.u, lo, hi);
    const pick = [t.series[c.a], t.series[c.b]];
    const near = c.u < 0.15 ? c.i : c.u > 0.85 ? c.i + 1 : -1;
    const date = near >= 0 ? `On ${this.dayLabel(t.dates[near])}` : `Between ${this.dayLabel(t.dates[c.i])} and ${this.dayLabel(t.dates[c.i + 1])}`;
    return {
      x, flip: x > 62, date,
      title: `${pick[0].label} × ${pick[1].label} cross`,
      rows: pick.map((s) => {
        const v = s.values[c.i] + (s.values[c.i + 1] - s.values[c.i]) * c.u;
        return { key: s.key, label: s.label, color: s.color, value: (near >= 0 ? '' : '≈ ') + s.format(near >= 0 ? s.values[near] : v) };
      }),
    };
  });
  /** The hover card: the day, each line's real value, and for a single line its change vs the day before. */
  readonly hoverTip = computed(() => {
    const t = this.trend();
    const i = this.trendHover();
    if (!t || i < 0 || i >= t.dates.length || this.brush() || this.crossHover()) return null;
    const { lo, hi } = this.trendView();
    if (i < Math.ceil(lo - 1e-6) || i > Math.floor(hi + 1e-6)) return null;
    const x = t.dates.length === 1 ? 50 : this.xPct(i, lo, hi);
    const date = this.dayLabel(t.dates[i]);
    const rows = t.series.map((s) => ({ key: s.key, label: s.label, color: s.color, value: s.text[i] }));
    let single: { value: string; change: string; tone: 'up' | 'down' | '' } | null = null;
    if (!t.multi) {
      const s = t.series[0];
      const now = s.values[i];
      const before = i > 0 ? s.values[i - 1] : null;
      let change = '';
      let tone: 'up' | 'down' | '' = '';
      if (before !== null && before > 0) {
        const pct = ((now - before) / before) * 100;
        change = `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct).toFixed(1)}% vs ${this.dayLabel(t.dates[i - 1])}`;
        // More spend is neither good nor bad by itself, so it stays neutral; for the rest up is good.
        if (s.key !== 'adSpend') tone = pct >= 0 ? 'up' : 'down';
      } else if (i === 0) change = 'First day shown';
      single = { value: s.text[i], change, tone };
    }
    return {
      x, date, rows, single, flip: x > 62,
      dots: t.series.map((s) => ({ key: s.key, color: s.color, y: s.ys[i] })),
      aria: `${date}: ${rows.map((r) => `${r.label} ${r.value}`).join(', ')}`,
    };
  });
  /** Pointer over the chart: pick the nearest day in view (and stretch the zoom selection while dragging). */
  trendPointer(event: MouseEvent) {
    const day = this.dayAt(event.clientX);
    if (day === null) return;
    this.cancelZoomIdle();
    this.trendHover.set(day);
  }

  // ---- Zoom: drag across days to look closer; Escape, a drag across everything, or 2.8s away from the chart resets ----
  /** Days in view as a (possibly fractional, while animating) index range; null = the whole period. */
  /** Changes only when the days themselves change (not when a metric is ticked), so ticking a metric keeps the zoom. */
  private readonly trendDatesKey = computed(() => this.trend()?.dates.join(',') ?? '');
  private readonly zoomRange = signal<{ lo: number; hi: number } | null>(null);
  readonly trendView = computed(() => {
    const last = Math.max(1, (this.trend()?.dates.length ?? 1) - 1);
    const z = this.zoomRange();
    return z && z.lo >= 0 && z.hi <= last && z.hi > z.lo ? z : { lo: 0, hi: last };
  });
  readonly trendZoomed = computed(() => {
    const t = this.trend();
    const v = this.trendView();
    return !!t && t.dates.length > 2 && (v.lo > 0.01 || v.hi < t.dates.length - 1 - 0.01);
  });
  readonly zoomLabel = computed(() => {
    const t = this.trend();
    if (!t) return '';
    const v = this.trendView();
    const a = Math.round(v.lo);
    const b = Math.round(v.hi);
    return `${this.dayLabel(t.dates[a])} to ${this.dayLabel(t.dates[b])} · ${b - a + 1} days`;
  });
  /** Day labels under the chart for the days in view, about eight of them. */
  readonly trendLabels = computed(() => {
    const t = this.trend();
    if (!t) return [];
    if (t.dates.length === 1) return [{ i: 0, x: 50, text: this.dayLabel(t.dates[0]) }];
    const { lo, hi } = this.trendView();
    const first = Math.ceil(lo - 1e-6);
    const last = Math.floor(hi + 1e-6);
    const step = Math.max(1, Math.ceil((last - first + 1) / 8));
    const out: { i: number; x: number; text: string }[] = [];
    for (let i = first; i <= last; i += step) out.push({ i, x: this.xPct(i, lo, hi), text: this.dayLabel(t.dates[i]) });
    return out;
  });
  /** The drag selection, in % of the plot width; null when not dragging. */
  readonly brush = signal<{ left: number; width: number } | null>(null);
  private brushFrom = -1;
  private brushTo = -1;
  private zoomIdle?: ReturnType<typeof setTimeout>;
  private zoomAnim = 0;
  private readonly brushMove = (event: MouseEvent) => {
    const day = this.dayAt(event.clientX, true);
    if (day === null) return;
    this.brushTo = day;
    this.paintBrush();
  };
  private readonly brushEnd = () => {
    document.removeEventListener('mousemove', this.brushMove);
    document.removeEventListener('mouseup', this.brushEnd);
    const from = Math.min(this.brushFrom, this.brushTo);
    const to = Math.max(this.brushFrom, this.brushTo);
    this.brush.set(null);
    this.brushFrom = this.brushTo = -1;
    if (from < 0 || to - from < 1) return; // a click, not a drag
    const { lo, hi } = this.trendView();
    // dragging across every day in view = "show me everything again"
    if (from <= Math.ceil(lo - 1e-6) && to >= Math.floor(hi + 1e-6)) { this.resetZoom(); return; }
    this.animateZoom(from, to);
  };
  private xPct(i: number, lo: number, hi: number) { return ((i - lo) / (hi - lo)) * 100; }
  /** The day nearest a screen x, among the days in view; with clamp, a point left or right of the chart picks the edge day. */
  private dayAt(clientX: number, clamp = false): number | null {
    const t = this.trend();
    const box = this.plot()?.nativeElement;
    if (!t || !box || !t.dates.length) return null;
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0) return null;
    let f = (clientX - rect.left) / rect.width;
    if (clamp) f = Math.min(1, Math.max(0, f));
    const { lo, hi } = this.trendView();
    const first = Math.ceil(lo - 1e-6);
    const last = Math.floor(hi + 1e-6);
    return Math.min(last, Math.max(first, Math.round(lo + f * (hi - lo))));
  }
  private paintBrush() {
    const { lo, hi } = this.trendView();
    const a = this.xPct(Math.min(this.brushFrom, this.brushTo), lo, hi);
    const b = this.xPct(Math.max(this.brushFrom, this.brushTo), lo, hi);
    this.brush.set({ left: a, width: Math.max(0.4, b - a) });
  }
  brushStart(event: MouseEvent) {
    if (event.button !== 0 || (this.trend()?.dates.length ?? 0) < 3) return;
    const day = this.dayAt(event.clientX);
    if (day === null) return;
    event.preventDefault(); // no text selection while dragging
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    this.brushFrom = this.brushTo = day;
    this.paintBrush();
    document.addEventListener('mousemove', this.brushMove);
    document.addEventListener('mouseup', this.brushEnd);
  }
  /** Glide from the current view to [lo, hi] in about 0.35s (instantly when the device asks for less motion). */
  private animateZoom(lo: number, hi: number, done?: () => void) {
    cancelAnimationFrame(this.zoomAnim);
    const from = this.trendView();
    const still = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || typeof requestAnimationFrame === 'undefined') { this.zoomRange.set({ lo, hi }); done?.(); return; }
    const start = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / 350);
      const e = 1 - Math.pow(1 - k, 3);
      this.zoomRange.set({ lo: from.lo + (lo - from.lo) * e, hi: from.hi + (hi - from.hi) * e });
      if (k < 1) this.zoomAnim = requestAnimationFrame(step);
      else done?.();
    };
    this.zoomAnim = requestAnimationFrame(step);
  }
  resetZoom() {
    this.cancelZoomIdle();
    if (!this.trendZoomed()) { this.zoomRange.set(null); return; }
    const last = (this.trend()?.dates.length ?? 1) - 1;
    this.animateZoom(0, last, () => this.zoomRange.set(null));
  }
  cancelZoomIdle() { clearTimeout(this.zoomIdle); }
  /** Pointer left the chart: hide the card, and if zoomed go back to all days after 2.8s unless it comes back. */
  trendLeave() {
    this.trendHover.set(-1);
    this.cancelZoomIdle();
    if (this.trendZoomed() && !this.brush()) this.zoomIdle = setTimeout(() => this.resetZoom(), 2800);
  }
  /** A click anywhere outside the chart zooms back out to every day. */
  @HostListener('document:mousedown', ['$event'])
  clickAway(event: MouseEvent) {
    if (!this.trendZoomed()) return;
    const box = this.plot()?.nativeElement;
    if (box && event.target instanceof Node && box.contains(event.target)) return;
    this.resetZoom();
  }
  @HostListener('document:keydown.escape')
  escapeZoom() { if (this.trendZoomed() || this.brush()) { this.brushFrom = -1; this.brushEnd(); this.resetZoom(); } }
  /** Arrow keys walk the days when the chart has focus; Escape hides the card. */
  trendKey(event: KeyboardEvent) {
    const t = this.trend();
    if (!t) return;
    const { lo, hi } = this.trendView();
    const first = Math.ceil(lo - 1e-6);
    const last = Math.min(t.dates.length - 1, Math.floor(hi + 1e-6));
    const cur = this.trendHover();
    let next = cur;
    if (event.key === 'ArrowRight') next = cur < first || cur > last ? last : Math.min(last, cur + 1);
    else if (event.key === 'ArrowLeft') next = cur < first || cur > last ? last : Math.max(first, cur - 1);
    else if (event.key === 'Home') next = first;
    else if (event.key === 'End') next = last;
    else if (event.key === 'Escape') next = this.trendZoomed() ? cur : -1; // when zoomed, Escape zooms out (escapeZoom)
    else return;
    event.preventDefault();
    this.trendHover.set(next);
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
    effect(() => {
      this.ui.focusedBrand();
      if (this.initialized) void this.load(this.selectedPeriod() || undefined);
    });
    // A new period, brand or campaign scope starts with every day in view.
    effect(() => {
      this.trendDatesKey();
      untracked(() => { cancelAnimationFrame(this.zoomAnim); this.zoomRange.set(null); this.trendHover.set(-1); });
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

  async ngOnInit() { this.initialized = true; await this.load(); }
  ngOnDestroy() {
    this.stopResize();
    this.cancelZoomIdle();
    cancelAnimationFrame(this.zoomAnim);
    document.removeEventListener('mousemove', this.brushMove);
    document.removeEventListener('mouseup', this.brushEnd);
  }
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

  /** Smooth SVG path for one metric; spend and sales share one scale so they compare. */
  sparkPath(daily: CampaignDailyRow[], key: 'sales' | 'adSpend') {
    if (daily.length < 2) return '';
    const max = Math.max(1, ...daily.map((d) => Math.max(d.sales, d.adSpend)));
    return smoothPath(daily.map((d, i): [number, number] => [(i / (daily.length - 1)) * 300, 66 - (d[key] / max) * 62]));
  }

  async changePeriod(periodKey: string) { this.collapse(); await this.load(periodKey, false); }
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
      const result = await this.api.deleteCampaign(this.selectedPeriod(), row.sheetType, row.campaignId);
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
      await this.api.restoreCampaign(record.undoToken);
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
