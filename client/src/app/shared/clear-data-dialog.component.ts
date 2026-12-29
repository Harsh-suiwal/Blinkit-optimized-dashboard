import { Component, HostListener, OnInit, computed, inject, input, output, signal } from '@angular/core';
import { AuthService } from '../core/auth.service';

/** Asks which brand's data to delete (or all brands) before anything is removed. */
@Component({
  selector: 'app-clear-data-dialog',
  template: `
    <div class="dialog-backdrop" (click)="cancel.emit()">
      <div class="dialog" role="dialog" aria-modal="true" aria-labelledby="clearDialogTitle" (click)="$event.stopPropagation()">
        <h2 id="clearDialogTitle">Clear {{ scope() }} data</h2>
        <label class="filter-label" for="clearBrandSelect">Which brand?</label>
        <select id="clearBrandSelect" [value]="choice()" (change)="choice.set(selectValue($event))">
          @if (auth.user()?.perms?.allBrands) { <option value="" [selected]="choice() === ''">All brands</option> }
          @for (brand of options(); track brand) { <option [value]="brand" [selected]="brand === choice()">{{ brand }}</option> }
        </select>
        @if (extraLabel()) {
          <label class="dialog-check"><input type="checkbox" [checked]="extra()" (change)="setExtra($event)"> <span>{{ extraLabel() }}</span></label>
          @if (extra() && extraWarning()) { <p class="dialog-consequence">{{ extraWarning() }}</p> }
        }
        <p class="dialog-warning">{{ warning() }}</p>
        <div class="dialog-actions">
          <button type="button" class="secondary-btn" (click)="cancel.emit()">Cancel</button>
          <button type="button" class="secondary-btn danger-btn" (click)="confirm.emit(choice())">Delete {{ choice() || 'all brands' }}</button>
        </div>
      </div>
    </div>
  `,
})
export class ClearDataDialogComponent implements OnInit {
  readonly auth = inject(AuthService);
  readonly scope = input.required<string>();
  readonly brands = input.required<string[]>();
  /** Brand to preselect (usually the active brand filter). */
  readonly initialBrand = input('');
  /** Extra sentence for what is kept, e.g. upload history. */
  readonly note = input('');
  /** An optional extra tick (e.g. "Also reset the 45/60-day history"); empty = no tick. Its state is sent through extraChange. */
  readonly extraLabel = input('');
  /** What ticking it means, shown as soon as it is ticked. */
  readonly extraWarning = input('');
  readonly extraChange = output<boolean>();
  readonly extra = signal(false);
  readonly confirm = output<string>();
  readonly cancel = output<void>();
  readonly choice = signal('');
  /** The brands to choose from, plus the brand to preselect when it has no data left, so it is never swapped for "All brands". */
  readonly options = computed(() => {
    const list = this.brands();
    const wanted = this.initialBrand().trim();
    return wanted && !list.some((brand) => brand.toLowerCase() === wanted.toLowerCase()) ? [...list, wanted] : list;
  });
  readonly warning = computed(() => {
    const target = this.choice() ? `for ${this.choice()} only. Other brands are kept.` : 'for ALL brands.';
    return `This permanently deletes ${this.scope()} data ${target} ${this.note()} This cannot be undone.`.replace('  ', ' ');
  });

  ngOnInit() {
    const wanted = this.initialBrand().toLowerCase();
    this.choice.set(this.options().find((brand) => brand.toLowerCase() === wanted) ?? '');
  }

  selectValue(event: Event) { return (event.target as HTMLSelectElement).value; }

  setExtra(event: Event) {
    const on = (event.target as HTMLInputElement).checked;
    this.extra.set(on);
    this.extraChange.emit(on);
  }

  @HostListener('document:keydown.escape')
  close() { this.cancel.emit(); }
}
