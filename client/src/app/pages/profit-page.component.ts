import { Component, HostListener, computed, effect, inject, signal, untracked } from '@angular/core';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { money, number } from '../core/formatters';
import { ProfitGroup, ProfitProductField, ProfitSettings, ProfitView, ProfitViewInputProduct } from '../core/models';
import { UiStateService } from '../core/ui-state.service';
import { UploadBoxComponent, UploadRun } from '../shared/upload-box.component';

const SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Net profit or loss for the brand picked in the sidebar, for any mix of months, products and cities. Admin only.
 * Sales come from the monthly sales uploads, ad spend from the Advertising uploads; COGS, GST %, commission %,
 * the per-unit fees and the monthly other expenses are typed here. The maths is in parser/profitView.js.
 */
@Component({
  selector: 'app-profit-page',
  imports: [UploadBoxComponent],
  template: `
    <header class="topbar">
      <div class="topbar-left"><div><h1>@if (modern()) { <span class="md-qwrap"><span class="md-q">Profit</span></span> } @else { Profit }</h1>@if (!modern()) { <span class="muted">{{ brand() || 'Pick a brand' }}</span> }</div></div>
      @if (isAdmin() && brand()) {
        <div class="topbar-right rx-top-acts">
          <label class="rx-switch-row" title="Turn off to leave the Advertising spend out of the costs">
            <button type="button" role="switch" class="rx-sw" [class.on]="includeAds()" [attr.aria-checked]="includeAds()" aria-label="Include ad spend" (click)="toggleAds()"></button>Include ad spend
          </label>
          <button type="button" class="rx-btn" (click)="openDrawer('product')">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"></path></svg>Edit costs
          </button>
          <app-upload-box label="Upload listing report" tooltip="Blinkit Product Listing report: fills MRP, selling price and commission %" accept=".xlsx,.xls" [run]="uploadRun" />
        </div>
      }
    </header>
    <div class="upload-status" [class.success]="statusType() === 'success'" [class.error]="statusType() === 'error'">{{ status() }}</div>
    @if (modern() && isAdmin() && brand() && data()?.available?.months?.length) { @if (data(); as d) {
      <section class="cards mdx-kpis"><div class="card"><div class="card-label">Net profit · {{ periodLabel() }}</div><div class="card-value">{{ signed(d.totals.profit) }}</div></div><div class="card"><div class="card-label">Margin</div><div class="card-value">{{ percent(d.totals.marginPct) }}</div></div><div class="card"><div class="card-label">Net sales</div><div class="card-value">{{ money(d.totals.net, 0) }}</div></div><div class="card"><div class="card-label">Costs</div><div class="card-value">{{ money(totalCosts(), 0) }}</div></div></section>
    } }

    @if (!isAdmin()) {
      <section class="overview-empty"><h2>Admins only</h2><p class="muted">Profit and cost figures are visible to admins.</p></section>
    } @else if (!brand()) {
      <section class="overview-empty"><h2>Choose a brand</h2><p class="muted">Profit is shown for one brand at a time. Pick a brand in the sidebar.</p></section>
    } @else {
    <div class="rx">
    @if (data(); as d) {
      @if (!d.available.months.length) {
        <section class="rx-card rx-empty">
          <h2>No monthly sales for {{ brand() }}</h2>
          <p class="rx-muted">Upload the monthly sales reports on the Trends tab first. Profit is worked out from them.</p>
        </section>
      } @else {
        <section class="rx-card rx-filters" aria-label="Filters">
          <span class="rx-eyebrow">Months</span>
          <div class="rx-months" role="group" aria-label="Months to include">
            @for (m of d.available.months; track m.monthKey) {
              <button type="button" class="rx-mchip" [class.on]="isMonthOn(m.monthKey)" [attr.aria-pressed]="isMonthOn(m.monthKey)" (click)="toggleMonth(m.monthKey)" [title]="m.partial ? m.label + ' (partial month)' : m.label">{{ m.label }}@if (m.partial) { <i class="rx-partial" aria-hidden="true"></i> }</button>
            }
          </div>
          <span class="rx-grow"></span>
          <div class="feeder-picker">
            <button type="button" class="rx-btn rx-sm feeder-picker-btn" [attr.aria-expanded]="menu() === 'products'" (click)="openMenu('products')">Products: {{ shownProductCount() }} of {{ productNames().length }} <span aria-hidden="true">▾</span></button>
            @if (menu() === 'products') {
              <div class="feeder-menu" role="group" aria-label="Products to include">
                <div class="feeder-menu-actions"><button type="button" (click)="selectAllProducts()">Select all</button><button type="button" (click)="clearProducts()">Clear all</button></div>
                @for (name of productNames(); track name) {
                  <label class="feeder-option"><input type="checkbox" [checked]="isProductOn(name)" (change)="toggleProduct(name)"><span>{{ name }}</span></label>
                }
              </div>
            }
          </div>
          <div class="feeder-picker">
            <button type="button" class="rx-btn rx-sm feeder-picker-btn" [attr.aria-expanded]="menu() === 'cities'" (click)="openMenu('cities')">Cities: {{ shownCityCount() }} of {{ cityNames().length }} <span aria-hidden="true">▾</span></button>
            @if (menu() === 'cities') {
              <div class="feeder-menu" role="group" aria-label="Cities to include">
                <div class="feeder-menu-actions"><button type="button" (click)="selectAllCities()">Select all</button><button type="button" (click)="clearCities()">Clear all</button></div>
                @for (name of cityNames(); track name) {
                  <label class="feeder-option"><input type="checkbox" [checked]="isCityOn(name)" (change)="toggleCity(name)"><span>{{ name }}</span></label>
                }
              </div>
            }
          </div>
          @if (productFilter() !== null || cityFilter() !== null) { <button type="button" class="rx-btn rx-sm" (click)="resetSlice()">Show everything</button> }
        </section>

        <div class="rx-grid">
          <section class="rx-card rx-s5 rx-rise pr-hero" aria-label="Net profit">
            <div class="rx-head"><span class="rx-eyebrow">Net profit · {{ periodLabel() }}</span>
              @if (vsPrev(); as v) { <span class="rx-chip" [class.rx-ok]="v.pct >= 0" [class.rx-bad]="v.pct < 0">{{ v.pct >= 0 ? '▲' : '▼' }} {{ v.text }} vs {{ v.label }}</span> }
            </div>
            <div class="pr-big" [class.rx-down]="d.totals.profit < 0">{{ signed(d.totals.profit) }}</div>
            <div class="pr-chips">
              <span class="rx-chip">Margin <b>{{ percent(d.totals.marginPct) }}</b></span>
              <span class="rx-chip">Net sales <b>{{ money(d.totals.net, 0) }}</b></span>
              <span class="rx-chip">Costs <b>{{ money(totalCosts(), 0) }}</b></span>
            </div>
            <p class="pr-kept">{{ keptLine() }}</p>
            @if (trendBars().length > 1) {
              <div class="pr-bars" role="group" aria-label="Profit by month (click one to show only that month)">
                <div class="pr-zero" [style.top.%]="zeroLine()"></div>
                @for (b of trendBars(); track b.key; let i = $index) {
                  <button type="button" class="pr-bar" [class.on]="b.on" [title]="b.tip" [attr.aria-label]="b.tip" (click)="onlyMonth(b.key)">
                    <span class="pr-fill" [class.neg]="b.neg" [style.top.%]="b.top" [style.height.%]="b.h" [style.animation-delay.s]="i * 0.04"></span>
                    <span class="pr-ml">{{ b.label }}</span>
                  </button>
                }
              </div>
            }
          </section>

          <section class="rx-card rx-s7 rx-rise" style="animation-delay: .06s" aria-label="Where the money went">
            <div class="rx-head"><h3>Where the money went</h3><span class="rx-eyebrow">{{ periodLabel() }}</span></div>
            <p class="rx-sub">From what shoppers paid to what you kept. Red steps are costs. Hover a step for its share.</p>
            <div class="pr-wf">
              @for (w of walk(); track w.label; let i = $index) {
                <div class="pr-wfc" [class.last]="w.kind === 'result'" [title]="w.tip">
                  <div class="pr-wfb" [class]="'pr-wfb pr-' + w.kind" [style.bottom.%]="w.bottom" [style.height.%]="w.h" [style.animation-delay.s]="0.08 + i * 0.05"></div>
                  <div class="pr-wfv" [style.bottom]="'calc(' + (w.bottom + w.h) + '% + 4px)'">{{ w.value }}</div>
                  <div class="pr-wfl">{{ w.label }}</div>
                </div>
              }
            </div>
            @if (hundred().length) {
              <div class="rx-eyebrow" style="margin-top: 4px">Of every ₹100 of net sales</div>
              <div class="pr-per">
                @for (p of hundred(); track p.name) { <span [style.flex-grow]="p.share" [style.background]="p.color" [title]="p.name + ': ₹' + p.text">{{ p.share >= 4 ? '₹' + p.text : '' }}</span> }
              </div>
              <div class="pr-legend">@for (p of hundred(); track p.name) { <span><i [style.background]="p.color"></i>{{ p.name }} ₹{{ p.text }}</span> }</div>
            }
          </section>

          @if (insight(); as ins) {
            <section class="rx-card rx-s12 rx-rise pr-ins" style="animation-delay: .1s" aria-label="What changed">
              <div class="rx-insight">
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18h6M10 22h4M12 2a7 7 0 0 0-4 12.7V17h8v-2.3A7 7 0 0 0 12 2z"></path></svg>
                <span><b>{{ ins.head }}</b> {{ ins.body }}</span>
              </div>
            </section>
          }

          <section class="rx-card rx-s8 rx-rise" style="animation-delay: .14s" aria-label="Breakdown">
            <div class="rx-head">
              <h3>{{ group() === 'month' ? 'Month by month' : 'Who makes money' }}</h3>
              <div class="rx-seg" role="group" aria-label="Break down by">
                <button type="button" [class.on]="group() === 'product'" [attr.aria-pressed]="group() === 'product'" (click)="setGroup('product')">Products</button>
                <button type="button" [class.on]="group() === 'city'" [attr.aria-pressed]="group() === 'city'" (click)="setGroup('city')">Cities</button>
                <button type="button" [class.on]="group() === 'month'" [attr.aria-pressed]="group() === 'month'" (click)="setGroup('month')">Months</button>
              </div>
            </div>
            <p class="rx-sub">{{ group() === 'month' ? 'In date order.' : 'Ranked by profit.' }} The bar is the margin: green right of the line, red left of it.</p>
            @if (ranked().length || d.notes.leftOutProducts.length) {
              <div class="pr-rank">
                <div class="pr-row pr-rh"><span>#</span><span>{{ groupColumn() }}</span><span>Margin</span><span class="rx-n">Net sales</span><span class="rx-n">Profit</span></div>
                @for (r of ranked(); track r.key; let i = $index) {
                  <div class="pr-row">
                    <span class="pr-rk">{{ i + 1 }}</span>
                    <span class="rx-fit" [title]="r.label">{{ r.label }}@if (r.partial) { <span class="rx-dim"> · partial</span> }@if (r.adMissing && includeAds()) { <span class="rx-dim"> · no ad upload</span> }</span>
                    <span class="pr-mcell"><span class="pr-track"><span class="pr-mid"></span><span class="pr-mfill" [class.neg]="(r.marginPct ?? 0) < 0" [style.width.%]="marginWidth(r.marginPct)"></span></span><span class="rx-mono pr-mtx">{{ percent(r.marginPct) }}</span></span>
                    <span class="rx-n rx-muted">{{ money(r.net, 0) }}</span>
                    <span class="rx-n" [class.rx-up]="r.profit > 0" [class.rx-down]="r.profit < 0">{{ signed(r.profit) }}</span>
                  </div>
                }
                @if (group() === 'product') {
                  @for (u of d.notes.leftOutProducts; track u.productName) {
                    <div class="pr-row">
                      <span class="pr-rk">–</span>
                      <span class="rx-fit" [title]="u.productName">{{ u.productName }}</span>
                      <button type="button" class="pr-need" (click)="openDrawer('product')">
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M12 8v5M12 16h.01"></path></svg>Add COGS to see profit
                      </button>
                      <span class="rx-n rx-muted">{{ money(u.gross, 0) }} gross</span>
                      <span class="rx-n rx-dim">—</span>
                    </div>
                  }
                }
              </div>
            } @else {
              <div class="rx-empty"><h2>Nothing matches these filters</h2><p class="rx-muted">Pick at least one product and one city, or press "Show everything".</p></div>
            }
            <button type="button" class="rx-btn rx-sm pr-more" [attr.aria-expanded]="showTable()" (click)="showTable.set(!showTable())">{{ showTable() ? 'Hide' : 'Show' }} every cost column</button>
            @if (showTable() && d.rows.length) {
              <div class="rx-scroll">
                <table class="rx-table" id="profitViewTable">
                  <thead><tr>
                    <th>{{ groupColumn() }}</th><th class="rx-n">Units</th><th class="rx-n">Gross sales</th><th class="rx-n">GST</th><th class="rx-n">Net sales</th>
                    @if (d.totals.leftOut > 0) { <th class="rx-n">No COGS yet</th> }
                    <th class="rx-n">COGS</th><th class="rx-n">Blinkit fees</th><th class="rx-n">Storage</th><th class="rx-n">{{ adsHeader() }}</th><th class="rx-n">{{ otherHeader() }}</th><th class="rx-n">Net profit / loss</th><th class="rx-n">Margin</th>
                    @if (group() === 'month') { <th class="rx-n">Sales change</th> }
                  </tr></thead>
                  <tbody>
                    @for (r of d.rows; track r.key) {
                      <tr>
                        <td>{{ r.label }}{{ r.partial ? '*' : '' }}{{ r.adMissing && includeAds() ? '†' : '' }}</td>
                        <td class="rx-n">{{ number(r.units) }}</td><td class="rx-n">{{ money(r.gross, 0) }}</td><td class="rx-n">{{ money(r.gst, 0) }}</td><td class="rx-n">{{ money(r.net, 0) }}</td>
                        @if (d.totals.leftOut > 0) { <td class="rx-n">{{ r.leftOut ? '-' + money(r.leftOut, 0) : '-' }}</td> }
                        <td class="rx-n">{{ money(r.cogs, 0) }}</td><td class="rx-n">{{ money(r.fees, 0) }}</td><td class="rx-n">{{ money(r.storage, 0) }}</td><td class="rx-n">{{ money(r.ads, 0) }}</td><td class="rx-n">{{ money(r.other, 0) }}</td>
                        <td class="rx-n" [class.rx-up]="r.profit > 0" [class.rx-down]="r.profit < 0">{{ signed(r.profit) }}</td>
                        <td class="rx-n">{{ percent(r.marginPct) }}</td>
                        @if (group() === 'month') { <td class="rx-n">{{ change(r.changeGrossPct) }}</td> }
                      </tr>
                    }
                    <tr class="rx-total">
                      <td>Total</td><td class="rx-n">{{ number(d.totals.units) }}</td><td class="rx-n">{{ money(d.totals.gross, 0) }}</td><td class="rx-n">{{ money(d.totals.gst, 0) }}</td><td class="rx-n">{{ money(d.totals.net, 0) }}</td>
                      @if (d.totals.leftOut > 0) { <td class="rx-n">-{{ money(d.totals.leftOut, 0) }}</td> }
                      <td class="rx-n">{{ money(d.totals.cogs, 0) }}</td><td class="rx-n">{{ money(d.totals.fees, 0) }}</td><td class="rx-n">{{ money(d.totals.storage, 0) }}</td><td class="rx-n">{{ money(d.totals.ads, 0) }}</td><td class="rx-n">{{ money(d.totals.other, 0) }}</td>
                      <td class="rx-n" [class.rx-up]="d.totals.profit > 0" [class.rx-down]="d.totals.profit < 0">{{ signed(d.totals.profit) }}</td>
                      <td class="rx-n">{{ percent(d.totals.marginPct) }}</td>
                      @if (group() === 'month') { <td></td> }
                    </tr>
                  </tbody>
                </table>
              </div>
              <p class="rx-foot">Net profit = net sales{{ d.totals.leftOut > 0 ? ' − no-COGS sales' : '' }} − COGS − Blinkit fees (commission, inward, fulfilment) − storage − ad spend − other expenses. Every number is rounded to the rupee and the rows add up to the total.</p>
              <p class="rx-foot">Ad spend and other expenses belong to the whole brand. Each month's amount is shared across products and cities by their sales (only products with a COGS take a share), so the rows add up to the brand's full profit.</p>
            }
            @if (d.notes.partialMonths.length) { <p class="rx-foot">Partial month ({{ d.notes.partialMonths.join(', ') }}): the uploaded orders don't cover every day of it.</p> }
            @if (d.notes.adMissingMonths.length && includeAds()) { <p class="rx-foot">No advertising upload for {{ d.notes.adMissingMonths.join(', ') }}, so ad spend counts as ₹0 there.</p> }
            @if (d.notes.cityGapMonths.length) { <p class="rx-foot">City split is not stored for {{ d.notes.cityGapMonths.join(', ') }}, so that month is left out while a city is picked. Re-upload that month's sales report to get it.</p> }
            @for (u of d.notes.unallocated; track u.monthKey) { <p class="rx-foot">{{ u.label }}: ads {{ money(u.ads, 0) }} and other expenses {{ money(u.other, 0) }} are not in the profit, because no product sold that month has a COGS yet.</p> }
          </section>

          <section class="rx-card rx-s4 rx-rise" style="animation-delay: .18s" aria-label="How sure is this number">
            <div class="rx-head"><h3>How sure is this number?</h3></div>
            <div class="pr-sure">
              <div class="rx-ring" [style.width.px]="92" [style.height.px]="92" [style.background]="'conic-gradient(var(--rx-sky) ' + (sure().pct * 3.6) + 'deg, var(--rx-in2) 0)'">
                <div style="width: 72px; height: 72px"><b class="pr-sure-n">{{ sure().pct }}%</b><span class="rx-dim" style="font-size: 10.5px">complete</span></div>
              </div>
              <p class="rx-muted">{{ sure().pct === 100 ? 'Everything the profit needs is in. This number is exact to the rupee.' : 'Fill the gaps below and the profit for ' + periodLabel() + ' is exact to the rupee.' }}</p>
            </div>
            @for (c of sure().items; track c.text) {
              <div class="pr-chk">
                <span class="pr-ci" [class.ok]="c.ok">
                  @if (c.ok) { <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg> }
                  @else { <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" aria-hidden="true"><path d="M12 6v7M12 18h.01"></path></svg> }
                </span>
                <span class="pr-ct">{{ c.text }}</span>
                @if (!c.ok && c.fix) { <button type="button" class="pr-fix" (click)="openDrawer(c.fix)">Fix</button> }
              </div>
            }
            <details class="pr-adds">
              <summary>Does it add up?</summary>
              <ul>
                @for (c of d.checks; track c.id) {
                  <li><span [class.rx-up]="c.ok" [class.rx-down]="!c.ok">{{ c.ok ? '✓' : '✗' }}</span> {{ c.label }}: {{ money(c.actual, 0) }}{{ c.ok ? '' : ' (expected ' + money(c.expected, 0) + ')' }}</li>
                }
                @if (d.includeAds) {
                  <li>Ad spend in this selection: {{ money(d.brandCosts.adSpend, 0) }}{{ d.brandCosts.wholeBrand && d.brandCosts.adSpendExact !== null ? ' (Advertising tab: ' + money(d.brandCosts.adSpendExact, 2) + ', rounded to the rupee)' : ' (brand total for these months; this slice carries its share)' }}</li>
                } @else {
                  <li>Ad spend is switched off at the top, so it is not in the costs.</li>
                }
                <li>Other expenses for these months: {{ money(d.brandCosts.otherCosts, 0) }}{{ d.brandCosts.wholeBrand ? '' : ' (brand total; this slice carries its share)' }}</li>
              </ul>
            </details>
          </section>

          <section class="rx-card rx-s12 rx-rise pr-listing" style="animation-delay: .22s" aria-label="Catalogue and fees">
            <div class="pr-fold">
              <span class="pr-ficon" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"></path><path d="M7.5 7.5h.01"></path></svg></span>
              <span class="pr-ftx"><b>Catalogue and fees</b><span class="rx-muted">MRP, selling price and Blinkit's cut per product. Feeds the report's "Catalogue and fee structure" section and never changes the profit above.</span></span>
              @if (missingPrices() > 0) { <span class="rx-chip rx-warn"><i></i>{{ missingPrices() }} {{ missingPrices() === 1 ? 'price' : 'prices' }} missing</span> }
              <button type="button" class="rx-btn rx-sm" [attr.aria-expanded]="showListing()" (click)="showListing.set(!showListing())">{{ showListing() ? 'Hide' : 'Show' }}</button>
            </div>
            @if (showListing()) {
              @if (d.inputs.products.length) {
                <div class="rx-scroll listing-scroll">
                  <table class="rx-table listing-table">
                    <thead><tr><th>Product</th><th>MRP ₹</th><th>Selling price ₹</th><th>Commission %</th><th class="rx-n">Discount</th><th class="rx-n">Fees % of price</th></tr></thead>
                    <tbody>
                      @for (p of d.inputs.products; track p.productName) {
                        <tr>
                          <td>{{ p.productName }}</td>
                          <td><input type="number" min="0" step="any" class="rx-input" [value]="p.mrp ?? ''" [attr.aria-label]="'MRP for ' + p.productName" (change)="saveProductField(p, 'mrp', $event)"></td>
                          <td><input type="number" min="0" step="any" class="rx-input" [class.rx-miss]="p.sellingPrice === null" [value]="p.sellingPrice ?? ''" [attr.aria-label]="'Selling price for ' + p.productName" (change)="saveProductField(p, 'sellingPrice', $event)"></td>
                          <td><input type="number" min="0" max="100" step="any" class="rx-input" placeholder="type %" [value]="commissionBox(p)" [attr.title]="p.commissionIsDefault ? 'Not typed yet' : 'Typed commission %'" [attr.aria-label]="'Commission % for ' + p.productName" (change)="saveProductField(p, 'commissionPct', $event)"></td>
                          <td class="rx-n">{{ p.listing.discountPct === null ? '-' : percent(p.listing.discountPct) }}</td>
                          <td class="rx-n" [attr.title]="feesTip(p)">{{ feesCell(p) }}</td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
                <p class="rx-foot">Fees % of price = (commission + fulfilment {{ money(d.inputs.settings.fulfilmentFee, 0) }} + inward {{ money(d.inputs.settings.inwardFee, 0) }}) ÷ selling price. Storage is left out because it depends on how long a unit sits in the warehouse.</p>
              } @else {
                <p class="rx-muted">No products yet. They appear here once the brand's monthly sales are uploaded.</p>
              }
            }
          </section>
        </div>

        @if (drawer(); as tab) {
          <div class="rx-drawer-scrim" (click)="drawer.set('')"></div>
          <aside class="rx-drawer" role="dialog" aria-modal="true" aria-label="Edit costs">
            <div class="rx-head"><h2 style="font-size: 17px">Edit costs</h2><button type="button" class="rx-btn rx-sm" (click)="drawer.set('')">Close</button></div>
            <p class="rx-sub" style="margin: 0">Your own numbers (the brand supplies them). Each box saves when you press Enter or click away, and the profit updates at once.</p>
            <div class="rx-seg" role="group" aria-label="Which costs">
              <button type="button" [class.on]="tab === 'product'" (click)="drawer.set('product')">Per product</button>
              <button type="button" [class.on]="tab === 'month'" (click)="drawer.set('month')">Per month</button>
              <button type="button" [class.on]="tab === 'defaults'" (click)="drawer.set('defaults')">Defaults</button>
            </div>
            @if (tab === 'product') {
              <div class="rx-scroll">
                <table class="rx-table">
                  <thead><tr><th>Product</th><th class="rx-n">Units</th><th>COGS ₹ / unit</th><th>GST %</th><th>Commission %</th></tr></thead>
                  <tbody>
                    @for (p of d.inputs.products; track p.productName) {
                      <tr>
                        <td class="pr-dname">{{ p.productName }}@if (!p.hasCogs) { <span class="rx-warn-t"> · needs COGS</span> }</td>
                        <td class="rx-n">{{ number(p.units) }}</td>
                        <td><input type="number" min="0" step="any" class="rx-input" [class.rx-miss]="!p.hasCogs" placeholder="required" [value]="p.cogs ?? ''" [attr.aria-label]="'COGS per unit for ' + p.productName" (change)="saveProductField(p, 'cogs', $event)"></td>
                        <td><input type="number" min="0" max="100" step="any" class="rx-input" [value]="p.taxPct" [attr.title]="p.taxIsDefault ? 'Default GST %' : 'Typed GST %'" [attr.aria-label]="'GST % for ' + p.productName" (change)="saveProductField(p, 'taxPct', $event)"></td>
                        <td><input type="number" min="0" max="100" step="any" class="rx-input" [value]="p.commissionPct" [attr.title]="p.commissionIsDefault ? 'Default commission %' : 'Typed commission %'" [attr.aria-label]="'Commission % for ' + p.productName" (change)="saveProductField(p, 'commissionPct', $event)"></td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            } @else if (tab === 'month') {
              <p class="rx-foot" style="margin: 0">Rent, salary, transport and other costs for the whole brand.</p>
              <table class="rx-table">
                <thead><tr><th>Month</th><th>Other expenses ₹</th></tr></thead>
                <tbody>
                  @for (m of d.inputs.otherCosts; track m.monthKey) {
                    <tr><td>{{ m.label }}{{ m.partial ? ' (partial)' : '' }}</td><td><input type="number" min="0" step="any" class="rx-input" [value]="m.amount" [attr.aria-label]="'Other expenses for ' + m.label" (change)="saveOtherCost(m, $event)"></td></tr>
                  }
                </tbody>
              </table>
            } @else {
              <p class="rx-foot" style="margin: 0">Used for every product unless typed under Per product.</p>
              <table class="rx-table">
                <tbody>
                  @for (f of settingFields; track f.key) {
                    <tr><td>{{ f.label }}</td><td style="width: 140px"><input type="number" min="0" step="any" class="rx-input" [value]="d.inputs.settings[f.key]" [attr.aria-label]="f.label" (change)="saveSetting(f.key, $event)"></td></tr>
                  }
                </tbody>
              </table>
              <p class="rx-foot">Storage: Blinkit charges ₹1 per unit per day, so ₹30 assumes a unit sits 30 days. It is a rough number: change it when you know better.</p>
            }
          </aside>
        }
      }
    } @else if (loading()) {
      <div class="rx-loading" aria-label="Loading profit"><div class="rx-skel rx-s5"></div><div class="rx-skel rx-s7"></div><div class="rx-skel rx-s8"></div><div class="rx-skel rx-s4"></div></div>
    }
    </div>
    }
  `,
})
export class ProfitPageComponent {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  readonly ui = inject(UiStateService);
  readonly modern = computed(() => this.ui.look() === 'modern');
  readonly brand = computed(() => this.ui.focusedBrand());
  readonly data = signal<ProfitView | null>(null);
  readonly loading = signal(false);
  readonly status = signal('');
  readonly statusType = signal<'success' | 'error' | ''>('');
  readonly money = money;
  readonly number = number;

