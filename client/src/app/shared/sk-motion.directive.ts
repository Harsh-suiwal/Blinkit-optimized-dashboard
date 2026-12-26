import { Directive, ElementRef, NgZone, effect, inject } from '@angular/core';
import { NavigationStart, Router } from '@angular/router';
import { UiStateService } from '../core/ui-state.service';

/** Big numbers that count up or down to their new value. Table cells are left alone. */
const NUMBERS = '.card-value, .month-bar-value, .sk-num';
/** "₹5,54,275", "2.11x", "36%": some text, one number, some text. Anything else is shown as it is. */
const NUMBER_TEXT = /^([^\d]*)([\d,]*\.?\d+)([^\d]*)$/;
const COUNT_MS = 620;
/** The order of the pages in the side bar: a page further down slides in from below, one further up from above. */
const PAGE_ORDER = ['/overview', '/sales-performance', '/inventory', '/campaign-analysis', '/monthly-comparison', '/profit', '/reports', '/strategy', '/profile', '/uploads', '/users'];

const stillness = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One number on screen: its text node, the number it ends on, and how to stop: at the end value, or right where it is. */
interface Counter { node: Text; prefix: string; value: number; finish: () => void; cancel: () => void; }

/**
 * Sleek look only (does nothing in Pro, Glass and Modern). Sits on the shell's <main> and adds the motion that CSS cannot do:
 * numbers count to their new value, the teal pill glides between view tabs, and the page slide knows its direction.
 * It only ever writes interim digits: every count ends on the exact text Angular rendered, also when the tab is in the
 * background, when the page is printed and with reduced motion (no count at all).
 */
@Directive({ selector: 'main[skMotion]' })
export class SkMotionDirective {
  private readonly ui = inject(UiStateService);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly counters = new WeakMap<Element, Counter>();
  private readonly running = new Set<Counter>();
  private observer?: MutationObserver;
  private pillFrame = 0;

  constructor() {
    const zone = inject(NgZone);
    effect((onCleanup) => {
      if (!this.ui.sleek()) return;
      onCleanup(zone.runOutsideAngular(() => this.start()));
    });
  }

