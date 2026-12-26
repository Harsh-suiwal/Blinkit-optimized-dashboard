import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { BrandReport } from '../core/models';
import { REPORT_SECTIONS, ReportInputs, ReportSettings, availableSections, emptyInputs, renderReport } from '../core/report-render';
import { UiStateService } from '../core/ui-state.service';
import { MvBusyDirective } from '../shared/mv-busy.directive';
import { MvRollComponent } from '../shared/mv-roll.component';

type InputGroup = 'price' | 'availability' | 'decisions';

/** Sleek: the slides' navy and blue become the look's teal and blue, on screen and in the PDF. Only colours change, never the layout. */
const SLEEK_SLIDES: Record<string, string> = {
  '#17375E': '#0F3F4A', '#14516A': '#128687', '#1B4170': '#175E66', '#1F4E79': '#0B5CD6', '#0F6B78': '#128687', '#2E7D5B': '#1E8E63',
  '#B14040': '#C8323A', '#D9A04A': '#FFC442', '#2F4B6E': '#0B5CD6', '#6E7B8F': '#8A909B', '#E6EFF0': '#E3F7F7', '#F2F4F8': '#F5F6F8',
  '#E8EBF0': '#ECEEF2', '#E3E7EE': '#E1E3E9', '#1A2330': '#101114',
};
const SLIDE_COLORS = new RegExp(Object.keys(SLEEK_SLIDES).join('|'), 'gi');

/**
 * Reports: a client-ready, slide-style report for the brand picked in the sidebar, drawn with real charts.
 * "Export as PDF" opens the browser's print dialog (select "Save as PDF"). Optional details not automatically
 * sourced may be entered here; each group can be disabled, and the corresponding section will be omitted.
 */
