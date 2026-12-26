import { Component, HostListener, OnInit, computed, effect, inject, signal } from '@angular/core';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { compareValues, dayRange, money, monthOption, number, periodText } from '../core/formatters';
import { BrandUpload, CityRow, ProductCitySalesRow, ProductSalesRow, SalesBrandRow, SalesMonth, SalesSummary, SalesView } from '../core/models';
import { usePageNote } from '../core/page-note';
import { UiStateService } from '../core/ui-state.service';
import { BrandFilterComponent, mergeKnownBrands } from '../shared/brand-filter.component';
import { BrandNoDataComponent } from '../shared/brand-no-data.component';
import { ClearDataDialogComponent } from '../shared/clear-data-dialog.component';
import { FEEDER_CITY_MAP, feederCities } from '../core/feeder-map';
import { ProductMonthsComponent } from './product-months.component';
import { MonthlyPageComponent } from './monthly-page.component';
import { productIcon } from '../shared/product-icon';
import { SleekDailyComponent } from '../shared/sleek-daily.component';
import { MvRollComponent } from '../shared/mv-roll.component';
import { MvBusyDirective } from '../shared/mv-busy.directive';
import { DUPLICATE_UPLOAD, UploadBoxComponent, UploadRun } from '../shared/upload-box.component';

type ProductSortKey = 'productName' | 'revenue' | 'units' | 'orderCount' | 'avgOrderValue' | 'topCity';
type ProductCitySortKey = 'city' | 'revenue' | 'sharePct' | 'units' | 'orderCount' | 'avgOrderValue';
type ProductCityRow = CityRow & { sharePct: number };
const TOP_CITY_LIMIT = 7; // how many cities the Top City hover list shows

