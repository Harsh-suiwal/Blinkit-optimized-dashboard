import { Component, ElementRef, HostListener, OnDestroy, computed, inject, input, signal, viewChild } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { UploadCancelledError } from '../core/api.service';
import { UploadOptions } from '../core/models';
import { UiStateService } from '../core/ui-state.service';

/** What a page's upload function hands back when it has finished. */
export interface UploadResult {
  /**
   * success: saved (green box) · duplicate: the same file was already processed today (offers "Upload it again anyway")
   * cancelled: the person stopped it (e.g. said no to the replace warning) · handoff: the page takes over (Advertising's brand queue), the box goes quiet
   */
  type: 'success' | 'duplicate' | 'cancelled' | 'handoff';
  /** The page's own result sentence, e.g. "Uploaded successfully - 1240 rows for Oicia." */
  text: string;
  /** Bold first line; defaults per type ("Upload complete", "Already uploaded today", ...). */
  title?: string;
  /** A second line that needs attention, e.g. skipped rows. */
  note?: string;
  /** Next step, e.g. { label: 'View stock', route: '/inventory' } (only used on the Uploads page). */
  link?: { label: string; route: string };
}

/** Handed to the page's upload function: pass options to the ApiService upload call, call step() for real extra steps. */
export interface UploadContext {
  options: UploadOptions;
  /** Starts a new step in the list (the previous one is ticked). Only for steps that really happen. */
  step(label: string): void;
}

export type UploadRun = (file: File, ctx: UploadContext) => Promise<UploadResult>;

/** The same answer for every page when the server's same-day duplicate guard skipped the file. */
export const DUPLICATE_UPLOAD: UploadResult = { type: 'duplicate', text: 'This exact file was already processed today, so nothing changed.' };

/** Same limit as MAX_UPLOAD_BYTES in server.js. */
const MAX_BYTES = 25 * 1024 * 1024;

type Phase = 'idle' | 'uploading' | 'processing' | 'done' | 'failed' | 'invalid';
interface Step { label: string; done: boolean; }

/**
 * One upload control for every report upload in the app (Dec 2026).
 * variant "full" (Uploads page): drop area + Select file button, the progress and result box under it.
 * variant "compact" (page top bars): the button itself shows "Uploading 45%" / "Processing… 12s", and the
 * same box opens under it and stays until closed.
 * States: uploading (real % from HttpClient reportProgress, MB, rough time left, Cancel) -> processing
 * (moving bar + seconds; the server does not report its own steps) -> done / already uploaded / failed.
 * The button is disabled while busy, so a file cannot be sent twice. Closing the browser tab while busy asks first.
 */