@Component({
  selector: 'app-reports-page',
  imports: [MvRollComponent, MvBusyDirective],
  template: `
    @if (ui.modern()) {
    <section class="mv-titlebar mv-chrome report-controls">
      <div class="mv-title"><h1>Reports</h1><p>{{ brand() ? brand() + ' · a client-ready deck from your uploads' : 'Select a brand' }}</p></div>
      @if (data()) {
        <div class="mv-strip" role="radiogroup" aria-label="Start from">
          <button type="button" role="radio" [class.on]="!includeProfit()" [attr.aria-checked]="!includeProfit()" (click)="includeProfit.set(false)" title="No profit or cost pages: safe to send to the client">Client</button>
          @if (isAdmin()) { <button type="button" role="radio" [class.on]="includeProfit()" [attr.aria-checked]="includeProfit()" (click)="includeProfit.set(true)" title="Adds the profit and cost pages, for your team">Internal</button> }
        </div>
        <button type="button" class="mv-pill mv-pdf" mvBusy (click)="print()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg><span>PDF · <mv-roll [v]="pageCount()" /> pages</span></button>
      }
    </section>
    } @else {
    <header class="topbar report-controls">
      <div class="topbar-left"><div><h1>Brand Reports</h1><span class="muted">{{ brand() || 'Select a brand' }}</span></div></div>
      @if (data()) {
        <div class="topbar-right"><button type="button" class="upload-btn sk-sheet" (click)="print()">Export as PDF</button></div>
      }
    </header>

    }
    @if (!brand()) {
      <section class="overview-empty report-controls"><h2>Select a Brand</h2><p class="muted">Each report is dedicated to a single brand. Please select one from the sidebar.</p></section>
    } @else {
      <div class="report-layout">
        <aside class="report-panel report-controls" aria-label="Report settings">
          @if (data(); as d) {
            <div class="rp-block">
              <div class="rp-head">Reporting Period</div>
              <div class="month-chips" role="group" aria-label="Months in the report">
                @for (m of d.availableMonths; track m.monthKey) {
                  <button type="button" class="month-chip" [class.active]="d.selectedMonths.includes(m.monthKey)" [attr.aria-pressed]="d.selectedMonths.includes(m.monthKey)" (click)="toggleMonth(m.monthKey)" [title]="m.hasSales && m.hasAds ? 'Sales & Advertising' : m.hasSales ? 'Sales only' : 'Advertising only'">{{ m.label }}</button>
                }
              </div>
            </div>

            @if (isAdmin()) {
              <div class="rp-block">
                <label class="rp-check sk-switch"><input type="checkbox" [checked]="includeProfit()" (change)="includeProfit.set(checked($event))"> <b>Include Profit & Cost Analysis</b></label>
                <p class="muted rp-help">Adds a Profit & ROI section and references your cost sheet for break-even ROAS. Disable for client-facing reports.</p>
              </div>
            }

            <div class="rp-block">
              <div class="rp-head">Report Sections</div>
              @for (s of sectionList; track s.key) {
                <label class="rp-check" [class.disabled]="!can()[s.key]"><input type="checkbox" [disabled]="!can()[s.key]" [checked]="can()[s.key] && isOn(s.key)" (change)="setSection(s.key, checked($event))"> {{ s.label }}@if (!can()[s.key]) { <span class="muted"> — no data</span> }</label>
              }
            </div>

            <div class="rp-block">
              <div class="rp-head">Optional Details <span class="muted">— leave blank or disable to omit</span></div>

              <details class="rp-group">
                <summary>Price Range</summary>
                <label class="rp-check"><input type="checkbox" [checked]="use().price" (change)="setUse('price', checked($event))"> Include in report</label>
                <input class="rp-input" type="text" placeholder="e.g. ₹137–₹140" aria-label="Stated selling-price range" [value]="inputs().priceRange" (input)="setPrice($event)">
              </details>

              <details class="rp-group">
                <summary>Availability & Store Count</summary>
                <label class="rp-check"><input type="checkbox" [checked]="use().availability" (change)="setUse('availability', checked($event))"> Include in report</label>
                <p class="muted rp-help">Availability is not automatically sourced. Enter it per product to include the Availability section.</p>
                @for (row of inputs().availability; track $index; let i = $index) {
                  <div class="rp-row">
                    <input class="rp-input rp-name" type="text" list="reportProducts" placeholder="Product" aria-label="Product" [value]="row.name" (input)="setAvailability(i, 'name', $event)">
                    <input class="rp-input" type="number" min="0" max="100" placeholder="Current %" aria-label="Current availability %" [value]="row.current ?? ''" (input)="setAvailability(i, 'current', $event)">
                    <input class="rp-input" type="number" min="0" max="100" placeholder="Target %" aria-label="Target availability %" [value]="row.target ?? ''" (input)="setAvailability(i, 'target', $event)">
                    <button type="button" class="secondary-btn" (click)="removeAvailability(i)" aria-label="Remove this entry">✕</button>
                  </div>
                }
                <datalist id="reportProducts">@for (name of productNames(); track name) { <option [value]="name"></option> }</datalist>
                <button type="button" class="secondary-btn" (click)="addAvailability()">Add Product</button>
                <input class="rp-input" type="number" min="0" placeholder="Total Dark Stores (optional)" aria-label="Total dark stores" [value]="inputs().stores ?? ''" (input)="setStores($event)">
              </details>

              <details class="rp-group">
                <summary>Your own “three decisions”</summary>
                <label class="rp-check"><input type="checkbox" [checked]="use().decisions" (change)="setUse('decisions', checked($event))"> Include in report</label>
                <p class="muted rp-help">When omitted, the summary will display insights derived from the data.</p>
                @for (text of inputs().decisions; track $index; let i = $index) {
                  <textarea class="rp-input" rows="2" [attr.aria-label]="'Decision ' + (i + 1)" [placeholder]="'Decision ' + (i + 1)" [value]="text" (input)="setDecision(i, $event)"></textarea>
                }
              </details>
            </div>

            <div class="rp-block">
              <label class="rp-head" for="reportZoom">Preview Scale</label>
              <select id="reportZoom" class="styled-select sk-zoom" [value]="zoom()" (change)="setZoom($event)">
                <option value="0.45">Compact</option><option value="0.6">Standard</option><option value="0.8">Large</option><option value="1">Actual Size</option>
              </select>
              <p class="muted rp-help">Export as PDF opens your browser's print dialog — select 'Save as PDF'. Pages are pre-formatted in landscape with no margins.</p>
            </div>
          } @else if (loading()) {
            <p class="muted">Loading…</p>
          }
        </aside>

        <section class="report-stage">
          @if (error()) { <p class="muted brand-note">{{ error() }}</p> }
          @if (data(); as d) {
            @if (!d.available.sales && !d.available.ads) {
              <section class="overview-empty"><h2>No Data Available</h2><p class="muted">Upload this brand's monthly sales (Trends) or advertising data to begin.</p></section>
            } @else {
              @if (ui.sleek()) {
                <div class="sk-stage-head report-controls">
                  <h2>Preview <small>{{ pageCount() }} pages</small></h2>
                  <span class="filter-label" id="previewScale">Preview Scale</span>
                  <div class="sheet-tabs" role="group" aria-labelledby="previewScale">
                    @for (size of previewSizes; track size.zoom) { <button type="button" class="sheet-tab" [class.active]="zoom() === size.zoom" [attr.aria-pressed]="zoom() === size.zoom" (click)="zoom.set(size.zoom)">{{ size.label }}</button> }
                  </div>
                </div>
              }
              <div class="report-preview" [style.zoom]="zoom()" [innerHTML]="html()"></div>
            }
          } @else if (loading()) {
            <p class="muted overview-loading">Generating your report…</p>
          }
        </section>
      </div>
    }
  `,
})
export class ReportsPageComponent {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly sanitizer = inject(DomSanitizer);
  readonly ui = inject(UiStateService);
  readonly brand = computed(() => this.ui.focusedBrand());
  readonly data = signal<BrandReport | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  /** Months asked for ([] = the latest months that have data). */
  readonly months = signal<string[]>([]);
  readonly includeProfit = signal(false);
  readonly sections = signal<Record<string, boolean>>({});
  readonly inputs = signal<ReportInputs>(emptyInputs());
  readonly use = signal<Record<InputGroup, boolean>>({ price: true, availability: true, decisions: true });
  /** Sleek has a wider side panel, so its Standard size is a little smaller: a whole slide fits beside the panel at 1440px. */
  private readonly standardZoom = this.ui.sleek() ? 0.53 : 0.6;
  readonly zoom = signal(this.standardZoom);
  /** Sleek: the preview scale as buttons above the pages (the same four sizes as the list in the panel). */
  readonly previewSizes = [{ zoom: 0.45, label: 'Compact' }, { zoom: this.standardZoom, label: 'Standard' }, { zoom: 0.8, label: 'Large' }, { zoom: 1, label: 'Actual Size' }];
  readonly sectionList = REPORT_SECTIONS;
  readonly isAdmin = computed(() => this.auth.can('profit'));
  private requestId = 0;