@Component({
  selector: 'app-sales-page',
  imports: [BrandFilterComponent, BrandNoDataComponent, ClearDataDialogComponent, ProductMonthsComponent, UploadBoxComponent, MonthlyPageComponent, MvRollComponent, MvBusyDirective, SleekDailyComponent],
  template: `
    @if (ui.modern()) {
    <section class="mv-titlebar mv-chrome">
      <div class="mv-title"><h1>{{ view() === 'months' ? 'Sales by month' : view() === 'product' ? 'Sales by product' : 'Sales by city' }}</h1><p>{{ lastUpdated() }}</p></div>
      <div class="mv-strip" role="tablist" aria-label="View">
        <button type="button" role="tab" [class.on]="view() === 'city'" [attr.aria-selected]="view() === 'city'" (click)="setView('city')">City wise</button>
        <button type="button" role="tab" [class.on]="view() === 'product'" [attr.aria-selected]="view() === 'product'" (click)="setView('product')">Product wise</button>
        <button type="button" role="tab" [class.on]="view() === 'months'" [attr.aria-selected]="view() === 'months'" (click)="setView('months')">Month by month</button>
      </div>
      @if (view() !== 'months' && (monthOptions().length || !noBrandData())) {
        <label class="mv-pill mv-month" [title]="bannerTooltip() || 'Report month shown'"><span class="mv-pill-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h16"/></svg></span><mv-roll [v]="monthPillLabel()" /><svg class="mv-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6l6 -6"/></svg>
          <select class="mv-overlay" aria-label="Report month shown" [value]="selectedMonth()" (change)="selectMonth($event)">
            <option value="" [selected]="selectedMonth() === ''">{{ latestOptionLabel() }}</option>
            @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ m.label }}{{ m.partial ? ' (partial)' : '' }}</option> }
          </select>
        </label>
      }
      @if (view() === 'city' && !noBrandData()) {
        <label class="mv-pill mv-month" title="Feeder city"><span class="mv-pill-ic" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6 -5.5 -6 -11a6 6 0 0 1 12 0c0 5.5 -6 11 -6 11z"/><circle cx="12" cy="10" r="2.2"/></svg></span><span>{{ ui.focusedFeeder() || 'All feeders' }}</span><svg class="mv-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6l6 -6"/></svg>
          <select class="mv-overlay" aria-label="Feeder city" [value]="ui.focusedFeeder()" (change)="selectFeeder($event)">
            <option value="">All feeder cities</option>
            @for (feeder of feederNames; track feeder) { <option [value]="feeder" [selected]="feeder === ui.focusedFeeder()">{{ feeder }}</option> }
          </select>
        </label>
      }
      @if (canUpload()) { <app-upload-box label="Upload Sales Report" accept=".xlsx" [run]="uploadRun" /> }
      @if (!ui.presenting()) { <button type="button" class="mv-act mv-green" mvBusy title="Get sheet" aria-label="Get sheet" (click)="getSheet()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg></button> }
      @if (isAdmin()) { <button type="button" class="mv-act mv-red" title="Clear data" aria-label="Clear data" (click)="clearOpen.set(true)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12"/><path d="M9 7v-3h6v3"/></svg></button> }
    </section>
    } @else {
    <header class="topbar">
      <div class="topbar-left"><div><h1>{{ view() === 'months' ? 'Sales by month' : view() === 'product' ? 'Sales by product' : 'Sales by city' }}</h1><span class="muted">{{ lastUpdated() }}</span></div>@if (ui.sleek() && view() !== 'months' && bannerTitle()) { <span class="sk-period" [title]="bannerTooltip()"><b>{{ bannerTitle() }}</b> {{ sleekDetail() }}</span> }</div>
      <div class="topbar-right">
        @if (canUpload()) { <app-upload-box label="Upload Sales Report" accept=".xlsx" [run]="uploadRun" /> }
        @if (!ui.presenting()) { <button class="secondary-btn sk-sheet" (click)="getSheet()">Get Sheet</button> }
        @if (isAdmin()) { <button class="secondary-btn danger-btn" (click)="clearOpen.set(true)">{{ ui.sleek() ? '' : '🗑️ ' }}Clear Data</button> }
      </div>
    </header>
    }
    <div class="upload-status" [class.success]="statusType() === 'success'" [class.error]="statusType() === 'error'">{{ status() }}</div>
    @if (noBrandData()) {
      @if (monthOptions().length && !ui.modern()) {
        <section class="controls month-controls">
          <label class="filter-label" for="salesMonthEmpty">Report month</label>
          <select id="salesMonthEmpty" class="styled-select" aria-label="Report month shown" [value]="selectedMonth()" (change)="selectMonth($event)">
            <option value="" [selected]="selectedMonth() === ''">{{ latestOptionLabel() }}</option>
            @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ monthName(m) }}</option> }
          </select>
        </section>
      }
      <app-brand-no-data tab="sales" [brand]="ui.focusedBrand()" [canUpload]="canUpload()" />
    } @else {
    @if (brandChips().length && !ui.focusedBrand()) {
      <section class="brand-bar"><app-brand-filter [brands]="brandChips()" [selected]="ui.focusedBrand()" (select)="ui.setBrand($event)" /></section>
    }
    @if (!ui.modern()) {
    <section class="controls">
      <div class="sheet-tabs" role="tablist">
        <button type="button" role="tab" class="sheet-tab" [class.active]="view() === 'city'" (click)="setView('city')">City wise</button>
        <button type="button" role="tab" class="sheet-tab" [class.active]="view() === 'product'" (click)="setView('product')">Product wise</button>
        <button type="button" role="tab" class="sheet-tab" [class.active]="view() === 'months'" (click)="setView('months')">Month by month</button>
      </div>
    </section>
    @if (view() !== 'months') {
    <section class="controls month-controls">
      <label class="filter-label" for="salesMonth">Report month</label>
      <select id="salesMonth" class="styled-select" aria-label="Report month shown" [value]="selectedMonth()" (change)="selectMonth($event)">
        <option value="" [selected]="selectedMonth() === ''">{{ latestOptionLabel() }}</option>
        @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ monthName(m) }}</option> }
      </select>
      @if (bannerTitle()) { <span class="month-banner" [title]="bannerTooltip()"><strong>{{ bannerTitle() }}</strong>@if (bannerDetail()) { <span class="muted"> · {{ bannerDetail() }}</span> }</span> }
    </section>
    }
    }
    @if (view() === 'city') {
    @if (!ui.modern()) {
    <section class="controls">
      <label class="filter-label" for="feederSelect">Feeder city</label>
      <select id="feederSelect" class="styled-select" [value]="ui.focusedFeeder()" (change)="selectFeeder($event)">
        <option value="">All feeder cities</option>
        @for (feeder of feederNames; track feeder) { <option [value]="feeder" [selected]="feeder === ui.focusedFeeder()">{{ feeder }}</option> }
      </select>
    </section>
    }
    @if (ui.focusedFeeder()) {
      <section class="controls feeder-product-filter">
        <label for="feederProductFilter">Product breakdown</label>
        <select id="feederProductFilter" [value]="selectedFeederProduct()" (change)="selectFeederProduct($event)">
          <option value="">All Products</option>
          @for (product of feederProductNames(); track product) { <option [value]="product">{{ product }}</option> }
        </select>
        <span class="muted">{{ ui.focusedFeeder() }} feeder · {{ feederCities(ui.focusedFeeder()).length }} mapped cities</span>
        @if (!feederOrderMetricsReady()) { <span class="muted">Re-upload the sales report to populate product-level orders and AOV.</span> }
        @else { <span class="muted">* Orders and AOV are counted per product per city.</span> }
      </section>
    <section class="table-wrap">
      <h3>City totals</h3>
      <p class="muted">All products, per mapped city. A city that belongs to several feeders (e.g. Delhi) shows its full city total here, not a share for this feeder.</p>
      <table id="feederCityTotals"><thead><tr><th>City</th><th>Revenue</th><th>Units Sold</th><th>Orders</th><th>Avg Order Value</th></tr></thead><tbody>
        @for (row of feederCityTotals(); track row.city) { <tr><td>{{ row.city }}</td><td>{{ money(row.revenue) }}</td><td>{{ row.units }}</td><td>{{ row.orderCount ?? 'N/A' }}</td><td>@if (row.avgOrderValue === undefined) { <span class="na">N/A</span> } @else { {{ money(row.avgOrderValue) }} }</td></tr> }
      </tbody></table>
      @if (!feederCityTotals().length) { <p class="muted">No sales for this feeder's cities.</p> }
    </section>
    }
    @if (ui.modern()) {
    <!-- Modern: 4 pastel tiles + the top cities racing -->
    <section class="mv-sales-top">
      <div class="mv-kpis">
        <div class="mv-kpi mv-sk mv-lav mv-rise" style="--d:.05s"><span class="mv-tile-lbl"><i aria-hidden="true">₹</i>{{ ui.focusedFeeder() ? 'Feeder revenue' : 'Revenue' }}</span><span class="mv-kpi-row"><b><mv-roll [v]="money(ui.focusedFeeder() ? feederSummary().revenue : summary().totalRevenue)" /></b><em>{{ filteredRows().length }} {{ filteredRows().length === 1 ? 'city' : 'cities' }}</em></span></div>
        <div class="mv-kpi mv-sk mv-pink mv-rise" style="--d:.11s"><span class="mv-tile-lbl"><i aria-hidden="true">#</i>Units sold</span><span class="mv-kpi-row"><b><mv-roll [v]="(ui.focusedFeeder() ? feederSummary().units : summary().totalUnits).toLocaleString('en-IN')" /></b></span></div>
        <div class="mv-kpi mv-sk mv-blue mv-rise" style="--d:.17s"><span class="mv-tile-lbl"><i aria-hidden="true">O</i>{{ ui.focusedFeeder() ? 'Product orders*' : 'Orders' }}</span><span class="mv-kpi-row"><b><mv-roll [v]="ui.focusedFeeder() ? (feederOrderMetricsReady() ? feederSummary().orders : 'N/A') : ordersLabel()" /></b>@if (!ui.focusedFeeder() && summary().totalOrders) {<em>AOV {{ money(summary().totalRevenue / summary().totalOrders, 0) }}</em>}</span></div>
        <div class="mv-kpi mv-sk mv-mint mv-rise" style="--d:.23s"><span class="mv-tile-lbl"><i aria-hidden="true">★</i>{{ ui.focusedFeeder() ? 'Cities in feeder' : 'Top city' }}</span><span class="mv-kpi-row"><b><mv-roll [v]="ui.focusedFeeder() ? feederSummary().cities : (summary().topCity || '-')" /></b>@if (!ui.focusedFeeder() && topCities()[0]; as top) {<em>{{ top.sharePct }}%</em>}</span></div>
      </div>
      <div class="mv-card mv-dark mv-race">
        <div class="mv-head"><h2>Top cities</h2><span class="mv-muted">share of revenue</span></div>
        <div class="mv-race-rows" role="img" [attr.aria-label]="raceLabel()">
          @for (c of topCities().slice(0, 5); track c.city; let i = $index) {
            <div class="mv-race-row" aria-hidden="true">
              <span class="mv-race-n">{{ c.city }}</span>
              <span class="mv-race-track"><i [style.width.%]="raceWidth(c.sharePct)" [style.background]="raceColors[i]" [style.--d]="(0.15 + i * 0.08) + 's'"></i></span>
              <b><mv-roll [v]="c.sharePct + '%'" /></b>
            </div>
          } @empty { <p class="mv-muted mv-center">No city sales yet.</p> }
        </div>
      </div>
    </section>
    } @else {
    <section class="cards">
      <div class="card sk-rupee"><div class="card-label">{{ ui.focusedFeeder() ? 'Feeder Revenue' : 'Total Revenue' }}</div><div class="card-value">{{ money(ui.focusedFeeder() ? feederSummary().revenue : summary().totalRevenue) }}</div>@if (ui.sleek()) { <span class="sk-sub">{{ ui.focusedFeeder() ? ui.focusedFeeder() + ' feeder' : periodNote() }}</span> }</div>
      <div class="card sk-units"><div class="card-label">Total Units Sold</div><div class="card-value">{{ full(ui.focusedFeeder() ? feederSummary().units : summary().totalUnits) }}</div>@if (ui.sleek()) { <span class="sk-sub">Across {{ filteredRows().length }} {{ filteredRows().length === 1 ? 'city' : 'cities' }}</span> }</div>
      <div class="card sk-orders"><div class="card-label">{{ ui.focusedFeeder() ? 'Product Orders*' : 'Total Unique Orders' }}</div><div class="card-value">{{ full(ui.focusedFeeder() ? (feederOrderMetricsReady() ? feederSummary().orders : 'N/A') : ordersLabel()) }}</div>@if (ui.sleek() && !ui.focusedFeeder() && summary().totalOrders > 0) { <span class="sk-sub">{{ money(summary().totalRevenue / summary().totalOrders) }} per order</span> }</div>
      <div class="card card-hover-list sk-city" [attr.tabindex]="topCities().length ? 0 : null">
        <div class="card-label">{{ ui.focusedFeeder() ? 'Cities in Feeder' : 'Top City' }} @if (topCities().length) { <span class="card-info" aria-hidden="true">ⓘ</span> }</div><div class="card-value">{{ ui.focusedFeeder() ? feederSummary().cities : (summary().topCity || '-') }}</div>
        @if (ui.sleek() && !ui.focusedFeeder() && topCities().length) { <span class="sk-sub">{{ money(topCities()[0].revenue, 0) }}, {{ topCities()[0].sharePct }}% of revenue</span> }
        @if (topCities().length) {
          <div class="card-popover" role="tooltip">
            <div class="card-popover-body">
              <div class="card-popover-title">Top {{ topCities().length }} {{ topCities().length === 1 ? 'city' : 'cities' }} by revenue{{ ui.focusedFeeder() ? ' in the ' + ui.focusedFeeder() + ' feeder' : '' }}, with each city's share of the revenue shown</div>
              @for (city of topCities(); track city.city; let i = $index) {
                <div class="card-popover-row">
                  <span class="card-popover-name">{{ i + 1 }}. {{ city.city }}</span>
                  <span class="card-popover-meta">{{ money(city.revenue) }} · {{ city.sharePct }}%</span>
                </div>
              }
            </div>
          </div>
        }
      </div>
    </section>
    }
    @if (ui.sleek() && !ui.focusedFeeder() && dailyMonth(); as month) { <app-sleek-daily [brand]="ui.focusedBrand()" [month]="month" [monthName]="bannerTitle()" /> }
    <section class="legend">
      <span class="legend-item"><span class="dot dot-top"></span> Top 25%</span>
      <span class="legend-item"><span class="dot dot-low"></span> Bottom 25%</span>
    </section>
    @if (ui.focusedFeeder()) {
    <section class="table-wrap">
      <table id="feederProductTable"><thead><tr><th (click)="sortFeederBy('city')">City {{ feederSortIndicator('city') }}</th><th (click)="sortFeederBy('productName')">Product {{ feederSortIndicator('productName') }}</th><th (click)="sortFeederBy('revenue')">Revenue {{ feederSortIndicator('revenue') }}</th><th (click)="sortFeederBy('units')">Units Sold {{ feederSortIndicator('units') }}</th><th (click)="sortFeederBy('orderCount')">Orders {{ feederSortIndicator('orderCount') }}</th><th (click)="sortFeederBy('avgOrderValue')">Avg Order Value {{ feederSortIndicator('avgOrderValue') }}</th></tr></thead><tbody>
        @for (row of displayedFeederRows(); track row.city + '::' + row.productName) { <tr [class.row-top]="row.tier === 'top'" [class.row-low]="row.tier === 'low'"><td>{{ row.city }}</td><td>{{ ui.productName(row.productName) }}</td><td>{{ money(row.revenue) }}</td><td>{{ row.units }}</td><td>{{ row.orderCount ?? 'N/A' }}</td><td>@if (row.avgOrderValue === undefined) { <span class="na">N/A</span> } @else { {{ money(row.avgOrderValue) }} }</td></tr> }
      </tbody></table>
      @if (!displayedFeederRows().length) { <p class="muted">{{ emptyMessage() }}</p> }
    </section>
    } @else {
    <section class="table-wrap">
      @if (ui.sleek()) { <div class="sk-table-head"><h3>{{ ui.focusedFeeder() ? 'Cities in view' : 'All cities' }}</h3><span class="sk-table-note">{{ displayedRows().length }} {{ displayedRows().length === 1 ? 'city' : 'cities' }}</span><span class="legend-item"><span class="dot dot-top"></span> Top 25%</span><span class="legend-item"><span class="dot dot-low"></span> Bottom 25%</span></div> }
      <table id="cityTable"><thead><tr><th>Rank</th><th (click)="sortBy('city')">City {{ sortIndicator('city') }}</th><th (click)="sortBy('revenue')">Revenue {{ sortIndicator('revenue') }}</th><th (click)="sortBy('units')">Units Sold {{ sortIndicator('units') }}</th><th (click)="sortBy('orderCount')">Orders {{ sortIndicator('orderCount') }}</th><th (click)="sortBy('avgOrderValue')">Avg Order Value {{ sortIndicator('avgOrderValue') }}</th><th (click)="sortBy('topProduct')">Best-Selling Product {{ sortIndicator('topProduct') }}</th><th>Trend vs {{ selectedMonth() ? 'Previous Month' : 'Last Upload' }}</th><th></th></tr></thead><tbody>
        @for (row of displayedRows(); track row.city; let index = $index) {
          <tr [class.row-top]="row.tier === 'top'" [class.row-low]="row.tier === 'low'">
            <td>{{ index + 1 }}</td><td>{{ row.city }}</td><td>{{ money(row.revenue) }}@if (ui.sleek()) { <span class="sk-meter" aria-hidden="true"><i [style.width.%]="revenueShare(row.revenue)"></i></span> }</td><td>{{ row.units }}</td>
            <td>{{ row.orderCount ?? 'N/A' }}</td>
            <td>@if (row.avgOrderValue === undefined) { <span class="na">n/a</span> } @else { {{ money(row.avgOrderValue) }} }</td>
            <td [attr.title]="ui.sleek() ? row.topProduct : null">{{ ui.productName(row.topProduct || 'No data') }}</td>
            <td><span [class.na]="row.revenueChangePct === null || row.revenueChangePct === undefined" [class.trend-up]="(row.revenueChangePct ?? 0) > 0" [class.trend-down]="(row.revenueChangePct ?? 0) < 0">{{ trend(row) }}</span></td>
            <td>@if (isAdmin() && !isFocused() && !selectedMonth()) { <button class="delete-btn" [class.confirming]="pendingDelete() === row.city" (click)="deleteCity(row)">{{ pendingDelete() === row.city ? 'Confirm?' : '🗑️' }}</button> }</td>
          </tr>
        }
      </tbody></table>
      @if (!displayedRows().length) { <p class="muted">{{ emptyMessage() }}</p> }
    </section>
    @if (ui.sleek() && topCities().length) {
      <aside class="sk-aside" aria-label="Top cities">
        <h3>Top cities</h3>
        <p class="muted">Share of revenue in this report</p>
        @for (city of topCities(); track city.city; let i = $index) {
          <div class="sk-share"><span [title]="city.city">{{ city.city }}</span><small>{{ money(city.revenue, 0) }}</small><b>{{ city.sharePct }}%</b><span class="sk-meter" aria-hidden="true"><i [style.width.%]="revenueShare(city.revenue)" [style.background]="shareColors[i % shareColors.length]" [style.--d]="i"></i></span></div>
        }
      </aside>
    }
    }
    } @else if (view() === 'product') {
    <section class="controls">
      <label class="filter-label" for="productSearch">Product</label>
      <input id="productSearch" class="styled-select" type="search" aria-label="Search products" placeholder="Search a product, e.g. Stainless Spoon" [value]="productQuery()" (input)="onProductSearch($event)">
      <select id="productPick" class="styled-select" aria-label="Product" [value]="selectedProduct() ? selectedProductKey() : ''" (change)="onProductPick($event)">
        <option value="" [selected]="!selectedProduct()">All products</option>
        @for (p of dropdownProducts(); track productKey(p)) { <option [value]="productKey(p)" [selected]="productKey(p) === selectedProductKey()">{{ productOptionLabel(p) }}</option> }
      </select>
      <span class="muted">{{ listedProducts().length }} of {{ feederProductRows().length }} products{{ ui.focusedBrand() ? ' of ' + ui.focusedBrand() : '' }}</span>
    </section>
    @if (selectedProduct(); as product) {
      <section class="cards">
        <div class="card"><div class="card-label">Total Revenue</div><div class="card-value">{{ money(product.revenue) }}</div></div>
        <div class="card"><div class="card-label">Units Sold</div><div class="card-value">{{ full(product.units) }}</div></div>
        <div class="card"><div class="card-label">Orders</div><div class="card-value">{{ full(product.orderCount) }}</div></div>
        <div class="card"><div class="card-label">Avg Order Value</div><div class="card-value">{{ money(productAov()) }}</div></div>
        <div class="card card-hover-list" [attr.tabindex]="productTopCities().length ? 0 : null">
          <div class="card-label">Top City @if (productTopCities().length) { <span class="card-info" aria-hidden="true">ⓘ</span> }</div><div class="card-value">{{ productTopCity()?.city || '-' }}</div>@if (productTopCity(); as top) { <span class="muted">{{ money(top.revenue) }} ({{ top.sharePct }}%)</span> }
          @if (productTopCities().length) {
            <div class="card-popover" role="tooltip">
              <div class="card-popover-body">
                <div class="card-popover-title">Top {{ productTopCities().length }} {{ productTopCities().length === 1 ? 'city' : 'cities' }} for this product by revenue, with each city's share of the product's revenue</div>
                @for (city of productTopCities(); track city.city; let i = $index) {
                  <div class="card-popover-row">
                    <span class="card-popover-name">{{ i + 1 }}. {{ city.city }}</span>
                    <span class="card-popover-meta">{{ money(city.revenue) }} · {{ city.sharePct }}%</span>
                  </div>
                }
              </div>
            </div>
          }
        </div>
        <div class="card"><div class="card-label">Cities Sold In</div><div class="card-value">{{ product.cities.length }}</div></div>
      </section>
      @if (ui.sleek() && dailyMonth(); as month) { <app-sleek-daily [brand]="ui.focusedBrand()" [month]="month" [monthName]="bannerTitle()" [product]="product" /> }
      <section class="legend">
        <span class="legend-item"><span class="dot dot-top"></span> Top 25% cities</span>
        <span class="legend-item"><span class="dot dot-low"></span> Bottom 25% cities</span>
      </section>
      <section class="table-wrap table-flat">
        <h3>{{ ui.productName(product.productName) }}@if (product.brandName) { <span class="muted"> ({{ product.brandName }})</span> } - revenue by city</h3>
        <p class="muted">Showing all {{ product.cities.length }} cities.</p>
        <table id="productCityTable"><thead><tr><th>Rank</th><th (click)="sortProductCitiesBy('city')">City {{ productCityIndicator('city') }}</th><th (click)="sortProductCitiesBy('revenue')">Revenue {{ productCityIndicator('revenue') }}</th><th (click)="sortProductCitiesBy('sharePct')">Share of Product Revenue {{ productCityIndicator('sharePct') }}</th><th (click)="sortProductCitiesBy('units')">Units Sold {{ productCityIndicator('units') }}</th><th (click)="sortProductCitiesBy('orderCount')">Orders {{ productCityIndicator('orderCount') }}</th><th (click)="sortProductCitiesBy('avgOrderValue')">Avg Order Value {{ productCityIndicator('avgOrderValue') }}</th></tr></thead><tbody>
          @for (row of displayedProductCities(); track row.city; let index = $index) {
            <tr [class.row-top]="row.tier === 'top'" [class.row-low]="row.tier === 'low'"><td>{{ index + 1 }}</td><td>{{ row.city }}</td><td>{{ money(row.revenue) }}@if (ui.sleek()) { <span class="sk-meter" aria-hidden="true"><i [style.width.%]="product.revenue ? (row.revenue / productTopRevenue()) * 100 : 0"></i></span> }</td><td>{{ row.sharePct }}%</td><td>{{ row.units }}</td><td>{{ row.orderCount ?? 'N/A' }}</td><td>@if (row.avgOrderValue === undefined) { <span class="na">N/A</span> } @else { {{ money(row.avgOrderValue) }} }</td></tr>
          }
        </tbody><tfoot><tr><td></td><td><strong>Total</strong></td><td><strong>{{ money(product.revenue) }}</strong></td><td><strong>100%</strong></td><td><strong>{{ product.units }}</strong></td><td><strong>{{ product.orderCount }}</strong></td><td><strong>{{ money(productAov()) }}</strong></td></tr></tfoot></table>
        @if (!displayedProductCities().length) { <p class="muted">No city-level sales recorded for this product.</p> }
      </section>
    } @else if (ui.sleek()) {
      <section class="cards">
        <div class="card sk-rupee"><div class="card-label">Total Revenue</div><div class="card-value">{{ money(allProducts().revenue) }}</div><span class="sk-sub">{{ periodNote() }}</span></div>
        <div class="card sk-units"><div class="card-label">Total Units Sold</div><div class="card-value">{{ full(allProducts().units) }}</div><span class="sk-sub">Across {{ rows().length }} {{ rows().length === 1 ? 'city' : 'cities' }}</span></div>
        <div class="card sk-orders"><div class="card-label">Total Unique Orders</div><div class="card-value">{{ full(allProducts().orders) }}</div>@if (allProducts().orders > 0) { <span class="sk-sub">{{ money(allProducts().revenue / allProducts().orders) }} per order</span> }</div>
        <div class="card sk-trend"><div class="card-label">Products Sold</div><div class="card-value">{{ feederProductRows().length }}</div><span class="sk-sub">With at least one sale</span></div>
      </section>
      @if (dailyMonth(); as month) { <app-sleek-daily [brand]="ui.focusedBrand()" [month]="month" [monthName]="bannerTitle()" /> }
    } @else {
      <p class="muted brand-note">Pick a product from the dropdown above (or click one in the list below) to see its revenue in every city.</p>
    }
    <section class="table-wrap">
      @if (ui.sleek()) {
      <div class="sk-table-head"><h3>All products</h3><span class="sk-table-note">Contribution = share of total revenue. Click a product to see its revenue in every city.</span></div>
      } @else {
      <h3>All products</h3>
      <p class="muted">Click a product to see its city-wise revenue. Orders are orders that contain the product.</p>
      }
      <table id="productListTable"><thead><tr><th>Rank</th><th (click)="sortProductsBy('productName')">Product {{ productSortIndicator('productName') }}</th><th>Brand</th><th (click)="sortProductsBy('revenue')">Revenue {{ productSortIndicator('revenue') }}</th>@if (ui.sleek()) { <th (click)="sortProductsBy('revenue')">Contribution</th> }<th (click)="sortProductsBy('units')">Units Sold {{ productSortIndicator('units') }}</th><th (click)="sortProductsBy('orderCount')">Orders {{ productSortIndicator('orderCount') }}</th><th (click)="sortProductsBy('avgOrderValue')">Avg Order Value {{ productSortIndicator('avgOrderValue') }}</th><th (click)="sortProductsBy('topCity')">Top City {{ productSortIndicator('topCity') }}</th></tr></thead><tbody>
        @for (row of listedProducts(); track row.productName + '::' + row.brandName; let index = $index) {
          <tr (click)="selectProduct(row)" [class.sk-on]="ui.sleek() && isSelectedProduct(row)" [style.cursor]="'pointer'" [style.font-weight]="isSelectedProduct(row) ? '700' : '400'"><td>{{ index + 1 }}</td><td>@if (ui.sleek()) { <span class="sk-prod"><span class="sk-product-icon" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="productIcon(row.productName)"/></svg></span>{{ ui.productName(row.productName) }}</span> } @else { {{ isSelectedProduct(row) ? '> ' : '' }}{{ ui.productName(row.productName) }} }</td><td>{{ row.brandName || '-' }}</td><td>{{ money(row.revenue) }}@if (ui.sleek()) { <span class="sk-meter" aria-hidden="true"><i [style.width.%]="(row.revenue / listTopRevenue()) * 100"></i></span> }</td>@if (ui.sleek()) { <td>{{ contribution(row.revenue) }}</td> }<td>{{ row.units }}</td><td>{{ row.orderCount }}</td><td>{{ money(row.avgOrderValue) }}</td><td>{{ row.topCity || 'No data' }}</td></tr>
        }
      </tbody></table>
      @if (!listedProducts().length) { <p class="muted">No products found. Upload the sales report, or clear the search box.</p> }
    </section>
    } @else {
    @if (ui.modern()) { <app-monthly-page [embedded]="true" /> } @else { <app-product-months /> }
    }
    }
    @if (clearOpen()) {
      <app-clear-data-dialog scope="sales" note="Its trend history is removed too." [brands]="brandNames()" [initialBrand]="ui.focusedBrand()" (confirm)="clearData($event)" (cancel)="clearOpen.set(false)" />
    }
  `,
})
export class SalesPageComponent implements OnInit {
  readonly api = inject(ApiService);
  readonly auth = inject(AuthService);
  readonly ui = inject(UiStateService);
  readonly rows = signal<CityRow[]>([]);
  readonly feederNames = Object.keys(FEEDER_CITY_MAP);
  readonly feederProductRows = signal<ProductSalesRow[]>([]); // every product row (brand-filtered); used by the product table and the feeder breakdown
  readonly productSortKey = signal<ProductSortKey>('revenue');
  readonly productSortAsc = signal(false);