@Component({
  selector: 'app-upload-box',
  imports: [NgTemplateOutlet, RouterLink],
  template: `
    <ng-template #panel>
      @switch (phase()) {
        @case ('uploading') {
          <div class="ub-panel">
            <div class="ub-row"><span class="ub-file">{{ fileName() }}</span><span class="ub-num">{{ percent() }}%</span></div>
            <div class="ub-bar" role="progressbar" aria-label="Upload progress" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="percent()"><i [style.width.%]="percent()"></i></div>
            <div class="ub-row"><span>Uploading · {{ mb(loaded()) }} of {{ mb(total()) }}</span>@if (timeLeft(); as left) { <span class="ub-num">{{ left }}</span> }</div>
            @if (steps().length) { <ng-container [ngTemplateOutlet]="stepList" /> }
            <button type="button" class="ub-link" (click)="cancel()">Cancel upload</button>
          </div>
        }
        @case ('processing') {
          <div class="ub-panel">
            <div class="ub-row"><span class="ub-file">{{ fileName() }}</span><span class="ub-num">{{ seconds() }}s</span></div>
            <div class="ub-bar ub-busy" aria-hidden="true"><i></i></div>
            <ng-container [ngTemplateOutlet]="stepList" />
            <span class="ub-small">Large reports can take up to a minute. You can keep using this page.</span>
          </div>
        }
        @case ('done') {
          @if (result(); as r) {
            <div class="ub-panel" [class.ub-ok]="r.type === 'success'" role="status">
              <strong>{{ resultTitle() }}</strong>
              <span>{{ r.text }}</span>
              @if (r.note) { <span class="ub-note">{{ r.note }}</span> }
              @if (r.type === 'success') { <span class="ub-small">Took {{ seconds() }}s · {{ fileName() }}</span> }
              <div class="ub-acts">
                @if (r.link && r.type === 'success') { <a class="ub-link" [routerLink]="r.link.route">{{ r.link.label }}</a> }
                @if (r.type === 'duplicate') { <button type="button" class="ub-link" (click)="retry(true)">Upload it again anyway</button> }
                <button type="button" class="ub-link" (click)="pick()">Upload another</button>
              </div>
            </div>
          }
        }
        @case ('failed') {
          <div class="ub-panel ub-err" role="alert">
            <strong>Upload failed</strong>
            <span>{{ error() }}</span>
            <div class="ub-acts">
              <button type="button" class="ub-link" (click)="retry(false)">Try again</button>
              <button type="button" class="ub-link" (click)="pick()">Choose another file</button>
            </div>
          </div>
        }
        @case ('invalid') {
          <div class="ub-panel ub-err" role="alert">
            <strong>That file can't be used</strong>
            <span>{{ error() }}</span>
          </div>
        }
      }
    </ng-template>

    <ng-template #stepList>
      <ul class="ub-steps">
        @for (s of steps(); track $index) { <li [class.ub-done]="s.done" [class.ub-now]="!s.done && (phase() === 'processing' || $last)">{{ s.label }}</li> }
      </ul>
    </ng-template>

    @if (variant() === 'full') {
      <div class="ub ub-full" aria-live="polite" [attr.data-phase]="phase()">
        <div class="ub-drop" [class.ub-over]="dragOver()" (dragover)="onDragOver($event)" (dragleave)="dragOver.set(false)" (drop)="onDrop($event)">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/></svg>
          <span><b>{{ dropText() }}</b> or</span>
          <label class="upload-btn" [class.disabled]="locked()" [title]="tooltip()">{{ buttonText() }}<input #fileInput type="file" [accept]="accept()" hidden [disabled]="locked()" (change)="onPicked($event)"></label>
          <span class="ub-small">{{ hint() || defaultHint() }}</span>
        </div>
        <ng-container [ngTemplateOutlet]="panel" />
      </div>
    } @else {
      <div class="ub ub-compact" aria-live="polite">
        <label class="upload-btn ub-btn" [class.disabled]="locked()" [class.mdx-iconup]="iconOnly()" [title]="iconOnly() ? (tooltip() || buttonText()) : tooltip()" [attr.aria-label]="iconOnly() ? buttonText() : null">
          @if (iconOnly()) {
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V8"/><path d="M7 13l5 -5l5 5"/><path d="M5 4h14"/></svg><span class="mdx-sr">{{ buttonText() }}</span>
          } @else {
            <span>{{ buttonText() }}</span>
          }
          @if (phase() === 'uploading') { <span class="ub-bar ub-mini" aria-hidden="true"><i [style.width.%]="percent()"></i></span> }
          @if (phase() === 'processing') { <span class="ub-bar ub-mini ub-busy" aria-hidden="true"><i></i></span> }
          <input #fileInput type="file" [accept]="accept()" hidden [disabled]="locked()" (change)="onPicked($event)">
        </label>
        @if (popOpen() && phase() !== 'idle') {
          <div class="ub-pop">
            @if (!busy()) { <button type="button" class="ub-close" aria-label="Close" (click)="popOpen.set(false)">✕</button> }
            <ng-container [ngTemplateOutlet]="panel" />
          </div>
        }
      </div>
    }
  `,
})
export class UploadBoxComponent implements OnDestroy {
  /** Button text when nothing is happening, e.g. "Upload Inventory". */
  readonly label = input('Select file');
  readonly accept = input('.xlsx,.xls');
  readonly variant = input<'full' | 'compact'>('compact');
  /** Small line under the button in the full variant; defaults to the accepted types and size. */
  readonly hint = input('');
  /** Bold line in the full variant's drop area. */
  readonly dropText = input('Drag the report here');
  readonly tooltip = input('');
  readonly disabled = input(false);
  /** The page's upload: calls ApiService with ctx.options, refreshes the page, returns the result sentence. */
  readonly run = input.required<UploadRun>();
  private readonly ui = inject(UiStateService);
  /** Modern look: the compact button is a round blue icon (up arrow); the text stays for screen readers and the tooltip. */
  readonly iconOnly = computed(() => this.ui.look() === 'modern');

