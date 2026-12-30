import { Component, ElementRef, HostListener, afterRenderEffect, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CityException, CitySettings } from '../../core/models';
import { STATUS_WORD, Status, judge, whole } from '../../core/city-plan';
import { CityStore } from './city-store';
import { CitySymbolComponent } from './city-symbol.component';

const SETTINGS: { key: keyof CitySettings; text: string; unit: string; step: number }[] = [
  { key: 'lead', text: 'New stock takes this long to arrive', unit: 'days', step: 1 },
  { key: 'spare', text: 'Keep this many spare days on top', unit: 'days', step: 1 },
  { key: 'high', text: 'Too much when stock lasts more than', unit: 'days', step: 5 },
  { key: 'highFalling', text: 'Too much, when sales are falling', unit: 'days', step: 5 },
  { key: 'drop', text: 'Sales are down when the last week is lower than normal by', unit: '%', step: 5 },
  { key: 'min', text: 'Stock isn\'t moving when 30 day sales are less than', unit: 'units', step: 1 },
];
const KINDS: { kind: CityException['kind']; text: string }[] = [
  { kind: 'ok', text: 'Healthy' }, { kind: 'order', text: 'Order' }, { kind: 'none', text: 'Do not order' }, { kind: 'own', text: 'Own healthy stock' },
];

/** The gear panel: the settings behind healthy stock and the exceptions. Settings are saved the moment they change. */
@Component({
  selector: 'app-city-rules',
  imports: [FormsModule, CitySymbolComponent],
  template: `
    <section class="ct-dr" role="dialog" aria-label="Rules">
      <div class="ct-dh"><div><h2>Rules</h2><p class="ct-mut">Only for {{ store.brand() }}</p></div>
        <button type="button" class="ct-x" #close aria-label="Close" (click)="shut()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button></div>
      <div class="ct-db" #body>
        @if (!store.canEdit()) { <p class="ct-only">You can see the rules here. Only people with the "Change city rules" permission can change them.</p> }
        @if (store.rulesError(); as e) { <p class="ct-em" role="alert">{{ e }}</p> }
        <h3>How healthy stock is worked out</h3>
        <p class="ct-mut">Every product gets its own healthy number in every city, from how it sells there. These settings change all of them.</p>
        @if (example(); as x) { <p class="ct-bt0"><b>{{ store.name(store.product()) }} in {{ store.city() }}</b> {{ whole(x.low) }} to {{ whole(x.high) }} units</p> }
        @for (s of SETTINGS; track s.key) {
          <div class="ct-nu"><span>{{ s.text }}</span>
            <span class="ct-st3">
              <button type="button" [attr.aria-label]="'Less: ' + s.text" [disabled]="!store.canEdit()" (click)="step(s.key, -s.step)">−</button>
              <input type="number" inputmode="numeric" [attr.aria-label]="s.text" [disabled]="!store.canEdit()" [value]="store.settings()[s.key]" (change)="typed(s.key, $event)">
              <button type="button" [attr.aria-label]="'More: ' + s.text" [disabled]="!store.canEdit()" (click)="step(s.key, s.step)">+</button><em>{{ s.unit }}</em>
            </span>
          </div>
        }
        @if (store.canEdit() && changed()) { <button type="button" class="ct-lk" (click)="store.resetSettings()">Go back to the normal settings</button> }

        <h3>Exceptions</h3>
        <p class="ct-mut">Mark a product or a city yourself when you know better. Your mark wins over the rules above.</p>
        @for (e of store.exceptions(); track e.id) {
          <div class="ct-ex" [class.old]="ended(e)">
            <svg [ctSymbol]="symbol(e)" width="16" height="16"></svg>
            <p><b>{{ productName(e.product) }}{{ e.city ? ' in ' + e.city : ', every city' }}</b><span class="ct-mut">{{ describe(e) }}</span></p>
            @if (store.canEdit()) { <button type="button" [attr.aria-label]="'Remove the mark for ' + productName(e.product)" (click)="store.removeException(e.id)">Remove</button> }
          </div>
        } @empty { <p class="ct-none ct-mut">No exceptions yet.</p> }

        @if (store.canEdit()) {
          <form class="ct-exf" #form (ngSubmit)="add()">
            <label>Product<select name="p" [(ngModel)]="draft.product"><option value="">All products</option>@for (p of store.sorted(); track p.id) { <option [value]="p.id">{{ store.name(p) }}</option> }</select></label>
            <label>City<select name="c" [(ngModel)]="draft.city"><option value="">Every city</option>@for (c of store.feeders(); track c) { <option [value]="c">{{ c }}</option> }</select></label>
            <fieldset><legend>What should it say?</legend><div class="ct-seg">
              @for (k of KINDS; track k.kind) { <label><input type="radio" name="k" [value]="k.kind" [(ngModel)]="draft.kind"><span>{{ k.text }}</span></label> }
            </div></fieldset>
            @if (draft.kind === 'own') {
              <div class="ct-two"><label>Healthy from (units)<input type="number" name="low" min="1" [(ngModel)]="draft.low"></label><label>to (units)<input type="number" name="high" min="2" [(ngModel)]="draft.high"></label></div>
            }
            <label>Why? (optional)<input type="text" name="w" maxlength="200" placeholder="Diwali stock, new launch..." [(ngModel)]="draft.why"></label>
            <label>Until (optional)<input type="date" name="t" [min]="store.data()?.today ?? ''" [(ngModel)]="draft.till"></label>
            @if (problem()) { <p class="ct-em" role="alert">{{ problem() }}</p> }
            <button type="submit" class="ct-pr" [disabled]="busy()">{{ busy() ? 'Saving...' : 'Add exception' }}</button>
          </form>
        }
      </div>
    </section>
  `,
})
export class CityRulesComponent {
  readonly store = inject(CityStore);
  readonly SETTINGS = SETTINGS;
  readonly KINDS = KINDS;
  readonly whole = whole;
  private readonly close = viewChild.required<ElementRef<HTMLButtonElement>>('close');
  private readonly body = viewChild.required<ElementRef<HTMLElement>>('body');
  private readonly form = viewChild<ElementRef<HTMLElement>>('form');

