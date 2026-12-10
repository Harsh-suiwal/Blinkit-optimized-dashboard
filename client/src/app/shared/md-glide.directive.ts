import { AfterViewInit, Directive, ElementRef, OnDestroy, inject, input } from '@angular/core';

/**
 * Modern look: a black pill (.mdx-glide) behind the child with class "active" or "on" that glides to the newly picked
 * tab. Put it on a tab strip: <div class="sheet-tabs" mdxGlide>; mdxGlide="line" glides a 2px underline instead.
 * The CSS only styles it under html[data-skin="modern"].
 */
@Directive({ selector: '[mdxGlide]', host: { class: 'mdx-glidebox' } })
export class MdGlideDirective implements AfterViewInit, OnDestroy {
  readonly mdxGlide = input('');
  private readonly box = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  private readonly pill = document.createElement('i');
  private obs?: MutationObserver;
  private ro?: ResizeObserver;

  ngAfterViewInit() {
    this.pill.className = this.mdxGlide() === 'line' ? 'mdx-glide mdx-glide-line' : 'mdx-glide';
    if (this.mdxGlide() === 'line') this.box.classList.add('mdx-glideline');
    this.pill.setAttribute('aria-hidden', 'true');
    this.box.prepend(this.pill);
    this.place(true);
    this.obs = new MutationObserver(() => this.place(false));
    this.obs.observe(this.box, { subtree: true, attributes: true, attributeFilter: ['class'], childList: true });
    if (typeof ResizeObserver === 'function') { this.ro = new ResizeObserver(() => this.place(true)); this.ro.observe(this.box); }
  }

  ngOnDestroy() { this.obs?.disconnect(); this.ro?.disconnect(); }

  private place(jump: boolean) {
    const on = this.box.querySelector<HTMLElement>(':scope > .active, :scope > .on');
    if (!on) { this.pill.style.opacity = '0'; return; }
    if (jump) this.pill.style.transition = 'none';
    this.pill.style.opacity = '1';
    this.pill.style.left = `${on.offsetLeft}px`;
    this.pill.style.top = `${on.offsetTop}px`;
    this.pill.style.width = `${on.offsetWidth}px`;
    this.pill.style.height = `${on.offsetHeight}px`;
    if (jump) { void this.pill.offsetWidth; this.pill.style.transition = ''; }
  }
}
