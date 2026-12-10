import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal, viewChildren } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { UploadKind, UploadsBrandRow, UploadsOverview, UploadsUndoItem } from '../core/models';
import { UiStateService } from '../core/ui-state.service';
import { UploadBoxComponent, UploadContext, UploadResult, UploadRun } from '../shared/upload-box.component';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const LONG_MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DUPLICATE = 'This file was already uploaded today — no changes were made.';
const DAY = 86400000;

type Level = 'fresh' | 'aging' | 'stale' | 'none';
type RowKey = 'stock' | 'sales' | 'monthly' | 'advertising' | 'costs';
type Filter = 'all' | 'needs' | 'aging' | 'stale';

interface UploadCard {
  kind: UploadKind; key: RowKey; title: string; label: string; lower: string; help: string; feeds: string[];
  /** One stroke path (24x24) for the report's icon. */
  icon: string;
}

interface StatusCell { level: Level; top: string; sub: string; months: { on: boolean; t: string }[] | null; }

/** Where "View ..." goes after a successful upload on this page. */
const NEXT_STEP: Record<UploadKind, { label: string; route: string }> = {
  inventory: { label: 'View stock', route: '/inventory' },
  sales: { label: 'View sales', route: '/sales-performance' },
  salesMonthly: { label: 'View trends', route: '/monthly-comparison' },
  campaign: { label: 'View advertising', route: '/campaign-analysis' },
  costs: { label: 'View profit', route: '/profit' },
};

