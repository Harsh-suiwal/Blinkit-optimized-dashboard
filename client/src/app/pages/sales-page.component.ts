import { Component, ElementRef, HostListener, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { compareValues, money, periodText } from '../core/formatters';
import { BrandUpload, CityRow, ProductCitySalesRow, ProductSalesRow, SalesBrandRow, SalesMonth, SalesSummary, SalesView } from '../core/models';
import { UiStateService } from '../core/ui-state.service';
import { BrandFilterComponent, mergeKnownBrands } from '../shared/brand-filter.component';
import { BrandNoDataComponent } from '../shared/brand-no-data.component';
import { ClearDataDialogComponent } from '../shared/clear-data-dialog.component';
import { FEEDER_CITY_MAP, feederCities } from '../core/feeder-map';
import { ProductMonthsComponent } from './product-months.component';
import { DUPLICATE_UPLOAD, UploadBoxComponent, UploadRun } from '../shared/upload-box.component';

type ProductSortKey = 'productName' | 'revenue' | 'units' | 'orderCount' | 'avgOrderValue' | 'topCity';
type ProductCitySortKey = 'city' | 'revenue' | 'sharePct' | 'units' | 'orderCount' | 'avgOrderValue';
type ProductCityRow = CityRow & { sharePct: number };
const TOP_CITY_LIMIT = 7; // how many cities the Top City hover list shows

@Component({
  selector: 'app-sales-page',
  host: { '[class.md-switching]': 'switching()' },
  imports: [BrandFilterComponent, BrandNoDataComponent, ClearDataDialogComponent, NgTemplateOutlet, ProductMonthsComponent, UploadBoxComponent],
  template: `
    <header class="topbar">
      <div class="topbar-left"><div><h1>@if (modern()) { <span class="md-qwrap">@for (t of [pageTitle()]; track t) { <span class="md-q">{{ t }}</span> }</span> } @else { {{ pageTitle() }} }</h1>@if (!modern()) { <span class="muted">{{ lastUpdated() }}</span> }</div>
        @if (modern() && !noBrandData()) {
          <!-- Modern: the page search sits in the title row -->
          @if (view() === 'product') { <input data-mdx="hsearch" type="search" aria-label="Search products" placeholder="Search" [value]="productQuery()" (input)="onProductSearch($event)"> }
          @if (view() === 'months' && pm(); as p) { <ng-container [ngTemplateOutlet]="p.headSearch()" /> }
        }
      </div>
      <div class="topbar-right">
        @if (modern() && !noBrandData()) {
          <!-- Modern: the view switch and every filter as one strip of icons (each icon holds its own dropdown) -->
          <div class="md-views" role="tablist" #mdViews>
            <button type="button" role="tab" [class.on]="view() === 'city'" [attr.aria-selected]="view() === 'city'" (click)="setView('city')"><span>City wise</span></button>
            <button type="button" role="tab" [class.on]="view() === 'product'" [attr.aria-selected]="view() === 'product'" (click)="setView('product')"><span>Product wise</span></button>
            <button type="button" role="tab" [class.on]="view() === 'months'" [attr.aria-selected]="view() === 'months'" (click)="setView('months')"><span>Month by month</span></button>
            <!-- the line under the active label: its leading edge moves first, so it stretches, then catches up -->
            <i class="md-ind" aria-hidden="true" [class.fwd]="indFwd()" [class.ready]="indReady()" [style.left.px]="indL()" [style.right.px]="indR()"></i>
          </div>
          @if (view() === 'months' && pm(); as p) { <ng-container [ngTemplateOutlet]="p.headStrip()" /> }
          @if (view() !== 'months') {
            <div class="md-fstrip" role="group" aria-label="Filters">
              @if (view() !== 'months') {
                <label class="md-fic" [class.set]="!!selectedMonth()" [title]="'Report month: ' + (selectedMonth() ? monthName(selectedMonth()) : latestOptionLabel())">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h16"/></svg>
                  @if (selectedMonth()) { <span class="md-fval">{{ monthName(selectedMonth()) }}</span> }
                  <select aria-label="Report month" [value]="selectedMonth()" (change)="selectMonth($event)">
                    <option value="" [selected]="selectedMonth() === ''">{{ latestOptionLabel() }}</option>
                    @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ m.label }}{{ m.partial ? ' (partial)' : '' }}</option> }
                  </select>
                </label>
              }
              @if (view() === 'product') {
                <label class="md-fic mdx-prodic" [class.set]="!!selectedProduct()" [title]="'Product: ' + (selectedProduct() ? selectedProduct()!.productName : 'All products (' + dropdownProducts().length + ')')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9l8 -4.5"/><path d="M12 12l8 -4.5"/><path d="M12 12v9"/><path d="M12 12l-8 -4.5"/></svg>
                  @if (!selectedProduct()) { <i class="mdx-badge" aria-hidden="true">{{ dropdownProducts().length }}</i> }
                  <select aria-label="Product" [value]="selectedProduct() ? selectedProductKey() : ''" (change)="onProductPick($event)">
                    <option value="" [selected]="!selectedProduct()">All products</option>
                    @for (p of dropdownProducts(); track productKey(p)) { <option [value]="productKey(p)" [selected]="productKey(p) === selectedProductKey()">{{ productOptionLabel(p) }}</option> }
                  </select>
                </label>
              }
              @if (view() === 'city') {
                <label class="md-fic" [class.set]="!!ui.focusedFeeder()" [title]="'Feeder city: ' + (ui.focusedFeeder() || 'All feeder cities')">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-7 -6.2 -7 -11a7 7 0 0 1 14 0c0 4.8 -7 11 -7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>
                  @if (ui.focusedFeeder()) { <span class="md-fval">{{ ui.focusedFeeder() }}</span> }
                  <select aria-label="Feeder city" [value]="ui.focusedFeeder()" (change)="selectFeeder($event)">
                    <option value="">All feeder cities</option>
                    @for (feeder of feederNames; track feeder) { <option [value]="feeder" [selected]="feeder === ui.focusedFeeder()">{{ feeder }}</option> }
                  </select>
                </label>
                @if (ui.focusedFeeder()) {
                  <label class="md-fic" [class.set]="!!selectedFeederProduct()" [title]="'Product breakdown: ' + (selectedFeederProduct() || 'All products')">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9z"/><path d="M12 12l8 -4.5"/><path d="M12 12v9"/><path d="M12 12l-8 -4.5"/></svg>
                    @if (selectedFeederProduct()) { <span class="md-fval">{{ selectedFeederProduct() }}</span> }
                    <select aria-label="Product breakdown" [value]="selectedFeederProduct()" (change)="selectFeederProduct($event)">
                      <option value="">All products</option>
                      @for (product of feederProductNames(); track product) { <option [value]="product">{{ product }}</option> }
                    </select>
                  </label>
                }
              }
            </div>
          }
        }
        @if (canUpload()) { <app-upload-box label="Upload Sales Report" accept=".xlsx" [run]="uploadRun" /> }
        @if (modern()) {
          @if (isAdmin()) { <button type="button" class="md-ibtn" title="Clear data" aria-label="Clear data" (click)="clearOpen.set(true)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M5 7l1 12a2 2 0 0 0 2 2h8a2 2 0 0 0 2 -2l1 -12"/><path d="M9 7v-3h6v3"/></svg></button> }
          @if (!ui.presenting()) { <button type="button" class="md-blackbtn mdx-icondl" title="Get sheet" aria-label="Get sheet" (click)="getSheet()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg></button> }
        } @else {
        @if (!ui.presenting()) { <button class="secondary-btn" (click)="getSheet()">Get Sheet</button> }
        @if (isAdmin()) { <button class="secondary-btn danger-btn" (click)="clearOpen.set(true)">🗑️ Clear Data</button> }
        }
      </div>
    </header>
    <div class="upload-status" [class.success]="statusType() === 'success'" [class.error]="statusType() === 'error'">{{ status() }}</div>
    @if (noBrandData()) {
      @if (monthOptions().length) {
        <section class="controls month-controls">
          <label class="filter-label" for="salesMonthEmpty">Report month</label>
          <select id="salesMonthEmpty" class="styled-select" aria-label="Report month shown" [value]="selectedMonth()" (change)="selectMonth($event)">
            <option value="" [selected]="selectedMonth() === ''">{{ latestOptionLabel() }}</option>
            @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ m.label }}{{ m.partial ? ' (partial)' : '' }}</option> }
          </select>
        </section>
      }
      <app-brand-no-data tab="sales" [brand]="ui.focusedBrand()" [canUpload]="canUpload()" />
    } @else {
    @if (brandChips().length && !ui.focusedBrand()) {
      <section class="brand-bar"><app-brand-filter [brands]="brandChips()" [selected]="ui.focusedBrand()" (select)="ui.setBrand($event)" /></section>
    }
    @if (!modern()) {
    <section class="controls">
      <div class="sheet-tabs" role="tablist">
        <button type="button" role="tab" class="sheet-tab" [class.active]="view() === 'city'" (click)="setView('city')">City wise</button>
        <button type="button" role="tab" class="sheet-tab" [class.active]="view() === 'product'" (click)="setView('product')">Product wise</button>
        <button type="button" role="tab" class="sheet-tab" [class.active]="view() === 'months'" (click)="setView('months')">Month by month</button>
      </div>
    </section>
    }
    @if (view() !== 'months' && !modern()) {
    <section class="controls month-controls">
      <label class="filter-label" for="salesMonth">Report month</label>
      <select id="salesMonth" class="styled-select" aria-label="Report month shown" [value]="selectedMonth()" (change)="selectMonth($event)">
        <option value="" [selected]="selectedMonth() === ''">{{ latestOptionLabel() }}</option>
        @for (m of monthOptions(); track m.monthKey) { <option [value]="m.monthKey" [selected]="m.monthKey === selectedMonth()">{{ m.label }}{{ m.partial ? ' (partial)' : '' }}</option> }
      </select>
      @if (bannerTitle()) { <span class="month-banner" [title]="bannerTooltip()"><strong>{{ bannerTitle() }}</strong>@if (bannerDetail()) { <span class="muted"> · {{ bannerDetail() }}</span> }</span> }
    </section>
    }
    @if (view() === 'city') {
    @if (!modern()) {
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
        @if (!modern()) {
        <label for="feederProductFilter">Product breakdown</label>
        <select id="feederProductFilter" [value]="selectedFeederProduct()" (change)="selectFeederProduct($event)">
          <option value="">All Products</option>
          @for (product of feederProductNames(); track product) { <option [value]="product">{{ product }}</option> }
        </select>
        }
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
    <section class="cards">
      <div class="card"><div class="card-label">{{ ui.focusedFeeder() ? 'Feeder Revenue' : 'Total Revenue' }}</div><div class="card-value">{{ money(ui.focusedFeeder() ? feederSummary().revenue : summary().totalRevenue) }}</div></div>
      <div class="card"><div class="card-label">Total Units Sold</div><div class="card-value">{{ ui.focusedFeeder() ? feederSummary().units : summary().totalUnits }}</div></div>
      <div class="card"><div class="card-label">{{ ui.focusedFeeder() ? 'Product Orders*' : 'Total Unique Orders' }}</div><div class="card-value">{{ ui.focusedFeeder() ? (feederOrderMetricsReady() ? feederSummary().orders : 'N/A') : ordersLabel() }}</div></div>
      <div class="card card-hover-list" [attr.tabindex]="topCities().length ? 0 : null">
        <div class="card-label">{{ ui.focusedFeeder() ? 'Cities in Feeder' : 'Top City' }} @if (topCities().length) { <span class="card-info" aria-hidden="true">ⓘ</span> }</div><div class="card-value">{{ ui.focusedFeeder() ? feederSummary().cities : (summary().topCity || '-') }}</div>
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
    <section class="legend">
      <span class="legend-item"><span class="dot dot-top"></span> Top 25%</span>
      <span class="legend-item"><span class="dot dot-low"></span> Bottom 25%</span>
    </section>
    @if (ui.focusedFeeder()) {
    <section class="table-wrap">
      <table id="feederProductTable"><thead><tr><th (click)="sortFeederBy('city')">City {{ feederSortIndicator('city') }}</th><th (click)="sortFeederBy('productName')">Product {{ feederSortIndicator('productName') }}</th><th (click)="sortFeederBy('revenue')">Revenue {{ feederSortIndicator('revenue') }}</th><th (click)="sortFeederBy('units')">Units Sold {{ feederSortIndicator('units') }}</th><th (click)="sortFeederBy('orderCount')">Orders {{ feederSortIndicator('orderCount') }}</th><th (click)="sortFeederBy('avgOrderValue')">Avg Order Value {{ feederSortIndicator('avgOrderValue') }}</th></tr></thead><tbody>
        @for (row of displayedFeederRows(); track row.city + '::' + row.productName) { <tr [class.row-top]="row.tier === 'top'" [class.row-low]="row.tier === 'low'"><td>{{ row.city }}</td><td>{{ row.productName }}</td><td>{{ money(row.revenue) }}</td><td>{{ row.units }}</td><td>{{ row.orderCount ?? 'N/A' }}</td><td>@if (row.avgOrderValue === undefined) { <span class="na">N/A</span> } @else { {{ money(row.avgOrderValue) }} }</td></tr> }
      </tbody></table>
      @if (!displayedFeederRows().length) { <p class="muted">{{ emptyMessage() }}</p> }
    </section>
    } @else {
    <section class="table-wrap">
      <table id="cityTable"><thead><tr><th>Rank</th><th (click)="sortBy('city')">City {{ sortIndicator('city') }}</th><th (click)="sortBy('revenue')">Revenue {{ sortIndicator('revenue') }}</th><th (click)="sortBy('units')">Units Sold {{ sortIndicator('units') }}</th><th (click)="sortBy('orderCount')">Orders {{ sortIndicator('orderCount') }}</th><th (click)="sortBy('avgOrderValue')">Avg Order Value {{ sortIndicator('avgOrderValue') }}</th><th (click)="sortBy('topProduct')">Best-Selling Product {{ sortIndicator('topProduct') }}</th><th>Trend vs {{ selectedMonth() ? 'Previous Month' : 'Last Upload' }}</th><th></th></tr></thead><tbody>
        @for (row of displayedRows(); track row.city; let index = $index) {
          <tr [class.row-top]="row.tier === 'top'" [class.row-low]="row.tier === 'low'">
            <td>{{ index + 1 }}</td><td>{{ row.city }}</td><td>{{ money(row.revenue) }}</td><td>{{ row.units }}</td>
            <td>{{ row.orderCount ?? 'N/A' }}</td>
            <td>@if (row.avgOrderValue === undefined) { <span class="na">n/a</span> } @else { {{ money(row.avgOrderValue) }} }</td>
            <td>{{ row.topProduct || 'No data' }}</td>
            <td><span [class.na]="row.revenueChangePct === null || row.revenueChangePct === undefined" [class.trend-up]="(row.revenueChangePct ?? 0) > 0" [class.trend-down]="(row.revenueChangePct ?? 0) < 0">{{ trend(row) }}</span></td>
            <td>@if (isAdmin() && !isFocused() && !selectedMonth()) { <button class="delete-btn" [class.confirming]="pendingDelete() === row.city" (click)="deleteCity(row)">{{ pendingDelete() === row.city ? 'Confirm?' : '🗑️' }}</button> }</td>
          </tr>
        }
      </tbody></table>
      @if (!displayedRows().length) { <p class="muted">{{ emptyMessage() }}</p> }
    </section>
    }
    } @else if (view() === 'product') {
    @if (!modern()) {
    <section class="controls">
      <label class="filter-label" for="productSearch">Product</label>
      <input id="productSearch" class="styled-select" type="search" aria-label="Search products" placeholder="Search a product, e.g. Stainless Spoon" [value]="productQuery()" (input)="onProductSearch($event)">
      <select id="productPick" class="styled-select" aria-label="Product" [value]="selectedProduct() ? selectedProductKey() : ''" (change)="onProductPick($event)">
        <option value="" [selected]="!selectedProduct()">All products</option>
        @for (p of dropdownProducts(); track productKey(p)) { <option [value]="productKey(p)" [selected]="productKey(p) === selectedProductKey()">{{ productOptionLabel(p) }}</option> }
      </select>
      <span class="muted">{{ listedProducts().length }} of {{ feederProductRows().length }} products{{ ui.focusedBrand() ? ' of ' + ui.focusedBrand() : '' }}</span>
    </section>
    }
    @if (selectedProduct(); as product) {
      <section class="cards">
        <div class="card"><div class="card-label">Total Revenue</div><div class="card-value">{{ money(product.revenue) }}</div></div>
        <div class="card"><div class="card-label">Units Sold</div><div class="card-value">{{ product.units }}</div></div>
        <div class="card"><div class="card-label">Orders</div><div class="card-value">{{ product.orderCount }}</div></div>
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
      <section class="legend">
        <span class="legend-item"><span class="dot dot-top"></span> Top 25% cities</span>
        <span class="legend-item"><span class="dot dot-low"></span> Bottom 25% cities</span>
      </section>
      <section class="table-wrap table-flat">
        <h3>{{ product.productName }}@if (product.brandName) { <span class="muted"> ({{ product.brandName }})</span> } - revenue by city</h3>
        <p class="muted">Showing all {{ product.cities.length }} cities.</p>
        <table id="productCityTable"><thead><tr><th>Rank</th><th (click)="sortProductCitiesBy('city')">City {{ productCityIndicator('city') }}</th><th (click)="sortProductCitiesBy('revenue')">Revenue {{ productCityIndicator('revenue') }}</th><th (click)="sortProductCitiesBy('sharePct')">Share of Product Revenue {{ productCityIndicator('sharePct') }}</th><th (click)="sortProductCitiesBy('units')">Units Sold {{ productCityIndicator('units') }}</th><th (click)="sortProductCitiesBy('orderCount')">Orders {{ productCityIndicator('orderCount') }}</th><th (click)="sortProductCitiesBy('avgOrderValue')">Avg Order Value {{ productCityIndicator('avgOrderValue') }}</th></tr></thead><tbody>
          @for (row of displayedProductCities(); track row.city; let index = $index) {
            <tr [class.row-top]="row.tier === 'top'" [class.row-low]="row.tier === 'low'"><td>{{ index + 1 }}</td><td>{{ row.city }}</td><td>{{ money(row.revenue) }}</td><td>{{ row.sharePct }}%</td><td>{{ row.units }}</td><td>{{ row.orderCount ?? 'N/A' }}</td><td>@if (row.avgOrderValue === undefined) { <span class="na">N/A</span> } @else { {{ money(row.avgOrderValue) }} }</td></tr>
          }
        </tbody><tfoot><tr><td></td><td><strong>Total</strong></td><td><strong>{{ money(product.revenue) }}</strong></td><td><strong>100%</strong></td><td><strong>{{ product.units }}</strong></td><td><strong>{{ product.orderCount }}</strong></td><td><strong>{{ money(productAov()) }}</strong></td></tr></tfoot></table>
        @if (!displayedProductCities().length) { <p class="muted">No city-level sales recorded for this product.</p> }
      </section>
    } @else if (!modern()) {
      <p class="muted brand-note">Pick a product from the dropdown above (or click one in the list below) to see its revenue in every city.</p>
    }
    <section class="table-wrap">
      <h3>All products</h3>
      @if (!modern()) { <p class="muted">Click a product to see its city-wise revenue. Orders are orders that contain the product.</p> }
      <table id="productListTable"><thead><tr><th>Rank</th><th (click)="sortProductsBy('productName')">Product {{ productSortIndicator('productName') }}</th><th>Brand</th><th (click)="sortProductsBy('revenue')">Revenue {{ productSortIndicator('revenue') }}</th><th (click)="sortProductsBy('units')">Units Sold {{ productSortIndicator('units') }}</th><th (click)="sortProductsBy('orderCount')">Orders {{ productSortIndicator('orderCount') }}</th><th (click)="sortProductsBy('avgOrderValue')">Avg Order Value {{ productSortIndicator('avgOrderValue') }}</th><th (click)="sortProductsBy('topCity')">Top City {{ productSortIndicator('topCity') }}</th></tr></thead><tbody>
        @for (row of listedProducts(); track row.productName + '::' + row.brandName; let index = $index) {
          <tr (click)="selectProduct(row)" [style.cursor]="'pointer'" [style.font-weight]="isSelectedProduct(row) ? '700' : '400'"><td>{{ index + 1 }}</td><td>{{ isSelectedProduct(row) ? '> ' : '' }}{{ row.productName }}</td><td>{{ row.brandName || '-' }}</td><td>{{ money(row.revenue) }}</td><td>{{ row.units }}</td><td>{{ row.orderCount }}</td><td>{{ money(row.avgOrderValue) }}</td><td>{{ row.topCity || 'No data' }}</td></tr>
        }
      </tbody></table>
      @if (!listedProducts().length) { <p class="muted">No products found. Upload the sales report, or clear the search box.</p> }
    </section>
    } @else {
    <app-product-months />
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
  /** Modern look: the view switch and filters sit in the header as one strip of icons. */
  readonly modern = computed(() => this.ui.look() === 'modern');
  /** Month by month: its search and filter icons are drawn in this page's title row (Modern). */
  readonly pm = viewChild(ProductMonthsComponent);
  /** Modern view switch: the sliding line under the active label (left / right insets in px inside the strip). */
  private readonly mdViews = viewChild<ElementRef<HTMLElement>>('mdViews');
  readonly indL = signal(0);
  readonly indR = signal(0);
  readonly indFwd = signal(true);
  readonly indReady = signal(false);
  private readonly indEffect = effect(() => {
    this.view();
    if (!this.modern() || !this.mdViews()) return;
    setTimeout(() => this.placeInd());
  });

  @HostListener('window:resize')
  placeInd() {
    const box = this.mdViews()?.nativeElement;
    const label = box?.querySelector('button.on span') as HTMLElement | null;
    if (!box || !label) return;
    const left = label.offsetLeft;
    const right = box.clientWidth - (left + label.offsetWidth);
    this.indFwd.set(left >= this.indL());
    this.indL.set(left);
    this.indR.set(right);
    // No slide on the first placement, only when switching
    if (!this.indReady()) setTimeout(() => this.indReady.set(true), 50);
  }

  /** "2026-11" -> "Nov 2026" for the month filter's label. */
  monthName(key: string) {
    const m = this.monthOptions().find((o) => o.monthKey === key);
    return m ? m.label.replace(/^(\w{3})\w*/, '$1') : key;
  }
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
  readonly sortKey = signal<keyof CityRow>('revenue');
  readonly sortAsc = signal(false);
  private initialized = false;
  private timer?: ReturnType<typeof setTimeout>;
  private undoStack: { cityRows: CityRow[]; historySnapshots: unknown[] }[] = [];

  constructor() {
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
  setView(view: 'city' | 'product' | 'months') {
    if (view === this.view()) return;
    // Modern: the tables' card shows a short loading preview while the new view comes in
    if (this.modern()) {
      clearTimeout(this.switchTimer);
      this.switching.set(true);
      this.switchTimer = setTimeout(() => this.switching.set(false), 550);
    }
    this.view.set(view);
  }
  readonly switching = signal(false);
  private switchTimer: ReturnType<typeof setTimeout> | undefined;
  readonly pageTitle = computed(() => (this.view() === 'months' ? 'Sales by month' : this.view() === 'product' ? 'Sales by product' : 'Sales by city'));
  selectMonth(event: Event) { this.selectedMonth.set((event.target as HTMLSelectElement).value); void this.load(); }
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
  productKey(product: ProductSalesRow) { return `${product.productName}::${product.brandName ?? ''}`; }
  isSelectedProduct(product: ProductSalesRow) { return this.productKey(product) === this.selectedProductKey(); }
  selectProduct(product: ProductSalesRow) { this.selectedProductKey.set(this.productKey(product)); }
  /** Dropdown pick; the empty option ("All products") clears the selection. */
  onProductPick(event: Event) { this.selectedProductKey.set((event.target as HTMLSelectElement).value); }
  /** Product name; with no brand picked in the sidebar the brand is added so two brands' same-named products stay apart. */
  productOptionLabel(product: ProductSalesRow) { return !this.ui.focusedBrand() && product.brandName ? `${product.productName} (${product.brandName})` : product.productName; }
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
    this.selectedMonth.set(''); // show what was just uploaded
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
      this.selectedMonth.set('');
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