  private readonly fileInput = viewChild<ElementRef<HTMLInputElement>>('fileInput');

  readonly phase = signal<Phase>('idle');
  readonly fileName = signal('');
  readonly loaded = signal(0);
  readonly total = signal(0);
  readonly steps = signal<Step[]>([]);
  readonly result = signal<UploadResult | null>(null);
  readonly error = signal('');
  readonly dragOver = signal(false);
  readonly popOpen = signal(false);
  private readonly now = signal(Date.now());
  private startedAt = 0;
  private sendStartedAt = 0;
  private finishedAt = 0;
  private ticker?: ReturnType<typeof setInterval>;
  private abort?: AbortController;
  private lastFile: File | null = null;
  private lastRun: UploadRun | null = null;

  readonly busy = computed(() => this.phase() === 'uploading' || this.phase() === 'processing');
  readonly locked = computed(() => this.busy() || this.disabled());
  readonly percent = computed(() => (this.total() ? Math.min(100, Math.floor((this.loaded() / this.total()) * 100)) : 0));
  readonly seconds = computed(() => Math.max(0, Math.round(((this.busy() ? this.now() : this.finishedAt) - this.startedAt) / 1000)));
  readonly buttonText = computed(() => {
    if (this.phase() === 'uploading') return `Uploading ${this.percent()}%`;
    if (this.phase() === 'processing') return `Processing… ${this.seconds()}s`;
    return this.label();
  });
  readonly resultTitle = computed(() => {
    const r = this.result();
    if (!r) return '';
    if (r.title) return r.title;
    return r.type === 'success' ? 'Upload complete' : r.type === 'duplicate' ? 'Already uploaded today' : 'Upload cancelled';
  });
  /** Rough on purpose: a precise estimate that turns out wrong is worse than none. */
  readonly timeLeft = computed(() => {
    const spent = (this.now() - this.sendStartedAt) / 1000;
    const loaded = this.loaded();
    if (spent < 1 || !loaded || loaded >= this.total()) return '';
    const left = ((this.total() - loaded) * spent) / loaded;
    if (left < 5) return 'a few seconds left';
    if (left < 60) return `about ${Math.ceil(left / 5) * 5}s left`;
    return `about ${Math.ceil(left / 60)} min left`;
  });

  ngOnDestroy() { clearInterval(this.ticker); }

  defaultHint() {
    const types = this.accept().split(',').map((t) => t.trim()).filter(Boolean).join(' or ');
    return `Excel file (${types}), up to 25MB`;
  }

  mb(bytes: number) { return `${(bytes / (1024 * 1024)).toFixed(1)} MB`; }

  /** Opens the file picker (Upload another / Choose another file). */
  pick() { this.fileInput()?.nativeElement.click(); }

  onPicked(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // so the same file can be picked again
    if (file) void this.start(file);
  }

  onDragOver(event: DragEvent) {
    event.preventDefault();
    if (!this.locked()) this.dragOver.set(true);
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    this.dragOver.set(false);
    const file = event.dataTransfer?.files?.[0];
    if (file && !this.locked()) void this.start(file);
  }