  // --- Product wise tab: pick one product, see its total and every city it sold in ---
  readonly view = signal<'city' | 'product' | 'months'>('city');
  // Which report the numbers come from: '' = the latest upload, else a month key like '2026-10'.
  readonly selectedMonth = signal('');
  readonly monthOptions = signal<SalesMonth[]>([]);
  /** The brand whose data the last successful load fetched. */
  private readonly loadedBrand = signal<string | null>(null);
  /** A brand is picked, its data has loaded and the report being viewed (the latest upload, or the chosen month) has no city rows or products: the page shows the "no data" page instead of empty tables. Earlier months stay reachable through the month picker kept on that page. */
  readonly noBrandData = computed(() => {
    const brand = this.ui.focusedBrand();
    return !!brand && this.loadedBrand() === brand && this.rows().length === 0 && this.feederProductRows().length === 0;
  });
  readonly salesView = signal<SalesView | null>(null);
  private readonly latestPeriod = signal('');
  readonly latestOptionLabel = computed(() => (this.latestPeriod() ? `Latest upload (${this.latestPeriod()})` : 'Latest upload'));
  readonly productQuery = signal('');
  readonly selectedProductKey = signal('');
  readonly productCitySortKey = signal<ProductCitySortKey>('revenue');
  readonly productCitySortAsc = signal(false);
  readonly selectedProduct = computed(() => this.feederProductRows().find((p) => this.productKey(p) === this.selectedProductKey()) ?? null);
  readonly productAov = computed(() => {
    const product = this.selectedProduct();
    return product && product.orderCount > 0 ? Math.round((product.revenue / product.orderCount) * 100) / 100 : 0;
  });
  // Every city the selected product sold in, each with its share of the product's revenue.
  readonly productCityRows = computed<ProductCityRow[]>(() => {
    const product = this.selectedProduct();
    if (!product) return [];
    return product.cities.map((city) => ({
      ...city,
      sharePct: product.revenue > 0 ? Math.round((city.revenue / product.revenue) * 1000) / 10 : 0,
    }));
  });
  // Typed as possibly null: a product can have no city rows, and then [0] is undefined at runtime.
  readonly productTopCity = computed<ProductCityRow | null>(() => [...this.productCityRows()].sort((a, b) => b.revenue - a.revenue)[0] ?? null);
  /** The picked product's biggest cities by revenue (up to TOP_CITY_LIMIT), for the list under its Top City card. */
  readonly productTopCities = computed(() => [...this.productCityRows()].sort((a, b) => b.revenue - a.revenue).slice(0, TOP_CITY_LIMIT));
  readonly displayedProductCities = computed(() => {
    const key = this.productCitySortKey();
    const direction = this.productCitySortAsc() ? 1 : -1;
    return this.withTiers(this.productCityRows()).sort((a, b) => {
      const left = a[key];
      const right = b[key];
      const order = typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left ?? '').localeCompare(String(right ?? ''));
      return direction * order;
    });
  });
  readonly listedProducts = computed(() => {
    const query = this.productQuery().trim().toLowerCase();
    return this.displayedProducts().filter((p) =>
      !query || p.productName.toLowerCase().includes(query) || (p.brandName ?? '').toLowerCase().includes(query));
  });
  /** Dropdown options: the products matching the search, A to Z, plus the picked one even if the search no longer matches it. */
  readonly dropdownProducts = computed(() => {
    const listed = [...this.listedProducts()].sort((a, b) => a.productName.localeCompare(b.productName));
    const picked = this.selectedProduct();
    return picked && !listed.some((p) => this.productKey(p) === this.selectedProductKey()) ? [picked, ...listed] : listed;
  });
  readonly displayedProducts = computed(() => {
    const key = this.productSortKey();
    const direction = this.productSortAsc() ? 1 : -1;
    const rows = this.feederProductRows().map((p) => ({
      ...p,
      avgOrderValue: p.orderCount > 0 ? Math.round((p.revenue / p.orderCount) * 100) / 100 : 0,
    }));
    return rows.sort((a, b) => {
      const left = a[key];
      const right = b[key];
      const order = typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left ?? '').localeCompare(String(right ?? ''));
      return direction * order;
    });
  });
  readonly selectedFeederProduct = signal('');
  readonly feederSortKey = signal<keyof ProductCitySalesRow>('revenue');
  readonly feederSortAsc = signal(false);
  readonly summary = signal<SalesSummary>({ totalRevenue: 0, totalUnits: 0, totalOrders: 0, cityCount: 0, topCity: null });
  readonly brandSummaries = signal<SalesBrandRow[]>([]);
  readonly brandUploads = signal<Record<string, BrandUpload>>({});
  readonly lastDate = signal<string | null>(null);
  readonly clearOpen = signal(false);
  readonly knownBrands = signal<string[]>([]);
  readonly brandChips = computed(() => mergeKnownBrands(this.brandSummaries().map((b) => ({ brandName: b.brandName, value: b.revenue })), this.knownBrands()));
  readonly brandNames = computed(() => this.brandSummaries().map((b) => b.brandName));
  readonly lastUpdated = computed(() => this.describeUpdate());
  readonly status = signal('');
  readonly statusType = signal<'success' | 'error' | ''>('');
  readonly pendingDelete = signal('');
  /** The biggest cities by revenue in the rows in view (up to TOP_CITY_LIMIT), each with its share of that revenue: the list under the Top City card. */
  readonly topCities = computed(() => {
    const rows = this.filteredRows();
    const total = rows.reduce((sum, row) => sum + row.revenue, 0);
    return [...rows].sort((a, b) => b.revenue - a.revenue).slice(0, TOP_CITY_LIMIT)
      .map((row) => ({ city: row.city, revenue: row.revenue, sharePct: total > 0 ? Math.round((row.revenue / total) * 1000) / 10 : 0 }));
  });
  readonly filteredRows = computed(() => {
    const feeder = this.ui.focusedFeeder();
    if (!feeder) return this.rows();
    const cities = new Set(feederCities(feeder).map((city) => city.toLocaleLowerCase()));
    return this.rows().filter((row) => cities.has(row.city.trim().toLocaleLowerCase()));
  });
  // City-level rows (all products, brand-filtered by the API) for the feeder's cities, biggest first.
  // Uses the city rows rather than summing product rows, since one order can hold several products.
  readonly feederCityTotals = computed(() => [...this.filteredRows()].sort((a, b) => b.revenue - a.revenue));
  readonly feederProductNames = computed(() => {
    const cities = new Set(feederCities(this.ui.focusedFeeder()).map((city) => city.trim().toLocaleLowerCase()));
    return this.feederProductRows()
      .filter((product) => product.cities.some((city) => cities.has(city.city.trim().toLocaleLowerCase())))
      .map((product) => product.productName)
      .sort((a, b) => a.localeCompare(b));
  });
  readonly feederBreakdown = computed<ProductCitySalesRow[]>(() => {
    const cities = new Set(feederCities(this.ui.focusedFeeder()).map((city) => city.trim().toLocaleLowerCase()));
    const productFilter = this.selectedFeederProduct();
    return this.feederProductRows().flatMap((product) => {
      if (productFilter && product.productName !== productFilter) return [];
      return product.cities
        .filter((city) => cities.has(city.city.trim().toLocaleLowerCase()))
        .map((city) => ({ ...city, productName: product.productName, brandName: product.brandName }));
    });
  });
  readonly displayedFeederRows = computed(() => {
    const key = this.feederSortKey();
    const direction = this.feederSortAsc() ? 1 : -1;
    return this.withTiers(this.feederBreakdown()).sort((a, b) => {
      const left = a[key];
      const right = b[key];
      const order = typeof left === 'number' && typeof right === 'number'
        ? left - right
        : String(left ?? '').localeCompare(String(right ?? ''));
      return direction * order;
    });
  });
  readonly feederSummary = computed(() => {
    const rows = this.feederBreakdown();
    return {
      revenue: rows.reduce((sum, row) => sum + row.revenue, 0),
      units: rows.reduce((sum, row) => sum + row.units, 0),
      orders: rows.reduce((sum, row) => sum + (row.orderCount || 0), 0),
      cities: new Set(rows.map((row) => row.city)).size,
    };
  });
  readonly feederOrderMetricsReady = computed(() => {
    const rows = this.feederBreakdown();
    return rows.length > 0 && rows.every((row) => row.orderCount !== undefined && row.avgOrderValue !== undefined);
  });
  readonly displayedRows = computed(() => this.sortRows());
  readonly money = money;
  readonly productIcon = productIcon;
  readonly sortKey = signal<keyof CityRow>('revenue');
  readonly sortAsc = signal(false);
  private initialized = false;
  private timer?: ReturnType<typeof setTimeout>;
  private undoStack: { cityRows: CityRow[]; historySnapshots: unknown[] }[] = [];

  constructor() {
    usePageNote(() => this.lastUpdated());
    effect(() => {
      this.ui.focusedBrand();
      this.ui.focusedFeeder();
      if (this.initialized) void this.load();
    });
  }

  async ngOnInit() { this.initialized = true; await this.load(); }
  isAdmin() { return this.auth.can('deleteData'); }
  canUpload() { return this.auth.can('upload'); }
  // Deleting a city removes it for every brand, so it is only offered in the unfiltered view.
  isFocused() { return Boolean(this.ui.focusedBrand()) || Boolean(this.ui.focusedFeeder()); }
  ordersLabel() { return this.summary().totalOrders; }

  // ===== Sleek (Dec 2026) =====
  readonly shareColors = ['#FFC442', '#FE974A', '#50B4FF', '#0063FF', '#3DD598'];
  /** Sleek writes whole numbers with Indian commas (1,331); the other looks keep them as they come. */
  full(value: number | string) { return this.ui.sleek() && typeof value === 'number' ? number(value) : value; }
  /** "1-31 Oct 2026" under the revenue card. */
  periodNote() { return periodText(this.salesView()?.from, this.salesView()?.to) || this.bannerTitle(); }
  /** "1-31 Oct - Full month" beside the page title. */
  sleekDetail() {
    const v = this.salesView();
    const days = dayRange(v?.from, v?.to);
    return v?.monthKey && days ? `${days} - ${v.partial ? 'Partial month' : 'Full month'}` : '';
  }
  /** A month in the "Report month" lists. Sleek says which days it covers. */
  monthName(month: SalesMonth) { return this.ui.sleek() ? monthOption(month) : `${month.label}${month.partial ? ' (partial)' : ''}`; }
  /** The month of the daily chart; none when the latest uploads of several brands are for different months. */
  dailyMonth() { return this.rows().length ? this.salesView()?.monthKey ?? '' : ''; }
  /** Everything in the report, whatever feeder city is picked on the City wise tab. */
  readonly allProducts = computed(() => this.rows().reduce(
    (sum, row) => ({ revenue: sum.revenue + row.revenue, units: sum.units + row.units, orders: sum.orders + (row.orderCount || 0) }),
    { revenue: 0, units: 0, orders: 0 },
  ));
  /** A product's share of all revenue, with 2 decimals as on Blinkit's dashboard. */
  contribution(revenue: number) {
    const total = this.allProducts().revenue;
    return total > 0 ? `${((revenue / total) * 100).toFixed(2)}%` : '-';
  }
  /** Length of the small bars under a city's revenue: 100% = the biggest city in view. */
  revenueShare(revenue: number) {
    const max = this.topCities()[0]?.revenue ?? 0;
    return max > 0 ? Math.max(0, (revenue / max) * 100) : 0;
  }

  // ===== Modern v3 (Dec 2026) =====
  readonly raceColors = ['#FFD84D', '#F7D6DF', '#CFDCF4', '#DCEFE4', '#D9D6F5'];
  /** The month pill: the chosen month, else the latest upload's period. */
  monthPillLabel() {
    const m = this.monthOptions().find((o) => o.monthKey === this.selectedMonth());
    return m ? m.label : this.latestPeriod() || 'Latest upload';
  }
  /** Race bars: the top city fills the track, the rest relative to it. */
  raceWidth(share: number) {
    const top = this.topCities()[0]?.sharePct || 1;
    return Math.max(4, (share / top) * 100);
  }
  raceLabel() { return this.topCities().slice(0, 5).map((c) => `${c.city} ${c.sharePct}%`).join(', ') + ' of revenue'; }
  sortBy(key: keyof CityRow) { this.sortAsc.set(this.sortKey() === key ? !this.sortAsc() : true); this.sortKey.set(key); }
  sortIndicator(key: keyof CityRow) { return this.sortKey() === key ? (this.sortAsc() ? '↑' : '↓') : ''; }
  feederCities(feeder: string) { return feederCities(feeder); }
  selectFeeder(event: Event) { this.ui.setFeeder((event.target as HTMLSelectElement).value); }
  selectFeederProduct(event: Event) { this.selectedFeederProduct.set((event.target as HTMLSelectElement).value); }
  sortFeederBy(key: keyof ProductCitySalesRow) {
    this.feederSortAsc.set(this.feederSortKey() === key ? !this.feederSortAsc() : key === 'city' || key === 'productName');
    this.feederSortKey.set(key);
  }
  feederSortIndicator(key: keyof ProductCitySalesRow) { return this.feederSortKey() === key ? (this.feederSortAsc() ? '↑' : '↓') : ''; }
  sortProductsBy(key: ProductSortKey) {
    this.productSortAsc.set(this.productSortKey() === key ? !this.productSortAsc() : key === 'productName' || key === 'topCity');
    this.productSortKey.set(key);
  }
  productSortIndicator(key: ProductSortKey) { return this.productSortKey() === key ? (this.productSortAsc() ? '↑' : '↓') : ''; }
  setView(view: 'city' | 'product' | 'months') { this.view.set(view); }
  selectMonth(event: Event) { this.showMonth((event.target as HTMLSelectElement).value); void this.load(); }
  /** The picked month is kept for Sleek, where Overview and Advertising open on it too. */
  private showMonth(month: string) { this.selectedMonth.set(month); this.ui.pickedMonth.set(month); }
  /** The month on screen, e.g. "October 2026". */
  bannerTitle() {
    const v = this.salesView();
    return v ? v.label || periodText(v.from, v.to) : '';
  }
  /** Only said when there is something to flag: a partial month, e.g. "1-11 Nov · Partial month". */
  bannerDetail() {
    const v = this.salesView();
    if (!v || !v.partial) return '';
    const days = periodText(v.from, v.to).replace(/ \d{4}$/, '');
    return days ? `${days} · Partial month` : 'Partial month';
  }
  /** Hover text: the exact order dates and the source file(s). */
  bannerTooltip() {
    const v = this.salesView();
    if (!v) return '';
    const parts: string[] = [];
    const period = periodText(v.from, v.to);
    if (period) parts.push(`Orders dated ${period}`);
    if (v.fileNames.length) parts.push(`Source: ${v.fileNames.join(', ')}`);
    return parts.join(' | ');
  }
  // Name + brand, so the same product name under two brands stays two products.
  /** Sleek: the longest bar in the products table and in one product's cities table. */
  readonly listTopRevenue = computed(() => Math.max(1, ...this.listedProducts().map((p) => p.revenue)));
  readonly productTopRevenue = computed(() => Math.max(1, ...(this.selectedProduct()?.cities ?? []).map((c) => c.revenue)));
  productKey(product: ProductSalesRow) { return `${product.productName}::${product.brandName ?? ''}`; }
  isSelectedProduct(product: ProductSalesRow) { return this.productKey(product) === this.selectedProductKey(); }
  selectProduct(product: ProductSalesRow) { this.selectedProductKey.set(this.productKey(product)); }
  /** Dropdown pick; the empty option ("All products") clears the selection. */
  onProductPick(event: Event) { this.selectedProductKey.set((event.target as HTMLSelectElement).value); }
  /** Product name; with no brand picked in the sidebar the brand is added so two brands' same-named products stay apart. */
  productOptionLabel(product: ProductSalesRow) { return !this.ui.focusedBrand() && product.brandName ? `${product.productName} (${product.brandName})` : this.ui.productName(product.productName); }
  onProductSearch(event: Event) {
    this.productQuery.set((event.target as HTMLInputElement).value);
    const matches = this.listedProducts();
    if (matches.length === 1) this.selectProduct(matches[0]); // typed an exact-enough name: show it straight away
  }
  sortProductCitiesBy(key: ProductCitySortKey) {
    this.productCitySortAsc.set(this.productCitySortKey() === key ? !this.productCitySortAsc() : key === 'city');
    this.productCitySortKey.set(key);
  }
  productCityIndicator(key: ProductCitySortKey) { return this.productCitySortKey() === key ? (this.productCitySortAsc() ? '↑' : '↓') : ''; }

  trend(row: CityRow) {
    if (row.revenueChangePct === null || row.revenueChangePct === undefined) return this.selectedMonth() ? 'No prior month' : 'First upload';
    const arrow = row.revenueChangePct > 0 ? '↑' : row.revenueChangePct < 0 ? '↓' : '→';
    return `${arrow} ${Math.abs(row.revenueChangePct)}%`;
  }

  /** Used by the shared upload box (progress, result and errors are shown there). */
  readonly uploadRun: UploadRun = async (file, ctx) => {
    const result = await this.api.uploadSales(file, ctx.options);
    if (result.duplicate) return DUPLICATE_UPLOAD;
    this.showMonth(''); // show what was just uploaded
    this.ui.refreshLookups();
    await this.load();
    return { type: 'success', text: `Uploaded successfully - ${result.orderRowCount} order rows for ${(result.brands ?? []).join(', ') || 'your brands'}.` };
  };

  async deleteCity(row: CityRow) {
    if (this.pendingDelete() !== row.city) {
      this.pendingDelete.set(row.city);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.pendingDelete.set(''), 3000);
      return;
    }
    clearTimeout(this.timer);
    this.pendingDelete.set('');
    try {
      const result = await this.api.deleteCity(row.city);
      this.rows.update((items) => items.filter((item) => item.city !== row.city));
      this.undoStack.push({ cityRows: result.removedRows, historySnapshots: result.removedHistorySnapshots || [] });
      if (this.undoStack.length > 15) this.undoStack.shift();
      this.setStatus('City deleted. Press Ctrl+Z to undo.', 'success');
      this.calculateSummary();
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  /** The Sales sheet for the brand picked in the sidebar (all brands when none is picked). */
  async getSheet() {
    const brand = this.ui.focusedBrand();
    try {
      const query = new URLSearchParams();
      if (brand) query.set('brand', brand);
      if (this.selectedMonth()) query.set('month', this.selectedMonth());
      await this.api.download(`/api/export-sales${query.toString() ? `?${query}` : ''}`, 'Sales_by_City.xlsx');
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  /** Deletes one brand's sales data (or all brands when brand is empty). */
  async clearData(brand: string) {
    this.clearOpen.set(false);
    try {
      await this.api.clearSalesHistory(brand || undefined);
      this.ui.refreshLookups();
      this.undoStack = [];
      this.showMonth('');
      await this.load();
      this.setStatus(brand ? `Sales data for ${brand} cleared.` : 'All sales data and history cleared.', 'success');
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  @HostListener('document:keydown', ['$event'])
  async undo(event: KeyboardEvent) {
    if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== 'z' || this.isFocused() || this.isTyping(event.target)) return;
    const record = this.undoStack.pop();
    if (!record) return;
    event.preventDefault();
    try {
      await this.api.restoreCity(record.cityRows, record.historySnapshots);
      await this.load();
      this.setStatus('Restored.', 'success');
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  emptyMessage() {
    if (this.ui.focusedFeeder() && this.selectedFeederProduct()) return `No sales recorded for "${this.selectedFeederProduct()}" in the ${this.ui.focusedFeeder()} feeder cities.`;
    if (this.ui.focusedFeeder()) return `No product sales found in the ${this.ui.focusedFeeder()} feeder cities. Upload the sales report to refresh product-level details.`;
    if (this.ui.focusedBrand()) return `No sales recorded for brand "${this.ui.focusedBrand()}". Upload its sales report, or pick another brand.`;
    return 'No sales data yet. Upload sales_summary.xlsx to get started.';
  }

  // The brand filter applies on every path: the city table, the summary cards and the feeder breakdown.
  private async load() {
    const brand = this.ui.focusedBrand();
    try {
      // The month list first: a month this brand doesn't have falls back to the latest upload.
      this.monthOptions.set(await this.api.salesMonths(brand || undefined).then((r) => [...r.months].reverse(), () => this.monthOptions()));
      if (this.ui.sleek()) this.selectedMonth.set(this.ui.pickedMonth());
      if (this.selectedMonth() && !this.monthOptions().some((m) => m.monthKey === this.selectedMonth())) this.selectedMonth.set('');
      // No auto-jump to an older month when the latest upload is gone: Clear must leave the page empty. Earlier months stay in the month picker.
      const month = this.selectedMonth();
      const data = await this.api.cityPerformance(brand || undefined, month || undefined);
      this.salesView.set(data.view ?? null);
      if (!month && data.view) this.latestPeriod.set(periodText(data.view.from, data.view.to));
      this.rows.set(data.cityRows || []);
      this.brandSummaries.set(data.brandSummaries || []);
      this.brandUploads.set(data.brandUploads || {});
      this.lastDate.set(data.date);
      // Brand chips only; a failure here must not stop the summary below.
      this.knownBrands.set(await this.api.brandNames().then((r) => r.brands, () => this.knownBrands()));
      // Product rows feed the product-wise table and the feeder breakdown, so they are always loaded.
      // A failure here must not stop the summary below.
      const products = await this.api.productCitySales(brand || undefined, month || undefined).catch(() => null);
      if (products) {
        this.feederProductRows.set(products.productRows || []);
        if (this.selectedFeederProduct() && !this.feederProductNames().includes(this.selectedFeederProduct())) this.selectedFeederProduct.set('');
      }
      this.calculateSummary();
      this.loadedBrand.set(brand);
    } catch (error) { this.setStatus(this.message(error), 'error'); }
  }

  private describeUpdate() {
    const uploads = this.brandUploads();
    const brand = Object.keys(uploads).find((name) => name.toLowerCase() === this.ui.focusedBrand().toLowerCase());
    if (brand) return `${brand} last updated: ${uploads[brand].date}`;
    return this.lastDate() ? `Last updated: ${this.lastDate()}` : 'No report uploaded yet';
  }

  /**
   * Tags rows 'top' (top 25% by revenue) or 'low' (bottom 25%) within whatever is on
   * screen - all cities, one brand, one product or one feeder - so the colour coding
   * never depends on which endpoint supplied the rows. Fewer than 2 rows: no tiers.
   */
  private withTiers<T extends CityRow>(rows: T[]): T[] {
    const n = rows.length;
    if (n < 2) return rows.map((row) => ({ ...row, tier: 'mid' }));
    const cutoff = Math.max(1, Math.ceil(n * 0.25));
    const tiers = new Map<T, string>();
    [...rows].sort((a, b) => b.revenue - a.revenue).forEach((row, i) => tiers.set(row, i < cutoff ? 'top' : i >= n - cutoff ? 'low' : 'mid'));
    return rows.map((row) => ({ ...row, tier: tiers.get(row) }));
  }
  private sortRows() { return this.withTiers(this.filteredRows()).sort((a, b) => (this.sortAsc() ? 1 : -1) * compareValues(a, b, this.sortKey())); }
  private calculateSummary() {
    const rows = this.filteredRows();
    this.summary.set({ totalRevenue: rows.reduce((sum, row) => sum + row.revenue, 0), totalUnits: rows.reduce((sum, row) => sum + row.units, 0), totalOrders: rows.reduce((sum, row) => sum + (row.orderCount || 0), 0), cityCount: rows.length, topCity: [...rows].sort((a, b) => b.revenue - a.revenue)[0]?.city || null });
  }
  private setStatus(value: string, type: 'success' | 'error' | '') { this.status.set(value); this.statusType.set(type); }
  private message(error: unknown) { return error instanceof Error ? error.message : 'The request failed.'; }
  private isTyping(target: EventTarget | null) { const tag = (target as HTMLElement | null)?.tagName; return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'; }
}