import { Component, HostListener } from '@angular/core';
import { RouterOutlet } from '@angular/router';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: '<router-outlet />',
})
export class App {
  /**
   * App-wide: when the pointer is over text that is cut with "..." (text-overflow: ellipsis and wider than its box),
   * show the full text as the hover title. Elements that already have their own title keep it.
   */
  @HostListener('document:mouseover', ['$event'])
  showFullText(event: MouseEvent) {
    let el = event.target instanceof HTMLElement ? event.target : null;
    for (let depth = 0; el && depth < 4; depth++, el = el.parentElement) {
      const auto = el.hasAttribute('data-fit-title');
      if (el.hasAttribute('title') && !auto) return;
      const cut = el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow === 'ellipsis';
      if (cut) {
        const full = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (full) { el.title = full; el.setAttribute('data-fit-title', ''); }
        return;
      }
      if (auto) { el.removeAttribute('title'); el.removeAttribute('data-fit-title'); }
    }
  }
}