  /** What the table is grouped by. */
  readonly group = signal<ProfitGroup>('product');
  /** Months included; empty until the first answer (the server then picks the latest full month). */
  readonly months = signal<string[]>([]);
  /** Names included; null = all of them, [] = none. */
  readonly productFilter = signal<string[] | null>(null);
  readonly cityFilter = signal<string[] | null>(null);
  readonly includeAds = signal(true);
  readonly menu = signal<'' | 'products' | 'cities'>('');
  private requestId = 0;

  readonly settingFields: { key: keyof ProfitSettings; label: string }[] = [
    { key: 'defaultTaxPct', label: 'GST % (default)' },
    { key: 'defaultCommissionPct', label: 'Commission % (default)' },
    { key: 'inwardFee', label: 'Inward ₹ / unit' },
    { key: 'fulfilmentFee', label: 'Fulfilment ₹ / unit' },
    { key: 'storageFee', label: 'Storage ₹ / unit' },
  ];

  readonly productNames = computed(() => (this.data()?.available.products ?? []).map((p) => p.productName));
  readonly cityNames = computed(() => (this.data()?.available.cities ?? []).map((c) => c.city));
  readonly shownProductCount = computed(() => this.productFilter()?.length ?? this.productNames().length);
  readonly shownCityCount = computed(() => this.cityFilter()?.length ?? this.cityNames().length);
  readonly totalCosts = computed(() => {
    const t = this.data()?.totals;
    return t ? t.cogs + t.fees + t.storage + t.ads + t.other : 0;
  });

