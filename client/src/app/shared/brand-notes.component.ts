import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { BrandNote } from '../core/models';

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** Where the hinge sits, as % of the window height from the top; saved per user in this browser. */
const HINGE_KEY = 'blinkitNotesHinge';
const HINGE_DEFAULT = 50;
const HINGE_MIN = 8;
const HINGE_MAX = 92;
/** A press that moves less than this (px) is a click, not a drag. */
const DRAG_THRESHOLD = 5;

type NoteFilter = 'all' | 'urgent' | 'mine';

/**
 * Notes for one brand: remarks and urgent items for the team, saved in Supabase (table brand_notes). Shown on every page
 * (mounted in layout/app-shell.component.ts) as a slim hinge on the right edge of the window: hovering slides it out to
 * show "Notes" and the urgent count, a click opens the notes drawer. The hinge can be dragged up and down the edge; its
 * place is remembered per user in this browser (localStorage). A drag never counts as a click.
 * Urgent notes come first, then the newest. Anyone who can see the brand can add a note; its author (or an admin) can
 * edit, mark urgent or delete it, and a delete can be undone. Each note is tied to its author. Admins see every note
 * and can hide one from everyone else ("Hide from users"); the server never sends a hidden note to anyone but an admin.
 * Not shown while presenting or when no brand is picked (the app shell decides), because these are internal remarks.
 */
