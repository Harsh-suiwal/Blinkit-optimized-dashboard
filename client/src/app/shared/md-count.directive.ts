import { Directive, ElementRef, OnDestroy, effect, inject, input } from '@angular/core';

const NUM = /-?\d[\d,]*(?:\.\d+)?/;

/**
 * Modern look: shows a formatted number (e.g. "₹1,88,194", "3.43x", "29.3%") and, when it changes, counts from the old
 * value to the new one in 650 ms, keeping the prefix, suffix, decimals and comma style. Other looks, text without a
 * number, and reduced motion get the plain text at once. Use it on an empty element: <div [mdxCount]="money(x)"></div>.
 */
@Directive({ selector: '[mdxCount]' })
export class MdCountDirective implements OnDestroy {
  readonly mdxCount = input<string | number | null | undefined>('');
  private readonly el = inject(ElementRef<HTMLElement>).nativeElement as HTMLElement;
  private last: number | null = null;
  private raf = 0;

  constructor() {
    effect(() => this.show(String(this.mdxCount() ?? '')));
  }

  ngOnDestroy() { cancelAnimationFrame(this.raf); }

  private show(text: string) {
    cancelAnimationFrame(this.raf);
    const m = text.match(NUM);
    const modern = document.documentElement.dataset['skin'] === 'modern';
    const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
    const to = m ? Number(m[0].replace(/,/g, '')) : NaN;
    const from = this.last ?? 0;
    if (!m || !Number.isFinite(to) || !modern || still || from === to) {
      this.el.textContent = text;
      this.last = m && Number.isFinite(to) ? to : null;
      return;
    }
    const head = text.slice(0, m.index), tail = text.slice((m.index ?? 0) + m[0].length);
    const dec = (m[0].split('.')[1] || '').length;
    const fmt = new Intl.NumberFormat(m[0].includes(',') ? 'en-IN' : 'en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: m[0].includes(',') });
    const start = performance.now();
    this.last = to;
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 650);
      const e = 1 - Math.pow(1 - t, 3);
      this.el.textContent = t >= 1 ? text : head + fmt.format(from + (to - from) * e) + tail;
      if (t < 1) this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
}
