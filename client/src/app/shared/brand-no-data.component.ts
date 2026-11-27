import { Component, computed, inject, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { UiStateService } from '../core/ui-state.service';

/**
 * Shown on a tab (Sales, Stock, Advertising) when the brand picked in the top bar has nothing stored there, for example right
 * after a wrong upload was deleted. It names only that brand and never lists, links to or offers any other brand, so a screen
 * recording cannot reveal which brands the account works with. Picking another brand or "All brands" still works from the
 * brand bar and the sidebar; this page only replaces the empty tables.
 */
@Component({
  selector: 'app-brand-no-data',
  imports: [RouterLink],
  template: `
    <section class="overview-empty brand-no-data">
      <h2>No {{ label() }} data for {{ brand() }}</h2>
      <p class="muted">Nothing is uploaded for this brand here yet.</p>
      @if (canUpload() && !ui.presenting()) {
        <a routerLink="/uploads" class="secondary-btn">Go to Uploads</a>
      }
    </section>
  `,
})
export class BrandNoDataComponent {
  readonly ui = inject(UiStateService);
  /** Which tab this is, for the wording. */
  readonly tab = input.required<'sales' | 'stock' | 'advertising'>();
  readonly brand = input.required<string>();
  readonly canUpload = input(false);
  readonly label = computed(() => ({ sales: 'sales', stock: 'stock', advertising: 'advertising' })[this.tab()]);
}
