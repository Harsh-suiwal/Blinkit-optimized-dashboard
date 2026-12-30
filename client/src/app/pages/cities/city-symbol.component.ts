import { Component, input } from '@angular/core';
import { Status } from '../../core/city-plan';

/** The symbol of one status, on a 16 x 16 grid: every status has its own shape, so colour is never the only sign. */
@Component({
  selector: 'svg[ctSymbol]',
  host: { viewBox: '-1 -1 18 18', 'aria-hidden': 'true', '[attr.class]': "'ct-ic s-' + ctSymbol()" },
  template: `
    @switch (ctSymbol()) {
      @case ('order') { <svg:circle class="b" cx="8" cy="8" r="8" /> }
      @case ('no') { <svg:rect class="b" x="4" y="4" width="8" height="8" rx="1.5" /> }
      @default { <svg:rect class="b" x=".5" y=".5" width="15" height="15" rx="3" /> }
    }
    @switch (ctSymbol()) {
      @case ('order') { <svg:path class="g" d="M8 3.8v5.4M8 12v.1" /> }
      @case ('way') { <svg:path class="g thin" d="M2.6 4.9h6.2v5.4H2.6zM8.8 6.9h2.4l2.2 1.9v1.5H8.8M5 11.7v.1M11 11.7v.1" /> }
      @case ('ok') { <svg:path class="g" d="M4.3 8.3l2.5 2.5 4.9-5.4" /> }
      @case ('down') { <svg:path class="g" d="M8 3.8v8M4.7 8.6L8 11.9l3.3-3.3" /> }
      @case ('over') { <svg:path class="f" d="M6 3.2h4v4H6zM3.4 8.6h4v4h-4zM8.6 8.6h4v4h-4z" /> }
      @case ('none') { <svg:path class="g" d="M4.5 8h7" /> }
    }
  `,
})
export class CitySymbolComponent {
  readonly ctSymbol = input.required<Status>();
}
