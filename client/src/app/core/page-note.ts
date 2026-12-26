import { DestroyRef, effect, inject } from '@angular/core';
import { UiStateService } from './ui-state.service';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Oicia last updated: 2026-11-19" -> "Oicia last updated 19 Nov 2026". */
function readable(text: string) {
  return text
    .replace(/(\d{4})-(\d{2})-(\d{2})/g, (_, year, month, day) => `${Number(day)} ${MONTHS[Number(month) - 1] ?? month} ${year}`)
    .replace(/updated: (?=\d)/, 'updated ');
}

/**
 * Sleek look: shows a page's line about its data ("Last updated ...") in the top bar, beside "Blinkit".
 * Call it in the page's constructor. The other looks keep showing that line under the page title.
 */
export function usePageNote(text: () => string) {
  const ui = inject(UiStateService);
  effect(() => ui.pageNote.set(readable(text())));
  inject(DestroyRef).onDestroy(() => ui.pageNote.set(''));
}
