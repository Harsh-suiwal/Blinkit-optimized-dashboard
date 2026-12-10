import { Component, ElementRef, afterRenderEffect, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { applySymRows } from '../core/md-grid';
import { DomSanitizer } from '@angular/platform-browser';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { BrandReport } from '../core/models';
import { REPORT_SECTIONS, ReportInputs, ReportSettings, availableSections, emptyInputs, renderReport } from '../core/report-render';
import { UiStateService } from '../core/ui-state.service';
import { openReportWindow, reportFileName } from '../core/report-window';
import { MdGlideDirective } from '../shared/md-glide.directive';

type InputGroup = 'price' | 'availability' | 'decisions';

/**
 * Reports: a client-ready, slide-style report for the brand picked in the sidebar, drawn with real charts.
 * "Export as PDF" opens the browser's print dialog (select "Save as PDF"). Optional details not automatically
 * sourced may be entered here; each group can be disabled, and the corresponding section will be omitted.
 */
@Component({
  selector: 'app-reports-page',
  imports: [MdGlideDirective],
  template: `
    <header class="topbar report-controls">
      <div class="topbar-left"><div><h1>@if (modern()) { <span class="md-qwrap"><span class="md-q">Brand Reports</span></span> } @else { Brand Reports }</h1>@if (!modern()) { <span class="muted">{{ brand() || 'Select a brand' }}</span> }</div></div>
      @if (data()) {
        <div class="topbar-right rx-top-acts">
          @if (modern()) {
            <button type="button" class="mdx-pdf" title="Export as PDF" aria-label="Export as PDF" (click)="print()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v12"/><path d="M7 11l5 5l5 -5"/><path d="M5 20h14"/></svg>PDF
            </button>
          } @else {
          @if (lastExport(); as le) { <span class="rx-chip" [title]="'Last exported ' + le.when">Last export {{ le.short }} · {{ le.pages }} pages</span> }
          <button type="button" class="rx-btn rx-pri" (click)="print()">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5"></path><path d="M5 20h14"></path></svg>Export as PDF
          </button>
          }
        </div>
      }
    </header>

    @if (!brand()) {
      <section class="overview-empty report-controls"><h2>Select a Brand</h2><p class="muted">Each report is dedicated to a single brand. Please select one from the sidebar.</p></section>
    } @else {
      <div class="report-layout rpx-layout">
        <aside class="report-panel report-controls rx-card rpx-panel" aria-label="Report settings">
          @if (data(); as d) {
            <div class="rpx-block">
              <div class="rx-eyebrow">Start from</div>
              <div class="rx-seg rpx-presets" role="group" aria-label="Report preset" mdxGlide="line">
                <button type="button" [class.on]="preset() === 'client'" [attr.aria-pressed]="preset() === 'client'" (click)="applyPreset('client')">Client</button>
                @if (isAdmin()) { <button type="button" [class.on]="preset() === 'internal'" [attr.aria-pressed]="preset() === 'internal'" (click)="applyPreset('internal')">Internal</button> }
                <button type="button" [class.on]="preset() === 'custom'" [attr.aria-pressed]="preset() === 'custom'" (click)="applyPreset('custom')">Custom</button>
              </div>
              <p class="rx-foot">{{ presetHelp() }}</p>
            </div>

            <div class="rpx-block">
              <div class="rpx-bh"><span class="rx-eyebrow">Months</span><span class="rpx-key"><i class="s"></i>Sales <i class="a"></i>Ads</span></div>
              <div class="rpx-months" role="group" aria-label="Months in the report" [attr.data-n]="d.availableMonths.length" #monthsBox>
                @for (m of d.availableMonths; track m.monthKey) {
                  <button type="button" class="rpx-month" [class.on]="d.selectedMonths.includes(m.monthKey)" [attr.aria-pressed]="d.selectedMonths.includes(m.monthKey)" (click)="toggleMonth(m.monthKey)" [title]="m.hasSales && m.hasAds ? 'Sales and advertising' : m.hasSales ? 'Sales only' : 'Advertising only'">
                    <span>{{ modern() ? shortLabel(m.monthKey) : m.label }}</span><span class="rpx-dots"><i class="s" [class.off]="!m.hasSales"></i><i class="a" [class.off]="!m.hasAds"></i></span>
                  </button>
                }
              </div>
            </div>

            @if (isAdmin()) {
              <div class="rpx-block rpx-profit" [class.on]="includeProfit()">
                <div class="rpx-sw-row">
                  <span class="rpx-sw-tx"><b>Profit and cost figures</b><span>{{ includeProfit() ? 'Internal: shows profit, ROI and your costs.' : 'Client-safe: no profit or cost figures.' }}</span></span>
                  <button type="button" role="switch" class="rx-sw" [class.on]="includeProfit()" [attr.aria-checked]="includeProfit()" aria-label="Include profit and cost figures" (click)="includeProfit.set(!includeProfit())"></button>
                </div>
              </div>
            }

            <div class="rpx-block">
              <div class="rpx-bh"><span class="rx-eyebrow">Slides</span><span class="rx-dim" style="font-size: 12px">{{ onCount() }} of {{ sectionList.length }} on</span></div>
              @for (g of sectionGroups; track g.name) {
                <div class="rpx-group">{{ g.name }}</div>
                @for (k of g.keys; track k) {
                  @if (labelOf(k); as label) {
                    <div class="rpx-sw-row" [class.off]="!can()[k]">
                      <span class="rpx-sw-tx"><span class="rx-fit" [title]="label">{{ label }}</span>@if (!can()[k]) { <small>{{ noDataText(k) }}</small> }</span>
                      <button type="button" role="switch" class="rx-sw" [class.on]="can()[k] && isOn(k)" [attr.aria-checked]="can()[k] && isOn(k)" [attr.aria-label]="label" [disabled]="!can()[k]" (click)="setSection(k, !isOn(k))"></button>
                    </div>
                  }
                }
              }
            </div>

            <div class="rpx-block">
              <div class="rpx-bh"><span class="rx-eyebrow">Your extras</span><span class="rx-dim" style="font-size: 12px">Leave blank to skip</span></div>

              <details class="rpx-x">
                <summary><span>Price range</span><button type="button" role="switch" class="rx-sw" [class.on]="use().price" [attr.aria-checked]="use().price" aria-label="Include price range" (click)="$event.preventDefault(); setUse('price', !use().price)"></button></summary>
                <input class="rx-input" type="text" placeholder="e.g. ₹137–₹140" aria-label="Stated selling-price range" [value]="inputs().priceRange" (input)="setPrice($event)">
              </details>

              <details class="rpx-x">
                <summary><span>Availability and store count</span><button type="button" role="switch" class="rx-sw" [class.on]="use().availability" [attr.aria-checked]="use().availability" aria-label="Include availability" (click)="$event.preventDefault(); setUse('availability', !use().availability)"></button></summary>
                <p class="rx-foot" style="margin-top: 0">Not in the uploads. Type it per product to add the Availability slide.</p>
                @for (row of inputs().availability; track $index; let i = $index) {
                  <div class="rpx-arow">
                    <input class="rx-input rpx-aname" type="text" list="reportProducts" placeholder="Product" aria-label="Product" [value]="row.name" (input)="setAvailability(i, 'name', $event)">
                    <input class="rx-input" type="number" min="0" max="100" placeholder="Now %" aria-label="Current availability %" [value]="row.current ?? ''" (input)="setAvailability(i, 'current', $event)">
                    <input class="rx-input" type="number" min="0" max="100" placeholder="Target %" aria-label="Target availability %" [value]="row.target ?? ''" (input)="setAvailability(i, 'target', $event)">
                    <button type="button" class="rx-btn rx-sm" (click)="removeAvailability(i)" aria-label="Remove this entry">✕</button>
                  </div>
                }
                <datalist id="reportProducts">@for (name of productNames(); track name) { <option [value]="name"></option> }</datalist>
                <button type="button" class="rx-btn rx-sm" (click)="addAvailability()">Add product</button>
                <input class="rx-input" style="margin-top: 8px" type="number" min="0" placeholder="Total dark stores (optional)" aria-label="Total dark stores" [value]="inputs().stores ?? ''" (input)="setStores($event)">
              </details>

              <details class="rpx-x">
                <summary><span>Your own three decisions</span><button type="button" role="switch" class="rx-sw" [class.on]="use().decisions" [attr.aria-checked]="use().decisions" aria-label="Include your decisions" (click)="$event.preventDefault(); setUse('decisions', !use().decisions)"></button></summary>
                <p class="rx-foot" style="margin-top: 0">Left empty, the summary shows decisions worked out from the data.</p>
                @for (text of inputs().decisions; track $index; let i = $index) {
                  <textarea class="rx-input" rows="2" [attr.aria-label]="'Decision ' + (i + 1)" [placeholder]="'Decision ' + (i + 1)" [value]="text" (input)="setDecision(i, $event)"></textarea>
                }
              </details>
            </div>
            <p class="rx-foot">Export as PDF opens the print window: pick "Save as PDF". Pages are already landscape with no margins.</p>
          } @else if (loading()) {
            <div class="rx-skel" style="height: 420px"></div>
          }
        </aside>

        <section class="report-stage rpx-stage">
          @if (error()) { <p class="muted brand-note report-controls">{{ error() }}</p> }
          @if (data(); as d) {
            @if (!d.available.sales && !d.available.ads) {
              <section class="rx-card rx-empty report-controls"><h2>No data yet</h2><p class="rx-muted">Upload this brand's monthly sales (Trends) or advertising data to begin.</p></section>
            } @else {
              <div class="rx-card rpx-bar report-controls">
                <div class="rpx-bar-l">
                  @if (!modern()) {
                  <span class="rpx-count"><b>{{ pages().length }}</b> pages</span>
                  <span class="rx-chip">{{ periodText() }}</span>
                  @if (includeProfit() && isAdmin()) { <span class="rx-chip rx-warn"><i></i>Internal: has profit</span> } @else { <span class="rx-chip rx-ok"><i></i>Client-safe</span> }
                  @for (w of warnings(); track w) { <span class="rx-chip rx-warn" [title]="w"><i></i><span class="rx-fit" style="max-width: 260px">{{ w }}</span></span> }
                  }
                </div>
                <div class="rx-seg" role="group" aria-label="Preview size" mdxGlide="line">
                  @for (z of zooms; track z.v) { <button type="button" [class.on]="zoom() === z.v" [attr.aria-pressed]="zoom() === z.v" (click)="zoom.set(z.v)">{{ z.label }}</button> }
                </div>
              </div>
              @if (pages().length > 1 && !modern()) {
                <nav class="rpx-pages report-controls" aria-label="Jump to a page">
                  @for (p of pages(); track $index; let i = $index) {
                    <button type="button" class="rpx-page" [class.on]="i === pageAt()" (click)="goPage(i)" [title]="p.title"><span class="rx-mono">{{ i + 1 }}</span><span class="rx-fit">{{ p.title }}</span></button>
                  }
                </nav>
              }
              <div #preview class="report-preview" [style.zoom]="modern() ? null : zoom()" [innerHTML]="html()" (dblclick)="modern() && openPdfView()"></div>
              @if (modern() && pages().length) {
                <!-- Modern: the tablet shows one page; these switch pages. Double-click the page or the button opens the whole report for PDF. -->
                <div class="mdx-tbar report-controls">
                  <button type="button" class="mdx-pg" aria-label="Previous page" [disabled]="pageAt() === 0" (click)="goPage(pageAt() - 1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 6l-6 6l6 6"/></svg></button>
                  <span class="mdx-pgn"><b>{{ pageAt() + 1 }}</b> / {{ pages().length }}</span>
                  <button type="button" class="mdx-pg" aria-label="Next page" [disabled]="pageAt() >= pages().length - 1" (click)="goPage(pageAt() + 1)"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6l-6 6"/></svg></button>
                  <span class="mdx-flex"></span>
                  <span class="mdx-hint" aria-hidden="true"></span>
                  <button type="button" class="mdx-pdfopen" (click)="openPdfView()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8V4h4"/><path d="M20 8V4h-4"/><path d="M4 16v4h4"/><path d="M20 16v4h-4"/></svg>Open PDF view</button>
                </div>
              }
            }
          } @else if (loading()) {
            <div class="rx-skel report-controls" style="height: 560px"></div>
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
  readonly zoom = signal(0.6);
  readonly sectionList = REPORT_SECTIONS;
  readonly isAdmin = computed(() => this.auth.can('profit'));
  readonly modern = computed(() => this.ui.look() === 'modern');
  private readonly monthsBox = viewChild<ElementRef<HTMLElement>>('monthsBox');
  /** "Jun 26" for the Modern month strip. */
  shortLabel(monthKey: string) {
    const [y, m] = monthKey.split('-').map(Number);
    return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1]} ${String(y).slice(-2)}`;
  }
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
    const d = this.data();
    return d ? this.sanitizer.bypassSecurityTrustHtml(renderReport(d, this.settings())) : '';
  });

  private readonly preview = viewChild<ElementRef<HTMLElement>>('preview');
  readonly zooms = [{ v: 0.45, label: 'Compact' }, { v: 0.6, label: 'Standard' }, { v: 0.8, label: 'Large' }, { v: 1, label: 'Actual' }];
  /** Slides in the preview, read from the rendered pages: title per page. */
  readonly pages = signal<{ title: string }[]>([]);
  readonly pageAt = signal(0);
  /** Set when the person picks Custom without changing anything yet. */
  private readonly forceCustom = signal(false);
  private readonly exportTick = signal(0);

  readonly sectionGroups: { name: string; keys: string[] }[] = (() => {
    const groups = [
      { name: 'Summary', keys: ['summary', 'scope', 'listing'] },
      { name: 'Sales', keys: ['trajectory', 'products', 'concentration', 'weekday', 'funnel'] },
      { name: 'Stock', keys: ['stock', 'availability'] },
      { name: 'Advertising', keys: ['ads', 'campaigns', 'efficiency', 'keywords', 'economics'] },
      { name: 'Money and next steps', keys: ['profit', 'decisions', 'appendix'] },
    ];
    const used = new Set(groups.flatMap((g) => g.keys));
    const rest = REPORT_SECTIONS.map((s) => s.key).filter((k) => !used.has(k));
    if (rest.length) groups.push({ name: 'Other', keys: rest });
    return groups.map((g) => ({ ...g, keys: g.keys.filter((k) => REPORT_SECTIONS.some((s) => s.key === k)) }));
  })();
  private readonly SHORT_LABEL: Record<string, string> = {
    listing: 'Catalogue and fees', availability: 'Availability vs target', profit: 'Profit and ROI', scope: 'Business overview and data scope',
  };
  labelOf(key: string) { return this.SHORT_LABEL[key] ?? REPORT_SECTIONS.find((s) => s.key === key)?.label ?? ''; }
  noDataText(key: string) {
    if (key === 'profit') return this.isAdmin() ? 'Turn on profit figures above' : 'Admins only';
    if (key === 'availability') return 'Type it under Your extras';
    if (key === 'listing') return 'Fill the Listing table on Profit';
    return 'No data for these months';
  }
  readonly onCount = computed(() => { const c = this.can(); return REPORT_SECTIONS.filter((s) => c[s.key] && this.isOn(s.key)).length; });

  /** Client = no profit, every slide; Internal = profit, every slide; anything else is Custom. */
  readonly preset = computed<'client' | 'internal' | 'custom'>(() => {
    if (this.forceCustom()) return 'custom';
    const allOn = Object.values(this.sections()).every((v) => v !== false);
    if (!allOn) return 'custom';
    return this.includeProfit() && this.isAdmin() ? 'internal' : 'client';
  });
  presetHelp() {
    return ({
      client: 'Every slide with data, no profit or costs. Safe to send to the brand.',
      internal: 'Every slide plus profit, ROI and your cost sheet. For your own team.',
      custom: 'Your own pick of slides below.',
    } as const)[this.preset()];
  }
  applyPreset(p: 'client' | 'internal' | 'custom') {
    if (p === 'custom') { this.forceCustom.set(true); return; }
    this.forceCustom.set(false);
    this.sections.set({});
    this.includeProfit.set(p === 'internal');
  }

  readonly periodText = computed(() => {
    const d = this.data();
    if (!d) return '';
    const picked = d.availableMonths.filter((m) => d.selectedMonths.includes(m.monthKey));
    if (!picked.length) return '';
    return picked.length === 1 ? picked[0].label : `${picked[0].label} – ${picked[picked.length - 1].label}`;
  });
  /** Months in the report that miss sales or ads. */
  readonly warnings = computed(() => {
    const d = this.data();
    if (!d) return [];
    const picked = d.availableMonths.filter((m) => d.selectedMonths.includes(m.monthKey));
    const noAds = picked.filter((m) => !m.hasAds).map((m) => m.label);
    const noSales = picked.filter((m) => !m.hasSales).map((m) => m.label);
    const out: string[] = [];
    if (noSales.length) out.push(`No sales for ${noSales.join(', ')}`);
    if (noAds.length && d.available.ads) out.push(`No ads for ${noAds.join(', ')}`);
    return out;
  });

  readonly lastExport = computed(() => {
    this.exportTick();
    const brand = this.brand();
    if (!brand) return null;
    try {
      const raw = localStorage.getItem('reports.lastExport.' + brand);
      if (!raw) return null;
      const v = JSON.parse(raw) as { at: string; pages: number };
      const at = new Date(v.at);
      return { pages: v.pages, short: at.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }), when: at.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) };
    } catch { return null; }
  });

  goPage(i: number) {
    const n = this.pages().length;
    if (n && (i < 0 || i >= n)) return;
    this.pageAt.set(i);
    if (this.modern()) { this.markPage(); return; }
    this.preview()?.nativeElement.querySelectorAll('section.rs')[i]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  /** Modern: only the current page shows on the tablet screen (class mdx-cur). */
  private markPage() {
    this.preview()?.nativeElement.querySelectorAll('section.rs').forEach((sec, k) => sec.classList.toggle('mdx-cur', k === this.pageAt()));
  }

  /** Modern: the whole report on its own in a new tab, with the browser's print window open for "Save as PDF". */
  openPdfView() {
    const d = this.data();
    if (!d) return;
    const picked = d.availableMonths.filter((m) => d.selectedMonths.includes(m.monthKey));
    const period = picked.length ? (picked.length === 1 ? picked[0].label : `${picked[0].label}-${picked[picked.length - 1].label}`) : '';
    if (!openReportWindow(renderReport(d, this.settings()), reportFileName(d.brand, period))) this.print();
  }

  /** Reads the slide titles once the preview has drawn. */
  private readPages() {
    const el = this.preview()?.nativeElement;
    if (!el) { this.pages.set([]); return; }
    const list = Array.from(el.querySelectorAll('section.rs')).map((s, i) => {
      if (s.classList.contains('cover')) return { title: 'Cover' };
      const t = s.querySelector('.rs-title')?.textContent?.trim() || s.querySelector('.rs-label')?.textContent?.trim() || `Page ${i + 1}`;
      return { title: t };
    });
    this.pages.set(list);
    if (this.pageAt() >= list.length) this.pageAt.set(0);
    if (this.modern()) this.markPage();
  }

  constructor() {
    effect(() => {
      this.brand();
      untracked(() => {
        this.months.set([]);
        this.sections.set({});
        this.inputs.set(emptyInputs());
        this.includeProfit.set(false);
        this.forceCustom.set(false);
        this.data.set(null);
      });
    });
    // Modern: the month strip on the symmetric grid (7 = 1+3+3 ...)
    afterRenderEffect(() => {
      this.data();
      if (this.modern()) applySymRows(this.monthsBox()?.nativeElement);
    });
    effect(() => {
      this.html(); this.zoom();
      untracked(() => setTimeout(() => this.readPages()));
    });
    effect(() => {
      const brand = this.brand(); const months = this.months(); const profit = this.includeProfit() && this.isAdmin();
      untracked(() => void this.load(brand, months, profit));
    });
  }

  checked(event: Event) { return (event.target as HTMLInputElement).checked; }
  isOn(key: string) { return this.sections()[key] !== false; }
  setSection(key: string, on: boolean) { this.forceCustom.set(false); this.sections.update((s) => ({ ...s, [key]: on })); }
  setUse(group: InputGroup, on: boolean) { this.use.update((u) => ({ ...u, [group]: on })); }
  print() {
    const brand = this.brand();
    try { if (brand) localStorage.setItem('reports.lastExport.' + brand, JSON.stringify({ at: new Date().toISOString(), pages: this.pages().length })); } catch { /* not kept */ }
    window.print();
    this.exportTick.update((n) => n + 1);
  }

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