  /** Profit of every month for the same products, cities and ad switch: feeds the month bars, the change badge and the insight. */
  readonly trend = signal<ProfitView | null>(null);
  readonly showTable = signal(false);
  readonly showListing = signal(false);
  /** The Edit costs side panel and the tab it shows; '' = closed. */
  readonly drawer = signal<'' | 'product' | 'month' | 'defaults'>('');
  private trendKey = '';

  openDrawer(tab: 'product' | 'month' | 'defaults') { this.drawer.set(tab); }
  @HostListener('document:keydown.escape')
  closeDrawer() { this.drawer.set(''); }

  /** "Nov 2026", "Sep – Nov 2026 (3 months)" or "4 months". */
  readonly periodLabel = computed(() => {
    const d = this.data();
    if (!d) return '';
    const keys = d.filters.months;
    const label = (k: string) => d.available.months.find((m) => m.monthKey === k)?.label ?? k;
    if (keys.length === 1) return label(keys[0]);
    const sorted = [...keys].sort();
    const all = d.available.months.map((m) => m.monthKey).sort();
    const a = all.indexOf(sorted[0]), b = all.indexOf(sorted[sorted.length - 1]);
    return b - a + 1 === sorted.length ? `${label(sorted[0])} – ${label(sorted[sorted.length - 1])}` : `${sorted.length} months`;
  });