@Component({
  selector: 'app-brand-notes',
  template: `
    @if (!open()) {
      <button type="button" class="notes-hinge" [class.peek]="peek() || dragging()" [class.dragging]="dragging()" [style.top.%]="hingeTop()"
        [attr.aria-label]="'Open notes for ' + brand() + (urgentCount() ? ', ' + urgentCount() + ' urgent' : '')"
        title="Notes (drag to move)"
        (mouseenter)="peek.set(true)" (mouseleave)="peek.set(false)" (focus)="peek.set(true)" (blur)="peek.set(false)"
        (pointerdown)="dragStart($event)" (pointermove)="dragMove($event)" (pointerup)="dragEnd($event)" (pointercancel)="dragEnd($event)"
        (click)="hingeClick()">
        <span class="notes-hinge-rest" aria-hidden="true">
          @if (urgentCount()) { <span class="notes-hinge-dot"></span> }
          <span class="notes-hinge-grip"></span>
        </span>
        <span class="notes-hinge-peek" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 3h10l4 4v14H5z"/><path d="M9 9h6M9 13h6M9 17h4"/></svg>
          <span class="notes-hinge-label">Notes</span>
          @if (urgentCount()) { <span class="notes-hinge-count">{{ urgentCount() }}</span> }
        </span>
      </button>
    }

    @if (open()) {
      <aside class="notes-drawer" role="complementary" [attr.aria-label]="'Notes for ' + brand()" tabindex="-1" (keydown.escape)="close()">
        <header class="notes-drawer-head">
          <div>
            <h2>Notes</h2>
            <span class="muted">{{ brand() }} · {{ notes().length }} {{ notes().length === 1 ? 'note' : 'notes' }}{{ urgentCount() ? ', ' + urgentCount() + ' urgent' : '' }}</span>
          </div>
          <button type="button" class="notes-drawer-close" aria-label="Close notes" title="Close (Esc)" (click)="close()">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </header>

        <div class="notes-filters" role="group" aria-label="Show">
          @for (f of filters(); track f.key) {
            <button type="button" class="notes-filter" [class.active]="filter() === f.key" [attr.aria-pressed]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label }} {{ f.count }}</button>
          }
        </div>

        @if (error()) { <p class="brand-note-error" role="alert">{{ error() }}</p> }
        @if (lastRemoved(); as removed) {
          <p class="brand-note-undo">Note deleted. <button type="button" class="link-btn" (click)="undo(removed)">Undo</button></p>
        }

        <div class="notes-drawer-list">
          @if (loading() && !notes().length) {
            <p class="muted">Loading notes…</p>
          } @else if (!shown().length) {
            <p class="muted">{{ notes().length ? 'No notes here.' : 'No notes for ' + brand() + ' yet.' }}</p>
          } @else {
            <ul class="brand-note-list">
              @for (note of shown(); track note.id) {
                <li class="brand-note" [class.urgent]="note.urgent" [class.is-hidden]="note.hidden">
                  @if (editingId() === note.id) {
                    <textarea class="brand-note-input" rows="3" maxlength="2000" aria-label="Edit note" [value]="editText()" (input)="editText.set($any($event.target).value)"
                      (keydown.control.enter)="saveEdit(note)" (keydown.meta.enter)="saveEdit(note)" (keydown.escape)="$event.stopPropagation(); editingId.set('')"></textarea>
                    <div class="brand-note-actions">
                      <button type="button" class="secondary-btn" [disabled]="saving() || !editText().trim()" (click)="saveEdit(note)">Save</button>
                      <button type="button" class="link-btn" (click)="editingId.set('')">Cancel</button>
                    </div>
                  } @else {
                    <div class="brand-note-body">@if (note.hidden) { <span class="note-hidden-tag" [title]="hiddenTitle(note)">Hidden from users</span> }@if (note.urgent) { <span class="note-urgent-tag">Urgent</span> }{{ note.body }}</div>
                    <div class="brand-note-meta">
                      <span>{{ note.author }} · {{ when(note.createdAt) }}{{ edited(note) ? ' · edited' : '' }}</span>
                      @if (note.canEdit || note.canHide) {
                        <span class="brand-note-actions">
                          <button type="button" class="link-btn" [disabled]="saving()" (click)="toggleUrgent(note)">{{ note.urgent ? 'Not urgent' : 'Mark urgent' }}</button>
                          <button type="button" class="link-btn" (click)="startEdit(note)">Edit</button>
                          @if (note.canHide) {
                            <button type="button" class="link-btn" [disabled]="saving()" (click)="toggleHidden(note)">{{ note.hidden ? 'Show to users' : 'Hide from users' }}</button>
                          }
                          <button type="button" class="link-btn brand-note-delete" [disabled]="saving()" (click)="remove(note)">Delete</button>
                        </span>
                      }
                    </div>
                  }
                </li>
              }
            </ul>
          }
        </div>

        <form class="notes-drawer-form" (submit)="$event.preventDefault(); add()">
          <label for="newBrandNote">Add a note</label>
          <textarea id="newBrandNote" class="brand-note-input" rows="3" maxlength="2000" [placeholder]="'A remark or urgent item for ' + brand() + '…'"
            [value]="draft()" (input)="draft.set($any($event.target).value)" (keydown.control.enter)="add()" (keydown.meta.enter)="add()"></textarea>
          <div class="brand-note-form-row">
            <label class="brand-note-urgent"><input type="checkbox" [checked]="draftUrgent()" (change)="draftUrgent.set($any($event.target).checked)"> Urgent</label>
            <button type="submit" class="secondary-btn notes-add-btn" [disabled]="saving() || !draft().trim()">{{ saving() ? 'Saving…' : 'Add note' }}</button>
          </div>
        </form>
      </aside>
    }
  `,
})
export class BrandNotesComponent {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);
  readonly brand = input.required<string>();

  readonly notes = signal<BrandNote[]>([]);
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly draft = signal('');
  readonly draftUrgent = signal(false);
  readonly editingId = signal('');
  readonly editText = signal('');
  readonly lastRemoved = signal<BrandNote | null>(null);
  readonly open = signal(false);
  readonly peek = signal(false);
  readonly filter = signal<NoteFilter>('all');
  readonly hingeTop = signal(HINGE_DEFAULT);
  readonly dragging = signal(false);

  readonly urgentCount = computed(() => this.notes().filter((n) => n.urgent).length);
  readonly filters = computed(() => {
    const notes = this.notes();
    return [
      { key: 'all' as NoteFilter, label: 'All', count: notes.length },
      { key: 'urgent' as NoteFilter, label: 'Urgent', count: this.urgentCount() },
      { key: 'mine' as NoteFilter, label: 'Mine', count: notes.filter((n) => n.mine).length },
    ];
  });
  readonly shown = computed(() => {
    const f = this.filter();
    const notes = this.notes();
    if (f === 'urgent') return notes.filter((n) => n.urgent);
    if (f === 'mine') return notes.filter((n) => n.mine);
    return notes;
  });
  /** Set by a press on the hinge; a move past DRAG_THRESHOLD turns it into a drag. */
  private press: { pointerId: number; startY: number; moved: boolean } | null = null;
  /** True right after a drag, so the click the browser fires on release does not open the drawer. */
  private suppressClick = false;
  private requestId = 0;

  constructor() {
    effect(() => {
      const brand = this.brand();
      untracked(() => void this.load(brand));
    });
    effect(() => {
      const user = this.auth.user()?.email ?? '';
      untracked(() => this.hingeTop.set(this.readHinge(user)));
    });
  }

  close() {
    this.open.set(false);
    this.peek.set(false);
  }

  hingeClick() {
    if (this.suppressClick) {
      this.suppressClick = false;
      return;
    }
    this.open.set(true);
    this.peek.set(false);
    // Focus the drawer so Esc closes it straight away.
    setTimeout(() => (document.querySelector('.notes-drawer') as HTMLElement | null)?.focus());
  }

  dragStart(event: PointerEvent) {
    if (event.button !== 0) return;
    this.press = { pointerId: event.pointerId, startY: event.clientY, moved: false };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  }

  dragMove(event: PointerEvent) {
    const press = this.press;
    if (!press || press.pointerId !== event.pointerId) return;
    if (!press.moved && Math.abs(event.clientY - press.startY) < DRAG_THRESHOLD) return;
    press.moved = true;
    this.dragging.set(true);
    this.hingeTop.set(this.clampTop((event.clientY / window.innerHeight) * 100));
  }

  dragEnd(event: PointerEvent) {
    const press = this.press;
    if (!press || press.pointerId !== event.pointerId) return;
    this.press = null;
    if (!press.moved) return;
    this.dragging.set(false);
    this.suppressClick = event.type === 'pointerup';
    setTimeout(() => (this.suppressClick = false)); // a click only ever follows pointerup at once
    this.saveHinge();
  }

  private clampTop(value: number) {
    return Math.round(Math.min(HINGE_MAX, Math.max(HINGE_MIN, value)) * 10) / 10;
  }

  private hingeKey(user: string) {
    return `${HINGE_KEY}:${user.trim().toLowerCase()}`;
  }

  private readHinge(user: string) {
    try {
      const saved = Number(localStorage.getItem(this.hingeKey(user)));
      return saved ? this.clampTop(saved) : HINGE_DEFAULT;
    } catch {
      return HINGE_DEFAULT;
    }
  }

  private saveHinge() {
    try {
      localStorage.setItem(this.hingeKey(this.auth.user()?.email ?? ''), String(this.hingeTop()));
    } catch {
      // Private mode or full storage: the hinge just goes back to the middle next time.
    }
  }

  private async load(brand: string) {
    const id = ++this.requestId;
    // Never show the previous brand's notes under the new brand's name.
    this.notes.set([]);
    this.error.set('');
    this.lastRemoved.set(null);
    this.editingId.set('');
    this.filter.set('all');
    if (!brand) return;
    this.loading.set(true);
    try {
      const result = await this.api.brandNotes(brand);
      if (id === this.requestId) this.notes.set(this.sorted(result.notes));
    } catch (error) {
      if (id === this.requestId) this.error.set(this.message(error, 'Notes could not be loaded.'));
    } finally {
      if (id === this.requestId) this.loading.set(false);
    }
  }

  async add() {
    const body = this.draft().trim();
    if (!body || this.saving()) return;
    await this.run(async () => {
      const { note } = await this.api.addBrandNote(this.brand(), body, this.draftUrgent());
      this.put(note);
      this.draft.set('');
      this.draftUrgent.set(false);
    }, 'The note could not be saved.');
  }

  startEdit(note: BrandNote) {
    this.editingId.set(note.id);
    this.editText.set(note.body);
  }

  async saveEdit(note: BrandNote) {
    const body = this.editText().trim();
    if (!body || this.saving()) return;
    await this.run(async () => {
      const { note: saved } = await this.api.updateBrandNote(note, { body });
      this.put(saved);
      this.editingId.set('');
    }, 'The note could not be saved.');
  }

  async toggleUrgent(note: BrandNote) {
    await this.run(async () => {
      const { note: saved } = await this.api.updateBrandNote(note, { urgent: !note.urgent });
      this.put(saved);
    }, 'The note could not be saved.');
  }

  /** Admins only: hides the note from everyone who is not an admin, or shows it again. */
  async toggleHidden(note: BrandNote) {
    await this.run(async () => {
      const { note: saved } = await this.api.updateBrandNote(note, { hidden: !note.hidden });
      this.put(saved);
    }, 'The note could not be saved.');
  }

  hiddenTitle(note: BrandNote) {
    const by = note.hiddenBy ? ` by ${note.hiddenBy}` : '';
    return `Only admins see this note. Hidden${by}${note.hiddenAt ? ' on ' + this.when(note.hiddenAt) : ''}.`;
  }

  async remove(note: BrandNote) {
    await this.run(async () => {
      const { removed } = await this.api.deleteBrandNote(note);
      this.notes.update((list) => list.filter((n) => n.id !== note.id));
      this.lastRemoved.set(removed ?? note);
    }, 'The note could not be deleted.');
  }

  async undo(note: BrandNote) {
    await this.run(async () => {
      const result = await this.api.restoreBrandNote(note);
      this.lastRemoved.set(null);
      if (result.note) this.put(result.note);
      else await this.load(this.brand());
    }, 'The note could not be restored.');
  }

  /** "5 Dec 2026, 17:13" in the browser's time zone. */
  when(iso: string) {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]} ${d.getFullYear()}, ${time}`;
  }

  /** Changed more than a minute after it was written. */
  edited(note: BrandNote) {
    return new Date(note.updatedAt).getTime() - new Date(note.createdAt).getTime() > 60000;
  }

  private async run(action: () => Promise<void>, fallback: string) {
    if (this.saving()) return;
    const brand = this.brand();
    this.saving.set(true);
    this.error.set('');
    try {
      await action();
    } catch (error) {
      if (brand === this.brand()) this.error.set(this.message(error, fallback));
    } finally {
      this.saving.set(false);
    }
  }

  /** Adds or replaces one note and keeps the order: urgent first, then newest. */
  private put(note: BrandNote) {
    if (note.brand.trim().toLowerCase() !== this.brand().trim().toLowerCase()) return;
    this.notes.update((list) => this.sorted([note, ...list.filter((n) => n.id !== note.id)]));
  }

  private sorted(list: BrandNote[]) {
    return [...list].sort((a, b) => Number(b.urgent) - Number(a.urgent) || b.createdAt.localeCompare(a.createdAt));
  }

  private message(error: unknown, fallback: string) {
    return error instanceof Error && error.message ? error.message : fallback;
  }
}
