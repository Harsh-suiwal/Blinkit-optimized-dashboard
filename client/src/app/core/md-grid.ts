/**
 * Modern look (Dec 2026): month cards and month chips laid out with total symmetry, plus a FLIP glide
 * when items are added or removed.
 *
 * Up to 5 items: one line. From 6: a 3-wide grid (6 columns, each item spans 2, rows centred), so every
 * item is the same width on every row. A multiple of 3 = full rows of 3; an odd count puts 1 item centred
 * in front, then the even plan (7 = 1+3+3); an even count keeps full rows outside and rows of 2 inside
 * (8 = 3+2+3, 10 = 3+2+2+3).
 */
export function symPlan(n: number): number[] | null {
  if (n <= 5) return null;
  if (n % 3 === 0) return Array(n / 3).fill(3);
  if (n % 2) return [1, ...(symPlan(n - 1) ?? [])];
  const rows = Math.ceil(n / 3), twos = 3 * rows - n;
  const out: number[] = Array(rows).fill(3), start = Math.floor((rows - twos) / 2);
  for (let k = 0; k < twos; k++) out[start + k] = 2;
  return out;
}

/** Places the visible children of box on the symmetric grid (class mdx-sym + inline grid positions). */
export function applySymRows(box: HTMLElement | null | undefined): void {
  if (!box) return;
  const items = [...box.children].filter((c): c is HTMLElement => c instanceof HTMLElement && getComputedStyle(c).display !== 'none');
  const plan = symPlan(items.length);
  box.classList.toggle('mdx-sym', !!plan);
  items.forEach((c) => { c.style.gridColumn = ''; c.style.gridRow = ''; });
  if (!plan) return;
  let k = 0;
  plan.forEach((count, row) => {
    const first = 1 + (3 - count); // centred: 3 -> col 1, 2 -> col 2, 1 -> col 3
    for (let j = 0; j < count; j++, k++) {
      items[k].style.gridColumn = `${first + j * 2} / span 2`;
      items[k].style.gridRow = String(row + 1);
    }
  });
}

/** FLIP: call capture() before the change, play() once the new layout is in the DOM. New items pop in (class mdx-in). */
export class FlipGrid {
  private before = new Map<Element, DOMRect>();

  capture(box: HTMLElement | null | undefined): void {
    this.before.clear();
    if (!box) return;
    [...box.children].forEach((c) => this.before.set(c, c.getBoundingClientRect()));
  }

  play(box: HTMLElement | null | undefined): void {
    if (!box) return;
    applySymRows(box);
    const still = typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    [...box.children].forEach((c) => {
      if (!(c instanceof HTMLElement)) return;
      const r = this.before.get(c);
      if (!r) { if (this.before.size && !still) { c.classList.remove('mdx-in'); void c.offsetWidth; c.classList.add('mdx-in'); } return; }
      if (still) return;
      const n = c.getBoundingClientRect(), dx = r.left - n.left, dy = r.top - n.top;
      if (!dx && !dy) return;
      c.style.transition = 'none';
      c.style.transform = `translate(${dx}px, ${dy}px)`;
      requestAnimationFrame(() => { c.style.transition = 'transform .45s cubic-bezier(.3,.7,.2,1)'; c.style.transform = ''; });
    });
    this.before.clear();
  }
}