  /** Uploads a file with the page's run function. */
  start(file: File) { return this.startWith(file, this.run()); }

  /** Uploads a file with another function, e.g. Advertising's second pass after the brand queue. */
  async startWith(file: File, run: UploadRun, force = false) {
    if (this.busy()) return;
    this.lastFile = file;
    this.lastRun = run;
    this.fileName.set(file.name);
    this.result.set(null);
    this.error.set('');
    this.steps.set([]);
    this.popOpen.set(true);
    const problem = this.check(file);
    if (problem) { this.error.set(problem); this.phase.set('invalid'); return; }

    this.abort = new AbortController();
    this.startedAt = this.sendStartedAt = Date.now();
    this.now.set(this.startedAt);
    this.loaded.set(0);
    this.total.set(file.size);
    this.phase.set('uploading');
    clearInterval(this.ticker);
    this.ticker = setInterval(() => this.now.set(Date.now()), 500);

    const ctx: UploadContext = {
      options: { signal: this.abort.signal, force, onProgress: (loaded, total) => this.progress(loaded, total) },
      step: (label) => this.step(label),
    };
    try {
      const result = await run(file, ctx);
      this.finish();
      if (result.type === 'handoff') { this.phase.set('idle'); this.popOpen.set(false); return; }
      this.result.set(result);
      this.phase.set('done');
    } catch (error) {
      this.finish();
      if (error instanceof UploadCancelledError) {
        this.result.set({ type: 'cancelled', text: 'Nothing was saved, and your data is unchanged.' });
        this.phase.set('done');
        return;
      }
      this.error.set(error instanceof Error && error.message ? error.message : 'The upload did not go through. Please try again.');
      this.phase.set('failed');
    }
  }

  cancel() { this.abort?.abort(); }

  retry(force: boolean) {
    if (this.lastFile && this.lastRun) void this.startWith(this.lastFile, this.lastRun, force);
  }

  /** Ask before the tab is closed while a file is still on its way. */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent) {
    if (!this.busy()) return;
    event.preventDefault();
    event.returnValue = '';
  }

  private check(file: File): string {
    const allowed = this.accept().split(',').map((t) => t.trim().toLowerCase()).filter(Boolean);
    const name = file.name.toLowerCase();
    if (allowed.length && !allowed.some((ext) => name.endsWith(ext))) {
      return `"${file.name}" isn't a ${allowed.join(' or ')} file. Pick the Excel report you downloaded from Blinkit. Nothing was uploaded.`;
    }
    if (file.size > MAX_BYTES) return `"${file.name}" is ${this.mb(file.size)}; the limit is 25 MB. Nothing was uploaded.`;
    if (!file.size) return `"${file.name}" is empty. Nothing was uploaded.`;
    return '';
  }

  private progress(loaded: number, total: number) {
    if (this.phase() !== 'uploading') {
      // A second request for the same run (Advertising saves after checking): show its % again.
      this.sendStartedAt = Date.now();
      this.phase.set('uploading');
    }
    this.loaded.set(loaded);
    this.total.set(total || this.total());
    if (loaded >= (total || this.total())) this.uploaded();
  }

  /** The whole file has reached the server: from here on it is the server's work. */
  private uploaded() {
    this.phase.set('processing');
    const sent = `File uploaded (${this.mb(this.total())})`;
    this.steps.update((steps) => {
      if (steps.some((s) => s.label.startsWith('File uploaded'))) return steps;
      // No page-specific steps: the server reads, checks and saves in one go and does not report which part it is on.
      if (!steps.length) return [{ label: sent, done: true }, { label: 'Processing on the server…', done: false }];
      return [{ label: sent, done: true }, ...steps];
    });
  }

  private step(label: string) {
    this.steps.update((steps) => [...steps.map((s) => ({ ...s, done: true })), { label, done: false }]);
  }

  private finish() {
    clearInterval(this.ticker);
    this.finishedAt = Date.now();
    this.now.set(this.finishedAt);
    this.abort = undefined;
  }
}