  /** Month rows of the trend, oldest first. */
  private readonly trendRows = computed(() => [...(this.trend()?.rows ?? [])].sort((a, b) => a.key.localeCompare(b.key)));

  /** Change of net profit against the month before; only when one month is picked and the month before is on file. */
  readonly vsPrev = computed(() => {
    const keys = this.data()?.filters.months ?? [];
    if (keys.length !== 1) return null;
    const rows = this.trendRows();
    const i = rows.findIndex((r) => r.key === keys[0]);
    if (i < 1) return null;
    const cur = rows[i].profit, prev = rows[i - 1].profit;
    if (!prev) return null;
    const pct = ((cur - prev) / Math.abs(prev)) * 100;
    return { pct, text: `${Math.abs(pct).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`, label: SHORT[Number(rows[i - 1].key.slice(5, 7)) - 1] ?? rows[i - 1].label };
  });

  /** Bars above and below a zero line: heights in % of the bar area. */
  readonly trendBars = computed(() => {
    const rows = this.trendRows();
    const on = new Set(this.data()?.filters.months ?? []);
    const max = Math.max(0, ...rows.map((r) => r.profit));
    const min = Math.min(0, ...rows.map((r) => r.profit));
    const span = max - min || 1;
    const zero = (max / span) * 100;
    return rows.map((r) => {
      const h = Math.max((Math.abs(r.profit) / span) * 100, 1.5);
      return {
        key: r.key, on: on.has(r.key), neg: r.profit < 0,
        label: SHORT[Number(r.key.slice(5, 7)) - 1] ?? r.label,
        top: r.profit < 0 ? zero : zero - h, h,
        tip: `${r.label}: ${this.signed(r.profit)} (click to show only this month)`,
      };
    });
  });
  readonly zeroLine = computed(() => {
    const rows = this.trendRows();
    const max = Math.max(0, ...rows.map((r) => r.profit));
    const min = Math.min(0, ...rows.map((r) => r.profit));
    return (max / ((max - min) || 1)) * 100;
  });

