import { Component, effect, input, signal, untracked } from '@angular/core';

/**
 * Modern look: a number that rolls top to bottom when it changes (the old value slides down and fades,
 * the new one drops in from the top). The first value drops in once on load. Reduced motion: no movement.
 * Usage: <mv-roll [v]="money(total)" />
 */
@Component({
  selector: 'mv-roll',
  host: { class: 'mv-roll' },
  template: `<span [class]="cls()">{{ cur() }}</span>@if (old() !== null) {<span class="mv-old" [class]="ocls()" aria-hidden="true">{{ old() }}</span>}`,
})
export class MvRollComponent {
  readonly v = input<string | number | null | undefined>('');
  readonly cur = signal('');
  readonly old = signal<string | null>(null);
  readonly cls = signal('mv-dropL');
  readonly ocls = signal('');
  private started = false;
  private flip = false;

  constructor() {
    effect(() => {
      const next = String(this.v() ?? '');
      untracked(() => {
        if (!this.started) {
          this.started = true;
          this.cur.set(next);
          return;
        }
        const prev = this.cur();
        if (prev === next) return;
        // Two copies of each animation (A / B) so a second change straight after the first replays it.
        this.flip = !this.flip;
        this.old.set(prev);
        this.cur.set(next);
        this.cls.set(this.flip ? 'mv-dropA' : 'mv-dropB');
        this.ocls.set(this.flip ? 'mv-oldA' : 'mv-oldB');
      });
    });
  }
}