const CARDS: UploadCard[] = [
  { kind: 'inventory', key: 'stock', title: 'Stock', label: 'Stock report', lower: 'stock report', feeds: ['Stock', 'Overview stock card'], help: 'Your Blinkit stock export. Updates stock for every brand in the file.', icon: 'M21 8l-9-5-9 5 9 5 9-5z M3 8v8l9 5 9-5V8' },
  { kind: 'sales', key: 'sales', title: 'Sales', label: 'Sales report', lower: 'sales report', feeds: ['Sales', 'Overview'], help: 'Your Blinkit sales export. Fills the Sales page and the monthly history.', icon: 'M3 17l6-6 4 4 8-8 M14 7h7v7' },
  { kind: 'salesMonthly', key: 'monthly', title: 'Monthly sales', label: 'Monthly sales', lower: 'monthly sales report', feeds: ['Trends', 'Month-by-month', 'Overview'], help: 'One sales export per month. Feeds Trends and does not change the Sales page.', icon: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z M3 10h18 M8 3v4 M16 3v4' },
  { kind: 'campaign', key: 'advertising', title: 'Advertising', label: 'Advertising report', lower: 'campaign report', feeds: ['Advertising', 'Overview ad spend'], help: 'Your Blinkit campaign export (.xls or .xlsx).', icon: 'M4 10v4h3l6 4V6L7 10H4z M16.5 9a4 4 0 0 1 0 6 M19.5 6.5a8 8 0 0 1 0 11' },
  { kind: 'costs', key: 'costs', title: 'Cost sheet', label: 'Cost sheet', lower: 'cost sheet', feeds: ['Profit'], help: 'Product costs and Blinkit fees for one brand, used by the Profit page.', icon: 'M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z M9 7h6 M9 11h.01 M12 11h.01 M15 11h.01 M9 15h.01 M12 15h.01 M15 15h.01' },
];

const MARKS = ['#A8DDFF', '#F2C46D', '#7FD9A6', '#C9B6F2', '#F2A0B4', '#F5A97F'];

/**
 * Admin Uploads page (Dec 2026 redesign, Pro dark + light): freshness summary, one upload area with a tile per report
 * (each tile is also a drop target and shows its own progress, so uploads run side by side), the latest upload of each
 * report with Revert, and a freshness grid per brand. Uploads use the same endpoints as the Stock, Sales, Advertising
 * and Trends pages, through the shared upload box. Freshness is worked out here from the dates the server already sends:
 * stock fresh up to 1 day old, getting old up to 3; sales and advertising up to 7 / 14 days; monthly sales fresh once
 * last month is in, one month behind = getting old; a cost sheet on file counts as fresh. Missing data is grey and is
 * not counted as needing an upload (some brands never have some reports).
 */
@Component({
  selector: 'app-uploads-page',
  imports: [RouterLink, UploadBoxComponent],
  template: `
    <header class="topbar">
      <div class="topbar-left"><div><h1>@if (modern()) { <span class="md-qwrap"><span class="md-q">Data uploads</span></span> } @else { Data uploads }</h1>@if (!modern()) { <span class="muted">Upload every report, see what is current for each brand, undo the latest upload</span> }</div></div>
      @if (isAdmin() && needCount()) {
        <button type="button" class="ul-health" (click)="filter.set('needs')"><i aria-hidden="true"></i>{{ needCount() }} {{ needCount() === 1 ? 'brand needs' : 'brands need' }} a fresh upload</button>
      }
    </header>

    @if (!isAdmin()) {
      <section class="overview-empty"><h2>Admin Access Required</h2><p class="muted">Report uploads are restricted to administrators.</p></section>
    } @else {
      @if (modern()) {
        <section class="cards mdx-kpis"><div class="card"><div class="card-label">Brands on record</div><div class="card-value">{{ brands().length }}</div></div><div class="card"><div class="card-label">Up to date</div><div class="card-value">{{ counts().fresh }} / {{ counts().have }}</div></div><button type="button" class="card mdx-cardbtn" [class.on]="filter() === 'aging'" [attr.aria-pressed]="filter() === 'aging'" title="Show brands with a report getting old" (click)="toggleFilter('aging')"><div class="card-label">Getting old</div><div class="card-value">{{ counts().aging }}</div></button><button type="button" class="card mdx-cardbtn" [class.on]="filter() === 'stale'" [attr.aria-pressed]="filter() === 'stale'" title="Show brands with a report out of date" (click)="toggleFilter('stale')"><div class="card-label">Out of date</div><div class="card-value">{{ counts().stale }}</div></button></section>
      }
      <div class="ul">
        <div class="ul-stats" [hidden]="modern()">
          <div class="ul-card ul-stat ul-flat">
            <span class="ul-tile" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z M7.5 7.5h.01"/></svg></span>
            <div class="ul-min"><div class="ul-n">{{ brands().length }}</div><div class="ul-l fit">Brands on record</div></div>
          </div>
          <div class="ul-card ul-stat ul-flat" title="Reports that are current, out of all reports on record">
            <span class="ul-tile" aria-hidden="true"><i class="ul-dot ul-fresh"></i></span>
            <div class="ul-min"><div class="ul-n">{{ counts().fresh }} / {{ counts().have }}</div><div class="ul-l fit">Up to date</div></div>
          </div>
          <button type="button" class="ul-card ul-stat" [class.ul-sel]="filter() === 'aging'" [attr.aria-pressed]="filter() === 'aging'" title="Show brands with a report getting old" (click)="toggleFilter('aging')">
            <span class="ul-tile" aria-hidden="true"><i class="ul-dot ul-aging"></i></span>
            <div class="ul-min"><div class="ul-n">{{ counts().aging }}</div><div class="ul-l fit">Getting old</div></div>
          </button>
          <button type="button" class="ul-card ul-stat" [class.ul-sel]="filter() === 'stale'" [attr.aria-pressed]="filter() === 'stale'" title="Show brands with a report out of date" (click)="toggleFilter('stale')">
            <span class="ul-tile" aria-hidden="true"><i class="ul-dot ul-stale"></i></span>
            <div class="ul-min"><div class="ul-n">{{ counts().stale }}</div><div class="ul-l fit">Out of date</div></div>
          </button>
        </div>

        <div class="ul-row">
          <section class="ul-card ul-upcard" aria-label="Upload a report">
            <div class="ul-h2"><h2>Upload a report</h2><small class="fit">Drop a file on any report, or pick one and use the area below</small></div>
            <div class="ul-picks" role="group" aria-label="Report">
              @for (card of cards; track card.kind; let i = $index) {
                <button type="button" class="ul-pick" [class.on]="kind() === card.kind" [class.over]="over() === card.kind" [attr.aria-pressed]="kind() === card.kind"
                  (click)="kind.set(card.kind)" (dragover)="tileOver($event, card.kind)" (dragleave)="over.set('')" (drop)="tileDrop($event, i)">
                  <span class="ul-pi" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="card.icon"/></svg></span>
                  <b class="fit">{{ card.title }}</b>
                  @if (boxPhase(i); as ph) {
                    <span class="ul-fr"><i class="ul-dot ul-busy"></i><span class="fit">{{ ph === 'uploading' ? 'Uploading…' : 'Processing…' }}</span></span>
                    <span class="ul-badge">{{ ph === 'uploading' ? boxes()[i]?.percent() + '%' : '···' }}</span>
                    <span class="ul-mini" aria-hidden="true"><i [style.width.%]="ph === 'uploading' ? boxes()[i]?.percent() : 100"></i></span>
                  } @else {
                    <span class="ul-fr"><i class="ul-dot" [class]="'ul-' + tileState(card).level"></i><span class="fit">{{ tileState(card).text }}</span></span>
                  }
                </button>
              }
            </div>

            <div class="ul-work">
              <div class="ul-boxes">
                @for (card of cards; track card.kind) {
                  <div class="ul-boxwrap" [class.ul-hide]="kind() !== card.kind" [class.ul-locked]="card.kind === 'costs' && !costBrand().trim()">
                    <app-upload-box class="upload-box-full" variant="full" label="Select file" accept=".xlsx,.xls" [dropText]="'Drop the ' + card.lower + ' here'"
                      [disabled]="card.kind === 'costs' && !costBrand().trim()" [hint]="card.kind === 'costs' && !costBrand().trim() ? 'Pick the brand first' : ''" [run]="runs[card.kind]" />
                  </div>
                }
              </div>
              <div class="ul-info">
                @if (kind() === 'costs') {
                  <div class="ul-ibox">
                    <label class="ul-lbl" for="costBrand">Brand for this cost sheet</label>
                    <input id="costBrand" class="ul-inp" list="uploadBrandOptions" placeholder="Select or enter a brand" autocomplete="off" [value]="costBrand()" (input)="costBrand.set(valueOf($event))">
                    <datalist id="uploadBrandOptions">@for (name of brandNames(); track name) { <option [value]="name"></option> }</datalist>
                    <p>A cost sheet holds one brand's product costs and Blinkit fees. The drop area unlocks once a brand is picked.</p>
                  </div>
                }
                <div class="ul-ibox">
                  <span class="ul-eyebrow">What it updates</span>
                  <div class="ul-feeds">@for (f of current().feeds; track f) { <span class="ul-feed">{{ f }}</span> }</div>
                  <p>{{ current().help }}</p>
                  @if (kind() === 'campaign') { <p>Campaigns without a brand need naming, so upload those on the <a routerLink="/campaign-analysis">Advertising page</a>.</p> }
                </div>
                <div class="ul-ibox">
                  <span class="ul-eyebrow">Latest upload</span>
                  @if (lastUpload(kind()); as last) {
                    <dl class="ul-kv">
                      <dt>File</dt><dd class="fit">{{ last.fileName || '-' }}</dd>
                      <dt>When</dt><dd>{{ timeText(last.at) }}</dd>
                      <dt>Brands</dt><dd class="fit">{{ last.brands.join(', ') || '-' }}</dd>
                    </dl>
                  } @else {
                    <p>No upload of this report that can still be reverted.</p>
                  }
                </div>
              </div>
            </div>
          </section>

          <aside class="ul-card ul-recent" aria-label="Recent uploads">
            <div class="ul-h2"><h2>Recent uploads</h2><small>Latest per report</small></div>
            @for (u of overview()?.undo ?? []; track u.kind) {
              <div class="ul-ev">
                <span class="ul-ei" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="iconOf(u.kind)"/></svg></span>
                <div class="ul-eb">
                  <div class="ul-et"><span class="fit">{{ u.label }}</span><small>{{ timeText(u.at) }}</small></div>
                  <span class="ul-ef fit">{{ u.fileName || '-' }}</span>
                  <div class="ul-ebr" [title]="u.brands.join(', ')">
                    @for (b of u.brands.slice(0, 2); track b) { <span class="ul-bchip fit">{{ b }}</span> }
                    @if (u.brands.length > 2) { <span class="ul-bchip">+{{ u.brands.length - 2 }}</span> }
                  </div>
                </div>
                <button type="button" class="ul-btn ul-sm ul-danger" [class.ul-confirm]="pendingUndo() === u.kind" title="Put this report back the way it was before this upload" (click)="undo(u)">{{ pendingUndo() === u.kind ? 'Confirm?' : 'Revert' }}</button>
              </div>
            } @empty {
              <div class="ul-emptyev">{{ loading() ? 'Loading…' : 'Nothing to revert. New uploads show here.' }}</div>
            }
            <div class="ul-foot">Revert puts the report back as it was before that upload, including data removed since. Only the latest upload of each report can be reverted.</div>
          </aside>
        </div>

        <section class="ul-card ul-status" aria-label="Upload status by brand">
          <div class="ul-h2"><h2>Upload status by brand</h2><small>As of today, {{ todayText }}</small></div>
          <div class="ul-tbar">
            <label class="ul-search">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
              <input type="search" placeholder="Search brands" aria-label="Search brands" [value]="query()" (input)="query.set(valueOf($event))">
            </label>
            <div class="ul-seg" role="group" aria-label="Show">
              <button type="button" [class.on]="filter() === 'all'" [attr.aria-pressed]="filter() === 'all'" (click)="filter.set('all')">All brands<span class="ul-ct">{{ brands().length }}</span></button>
              <button type="button" [class.on]="filter() !== 'all'" [attr.aria-pressed]="filter() !== 'all'" (click)="filter.set('needs')">Needs upload<span class="ul-ct">{{ needCount() }}</span></button>
            </div>
            <div class="ul-legend">
              <span title="Stock: today or yesterday. Sales and advertising: within 7 days. Monthly sales: last month is in."><i class="ul-dot ul-fresh"></i>Up to date</span>
              <span title="Stock: 2 to 3 days. Sales and advertising: 8 to 14 days. Monthly sales: one month behind."><i class="ul-dot ul-aging"></i>Getting old</span>
              <span title="Older than that."><i class="ul-dot ul-stale"></i>Out of date</span>
              <span><i class="ul-dot ul-none"></i>No data</span>
            </div>
          </div>
          @if (overview()) {
            <div class="ul-tw">
              <table id="uploadedTable">
                <colgroup><col style="width: 19%"><col style="width: 15%"><col style="width: 16%"><col style="width: 17%"><col style="width: 15%"><col style="width: 13%"><col style="width: 52px"></colgroup>
                <thead><tr><th>Brand</th>@for (card of cards; track card.kind) { <th>{{ card.key === 'monthly' ? 'Monthly sales' : card.title }}</th> }<th><span class="ul-sr">Actions</span></th></tr></thead>
                <tbody>
                  @for (r of rows(); track r.brand) {
                    <tr>
                      <td><div class="ul-bn"><span class="ul-bm" aria-hidden="true" [style.background]="r.mark">{{ r.ini }}</span><span class="fit">{{ r.brand }}</span></div></td>
                      @for (c of r.cells; track $index) {
                        <td><div class="ul-cell">
                          <span class="ul-fresh-t" [class.ul-nodata]="c.level === 'none'"><i class="ul-dot" [class]="'ul-' + c.level"></i><span class="fit">{{ c.top }}</span></span>
                          @if (c.months; as ms) { <span class="ul-months" aria-hidden="true">@for (m of ms; track $index) { <i [class.on]="m.on" [title]="m.t"></i> }</span> }
                          @if (c.sub) { <span class="ul-sub fit">{{ c.sub }}</span> }
                        </div></td>
                      }
                      <td><button type="button" class="ul-icb" [attr.aria-label]="'Remove ' + r.brand" title="Remove this brand and its data" (click)="openWipe(r.brand)"><svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16 M10 11v6 M14 11v6 M6 7l1 13h10l1-13 M9 7V4h6v3"/></svg></button></td>
                    </tr>
                  }
                </tbody>
              </table>
              @if (!rows().length) { <div class="ul-nomatch">{{ brands().length ? 'No brand matches. Clear the search or show all.' : 'No uploads on record yet.' }}</div> }
            </div>
          } @else if (loading()) {
            <p class="muted overview-loading">Loading…</p>
          }
        </section>
      </div>

      @if (status(); as s) {
        <div class="ul-toast" [class.ul-toast-err]="statusType() === 'error'" role="status">
          <span class="ul-tok" aria-hidden="true">{{ statusType() === 'error' ? '!' : '✓' }}</span><span>{{ s }}</span>
          <button type="button" class="ul-tclose" aria-label="Close" (click)="status.set('')">✕</button>
        </div>
      }

      @if (wipeBrand(); as brand) {
        <div class="dialog-backdrop" (click)="closeWipe()">
          <div class="dialog wipe-dialog ul-dlg" role="dialog" aria-modal="true" aria-labelledby="wipeTitle" (click)="$event.stopPropagation()">
            <h2 id="wipeTitle"><span class="ul-wi" aria-hidden="true"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16 M6 7l1 13h10l1-13 M9 7V4h6v3"/></svg></span><span class="fit">Remove {{ brand }}</span></h2>
            <p>This permanently removes <strong>{{ brand }}</strong> and its data from the dashboard:</p>
            <ul class="wipe-list">
              <li>Stock and its 45/60-day history</li>
              <li>Sales and trend history</li>
              <li>Monthly sales (Trends and Month-by-month)</li>
              <li>Advertising data</li>
              <li>The uploaded cost sheet</li>
            </ul>
            <label class="dialog-check"><input type="checkbox" [checked]="wipeTyped()" (change)="wipeTyped.set(checked($event))"> <span>Also remove what was typed in by hand on the Profit tab (COGS, GST %, commission %, settings, monthly other costs)</span></label>
            <p class="dialog-consequence">This can't be undone. Other brands are not touched. Revert copies of every report are cleared, since reverting would bring this brand back.</p>
            <label class="filter-label" for="wipeConfirm">Type the brand name to confirm</label>
            <input id="wipeConfirm" class="styled-select" autocomplete="off" [placeholder]="brand" [value]="wipeText()" (input)="wipeText.set(valueOf($event))" (keydown.enter)="confirmWipe()">
            <div class="dialog-actions">
              <button type="button" class="secondary-btn" (click)="closeWipe()">Cancel</button>
              <button type="button" class="secondary-btn danger-btn ul-wipe-go" [disabled]="!wipeReady() || wiping()" (click)="confirmWipe()">{{ wiping() ? 'Removing...' : 'Remove ' + brand }}</button>
            </div>
          </div>
        </div>
      }
    }
  `,
})
export class UploadsPageComponent implements OnInit, OnDestroy {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  readonly ui = inject(UiStateService);
  readonly modern = computed(() => this.ui.look() === 'modern');
  readonly cards = CARDS;
  /** The five upload boxes, in card order (all stay alive so an upload keeps going while another report is picked). */
  readonly boxes = viewChildren(UploadBoxComponent);
  readonly overview = signal<UploadsOverview | null>(null);
  readonly loading = signal(false);
  readonly kind = signal<UploadKind>('inventory');
  readonly over = signal<UploadKind | ''>('');
  readonly costBrand = signal('');
  readonly query = signal('');
  readonly filter = signal<Filter>('all');
  readonly pendingUndo = signal<UploadKind | ''>('');
  readonly status = signal('');
  readonly statusType = signal<'success' | 'error' | ''>('');
  readonly current = computed(() => CARDS.find((c) => c.kind === this.kind()) ?? CARDS[0]);
  readonly brands = computed(() => this.overview()?.brands ?? []);
  readonly brandNames = computed(() => this.brands().map((b) => b.brand));
  private readonly today = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); })();
  readonly todayText = `${this.today.getDate()} ${SHORT_MONTHS[this.today.getMonth()]} ${this.today.getFullYear()}`;
  /** Freshness of every brand x report, in card order. */
  readonly levels = computed(() => this.brands().map((b) => CARDS.map((c) => this.level(c.key, b))));
  readonly counts = computed(() => {
    let fresh = 0, aging = 0, stale = 0, have = 0;
    for (const row of this.levels()) for (const l of row) {
      if (l !== 'none') have++;
      if (l === 'fresh') fresh++; else if (l === 'aging') aging++; else if (l === 'stale') stale++;
    }
    return { fresh, aging, stale, have };
  });
  readonly needCount = computed(() => this.levels().filter((row) => row.some((l) => l === 'aging' || l === 'stale')).length);
  readonly rows = computed(() => {
    const q = this.query().trim().toLowerCase();
    const f = this.filter();
    const levels = this.levels();
    return this.brands().map((b, i) => ({ b, i, lv: levels[i] }))
      .filter(({ b, lv }) => (!q || b.brand.toLowerCase().includes(q))
        && (f === 'all' || (f === 'needs' ? lv.some((l) => l === 'aging' || l === 'stale') : lv.includes(f))))
      .map(({ b, i, lv }) => ({
        brand: b.brand,
        ini: b.brand.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?',
        mark: MARKS[i % MARKS.length],
        cells: CARDS.map((c, k) => this.cell(c.key, b, lv[k])),
      }));
  });
  private pendingTimer?: ReturnType<typeof setTimeout>;
  private statusTimer?: ReturnType<typeof setTimeout>;
  /** The brand whose "Remove Brand" confirmation is open ('' = closed). */
  readonly wipeBrand = signal('');
  readonly wipeTyped = signal(false);
  readonly wipeText = signal('');
  readonly wiping = signal(false);
  /** The Delete button works only once the brand name has been typed (capitals and spaces at the ends don't matter). */
  readonly wipeReady = computed(() => this.wipeBrand() !== '' && this.wipeText().trim().toLowerCase() === this.wipeBrand().trim().toLowerCase());
  // The cross beside the brand in the sidebar arrives here as /uploads?wipe=<brand>.
  private readonly wipeParam = this.route.queryParamMap.subscribe((params) => {
    const brand = (params.get('wipe') ?? '').trim();
    if (!brand) return;
    this.openWipe(brand); // the dialog itself is only drawn for admins, and the server checks again
    void this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true }); // so a reload does not reopen it
  });

  async ngOnInit() { await this.loadOverview(); }
  ngOnDestroy() { this.wipeParam.unsubscribe(); clearTimeout(this.pendingTimer); clearTimeout(this.statusTimer); }

  isAdmin() { return this.auth.can('upload'); }
  /** The latest upload of this report, when the server still has it on record (the Revert list). */
  lastUpload(kind: UploadKind) { return this.overview()?.undo.find((u) => u.kind === kind) ?? null; }
  iconOf(kind: UploadKind) { return CARDS.find((c) => c.kind === kind)?.icon ?? CARDS[0].icon; }
  valueOf(event: Event) { return (event.target as HTMLInputElement).value; }
  checked(event: Event) { return (event.target as HTMLInputElement).checked; }
  toggleFilter(f: Filter) { this.filter.set(this.filter() === f ? 'all' : f); }

  /** 'uploading' / 'processing' while that report's box is busy, else ''. */
  boxPhase(i: number) {
    const p = this.boxes()[i]?.phase();
    return p === 'uploading' || p === 'processing' ? p : '';
  }

  tileOver(event: DragEvent, kind: UploadKind) {
    event.preventDefault();
    if (this.over() !== kind) this.over.set(kind);
  }

  /** A file dropped on a report tile goes straight to that report's upload box. */
  tileDrop(event: DragEvent, i: number) {
    event.preventDefault();
    this.over.set('');
    const card = CARDS[i];
    this.kind.set(card.kind);
    const file = event.dataTransfer?.files?.[0];
    const box = this.boxes()[i];
    if (!file || !box || box.busy()) return;
    if (card.kind === 'costs' && !this.costBrand().trim()) { this.setStatus('Pick a brand for the cost sheet first.', 'error'); return; }
    void box.start(file);
  }

  /** The tile's own line: the worst state among the brands that have this report. */
  tileState(card: UploadCard): { level: Level; text: string } {
    const levels = this.levels().map((row) => row[CARDS.indexOf(card)]).filter((l) => l !== 'none');
    if (!levels.length) return { level: 'none', text: this.overview() ? 'Never uploaded' : '' };
    const worst: Level = levels.includes('stale') ? 'stale' : levels.includes('aging') ? 'aging' : 'fresh';
    if (worst !== 'fresh') {
      const n = levels.filter((l) => l === worst).length;
      return { level: worst, text: `${n} ${worst === 'stale' ? 'out of date' : 'getting old'}` };
    }
    const last = this.lastUpload(card.kind);
    return { level: 'fresh', text: last ? `Up to date · ${this.agoText(last.at)}` : 'Up to date' };
  }

  // --- Freshness ---
  private dayOf(value: string): Date | null {
    const [y, m, d] = (value || '').slice(0, 10).split('-').map(Number);
    return y && m && d ? new Date(y, m - 1, d) : null;
  }
  private daysAgo(value: string) {
    const d = this.dayOf(value);
    return d ? Math.round((this.today.getTime() - d.getTime()) / DAY) : null;
  }
  agoText(value: string) {
    const n = this.daysAgo(value);
    return n === null ? '' : n <= 0 ? 'Today' : n === 1 ? 'Yesterday' : `${n} days ago`;
  }
  /** "June 2026" -> year*12 + month index. */
  private monthIndex(label: string) {
    const [name, year] = (label || '').split(' ');
    const m = LONG_MONTHS.indexOf(name);
    return m >= 0 && Number(year) ? Number(year) * 12 + m : null;
  }

  private level(key: RowKey, b: UploadsBrandRow): Level {
    const v = b[key];
    if (!v) return 'none';
    if (key === 'costs') return 'fresh';
    if (key === 'monthly') {
      const last = this.monthIndex(b.monthly!.last);
      if (last === null) return 'fresh';
      const behind = (this.today.getFullYear() * 12 + this.today.getMonth() - 1) - last;
      return behind <= 0 ? 'fresh' : behind === 1 ? 'aging' : 'stale';
    }
    const n = this.daysAgo((v as { date: string }).date);
    if (n === null) return 'fresh';
    if (key === 'stock') return n <= 1 ? 'fresh' : n <= 3 ? 'aging' : 'stale';
    return n <= 7 ? 'fresh' : n <= 14 ? 'aging' : 'stale';
  }

  private cell(key: RowKey, b: UploadsBrandRow, level: Level): StatusCell {
    if (level === 'none') return { level, top: 'No data', sub: key === 'costs' && b.typed ? 'Typed data saved (COGS)' : '', months: null };
    switch (key) {
      case 'stock': return { level, top: this.agoText(b.stock!.date), sub: b.stock!.fileName, months: null };
      case 'sales': {
        const s = b.sales!;
        return { level, top: this.agoText(s.date), sub: s.from && s.to ? `Orders ${this.shortDate(s.from)} to ${this.shortDate(s.to)}` : s.fileName, months: null };
      }
      case 'advertising': {
        const a = b.advertising!;
        return { level, top: this.agoText(a.date), sub: [a.periods.join(', '), a.fileName].filter(Boolean).join(' · '), months: null };
      }
      case 'costs': {
        const c = b.costs!;
        return { level, top: `${c.productCount} products`, sub: [c.date ? `Saved ${this.shortDate(c.date)}` : '', c.fileName].filter(Boolean).join(' · ') + (b.typed ? ' · typed COGS' : ''), months: null };
      }
      case 'monthly': {
        const m = b.monthly!;
        const first = this.monthIndex(m.first);
        const last = this.monthIndex(m.last);
        const end = this.today.getFullYear() * 12 + this.today.getMonth() - 1; // last month
        const months = Array.from({ length: 12 }, (_, k) => {
          const idx = end - 11 + k;
          const on = first !== null && last !== null && idx >= first && idx <= last;
          return { on, t: `${SHORT_MONTHS[idx % 12]} ${Math.floor(idx / 12)}${on ? '' : ': not uploaded'}` };
        });
        const range = m.months > 1 ? `${m.first.slice(0, 3)} to ${m.last.slice(0, 3)} ${m.last.slice(-4)}` : m.last;
        const next = last !== null && level !== 'fresh' ? `Next: ${SHORT_MONTHS[(last + 1) % 12]} ${Math.floor((last + 1) / 12)}` : `Latest file ${m.fileName}`;
        return { level, top: `${m.months} ${m.months === 1 ? 'month' : 'months'}, ${range}`, sub: next, months };
      }
    }
  }

  // --- Delete a whole brand ---
  openWipe(brand: string) {
    this.wipeBrand.set(brand);
    this.wipeTyped.set(false);
    this.wipeText.set('');
  }

  @HostListener('document:keydown.escape')
  closeWipe() { if (!this.wiping()) this.wipeBrand.set(''); }

  async confirmWipe() {
    const brand = this.wipeBrand();
    if (!this.wipeReady() || this.wiping()) return;
    this.wiping.set(true);
    try {
      const result = await this.api.wipeBrand(brand, this.wipeTyped());
      const r = result.removed;
      const parts = [
        r.stockRows ? `${r.stockRows} stock rows` : '',
        r.salesRows ? `${r.salesRows} sales rows` : '',
        r.months ? `${r.months} ${r.months === 1 ? 'month' : 'months'} of monthly sales` : '',
        r.campaignRows ? `${r.campaignRows} advertising rows` : '',
        r.costSheet ? 'the cost sheet' : '',
        r.typed ? 'the typed data (COGS)' : '',
      ].filter(Boolean);
      this.setStatus(parts.length ? `Removed ${brand}: ${parts.join(', ')}.` : `No data was found for ${brand}.`, 'success');
      this.wipeBrand.set('');
      this.ui.refreshLookups();
      await this.loadOverview();
    } catch (error) {
      this.setStatus(error instanceof Error ? error.message : 'Removal failed.', 'error');
      this.wipeBrand.set('');
    } finally {
      this.wiping.set(false);
    }
  }

  shortDate(date: string) {
    const d = this.dayOf(date);
    return d ? `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}` : date || '-';
  }

  timeText(iso: string) {
    const when = new Date(iso);
    if (Number.isNaN(when.getTime())) return iso;
    const day = new Date(when.getFullYear(), when.getMonth(), when.getDate());
    const n = Math.round((this.today.getTime() - day.getTime()) / DAY);
    const time = when.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    return `${n === 0 ? 'Today' : n === 1 ? 'Yesterday' : `${when.getDate()} ${SHORT_MONTHS[when.getMonth()]}`}, ${time}`;
  }

  /** One run per report for the shared upload box (progress, result and errors are shown in the box). */
  readonly runs: Record<UploadKind, UploadRun> = {
    inventory: (file, ctx) => this.send('inventory', file, ctx),
    sales: (file, ctx) => this.send('sales', file, ctx),
    salesMonthly: (file, ctx) => this.send('salesMonthly', file, ctx),
    campaign: (file, ctx) => this.send('campaign', file, ctx),
    costs: (file, ctx) => this.send('costs', file, ctx),
  };

  private async send(kind: UploadKind, file: File, ctx: UploadContext): Promise<UploadResult> {
    if (kind === 'costs' && !this.costBrand().trim()) throw new Error('Please select a brand for the cost sheet first.');
    const text = await this.uploadText(kind, file, ctx);
    if (text === DUPLICATE) return { type: 'duplicate', text };
    this.ui.refreshLookups();
    await this.loadOverview();
    return { type: 'success', text, link: NEXT_STEP[kind] };
  }

  /** Two clicks: the first asks "Confirm?", the second does it. */
  async undo(item: UploadsUndoItem) {
    if (this.pendingUndo() !== item.kind) {
      this.pendingUndo.set(item.kind);
      clearTimeout(this.pendingTimer);
      this.pendingTimer = setTimeout(() => this.pendingUndo.set(''), 4000);
      return;
    }
    clearTimeout(this.pendingTimer);
    this.pendingUndo.set('');
    try {
      const result = await this.api.undoUpload(item.kind);
      this.setStatus(`Reverted the ${result.label.toLowerCase()} upload${result.fileName ? ` (${result.fileName})` : ''}.`, 'success');
      this.ui.refreshLookups();
      await this.loadOverview();
    } catch (error) {
      this.setStatus(error instanceof Error ? error.message : 'Reversion failed.', 'error');
    }
  }

  private async uploadText(kind: UploadKind, file: File, ctx: UploadContext): Promise<string> {
    const options = ctx.options;
    switch (kind) {
      case 'inventory': {
        const result: { duplicate?: boolean; rowCount?: number; brands?: string[] } = await this.api.uploadInventory(file, options);
        return result.duplicate ? DUPLICATE : `Stock data uploaded: ${result.rowCount ?? 0} rows for ${(result.brands ?? []).join(', ') || 'your brands'}.`;
      }
      case 'sales': {
        const result: { duplicate?: boolean; orderRowCount?: number; brands?: string[] } = await this.api.uploadSales(file, options);
        return result.duplicate ? DUPLICATE : `Sales data uploaded: ${result.orderRowCount ?? 0} order rows for ${(result.brands ?? []).join(', ') || 'your brands'}.`;
      }
      case 'salesMonthly': {
        const result = await this.api.uploadSalesMonth(file, options);
        if (result.duplicate) return DUPLICATE;
        const months = Array.from(new Set((result.months ?? []).map((m) => m.label)));
        return `Saved ${months.length} ${months.length === 1 ? 'month' : 'months'}${months.length ? `: ${months.join(', ')}` : ''}.`;
      }
      case 'campaign': {
        ctx.step('Checking campaigns and brands');
        const preview = await this.api.previewCampaignUpload(file, {}, options);
        if (preview.unresolved.length) {
          throw new Error(`${preview.unresolved.length} campaign(s) have no recognised brand. Please upload this file via the Advertising page to assign brands.`);
        }
        ctx.step('Saving');
        const result = await this.api.uploadCampaign(file, {}, options);
        return result.duplicate ? DUPLICATE : `Advertising data uploaded: ${result.rowCount} campaign rows for ${result.periodKeys.join(', ')}.`;
      }
      case 'costs': {
        const result = await this.api.uploadBrandCosts(this.costBrand().trim(), file, options);
        return `Cost data saved for ${result.productCount} products${result.skippedRows ? `; ${result.skippedRows} rows skipped` : ''}.`;
      }
    }
  }

  private async loadOverview() {
    this.loading.set(true);
    try {
      this.overview.set(await this.api.uploadsOverview());
    } catch (error) {
      this.setStatus(error instanceof Error ? error.message : 'Request failed.', 'error');
    } finally {
      this.loading.set(false);
    }
  }

  private setStatus(text: string, type: 'success' | 'error' | '') {
    this.status.set(text);
    this.statusType.set(type);
    clearTimeout(this.statusTimer);
    if (type === 'success') this.statusTimer = setTimeout(() => this.status.set(''), 6000);
  }
}