  /** The waterfall: gross sales down to net profit. Positions in % of the tallest bar (gross sales). */
  readonly walk = computed(() => {
    const t = this.data()?.totals;
    if (!t || !(t.gross > 0)) return [];
    const top = Math.max(t.gross, t.net);
    const base = t.net - t.leftOut;
    const pc = (v: number) => (v / top) * 100;
    const share = (v: number) => (base > 0 ? ` (${((Math.abs(v) / base) * 100).toLocaleString('en-IN', { maximumFractionDigits: 1 })}% of net sales)` : '');
    const out: { label: string; kind: 'total' | 'cost' | 'result' | 'loss'; bottom: number; h: number; value: string; tip: string }[] = [];
    const total = (label: string, v: number) => out.push({ label, kind: 'total', bottom: 0, h: Math.max(pc(v), 0.8), value: this.compact(v), tip: `${label}: ${money(v, 0)}` });
    let run = t.gross;
    const cost = (label: string, v: number) => {
      if (!(v > 0)) return;
      out.push({ label, kind: 'cost', bottom: Math.max(pc(run - v), 0), h: Math.max(pc(v), 0.8), value: '−' + this.compact(v), tip: `${label}: −${money(v, 0)}${share(v)}` });
      run -= v;
    };
    total('Gross sales', t.gross);
    cost('GST', t.gst);
    total('Net sales', t.net);
    run = t.net;
    cost('No COGS yet', t.leftOut);
    cost('Product cost', t.cogs);
    cost('Blinkit fees', t.fees);
    cost('Storage', t.storage);
    if (this.includeAds()) cost('Ad spend', t.ads);
    cost('Other costs', t.other);
    const p = t.profit;
    out.push({ label: p < 0 ? 'Net loss' : 'Net profit', kind: p < 0 ? 'loss' : 'result', bottom: 0, h: Math.max(pc(Math.abs(p)), 0.8), value: (p < 0 ? '−' : '') + this.compact(Math.abs(p)), tip: `Net profit: ${this.signed(p)}${share(p)}` });
    return out;
  });