  /** What is actually used: an input group that is switched off counts as empty. */
  readonly settings = computed<ReportSettings>(() => {
    const u = this.use(); const i = this.inputs();
    return {
      sections: this.sections(),
      includeProfit: this.includeProfit() && this.isAdmin(),
      inputs: {
        priceRange: u.price ? i.priceRange : '',
        stores: u.availability ? i.stores : null,
        availability: u.availability ? i.availability : [],
        decisions: u.decisions ? i.decisions : ['', '', ''],
      },
    };
  });
  readonly can = computed<Record<string, boolean>>(() => {
    const d = this.data(); const s = this.settings();
    return d ? availableSections(d, s.includeProfit, s.inputs) : {};
  });
  readonly productNames = computed(() => (this.data()?.sales?.rows ?? []).map((r) => r.name));
  /** The finished report. Every figure and text in it is escaped by renderReport, so it is safe to show as HTML. */
  readonly html = computed(() => {
    const raw = this.raw();
    return raw ? this.sanitizer.bypassSecurityTrustHtml(this.ui.sleek() ? raw.replace(SLIDE_COLORS, (color) => SLEEK_SLIDES[color.toUpperCase()]) : raw) : '';
  });
  private readonly raw = computed(() => {
    const d = this.data();
    return d ? renderReport(d, this.settings()) : '';
  });
  /** Modern: the page count on the PDF button (one <section class="rs"> per page). */
  readonly pageCount = computed(() => (this.raw().match(/<section class="rs[ "]/g) ?? []).length);

  constructor() {
    effect(() => {
      this.brand();
      untracked(() => {
        this.months.set([]);
        this.sections.set({});
        this.inputs.set(emptyInputs());
        this.includeProfit.set(false);
        this.data.set(null);
      });
    });
    effect(() => {
      const brand = this.brand(); const months = this.months(); const profit = this.includeProfit() && this.isAdmin();
      untracked(() => void this.load(brand, months, profit));
    });
  }

  checked(event: Event) { return (event.target as HTMLInputElement).checked; }
  isOn(key: string) { return this.sections()[key] !== false; }
  setSection(key: string, on: boolean) { this.sections.update((s) => ({ ...s, [key]: on })); }
  setUse(group: InputGroup, on: boolean) { this.use.update((u) => ({ ...u, [group]: on })); }
  setZoom(event: Event) { this.zoom.set(Number((event.target as HTMLSelectElement).value)); }
  print() { window.print(); }

  toggleMonth(monthKey: string) {
    const current = this.data()?.selectedMonths ?? [];
    const next = current.includes(monthKey) ? current.filter((k) => k !== monthKey) : [...current, monthKey];
    if (next.length) this.months.set(next); // at least one month stays
  }

  setPrice(event: Event) { const priceRange = (event.target as HTMLInputElement).value; this.inputs.update((i) => ({ ...i, priceRange })); }
  setStores(event: Event) {
    const value = (event.target as HTMLInputElement).value;
    this.inputs.update((i) => ({ ...i, stores: value === '' || Number(value) <= 0 ? null : Math.round(Number(value)) }));
  }
  addAvailability() { this.inputs.update((i) => ({ ...i, availability: [...i.availability, { name: '', current: null, target: null }] })); }
  removeAvailability(index: number) { this.inputs.update((i) => ({ ...i, availability: i.availability.filter((_, k) => k !== index) })); }
  setAvailability(index: number, field: 'name' | 'current' | 'target', event: Event) {
    const raw = (event.target as HTMLInputElement).value;
    this.inputs.update((i) => ({
      ...i,
      availability: i.availability.map((row, k) => {
        if (k !== index) return row;
        if (field === 'name') return { ...row, name: raw };
        const value = raw === '' ? null : Math.max(0, Math.min(100, Number(raw)));
        return { ...row, [field]: value };
      }),
    }));
  }
  setDecision(index: number, event: Event) {
    const text = (event.target as HTMLTextAreaElement).value;
    this.inputs.update((i) => ({ ...i, decisions: i.decisions.map((d, k) => (k === index ? text : d)) }));
  }

  private async load(brand: string, months: string[], includeProfit: boolean) {
    const id = ++this.requestId;
    this.error.set('');
    if (!brand) { this.loading.set(false); return; }
    this.loading.set(true);
    try {
      const result = await this.api.brandReport(brand, months, includeProfit);
      if (id === this.requestId) this.data.set(result);
    } catch (error) {
      if (id === this.requestId) this.error.set(error instanceof Error ? error.message : 'Request failed.');
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }
}