  private start() {
    const observer = new MutationObserver((records) => this.onChange(records));
    this.observer = observer;
    observer.observe(this.host, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
    const finishAll = () => [...this.running].forEach((counter) => counter.finish());
    const placePills = () => this.schedulePills();
    window.addEventListener('beforeprint', finishAll);
    // The window, or only the page: the side bar opening, closing or being dragged also changes the width of the view tabs.
    const sizes = new ResizeObserver(placePills);
    sizes.observe(this.host);
    document.fonts?.addEventListener('loadingdone', placePills);
    const routes = this.router.events.subscribe((event) => {
      if (event instanceof NavigationStart) this.setDirection(event.url);
    });
    this.host.querySelectorAll(NUMBERS).forEach((el) => this.count(el, false));
    placePills();
    return () => {
      this.onChange(observer.takeRecords()); // take in what Angular wrote a moment ago before ending the counts
      finishAll();
      observer.disconnect();
      routes.unsubscribe();
      cancelAnimationFrame(this.pillFrame);
      window.removeEventListener('beforeprint', finishAll);
      sizes.disconnect();
      document.fonts?.removeEventListener('loadingdone', placePills);
    };
  }

  private setDirection(url: string) {
    const place = (path: string) => PAGE_ORDER.indexOf(path.split(/[?#]/)[0]);
    this.host.setAttribute('data-sk-dir', place(url) < place(this.router.url) ? 'up' : 'down');
  }

  /** Every record here is Angular's doing: write() below takes its own records out of the queue. */
  private onChange(records: MutationRecord[]) {
    const numbers = new Map<Element, boolean>(); // number -> did Angular write a new text into it?
    let pills = false;
    for (const record of records) {
      const target = record.target;
      if (record.type === 'attributes') {
        pills ||= (target as Element).classList.contains('sheet-tab');
        continue;
      }
      const parent = target instanceof Element ? target : target.parentElement;
      const own = parent?.closest(NUMBERS);
      if (own) numbers.set(own, record.type === 'characterData' || !!numbers.get(own));
      else if (parent?.closest('.sheet-tabs')) pills = true;
      record.addedNodes.forEach((node) => {
        // Table rows hold no counting numbers and no view tabs: skipping them keeps long tables fast.
        if (!(node instanceof Element) || /^(TBODY|TR|TD|TH|OPTION)$/.test(node.tagName)) return;
        const found = [...(node.matches(NUMBERS) ? [node] : []), ...node.querySelectorAll(NUMBERS)];
        found.forEach((el) => numbers.set(el, !!numbers.get(el)));
        pills ||= node.matches('.sheet-tabs') || !!node.querySelector('.sheet-tabs');
      });
    }
    numbers.forEach((rewritten, el) => this.count(el, rewritten));
    if (pills) this.schedulePills();
  }

  /** Counts from the number shown before (0 the first time) to the one Angular just rendered. */
  private count(el: Element, rewritten: boolean) {
    const node = [...el.childNodes].find((child): child is Text => child instanceof Text && !!child.data.trim());
    if (!node) return;
    const before = this.counters.get(el);
    if (before?.node === node && !rewritten) return; // nothing new: a count may be running, leave it
    before?.cancel();
    const target = node.data; // the exact text to end on
    const parts = NUMBER_TEXT.exec(target.trim());
    const value = parts ? Number(parts[2].replace(/,/g, '')) : NaN;
    const prefix = parts?.[1] ?? '';
    const from = before && before.prefix === prefix && Number.isFinite(before.value) ? before.value : 0;
    const counter: Counter = { node, prefix, value, finish: () => undefined, cancel: () => undefined };
    this.counters.set(el, counter);
    if (!parts || !Number.isFinite(value) || value === from || stillness()) return;

    const digits = parts[2].split('.')[1]?.length ?? 0;
    const show = (n: number) =>
      this.write(node, prefix + n.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + parts[3]);
    let frame = 0;
    // A tab in the background gets no animation frames: the timer still puts the real number there.
    const timer = setTimeout(() => counter.finish(), COUNT_MS + 480);
    counter.cancel = () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      this.running.delete(counter);
      counter.finish = counter.cancel = () => undefined;
    };
    counter.finish = () => {
      counter.cancel();
      this.write(node, target);
    };
    this.running.add(counter);
    let started = 0;
    const step = (now: number) => {
      started ||= now;
      const t = (now - started) / COUNT_MS;
      if (t >= 1 || !el.isConnected) return counter.finish();
      show(from + (value - from) * (1 - Math.pow(1 - t, 3)));
      frame = requestAnimationFrame(step);
    };
    show(from);
    frame = requestAnimationFrame(step);
  }

  /** Our own writing, kept out of onChange. Frames and timers run after the observer has delivered, so nothing of Angular's is dropped. */
  private write(node: Text, text: string) {
    node.data = text;
    this.observer?.takeRecords();
  }

  private schedulePills() {
    cancelAnimationFrame(this.pillFrame);
    this.pillFrame = requestAnimationFrame(() => this.host.querySelectorAll<HTMLElement>('.sheet-tabs').forEach((tabs) => this.placePill(tabs)));
  }

  /** Tells the CSS where the active tab is, so one teal pill can glide there (sleek.css, "View tabs"). */
  private placePill(tabs: HTMLElement) {
    const active = tabs.querySelector<HTMLElement>('.sheet-tab.active');
    if (!active || !active.offsetWidth) {
      tabs.removeAttribute('data-sk-pill');
      return;
    }
    tabs.style.setProperty('--sk-x', `${active.offsetLeft}px`);
    tabs.style.setProperty('--sk-y', `${active.offsetTop}px`);
    tabs.style.setProperty('--sk-w', `${active.offsetWidth}px`);
    tabs.style.setProperty('--sk-h', `${active.offsetHeight}px`);
    tabs.setAttribute('data-sk-pill', '');
  }
}

/** Sleek look only: tells the CSS where the open page sits in the side bar, so its teal edge bar can glide there. */
@Directive({ selector: 'ul[skNavMark]' })
export class SkNavMarkDirective {
  private readonly ui = inject(UiStateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    const zone = inject(NgZone);
    effect((onCleanup) => {
      if (!this.ui.sleek()) return;
      onCleanup(zone.runOutsideAngular(() => this.start()));
    });
  }

  private start() {
    let frame = 0;
    const place = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const active = this.host.querySelector<HTMLElement>('a.active');
        this.host.toggleAttribute('data-sk-mark', !!active);
        if (!active) return;
        const y = active.getBoundingClientRect().top - this.host.getBoundingClientRect().top + this.host.scrollTop;
        this.host.style.setProperty('--sk-nav-y', `${Math.round(y)}px`);
        this.host.style.setProperty('--sk-nav-h', `${active.offsetHeight}px`);
      });
    };
    const observer = new MutationObserver(place);
    observer.observe(this.host, { subtree: true, childList: true, attributes: true, attributeFilter: ['class'] });
    window.addEventListener('resize', place);
    place();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener('resize', place);
    };
  }
}