  /** Where each ₹100 of net sales (with a COGS) went. Empty when there is nothing to split. */
  readonly hundred = computed(() => {
    const t = this.data()?.totals;
    const base = t ? t.net - t.leftOut : 0;
    if (!t || !(base > 0)) return [];
    const parts: [string, number, string][] = [['Product cost', t.cogs, '#8E96A3'], ['Blinkit fees', t.fees, '#E8B04A'], ['Storage', t.storage, '#C98A5A']];
    if (this.includeAds()) parts.push(['Ad spend', t.ads, '#F0645A']);
    parts.push(['Other', t.other, '#B48AD9']);
    if (t.profit >= 0) parts.push(['Profit', t.profit, '#4AC686']);
    return parts.filter(([, v]) => v > 0).map(([name, v, color]) => {
      const s = (v / base) * 100;
      return { name, share: s, color, text: s.toLocaleString('en-IN', { maximumFractionDigits: s < 10 ? 1 : 0 }) };
    });
  });

  keptLine(): string {
    const t = this.data()?.totals;
    const base = t ? t.net - t.leftOut : 0;
    if (!t || !(base > 0)) return 'Add COGS for your products to see what you keep.';
    const per = (t.profit / base) * 100;
    const txt = Math.abs(per).toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: 2 });
    return per >= 0 ? `You keep ₹${txt} of every ₹100 sold.` : `You lose ₹${txt} on every ₹100 sold.`;
  }

  /** One plain sentence on what moved most against the month before. Rules only, no AI. */
  readonly insight = computed(() => {
    const keys = this.data()?.filters.months ?? [];
    const rows = this.trendRows();
    if (keys.length !== 1) return null;
    const i = rows.findIndex((r) => r.key === keys[0]);
    if (i < 1) return null;
    const cur = rows[i], prev = rows[i - 1];
    const prevName = SHORT[Number(prev.key.slice(5, 7)) - 1] ?? prev.label;
    const diff = cur.profit - prev.profit;
    const head = diff === 0 ? `Profit is the same as ${prevName}.` : `Profit ${diff > 0 ? 'up' : 'down'} ${money(Math.abs(diff), 0)} from ${prevName}.`;
    const salesPct = prev.net > 0 ? ((cur.net - prev.net) / prev.net) * 100 : null;
    const salesText = salesPct === null ? '' : `Net sales ${salesPct >= 0 ? 'grew' : 'fell'} ${Math.abs(salesPct).toFixed(0)}%`;
    // The cost that moved most, measured against what sales alone would explain.
    const ratio = prev.net > 0 ? cur.net / prev.net : 1;
    const costs: [string, number, number][] = [['product cost', cur.cogs, prev.cogs], ['Blinkit fees', cur.fees, prev.fees], ['storage', cur.storage, prev.storage], ['other costs', cur.other, prev.other]];
    if (this.includeAds()) costs.push(['ad spend', cur.ads, prev.ads]);
    const top = costs.map(([n, c, p]) => ({ n, c, p, odd: c - p * ratio })).sort((a, b) => Math.abs(b.odd) - Math.abs(a.odd))[0];
    let body = salesText ? salesText + '.' : '';
    if (top && Math.abs(top.odd) > Math.abs(diff) * 0.25 && Math.abs(top.c - top.p) >= 1) {
      const moved = top.c - top.p;
      body += ` ${top.n.charAt(0).toUpperCase() + top.n.slice(1)} went ${moved > 0 ? 'up' : 'down'} ${money(Math.abs(moved), 0)}`;
      if (top.n === 'ad spend' && moved > 0 && salesPct !== null && salesPct < 0) body += ' while sales fell, so the extra spend did not pay back';
      body += ', the biggest change in costs.';
    }
    return { head, body: body.trim() };
  });

  /** Rows for the ranking: by profit for products and cities, in date order for months. */
  readonly ranked = computed(() => {
    const rows = this.data()?.rows ?? [];
    return this.group() === 'month' ? rows : [...rows].sort((a, b) => b.profit - a.profit);
  });
  /** Bar width from the centre line: 25% margin fills one side. */
  marginWidth(m: number | null) { return m === null ? 0 : Math.min(Math.abs(m) / 25, 1) * 50; }

  /** What the profit still needs to be exact, as a checklist with a % done. */
  readonly sure = computed(() => {
    const d = this.data();
    if (!d) return { pct: 0, items: [] as { text: string; ok: boolean; fix: 'product' | 'month' | '' }[] };
    const picked = new Set(d.filters.months);
    const prods = d.inputs.products;
    const withCogs = prods.filter((p) => p.hasCogs).length;
    const other = d.inputs.otherCosts.filter((m) => picked.has(m.monthKey));
    const otherTyped = other.filter((m) => m.amount > 0).length;
    const items: { text: string; ok: boolean; fix: 'product' | 'month' | '' }[] = [
      { text: `COGS for ${withCogs} of ${prods.length} products`, ok: prods.length > 0 && withCogs === prods.length, fix: 'product' },
      { text: other.length === 1 ? `Other expenses typed for ${other[0].label}` : `Other expenses typed for ${otherTyped} of ${other.length} months`, ok: other.length > 0 && otherTyped === other.length, fix: 'month' },
      { text: d.notes.partialMonths.length ? `Sales cover part of ${d.notes.partialMonths.join(', ')}` : 'Sales cover every day of these months', ok: !d.notes.partialMonths.length, fix: '' },
    ];
    if (this.includeAds()) items.push({ text: d.notes.adMissingMonths.length ? `No ad upload for ${d.notes.adMissingMonths.join(', ')}` : 'Ad spend uploaded for these months', ok: !d.notes.adMissingMonths.length, fix: '' });
    items.push({ text: d.checks.every((c) => c.ok) ? 'Rows add up to the total' : 'Some rows do not add up', ok: d.checks.every((c) => c.ok), fix: '' });
    const pct = Math.round((items.filter((i) => i.ok).length / items.length) * 100);
    return { pct, items };
  });

  readonly missingPrices = computed(() => (this.data()?.inputs.products ?? []).filter((p) => p.sellingPrice === null).length);

  /** 4,12,600 -> "4.13L", 82,500 -> "82.5k", 940 -> "940". */
  compact(v: number) {
    const a = Math.abs(v);
    if (a >= 100000) return (a / 100000).toLocaleString('en-IN', { maximumFractionDigits: 2 }) + 'L';
    if (a >= 1000) return (a / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 }) + 'k';
    return Math.round(a).toLocaleString('en-IN');
  }

  /** Clicking a month bar shows that month alone. */
  onlyMonth(key: string) { this.months.set([key]); void this.load(true); }

  /** Loads every month (as months) when the slice changes, for the bars and the comparisons. */
  private async loadTrend(d: ProfitView) {
    const brand = this.brand();
    const all = d.available.months.map((m) => m.monthKey);
    const key = JSON.stringify([brand, all, this.productFilter(), this.cityFilter(), this.includeAds()]);
    if (key === this.trendKey) return;
    this.trendKey = key;
    try {
      const t = await this.api.profitView(brand, { groupBy: 'month', months: all, products: this.productFilter(), cities: this.cityFilter(), includeAds: this.includeAds() });
      if (key === this.trendKey) this.trend.set(t);
    } catch {
      if (key === this.trendKey) { this.trend.set(null); this.trendKey = ''; }
    }
  }

  constructor() {
    effect(() => {
      this.ui.focusedBrand(); // runs again whenever the brand changes
      untracked(() => {
        // A new brand starts with no filters.
        this.months.set([]);
        this.productFilter.set(null);
        this.cityFilter.set(null);
        this.menu.set('');
        this.trend.set(null);
        this.trendKey = '';
        this.drawer.set('');
        void this.load();
      });
    });
  }

  isAdmin() { return this.auth.can('profit'); }
  signed(value: number) { return value < 0 ? `-${money(-value, 0)}` : money(value, 0); }
  percent(value: number | null) {
    return value === null ? 'n/a' : `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
  }
  change(value: number | null | undefined) {
    if (value === null || value === undefined) return '-';
    return `${value > 0 ? '+' : ''}${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
  }

  groupTitle() { return { month: 'Month by month', product: 'Product by product', city: 'City by city' }[this.group()]; }
  groupColumn() { return { month: 'Month', product: 'Product', city: 'City' }[this.group()]; }
  /** Month rows of the whole brand carry the full amounts; every other row carries a share. */
  private carriesShare() { return this.group() !== 'month' || !(this.data()?.brandCosts.wholeBrand ?? true); }
  adsHeader() { return this.carriesShare() ? 'Ad spend (share)' : 'Ad spend'; }
  otherHeader() { return this.carriesShare() ? 'Other expenses (share)' : 'Other expenses'; }

  /** The commission box of the Listing table: empty while commission is only the 0 default (nothing typed yet). */
  commissionBox(p: ProfitViewInputProduct): number | string {
    return p.commissionIsDefault && p.commissionPct === 0 ? '' : p.commissionPct;
  }
  feesCell(p: ProfitViewInputProduct): string {
    if (p.listing.feesPct !== null) return this.percent(p.listing.feesPct);
    return p.listing.hasPrice ? 'type commission' : '-';
  }
  feesTip(p: ProfitViewInputProduct): string {
    const l = p.listing;
    if (l.feesValue === null || l.commissionValue === null) return '';
    const s = this.data()?.inputs.settings;
    return `Per unit: commission ${money(l.commissionValue, 2)} + fulfilment ${money(s?.fulfilmentFee ?? 0, 2)} + inward ${money(s?.inwardFee ?? 0, 2)} = ${money(l.feesValue, 2)}`;
  }

  scopeText() {
    const d = this.data();
    if (!d) return '';
    const months = d.filters.months.length;
    const slice = d.brandCosts.wholeBrand ? 'the whole brand' : 'the products and cities you picked';
    return `Showing ${slice} across ${months} ${months === 1 ? 'month' : 'months'}.`;
  }

  private setStatus(text: string, type: 'success' | 'error' | '' = '') {
    this.status.set(text);
    this.statusType.set(type);
  }

  private async load(quiet = false) {
    const brand = this.brand();
    const id = ++this.requestId;
    if (!brand || !this.isAdmin()) { this.data.set(null); return; }
    if (!quiet) this.loading.set(true);
    try {
      const result = await this.api.profitView(brand, {
        groupBy: this.group(),
        months: this.months(),
        products: this.productFilter(),
        cities: this.cityFilter(),
        includeAds: this.includeAds(),
      });
      if (id === this.requestId) {
        this.data.set(result);
        this.months.set(result.filters.months); // the server's pick when none was chosen
        void this.loadTrend(result);
      }
    } catch (error) {
      if (id === this.requestId) {
        this.data.set(null);
        this.setStatus((error as Error).message, 'error');
      }
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  setGroup(group: ProfitGroup) { this.group.set(group); void this.load(true); }
  toggleAds() { this.includeAds.set(!this.includeAds()); void this.load(true); }

  isMonthOn(key: string) { return this.months().includes(key); }
  toggleMonth(key: string) {
    const current = this.months();
    if (current.includes(key)) {
      if (current.length === 1) return; // at least one month stays on
      this.months.set(current.filter((m) => m !== key));
    } else {
      this.months.set([...current, key].sort());
    }
    void this.load(true);
  }

  openMenu(which: 'products' | 'cities') { this.menu.set(this.menu() === which ? '' : which); }
  @HostListener('document:click', ['$event'])
  closeMenu(event: Event) {
    const target = event.target as HTMLElement | null;
    if (this.menu() && !target?.closest('.feeder-picker')) this.menu.set('');
  }
  @HostListener('document:keydown.escape')
  @HostListener('window:resize')
  closeMenuOnEscape() { this.menu.set(''); }

  isProductOn(name: string) { const f = this.productFilter(); return f === null || f.includes(name); }
  toggleProduct(name: string) { this.productFilter.set(this.toggled(this.productFilter(), this.productNames(), name)); void this.load(true); }
  selectAllProducts() { this.productFilter.set(null); void this.load(true); }
  clearProducts() { this.productFilter.set([]); void this.load(true); }

  isCityOn(name: string) { const f = this.cityFilter(); return f === null || f.includes(name); }
  toggleCity(name: string) { this.cityFilter.set(this.toggled(this.cityFilter(), this.cityNames(), name)); void this.load(true); }
  selectAllCities() { this.cityFilter.set(null); void this.load(true); }
  clearCities() { this.cityFilter.set([]); void this.load(true); }

  resetSlice() { this.productFilter.set(null); this.cityFilter.set(null); void this.load(true); }

  /** The new filter after ticking or unticking one name; everything ticked counts as "no filter". */
  private toggled(filter: string[] | null, all: string[], name: string): string[] | null {
    const current = filter ?? all;
    const next = current.includes(name) ? current.filter((n) => n !== name) : [...current, name];
    return next.length === all.length ? null : next;
  }

  /** Used by the shared upload boxes (progress, result and errors are shown there). */
  readonly uploadRun: UploadRun = async (file, ctx) => {
    const brand = this.brand();
    if (!brand) throw new Error('Pick a brand first.');
    const result = await this.api.uploadBrandCosts(brand, file, ctx.options);
    const skipped = result.skippedRows ? `, ${result.skippedRows} rows skipped` : '';
    if (result.kind === 'listing') {
      this.trendKey = ''; await this.load(true);
      const sold = new Set((this.data()?.inputs.products ?? []).map((p) => this.nameKey(p.productName)));
      const matched = (result.names ?? []).filter((n) => sold.has(this.nameKey(n))).length;
      const note = matched < result.productCount ? `${result.productCount - matched} not sold yet in this brand's sales, so they are stored but not shown.` : undefined;
      return { type: 'success', text: `Listing report read: ${result.productCount} products${skipped}, ${matched} filled in the table below.`, note };
    }
    this.trendKey = ''; await this.load(true);
    return { type: 'success', text: `Saved costs for ${result.productCount} products${skipped}.` };
  };

  /** Same matching rule as the server: case, spaces and punctuation ignored. */
  private nameKey(name: string) { return String(name ?? '').toLowerCase().replace(/[^a-z0-9]/g, ''); }

  /** Reads a number box: empty -> null (clears), a bad value -> undefined. */
  private readNumber(input: HTMLInputElement): number | null | undefined {
    const text = input.value.trim();
    if (text === '') return null;
    const value = Number(text);
    return Number.isFinite(value) && value >= 0 ? value : undefined;
  }

  async saveProductField(product: ProfitViewInputProduct, field: ProfitProductField, event: Event) {
    const input = event.target as HTMLInputElement;
    const brand = this.brand();
    const value = this.readNumber(input);
    if (!brand) return;
    if (value === undefined) {
      this.setStatus('Type a number of 0 or more.', 'error');
      this.trendKey = ''; await this.load(true); // puts the saved value back in the box
      return;
    }
    try {
      await this.api.setProfitProductCost(brand, product.productName, field, value);
      this.setStatus(`Saved ${product.productName}.`, 'success');
      this.trendKey = ''; await this.load(true);
    } catch (error) {
      this.setStatus((error as Error).message, 'error');
      this.trendKey = ''; await this.load(true);
    }
  }

  async saveSetting(key: keyof ProfitSettings, event: Event) {
    const input = event.target as HTMLInputElement;
    const brand = this.brand();
    const value = this.readNumber(input);
    if (!brand) return;
    if (value === null || value === undefined) {
      this.setStatus('Type a number of 0 or more.', 'error');
      this.trendKey = ''; await this.load(true);
      return;
    }
    try {
      const patch: Partial<ProfitSettings> = {};
      patch[key] = value;
      await this.api.setProfitSettings(brand, patch);
      this.setStatus('Saved.', 'success');
      this.trendKey = ''; await this.load(true);
    } catch (error) {
      this.setStatus((error as Error).message, 'error');
      this.trendKey = ''; await this.load(true);
    }
  }

  async saveOtherCost(month: { monthKey: string; label: string }, event: Event) {
    const input = event.target as HTMLInputElement;
    const brand = this.brand();
    const amount = this.readNumber(input);
    if (!brand) return;
    if (amount === undefined) {
      this.setStatus('Other expenses must be a number of 0 or more.', 'error');
      this.trendKey = ''; await this.load(true);
      return;
    }
    try {
      await this.api.setOtherCost(brand, month.monthKey, amount ?? 0);
      this.setStatus(`Saved other expenses for ${month.label}.`, 'success');
      this.trendKey = ''; await this.load(true);
    } catch (error) {
      this.setStatus((error as Error).message, 'error');
      this.trendKey = ''; await this.load(true);
    }
  }
}