  draft = { product: '', city: '', kind: 'ok' as CityException['kind'], low: null as number | null, high: null as number | null, why: '', till: '' };
  readonly problem = signal('');
  readonly busy = signal(false);

  /** The healthy range of the picked product and city without a typed one, so every setting shows its effect. */
  readonly example = computed(() => {
    const flow = this.store.product() ? this.store.spot()?.flow : null;
    return flow ? judge(flow, this.store.settings(), null).healthy : null;
  });
  readonly changed = computed(() => {
    const rules = this.store.rules();
    return !!rules && SETTINGS.some((s) => rules.settings[s.key] !== rules.defaults[s.key]);
  });

  constructor() {
    // Opened, or opened again with "Mark it yourself": fill the form with the picked product and city.
    effect(() => { this.store.marking(); untracked(() => this.fill()); });
    afterRenderEffect(() => {
      if (this.store.marking()) this.form()?.nativeElement.scrollIntoView({ block: 'start' });
      else this.body().nativeElement.scrollTop = 0;
      this.close().nativeElement.focus({ preventScroll: true });
    });
  }

  private fill() {
    const { store } = this;
    const mark = store.marking() ? store.exceptions().find((e) => e.product === store.productId() && e.city === store.city()) : undefined;
    const range = this.example();
    this.draft = {
      product: store.productId(), city: store.city(), kind: mark?.kind ?? 'ok', low: mark?.low ?? range?.low ?? null, high: mark?.high ?? range?.high ?? null,
      why: mark?.why ?? '', till: mark?.till ?? '',
    };
    this.problem.set('');
  }

  step(key: keyof CitySettings, by: number) { this.store.setSetting(key, this.store.settings()[key] + by); }
  typed(key: keyof CitySettings, event: Event) {
    const input = event.target as HTMLInputElement;
    if (input.value.trim() !== '') this.store.setSetting(key, Number(input.value));
    input.value = String(this.store.settings()[key]);
  }

  async add() {
    const { product, city, kind, low, high, why, till } = this.draft;
    if (!product && !city) return this.problem.set('Pick a product or a city. To change everything, use the settings at the top.');
    if (kind === 'own' && !(product && city)) return this.problem.set('Own healthy stock needs one product and one city.');
    if (kind === 'own' && !(Number.isInteger(low) && Number.isInteger(high) && low! >= 1 && high! > low!)) return this.problem.set('Use whole numbers, and make the second one bigger than the first.');
    if (till && till < (this.store.data()?.today ?? '')) return this.problem.set('That date has already passed.');
    this.problem.set('');
    this.busy.set(true);
    const ok = await this.store.addException({ product, city, kind, why, till, ...(kind === 'own' ? { low: low!, high: high! } : {}) });
    this.busy.set(false);
    if (ok) { this.draft.why = ''; this.draft.till = ''; } else { this.problem.set(this.store.rulesError()); this.store.rulesError.set(''); }
  }

  productName(id: string) { return id ? this.store.name(this.store.products().find((p) => p.id === id) ?? null).replace('All products', 'A product no longer here') : 'All products'; }
  symbol(e: CityException): Status { return e.kind === 'own' ? 'no' : e.kind; }
  ended(e: CityException) { return !!e.till && e.till < (this.store.data()?.today ?? ''); }
  describe(e: CityException) {
    const date = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
    return [
      e.kind === 'own' ? `Healthy from ${whole(e.low ?? 0)} to ${whole(e.high ?? 0)} units` : e.kind === 'none' ? 'Do not order' : STATUS_WORD[e.kind],
      e.why, e.till ? `${this.ended(e) ? 'ended' : 'until'} ${date(e.till)}` : '', e.by ? `by ${e.by}` : '',
    ].filter(Boolean).join(' · ');
  }

  @HostListener('document:keydown.escape')
  shut() {
    this.store.rulesOpen.set(false);
    document.querySelector<HTMLElement>('.ct-gear')?.focus();
  }
}
