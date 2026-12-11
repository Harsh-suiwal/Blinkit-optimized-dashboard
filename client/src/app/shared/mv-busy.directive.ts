import { Directive, ElementRef, OnDestroy, Renderer2, inject } from '@angular/core';

/**
 * Modern look: an action button (Get sheet, Full report, PDF) shows a spinner and a ping ring for a moment
 * after a click, because the server can take a while on Render. Purely visual; the click still does its job.
 */
@Directive({
  selector: '[mvBusy]',
  host: { '(click)': 'kick()' },
})
export class MvBusyDirective implements OnDestroy {
  private readonly el = inject(ElementRef<HTMLElement>);
  private readonly r = inject(Renderer2);
  private timer?: ReturnType<typeof setTimeout>;

  kick() {
    const node = this.el.nativeElement;
    this.r.addClass(node, 'mv-busy');
    this.r.setAttribute(node, 'aria-busy', 'true');
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.r.removeClass(node, 'mv-busy');
      this.r.removeAttribute(node, 'aria-busy');
    }, 1400);
  }

  ngOnDestroy() { clearTimeout(this.timer); }
}
