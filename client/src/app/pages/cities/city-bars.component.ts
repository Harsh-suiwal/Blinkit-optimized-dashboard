import { Component, ElementRef, HostListener, computed, inject, signal } from '@angular/core';
import { Flow, unitWord } from '../../core/city-plan';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { CityStore } from './city-store';

interface Bar { label: string; facts: [string, string][]; height: number; now: boolean }

/**
 * Units sold as one bar per day. Pointing at a bar, tapping it, or the arrow keys show a small box with that day's numbers.
 * The stock report only knows totals, so without daily sales it says which report is needed instead of drawing groups.
 */
@Component({
  selector: 'app-city-bars',
  imports: [RouterLink],
  template: `
    @if (bars(); as list) {
      <div class="ct-bars" tabindex="0" role="img" [attr.aria-label]="summary()" [style.--n]="list.length"
        (pointermove)="point($event)" (pointerdown)="point($event)" (pointerleave)="at.set(-1)" (blur)="at.set(-1)" (keydown)="keys($event)">
        @for (b of list; track $index) {
          <span [class.at]="$index === at()">
            <i [class.now]="b.now" [style.height.%]="b.height"></i>
          </span>
        }
        @if (list[at()]; as b) {
          <div class="ct-bt" [style.left.%]="((at() + 0.5) / list.length) * 100" [style.transform]="'translateX(-' + ((at() + 0.5) / list.length) * 100 + '%)'">
            <b>{{ b.label }}</b><dl>@for (f of b.facts; track f[0]) { <dt>{{ f[0] }}</dt><dd>{{ f[1] }}</dd> }</dl>
          </div>
        }
      </div>
      <p class="ct-dx"><span>{{ store.dayName(0) }}</span><span>{{ store.dayName(list.length - 1) }}</span></p>
    } @else {
      <p class="ct-nd">{{ needed() }}@if (canUpload()) { <a routerLink="/uploads">Go to Uploads</a> }</p>
    }
  `,
})
export class CityBarsComponent {
  readonly store = inject(CityStore);
  private readonly auth = inject(AuthService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  readonly flow = computed<Flow>(() => this.store.spot()!.flow!);
  readonly at = signal(-1);
  readonly canUpload = computed(() => this.auth.can('upload') && !this.store.ui.presenting());

  readonly bars = computed<Bar[] | null>(() => {
    const f = this.flow();
    if (!f.days) return null;
    const top = Math.max(0.01, ...f.days);
    return f.days.map((n, i) => ({
      label: this.store.dayName(i, true), height: n ? Math.max(4, (n / top) * 100) : 0, now: i >= f.days!.length - 7,
      facts: f.cap && n > f.cap ? [['Sold', unitWord(n)], ['Counted as', String(f.cap)]] : [['Sold', unitWord(n)]],
    }));
  });
  readonly needed = computed(() => {
    const months = this.store.missingMonths();
    if (this.store.ui.presenting()) return 'Sales of each day are not available yet.';
    return months ? `To see every day here, upload the ${months} sales ${months.includes(' and ') ? 'reports' : 'report'} once more.` : 'To see every day here, upload the latest sales report.';
  });
  readonly summary = computed(() => {
    const f = this.flow();
    return f.days ? `Units sold per day, ${this.store.dayName(0)} to ${this.store.dayName(f.days.length - 1)}. Last 7 days: ${unitWord(f.sold7)}, all ${f.days.length} days: ${unitWord(f.sold30)}.` : '';
  });

  point(event: PointerEvent) {
    const box = (event.currentTarget as HTMLElement).getBoundingClientRect();
    const n = this.bars()?.length ?? 0;
    this.at.set(Math.max(0, Math.min(n - 1, Math.floor(((event.clientX - box.left) / box.width) * n))));
  }
  keys(event: KeyboardEvent) {
    const step = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
    if (!step) return;
    event.preventDefault();
    const n = this.bars()?.length ?? 0;
    this.at.update((i) => (i < 0 ? (step > 0 ? 0 : n - 1) : Math.max(0, Math.min(n - 1, i + step))));
  }
  /** Tapping elsewhere closes the box on touch screens. */
  @HostListener('document:pointerdown', ['$event'])
  away(event: Event) { if (!this.host.nativeElement.contains(event.target as Node)) this.at.set(-1); }
}
