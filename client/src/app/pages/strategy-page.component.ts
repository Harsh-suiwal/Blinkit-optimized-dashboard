import { Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { StrategyAction, StrategyInputs, StrategyModule, StrategyPill, StrategyPillar, StrategyQuota, StrategyReportInfo, StrategyScorecard, StrategySource, StrategyStatus } from '../core/models';
import { UiStateService } from '../core/ui-state.service';

const WORD: Record<StrategyStatus, string> = { g: 'OK', a: 'Watch', r: 'Fix', na: 'No data', n: '' };
// Which base-plan pillar a health pill belongs to (clicking a pill opens that pillar).
const PILL_PILLAR: Record<string, string> = { stock: 'p3', listing: 'p2', hero: 'p4', ads: 'p5', organic: 'p5', margin: 'p8', trend: 'p9' };

/**
 * Strategy for the brand picked in the sidebar. Top to bottom: where you stand (health pills, computed by
 * parser/strategyScorecard.js), priority actions, the six-month roadmap with gates, the foundation checklist, optional enhancements,
 * talking points, and a collapsed optional AI box. The base plan is hand-written in strategy/basePlan.js and the
 * ticks are saved per brand. The AI only adds brand-specific words and never changes colours, numbers or the plan.
 */
@Component({
  selector: 'app-strategy-page',
  template: `
    <header class="topbar">
      <div class="topbar-left"><div><h1>@if (modern()) { <span class="md-qwrap"><span class="md-q">Strategy</span></span> } @else { Strategy }</h1>@if (!modern()) { <span class="muted">{{ brand() || 'Select a brand' }}</span> }</div></div>
      @if (data(); as d) {
        <div class="topbar-right sx-top">
          <label class="sx-pick"><span class="rx-dim">Product</span>
            <select aria-label="Product" [value]="product()" (change)="product.set($any($event.target).value)">
              <option value="">All products{{ d.hero ? ' (hero: ' + d.hero + ')' : '' }}</option>
              @for (p of d.products; track p) { <option [value]="p">{{ p }}</option> }
            </select>
          </label>
          @if (d.missing.length) { <button type="button" class="rx-btn rx-warn-t" (click)="inputsOpen.set(true)"><i class="sx-dot"></i>{{ d.missing.length }} {{ d.missing.length === 1 ? 'input' : 'inputs' }} needed</button> }
          @else { <button type="button" class="rx-btn" (click)="inputsOpen.set(true)">Your inputs</button> }
          @if (auth.can('download')) { <button type="button" class="rx-btn" (click)="download()">Export</button> }
        </div>
      }
    </header>
    <div class="upload-status" [class.success]="statusType() === 'success'" [class.error]="statusType() === 'error'">{{ status() }}</div>
    @if (modern() && brand() && data()) {
      <section class="cards mdx-kpis"><div class="card"><div class="card-label">Brand health</div><div class="card-value">{{ score() }} / 100</div></div><div class="card"><div class="card-label">Stock cover</div><div class="card-value">{{ pillValue('stock') }}</div></div><div class="card"><div class="card-label">Ads ROAS</div><div class="card-value">{{ pillValue('ads') }}</div></div><div class="card"><div class="card-label">Margin</div><div class="card-value">{{ pillValue('margin') }}</div></div></section>
    }

    @if (!brand()) {
      <section class="overview-empty"><h2>Select a Brand</h2><p class="muted">Strategy is crafted per brand. Please select one from the sidebar.</p></section>
    } @else {
    <div class="rx">
    @if (data(); as d) {
      <div class="rx-grid">
        <section class="rx-card rx-s4 rx-rise" aria-label="Brand health">
          <div class="rx-head"><span class="rx-eyebrow">Brand health</span>
            @if (scoreDelta(); as dl) { <span class="rx-chip" [class.rx-ok]="dl > 0" [class.rx-bad]="dl < 0">{{ dl > 0 ? '▲ ' + dl : dl < 0 ? '▼ ' + (-dl) : 'No change' }} since last week</span> }
          </div>
          <div class="sx-score">
            <div class="rx-ring sx-gauge" [style.background]="'conic-gradient(' + scoreColor() + ' ' + (score() * 3.6) + 'deg, var(--rx-in2) 0)'">
              <div><b>{{ score() }}</b><small>of 100 · {{ scoreWord() }}</small></div>
            </div>
            <div class="sx-score-tx">
              <p>{{ scoreLine() }}</p>
              <div class="rx-eyebrow" style="margin-top: 14px">Weeks on plan</div>
              <div class="sx-streak" aria-hidden="true">@for (w of streakCells(); track $index) { <i [class.on]="w"></i> }</div>
              <div class="rx-dim sx-streak-tx">{{ streakText() }}</div>
            </div>
          </div>
        </section>

        <section class="rx-card rx-s8 rx-rise" style="animation-delay: .05s" aria-label="Where you stand">
          <div class="rx-head"><h3>Where you stand</h3><span class="rx-eyebrow">Click a tile for its rule</span></div>
          <p class="rx-sub">Seven checks worked out from your uploads. Green is fine, amber needs watching, red needs a fix.</p>
          <div class="sx-tiles">
            @for (p of d.pills; track p.key) {
              <button type="button" class="sx-tile" [class]="'sx-tile sx-' + p.status" [class.on]="pill() === p.key" [attr.aria-pressed]="pill() === p.key" (click)="pickPill(p.key)">
                <span class="sx-tn"><span>{{ p.name }}</span><span class="sx-wd">{{ word(p.status) || '—' }}</span></span>
                <span class="sx-tv rx-fit">{{ p.value || word(p.status) || 'No data' }}</span>
                <span class="sx-ts rx-fit">{{ p.note }}</span>
              </button>
            }
            @if (pickedPill(); as sp) {
              <div class="sx-rule" [class]="'sx-rule sx-' + sp.status">
                <span class="sx-tn"><span>{{ sp.name }}: the rule</span></span>
                <p>{{ sp.rule || sp.note }}</p>
                @if (sp.fix && sp.status !== 'g') { <p><b>Fix:</b> {{ sp.fix }}</p> }
              </div>
            }
          </div>
        </section>

        <section class="rx-card rx-s7 rx-rise" style="animation-delay: .1s" aria-label="This week">
          <div class="rx-head"><h3>This week</h3>
            <div class="rx-seg" role="group" aria-label="Show">
              <button type="button" [class.on]="actView() === 'todo'" [attr.aria-pressed]="actView() === 'todo'" (click)="actView.set('todo')">To do · {{ todoActions().length }}</button>
              <button type="button" [class.on]="actView() === 'done'" [attr.aria-pressed]="actView() === 'done'" (click)="actView.set('done')">Done · {{ doneActions().length }}</button>
            </div>
          </div>
          <p class="rx-sub">Most urgent first. Tick one off when it is done. It comes back after a week if the numbers still say so.</p>
          @for (a of (actView() === 'todo' ? todoActions() : doneActions()); track a.area) {
            <div class="sx-act" [class.done]="actView() === 'done'">
              <button type="button" class="rx-tick" [class.on]="actView() === 'done'" [attr.aria-label]="actView() === 'done' ? 'Mark as not done' : 'Mark done'" (click)="toggleDone(a.area)">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>
              </button>
              <div class="sx-act-tx">
                <h4><span class="sx-wd" [class]="'sx-wd sx-' + a.status">{{ a.status === 'r' ? 'Urgent' : a.status === 'a' ? 'Watch' : 'Tip' }}</span>{{ a.title }}</h4>
                <p>{{ a.why }}</p>
                <p class="sx-out">Expected: {{ a.result }}</p>
              </div>
              @if (actionPage(a)) {
                <button type="button" class="rx-btn rx-sm rx-go" (click)="goAction(a)">{{ actionLabel(a) }}<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"></path></svg></button>
              }
            </div>
          } @empty {
            <div class="rx-empty sx-none">
              @if (actView() === 'todo') { <h2>Nothing urgent</h2><p class="rx-muted">All checks are within range{{ doneActions().length ? ', and you have ticked off ' + doneActions().length + ' this week' : '' }}. Keep the weekly rhythm going.</p> }
              @else { <p class="rx-muted">Nothing ticked off yet this week.</p> }
            </div>
          }
        </section>

        <section class="rx-card rx-s5 rx-rise" style="animation-delay: .15s" aria-label="Foundation" id="sx-foundation">
          <div class="rx-head"><h3>Foundation</h3><span class="rx-chip"><b>{{ doneCount() }}</b> of {{ totalCount() }} done</span></div>
          <p class="rx-sub">Ten basics every brand needs. Pick one to see its steps.</p>
          <div class="sx-rings">
            @for (p of d.plan.pillars; track p.id) {
              <button type="button" class="sx-rg" [class.on]="openPillar()?.id === p.id" [attr.aria-pressed]="openPillar()?.id === p.id" [title]="p.title" (click)="openId.set(p.id)">
                <span class="rx-ring sx-ri" [style.background]="'conic-gradient(' + pillarColor(p) + ' ' + (pillarDone(p.id, p.musts.length) / (p.musts.length || 1) * 360) + 'deg, var(--rx-in2) 0)'"><div>{{ pillarDone(p.id, p.musts.length) }}/{{ p.musts.length }}</div></span>
                <span class="sx-rt">{{ shortTitle(p.title) }}</span>
              </button>
            }
          </div>
          @if (openPillar(); as p) {
            <div class="sx-pillar">
              <div class="sx-ph"><span class="sx-dot2" [class]="'sx-dot2 sx-' + (p.status || 'n')"></span><b>{{ p.title }}</b></div>
              <p class="rx-sub" style="margin: 4px 0 8px">{{ p.why }}</p>
              @if (p.facts.length) { <ul class="sx-facts">@for (f of p.facts; track f) { <li>{{ f }}</li> }</ul> }
              @for (pl of pillsOf(p.id); track pl.key) {
                @if (pl.fix && pl.status !== 'g') { <p class="sx-fix"><b>Fix:</b> {{ pl.fix }}</p> }
              }
              @for (m of p.musts; track $index) {
                <label class="sx-must" [class.on]="!!ticks()[p.id + '.' + ($index + 1)]">
                  <input type="checkbox" class="rx-sr" [checked]="!!ticks()[p.id + '.' + ($index + 1)]" (change)="toggleTick(p.id + '.' + ($index + 1))">
                  <span class="rx-tick" [class.on]="!!ticks()[p.id + '.' + ($index + 1)]" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>
                  <span>{{ m }}</span>
                </label>
              }
              @if (p.stop) { <p class="sx-stop"><b>Stop:</b> {{ p.stop }}</p> }
            </div>
          }
        </section>

        <section class="rx-card rx-s12 rx-rise" style="animation-delay: .2s" aria-label="Six-month roadmap">
          <div class="rx-head"><h3>Six-month roadmap</h3><span class="rx-muted" style="font-size: 12.5px">{{ planLine() }}</span></div>
          <div class="sx-track">
            <div class="sx-line"></div>
            <div class="sx-line sx-linef" [style.width.%]="trackFill()"></div>
            @for (m of d.plan.months; track m.id; let i = $index) {
              <button type="button" class="sx-node" [class.done]="!!ticks()['g.' + m.id]" [class.cur]="i === currentMonth()" [class.view]="i === viewMonthIndex()" [attr.aria-pressed]="i === viewMonthIndex()" (click)="viewMonth.set(i)">
                <span class="sx-nd">@if (ticks()['g.' + m.id]) { <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg> } @else { {{ m.id }} }</span>
                <b>{{ m.title }}</b><span>{{ m.focus }}</span>
              </button>
            }
          </div>
          @if (viewedMonth(); as m) {
            <div class="sx-mdet">
              <div><span class="rx-eyebrow">{{ m.id }} · {{ m.title }} · to do</span><ul>@for (a of m.actions; track a) { <li>{{ a }}</li> }</ul></div>
              <div>
                <span class="rx-eyebrow">Milestone to move on</span>
                <label class="sx-gate" [class.on]="!!ticks()['g.' + m.id]">
                  <input type="checkbox" class="rx-sr" [checked]="!!ticks()['g.' + m.id]" (change)="toggleTick('g.' + m.id)">
                  <span class="rx-tick" [class.on]="!!ticks()['g.' + m.id]" aria-hidden="true"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg></span>
                  <span>{{ m.gate }}</span>
                </label>
                <p class="rx-foot">Tick the milestone when it is reached. Finish the current month before moving on.</p>
              </div>
            </div>
          }
        </section>

        <section class="rx-card rx-s7 rx-rise" style="animation-delay: .25s" aria-label="Add-ons">
          <div class="rx-head"><h3>Add-ons</h3><span class="rx-muted" style="font-size: 12.5px">{{ readyCount() }} of {{ d.plan.modules.length }} ready</span></div>
          <p class="rx-sub">Extra plays for when the foundation is solid. Each one opens when its checks pass. Hover one to see when to use it.</p>
          <div class="sx-mods">
            @for (m of sortedModules(); track m.id) {
              <div class="sx-mod" [class.lock]="m.ready === false" [title]="'Use when: ' + m.use + '\n' + needsText(m)">
                <span class="sx-wd" [class]="'sx-wd ' + (m.ready === true ? 'sx-g' : m.ready === false ? 'sx-n' : 'sx-a')">{{ m.ready === true ? 'Ready' : m.ready === false ? 'Locked' : 'Check' }}</span>
                <span class="rx-fit">{{ m.name }}</span>
              </div>
            }
          </div>
        </section>

        <section class="rx-card rx-s5 rx-rise" style="animation-delay: .3s" aria-label="Talking points">
          <div class="rx-head"><h3>For your next client call</h3><button type="button" class="rx-btn rx-sm" [disabled]="!d.talkingPoints.length" (click)="copyPoints()">Copy</button></div>
          <p class="rx-sub" style="margin-bottom: 0">{{ d.talkingBuiltin ? 'Built from your numbers and the plan.' : 'Written by the AI from your saved report.' }}</p>
          @if (d.talkingPoints.length) { <ol class="sx-talk">@for (t of d.talkingPoints; track $index) { <li>{{ t }}</li> }</ol> }
          @else { <p class="rx-muted">Upload sales and ads to get talking points.</p> }
        </section>

        <details class="rx-card rx-s12 sx-ai">
          <summary>AI assistant (optional)</summary>
          <p class="rx-sub">Adds brand-specific wording. The plan, colours and numbers above never change. Please review AI text before you use it.</p>
          <div class="sx-row">
            <div class="rx-seg" role="group" aria-label="Data source">
              @for (s of sources; track s.id) { <button type="button" [class.on]="source() === s.id" [attr.aria-pressed]="source() === s.id" (click)="source.set(s.id)">{{ s.label }}</button> }
            </div>
            <button type="button" class="rx-btn rx-pri" [disabled]="generating()" (click)="generate()">{{ generating() ? 'Generating…' : 'Generate insights' }}</button>
            @if (generating()) { <button type="button" class="rx-btn" (click)="cancelGenerate()">Cancel</button> }
            @if (quota(); as q) { @if (q.available) { <span class="rx-muted" style="font-size: 12.5px">Requests left today: <b>{{ q.remaining }}/{{ q.limit }}</b></span> } }
          </div>
          <div class="sx-row">
            @for (m of moduleList(); track m.id) {
              <label class="feeder-option"><input type="checkbox" [checked]="modulesOn().includes(m.id)" (change)="toggleModule(m.id)"><span>{{ m.id }}</span></label>
            }
          </div>
          @if (d.reports.length || d.hasDraft) {
            <div class="sx-row">
              <select class="strat-select" aria-label="Saved report" [value]="d.selectedId" (change)="pickReport($any($event.target).value)">
                @if (d.hasDraft) { <option value="draft">Draft (Unsaved)</option> }
                @for (r of d.reports; track r.id) { <option [value]="r.id">{{ reportLabel(r) }}</option> }
              </select>
              @if (!generating() && d.selectedId) { <button type="button" class="rx-btn rx-sm" (click)="deleteReport()">{{ d.selectedId === 'draft' ? 'Discard draft' : 'Delete report' }}</button> }
              <span class="rx-muted" style="font-size: 12.5px">{{ d.last ? (d.last.builtin ? 'Draft, not AI-generated' : 'Generated: ' + lastLabel()) : '' }}</span>
            </div>
          }
          @for (n of aiNotes(); track n.id) {
            <h4 class="sx-aih">{{ n.title }}</h4>
            <p class="rx-muted">{{ n.summary }}</p>
            <ul>@for (pt of n.points; track pt) { <li>{{ pt }}</li> }</ul>
          }
          @if (d.assumptions.length) { <h4 class="sx-aih">Assumptions ({{ d.assumptions.length }})</h4><ul>@for (a of d.assumptions; track a) { <li>{{ a }}</li> }</ul> }
          @if (d.failedCount) {
            <h4 class="sx-aih">Failed attempts ({{ d.failedCount }})</h4>
            <ul>@for (f of d.failed; track f.at) { <li>{{ when(f.at) }} · {{ f.model || 'no model' }} · {{ f.reason }}@if (f.sample) { <br><span class="rx-muted">{{ f.sample }}</span> }</li> }</ul>
          }
        </details>
      </div>

      @if (inputsOpen()) {
        <div class="rx-drawer-scrim" (click)="inputsOpen.set(false)"></div>
        <aside class="rx-drawer sx-inputs" role="dialog" aria-modal="true" aria-label="Your inputs">
          <div class="rx-head"><h2 style="font-size: 17px">Your inputs</h2><button type="button" class="rx-btn rx-sm" aria-label="Close" (click)="inputsOpen.set(false)">Close</button></div>
          <p class="rx-sub" style="margin: 0">Things the uploaded reports don't include. They sharpen the Listing and Ads checks.</p>
          @if (d.missing.length) { <div class="sx-row">@for (m of d.missing; track m.key) { <span class="rx-chip rx-warn"><i></i>{{ m.label }}</span> }</div> }
          <label class="rx-switch-row"><button type="button" role="switch" class="rx-sw" [class.on]="showCompliance()" [attr.aria-checked]="showCompliance()" aria-label="Show compliance" (click)="showCompliance.set(!showCompliance())"></button>Show compliance (optional)</label>
          @if (showCompliance()) {
            <label class="sx-field">Compliance status
              <select class="rx-input" [value]="form().compliance || ''" (change)="setField('compliance', $any($event.target).value)">
                <option value="">Not verified</option><option value="confirmed">Brand confirmed</option><option value="doubt">Flagged: concern or violation</option>
              </select>
            </label>
          }
          @for (f of fields; track f.key) {
            <label class="sx-field">{{ f.label }}
              <input class="rx-input" [type]="f.type" [value]="form()[f.key] ?? ''" [placeholder]="autoText(f.key) || f.hint" (input)="setField(f.key, $any($event.target).value)">
              @if (form()[f.key] !== undefined && auto()[f.key] !== undefined) { <button type="button" class="rx-btn rx-sm" (click)="setField(f.key, '')">Use uploaded value</button> }
            </label>
          }
          <label class="sx-field">Text on first image
            <select class="rx-input" [value]="form().firstImageHasText === undefined ? '' : String(form().firstImageHasText)" (change)="setField('firstImageHasText', $any($event.target).value)">
              <option value="">Unknown</option><option value="false">No</option><option value="true">Yes</option>
            </select>
          </label>
          <button type="button" class="rx-btn rx-pri" (click)="saveInputs()">Save inputs</button>
        </aside>
      }
    } @else if (loading()) {
      <div class="rx-loading" aria-label="Loading strategy"><div class="rx-skel rx-s4"></div><div class="rx-skel rx-s8"></div><div class="rx-skel rx-s7"></div><div class="rx-skel rx-s5"></div></div>
    }
    </div>
    }
  `,
})
export class StrategyPageComponent {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  private readonly ui = inject(UiStateService);
  readonly modern = computed(() => this.ui.look() === 'modern');
  pillValue(key: string) { return (this.data()?.pills ?? []).find((p) => p.key === key)?.value || '–'; }
  readonly auth = inject(AuthService);
  protected readonly String = String;

  readonly brand = computed(() => this.ui.focusedBrand());
  readonly data = signal<StrategyScorecard | null>(null);
  readonly loading = signal(false);
  readonly generating = signal(false);
  readonly status = signal('');
  readonly statusType = signal<'success' | 'error' | ''>('');
  readonly view = signal<'report' | 'talking'>('report');
  readonly source = signal<StrategySource>('dashboard');
  readonly product = signal('');
  readonly openId = signal<string | null>(null);
  readonly ticks = signal<Record<string, boolean>>({});
  readonly modulesOn = signal<string[]>([]);
  readonly inputsOpen = signal(false);
  readonly showCompliance = signal(false);
  readonly form = signal<StrategyInputs>({});
  readonly auto = signal<StrategyInputs>({});
  readonly reportId = signal('');
  readonly quota = signal<StrategyQuota | null>(null);
  private lastBrand = '';
  private runId = 0; // bumps on Cancel/Clear/timeout so a late answer from an old run is ignored

  readonly sources: { id: StrategySource; label: string }[] = [
    { id: 'raw', label: 'Raw Data' }, { id: 'dashboard', label: 'Dashboard' }, { id: 'both', label: 'Both' },
  ];
  readonly fields: { key: keyof StrategyInputs; label: string; type: string; hint: string }[] = [
    { key: 'title', label: 'Product Title', type: 'text', hint: 'Enter the listing title' },
    { key: 'description', label: 'Product Description', type: 'text', hint: 'First line only' },
    { key: 'imageCount', label: 'Image Count', type: 'number', hint: '' },
    { key: 'mrp', label: 'Maximum Retail Price (MRP)', type: 'number', hint: '' },
    { key: 'price', label: 'Selling Price', type: 'number', hint: '' },
    { key: 'rating', label: 'Rating', type: 'number', hint: 'e.g., 4.2' },
    { key: 'reviewCount', label: 'Review Count', type: 'number', hint: '' },
    { key: 'cities', label: 'Target Cities', type: 'text', hint: 'Comma-separated' },
    { key: 'adBudget', label: 'Monthly Advertising Budget', type: 'number', hint: '' },
  ];

  readonly moduleList = computed(() => Object.entries(this.data()?.modules ?? {}).map(([id, name]) => ({ id, name })));
  /** AI-written notes for the AI box: only rows and add-ons that have points. */
  readonly aiNotes = computed(() => {
    const d = this.data();
    if (!d) return [];
    const rows = d.rows.filter((r) => r.points.length).map((r) => ({ id: r.id, title: r.title, summary: r.summary, points: r.points }));
    const mods = d.moduleRows.filter((m) => m.points.length).map((m) => ({ id: m.id, title: m.id + ' · ' + (d.modules[m.id] ?? m.title), summary: m.summary, points: m.points }));
    return [...rows, ...mods];
  });
  readonly totalCount = computed(() => (this.data()?.plan.pillars ?? []).reduce((n, p) => n + p.musts.length, 0));
  readonly doneCount = computed(() => {
    const t = this.ticks();
    return (this.data()?.plan.pillars ?? []).reduce((n, p) => n + p.musts.filter((_, i) => t[p.id + '.' + (i + 1)]).length, 0);
  });
  /** First month whose gate is not ticked yet; 6 when all gates are done. */
  readonly currentMonth = computed(() => {
    const months = this.data()?.plan.months ?? [];
    const t = this.ticks();
    const i = months.findIndex((m) => !t['g.' + m.id]);
    return i < 0 ? months.length : i;
  });
  readonly planLine = computed(() => {
    const months = this.data()?.plan.months ?? [];
    const cur = this.currentMonth();
    return cur >= months.length ? 'all 6 gates passed' : 'now in ' + months[cur].id + ' ' + months[cur].title + ', ' + cur + ' of ' + months.length + ' gates passed';
  });

  /** The health tile whose rule is shown. */
  readonly pill = signal('');
  readonly actView = signal<'todo' | 'done'>('todo');
  /** Roadmap month shown below the track; null = the current month. */
  readonly viewMonth = signal<number | null>(null);
  /** Actions ticked off on this computer: area -> ISO date. Kept 7 days, then the action can come back. */
  readonly doneMap = signal<Record<string, string>>({});
  /** Health score per week (Monday's date) on this computer, for "since last week" and the streak. */
  readonly history = signal<Record<string, number>>({});

  /** 0-100 from the health tiles: green 100, amber 50, red 0. Tiles without data are left out. */
  readonly score = computed(() => {
    const pills = (this.data()?.pills ?? []).filter((p) => p.status === 'g' || p.status === 'a' || p.status === 'r');
    if (!pills.length) return 0;
    return Math.round(pills.reduce((n, p) => n + (p.status === 'g' ? 100 : p.status === 'a' ? 50 : 0), 0) / pills.length);
  });
  readonly scoreWord = computed(() => { const s = this.score(); return s >= 80 ? 'strong' : s >= 60 ? 'fair' : s >= 40 ? 'needs work' : 'at risk'; });
  readonly scoreColor = computed(() => { const s = this.score(); return s >= 80 ? 'var(--rx-ok)' : s >= 50 ? 'var(--rx-sky)' : s >= 40 ? 'var(--rx-warn)' : 'var(--rx-bad)'; });
  readonly scoreLine = computed(() => {
    const pills = (this.data()?.pills ?? []).filter((p) => p.status === 'g' || p.status === 'a' || p.status === 'r');
    const red = pills.filter((p) => p.status === 'r');
    const amber = pills.filter((p) => p.status === 'a');
    if (!pills.length) return 'Upload sales, stock and ads to get a score.';
    const fixList = (red.length ? red : amber).map((p) => p.name);
    if (!fixList.length) return 'Every check is green. Keep the weekly rhythm going.';
    const target = Math.round(pills.reduce((n, p) => n + (fixList.includes(p.name) || p.status === 'g' ? 100 : p.status === 'a' ? 50 : 0), 0) / pills.length);
    const names = fixList.length > 1 ? fixList.slice(0, -1).join(', ') + ' and ' + fixList[fixList.length - 1] : fixList[0];
    return `Fix ${names} to reach ${target}.`;
  });
  private weekKey(date = new Date()) {
    const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
  /** Score change against the latest earlier week on record. */
  readonly scoreDelta = computed(() => {
    const h = this.history();
    const now = this.weekKey();
    const before = Object.keys(h).filter((k) => k < now).sort().pop();
    return before === undefined ? null : this.score() - h[before];
  });
  /** The last 8 weeks, oldest first: true when the plan was opened that week. */
  readonly streakCells = computed(() => {
    const h = this.history();
    const out: boolean[] = [];
    for (let i = 7; i >= 0; i--) out.push(h[this.weekKey(new Date(Date.now() - i * 7 * 86400000))] !== undefined);
    return out;
  });
  readonly streakText = computed(() => {
    const cells = this.streakCells();
    let n = 0;
    for (let i = cells.length - 1; i >= 0 && cells[i]; i--) n++;
    return n <= 1 ? 'Open the plan every week to build a streak.' : `${n}-week streak. Keep it going.`;
  });

  private isDone(area: string) {
    const at = this.doneMap()[area];
    return !!at && Date.now() - new Date(at).getTime() < 7 * 86400000;
  }
  readonly todoActions = computed(() => {
    this.doneMap();
    const rank = (s: StrategyStatus) => (s === 'r' ? 0 : s === 'a' ? 1 : 2);
    return (this.data()?.actions ?? []).filter((a) => this.showAction(a) && !this.isDone(a.area)).sort((a, b) => rank(a.status) - rank(b.status));
  });
  readonly doneActions = computed(() => { this.doneMap(); return (this.data()?.actions ?? []).filter((a) => this.showAction(a) && this.isDone(a.area)); });
  toggleDone(area: string) {
    const next = { ...this.doneMap() };
    if (this.isDone(area)) delete next[area]; else next[area] = new Date().toISOString();
    this.doneMap.set(next);
    this.store('done', next);
  }
  actionLabel(a: StrategyAction) { return ({ stock: 'Open Stock', ads: 'Open Advertising', margin: 'Open Profit', listing: 'Add inputs' } as Record<string, string>)[a.area] ?? 'Open'; }

  pickPill(key: string) {
    this.pill.set(this.pill() === key ? '' : key);
    const id = PILL_PILLAR[key];
    if (id) this.openId.set(id);
  }
  readonly pickedPill = computed(() => (this.data()?.pills ?? []).find((p) => p.key === this.pill()) ?? null);

  /** The open pillar: the picked one, else the first that is not finished. */
  readonly openPillar = computed<StrategyPillar | null>(() => {
    const pillars = this.data()?.plan.pillars ?? [];
    const id = this.openId();
    return pillars.find((p) => p.id === id) ?? pillars.find((p) => this.pillarDone(p.id, p.musts.length) < p.musts.length) ?? pillars[0] ?? null;
  });
  pillarColor(p: StrategyPillar) { return p.status === 'r' ? 'var(--rx-bad)' : p.status === 'a' ? 'var(--rx-warn)' : this.pillarDone(p.id, p.musts.length) === p.musts.length ? 'var(--rx-ok)' : 'var(--rx-sky)'; }
  /** "Physical availability (stock where demand is)" -> "Physical availability". */
  shortTitle(t: string) { return t.replace(/\s*\(.*\)\s*$/, ''); }

  readonly viewMonthIndex = computed(() => {
    const n = this.data()?.plan.months.length ?? 0;
    const v = this.viewMonth();
    return v === null ? Math.min(this.currentMonth(), n - 1) : v;
  });
  readonly viewedMonth = computed(() => this.data()?.plan.months[this.viewMonthIndex()] ?? null);
  /** Filled part of the roadmap line, in % of the track width. */
  readonly trackFill = computed(() => {
    const n = this.data()?.plan.months.length ?? 6;
    const done = Math.min(this.currentMonth(), n - 1);
    return (done / n) * 100;
  });

  readonly sortedModules = computed(() => {
    const rank = (r: boolean | null) => (r === true ? 0 : r === null ? 1 : 2);
    return [...(this.data()?.plan.modules ?? [])].sort((a, b) => rank(a.ready) - rank(b.ready));
  });
  readonly readyCount = computed(() => (this.data()?.plan.modules ?? []).filter((m) => m.ready === true).length);
  needsText(m: StrategyModule) { return m.needs.map((n) => (n.ok === true ? '✓ ' : n.ok === false ? '✗ ' : '? ') + n.text).join('\n'); }

  private key(kind: string) { return `strategy.${kind}.${this.brand()}`; }
  private read<T>(kind: string, fallback: T): T {
    try { const raw = localStorage.getItem(this.key(kind)); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
  }
  private store(kind: string, value: unknown) { try { localStorage.setItem(this.key(kind), JSON.stringify(value)); } catch { /* private mode: nothing kept */ } }
  /** After each load: read this brand's ticks-off and history, and save this week's score (whole brand only). */
  private remember() {
    this.doneMap.set(this.read<Record<string, string>>('done', {}));
    const h = this.read<Record<string, number>>('history', {});
    if (!this.product() && (this.data()?.pills ?? []).some((p) => p.status === 'g' || p.status === 'a' || p.status === 'r')) {
      h[this.weekKey()] = this.score();
      const keys = Object.keys(h).sort();
      while (keys.length > 26) delete h[keys.shift() as string];
      this.store('history', h);
    }
    this.history.set(h);
  }

  constructor() {
    effect(() => {
      const brand = this.brand();
      const product = this.product();
      untracked(() => {
        if (brand !== this.lastBrand) { this.lastBrand = brand; this.reportId.set(''); this.pill.set(''); this.viewMonth.set(null); this.openId.set(null); }
        void this.load(brand, product);
        void this.refreshQuota(brand);
      });
    });
  }

  word(s: StrategyStatus) { return WORD[s]; }
  pillText(p: StrategyPill) { return p.value ? p.value : this.word(p.status); }
  when(iso: string) { return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); }
  reportLabel(r: StrategyReportInfo) { return this.when(r.at) + (r.product ? ' · ' + r.product : ' · all products'); }
  lastLabel() {
    const at = this.data()?.last?.at;
    return at ? new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
  }

  private say(text: string, type: 'success' | 'error' | '' = '') { this.status.set(text); this.statusType.set(type); }

  async load(brand: string, product: string) {
    if (!brand) { this.data.set(null); return; }
    this.loading.set(true);
    try {
      const d = await this.api.strategyScorecard(brand, product, this.reportId());
      this.data.set(d);
      this.form.set({ ...d.inputs });
      this.auto.set(d.auto ?? {});
      this.reportId.set(d.selectedId);
      this.ticks.set({ ...d.ticks });
      this.remember();
      if (!this.modulesOn().length && d.last?.modules.length) this.modulesOn.set(d.last.modules);
      this.say('');
    } catch (err) {
      this.data.set(null);
      this.say(err instanceof Error ? err.message : 'Unable to load strategy data.', 'error');
    } finally { this.loading.set(false); }
  }

  async generate() {
    const brand = this.brand();
    if (!brand || this.generating()) return;
    const id = ++this.runId;
    const before = this.quota()?.remaining; // the count before this run, to see when it changes
    this.generating.set(true);
    this.say('Generating your strategy. This may take up to two minutes.');
    // Safety net: if nothing comes back, free the page so it never stays frozen.
    const guard = setTimeout(() => {
      if (id !== this.runId) return;
      this.runId++;
      this.generating.set(false);
      this.say('The AI response timed out. Please discard the draft and try again.', 'error');
    }, 150000);
    try {
      const res = await this.api.generateStrategy(brand, { product: this.product(), source: this.source(), modules: this.modulesOn() });
      if (id !== this.runId) return;
      this.reportId.set(res.saved && res.reportId ? res.reportId : 'draft');
      await this.load(brand, this.product());
      if (!res.saved) this.say(res.note || 'The AI did not respond.', 'error');
      else this.say(res.note ? 'Saved as a new report. ' + res.note : 'Saved as a new report.', 'success');
    } catch (err) {
      if (id !== this.runId) return;
      this.say(err instanceof Error ? err.message : 'Unable to generate strategy.', 'error');
    } finally {
      clearTimeout(guard);
      void this.refreshQuotaAfterGenerate(brand, before);
      if (id === this.runId) this.generating.set(false);
    }
  }

  /** Stops waiting for a running Generate and tells the server to drop it. No confirmation, nothing is deleted but the run. */
  async cancelGenerate() {
    const brand = this.brand();
    this.runId++;
    this.generating.set(false);
    this.say('Cancelled.');
    if (!brand) return;
    try { await this.api.clearStrategy(brand); await this.load(brand, this.product()); } catch { /* the page is already free */ }
  }

  /** Deletes only the report being shown. Older saved reports and the failed log stay. */
  async deleteReport() {
    const brand = this.brand();
    const id = this.data()?.selectedId;
    if (!brand || !id || this.generating()) return;
    const text = id === 'draft' ? 'Discard the current draft?' : 'Delete this saved report for ' + brand + '? Other reports and input data will remain. This action cannot be undone.';
    if (!window.confirm(text)) return;
    try {
      await this.api.clearStrategy(brand, id);
      this.reportId.set('');
      await this.load(brand, this.product());
      this.say('Deleted.', 'success');
    } catch (err) {
      this.say(err instanceof Error ? err.message : 'Unable to delete.', 'error');
    }
  }

  async pickReport(id: string) {
    this.reportId.set(id);
    await this.load(this.brand(), this.product());
  }
    /** After a Generate the count can lag on OpenRouter's side: ask every 5 seconds (up to 1 minute) until it changes. */
  private async refreshQuotaAfterGenerate(brand: string, before?: number) {
    for (let i = 0; i < 12; i++) {
      await this.refreshQuota(brand);
      const now = this.quota()?.remaining;
      if (before === undefined || now === undefined || now !== before) return;
      await new Promise((resolve) => setTimeout(resolve, 5000));
    }
  }
  /** Free requests left today. Hidden when the server cannot read it. */
  async refreshQuota(brand: string) {
    if (!brand) return;
    try { this.quota.set(await this.api.strategyQuota(brand)); } catch { this.quota.set(null); }
  }

  /** The upload's value for a field, shown as the placeholder. Empty when there is none. */
  autoText(key: string): string {
    const v = (this.auto() as Record<string, unknown>)[key];
    return v === undefined || v === null || v === '' ? '' : 'Upload: ' + v;
  }

  setField(key: keyof StrategyInputs | 'compliance' | 'firstImageHasText', value: string) {
    const next: Record<string, unknown> = { ...this.form() };
    if (value === '') delete next[key];
    else if (key === 'firstImageHasText') next[key] = value === 'true';
    else if (['imageCount', 'mrp', 'price', 'rating', 'reviewCount', 'adBudget'].includes(key)) next[key] = Number(value);
    else next[key] = value;
    this.form.set(next as StrategyInputs);
  }

  async saveInputs() {
    const brand = this.brand();
    if (!brand) return;
    try {
      await this.api.saveStrategyInputs(brand, this.form());
      this.inputsOpen.set(false);
      await this.load(brand, this.product());
      this.say('Changes saved.', 'success');
    } catch (err) { this.say(err instanceof Error ? err.message : 'Unable to save.', 'error'); }
  }

  toggleRow(id: string) { this.openId.set(this.openId() === id ? null : id); }

  /** Where each "Priority Actions" card leads. Listing opens the Input Data panel (its fields are the problem). */
  private readonly ACTION_PAGE: Record<string, string> = {
    stock: '/inventory', ads: '/campaign-analysis', margin: '/profit', listing: 'inputs',
  };

  actionPage(a: StrategyAction): string {
    return this.ACTION_PAGE[a.area] ?? '';
  }

  /** Profit is hidden while presenting (its page is blocked then) and for accounts without the profit permission. */
  showAction(a: StrategyAction): boolean {
    const page = this.actionPage(a);
    if (page === '/profit') return this.auth.can('profit') && !this.ui.presenting();
    return true;
  }

  goAction(a: StrategyAction) {
    const target = this.actionPage(a);
    if (!target) return;
    if (target === 'inputs') { this.inputsOpen.set(true); return; }
    const hero = this.data()?.hero;
    if (hero) this.ui.setFocus(hero); // Stock and Advertising open on the hero product
    void this.router.navigateByUrl(target);
  }

  openFor(pillKey: string) {
    const id = PILL_PILLAR[pillKey];
    if (!id) return;
    this.openId.set(id);
    setTimeout(() => document.getElementById('strat-' + id)?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }

  pillsOf(pillarId: string): StrategyPill[] { return (this.data()?.pills ?? []).filter((p) => PILL_PILLAR[p.key] === pillarId); }
  pillarDone(pillarId: string, total: number): number {
    const t = this.ticks();
    let n = 0;
    for (let i = 1; i <= total; i++) if (t[pillarId + '.' + i]) n++;
    return n;
  }

  /** Ticks save per brand. The screen changes at once; a failed save puts it back and says so. */
  async toggleTick(id: string) {
    const brand = this.brand();
    if (!brand) return;
    const before = this.ticks();
    const next = { ...before };
    if (next[id]) delete next[id]; else next[id] = true;
    this.ticks.set(next);
    try { await this.api.saveStrategyTicks(brand, next); }
    catch (err) { this.ticks.set(before); this.say(err instanceof Error ? err.message : 'Unable to save progress.', 'error'); }
  }

  toggleModule(id: string) {
    const on = this.modulesOn();
    this.modulesOn.set(on.includes(id) ? on.filter((x) => x !== id) : [...on, id]);
  }

  copyPoints() {
    const list = (this.data()?.talkingPoints ?? []).map((t, i) => (i + 1) + '. ' + t).join('\n');
    void navigator.clipboard.writeText(list).then(() => this.say('Copied to clipboard.', 'success'));
  }

  download() {
    const d = this.data();
    if (!d) return;
    const t = this.ticks();
    const box = (on: boolean) => (on ? '[x] ' : '[ ] ');
    const md = [
      '# Strategy Report: ' + d.brand, '',
      '## Current Position', ...d.pills.map((p) => '- ' + p.name + ' (' + WORD[p.status] + (p.value ? ', ' + p.value : '') + '): ' + p.note), '',
      '## Priority Actions', ...d.actions.map((a) => '- **' + a.title + '**. Why: ' + a.why + ' Result: ' + a.result), '',
      '## Six-Month Roadmap (' + this.planLine() + ')',
      ...d.plan.months.flatMap((m) => ['### ' + m.id + ' ' + m.title + ' (' + m.focus + ')', ...m.actions.map((a) => '- ' + a), box(!!t['g.' + m.id]) + 'Gate: ' + m.gate, '']),
      '## Foundation Checklist (' + this.doneCount() + ' of ' + this.totalCount() + ' completed)',
      ...d.plan.pillars.flatMap((p) => ['### ' + p.title, p.why, ...p.facts.map((f) => '- ' + f), ...p.musts.map((m, i) => box(!!t[p.id + '.' + (i + 1)]) + m), ...(p.stop ? ['Stop: ' + p.stop] : []), '']),
      '## Optional Enhancements', ...d.plan.modules.map((m) => '- ' + m.id + ' ' + m.name + ': ' + (m.ready === true ? 'ready' : m.ready === false ? 'not yet' : 'check yourself')), '',
      ...(d.talkingPoints.length ? ['## Key Talking Points', ...d.talkingPoints.map((x, i) => (i + 1) + '. ' + x), ''] : []),
      ...this.aiNotes().flatMap((n) => ['## AI note: ' + n.title, n.summary, ...n.points.map((x) => '- ' + x), '']),
      ...(d.assumptions.length ? ['## Assumptions', ...d.assumptions.map((a) => '- ' + a)] : []),
    ].join('\n');
    const url = URL.createObjectURL(new Blob([md], { type: 'text/markdown' }));
    const a = document.createElement('a');
    a.href = url; a.download = d.brand.replace(/\W+/g, '-') + '-strategy.md'; a.click();
    URL.revokeObjectURL(url);
  }
}