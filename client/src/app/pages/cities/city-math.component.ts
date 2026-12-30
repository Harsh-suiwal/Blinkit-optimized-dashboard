import { Component, ElementRef, afterNextRender, computed, inject, viewChild } from '@angular/core';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { MathStep, healthySteps, pace, paceSteps, rupees, whole } from '../../core/city-plan';
import { texToMathml } from '../../core/tex-mathml';
import { CityStore } from './city-store';

/** The pop ups: how units per day and the healthy range are worked out, step by step, and the cash of every city. */
@Component({
  selector: 'app-city-math',
  template: `
    <dialog class="ct-mx" #dialog aria-labelledby="ctMathTitle" (close)="closed()" (click)="$event.target === dialog && dialog.close()">
      <div class="ct-dh"><div><h2 id="ctMathTitle">{{ title() }}</h2><p class="ct-mut">{{ under() }}</p></div>
        <button type="button" class="ct-x" aria-label="Close" (click)="dialog.close()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button></div>
      <div class="ct-mxb" #body>
        @if (view() === 'cash') {
          <section>
            <p class="ct-mut">Best is at the top. The order is money sold minus money stuck.</p>
            <div class="ct-sc">
              <p class="sh"><span></span><span>Stuck in extra stock</span><span>Sold in {{ store.data()?.days }} days</span></p>
              @for (c of cash().rows; track c.city) {
                <button type="button" (click)="go(c.city)"><b>{{ c.city }}@if (c.profit !== null && c.sold) { <small>{{ rupees(c.profit) }} profit</small> }</b>
                  <span class="x"><em>{{ rupees(c.stuck) }}</em><i [style.width]="bar(c.stuck)"></i></span><span class="g"><i [style.width]="bar(c.sold)"></i><em>{{ rupees(c.sold) }}</em></span></button>
              }
            </div>
          </section>
          <section><h3>How it is counted</h3>
            <p class="ct-mut">Sold = what buyers paid in {{ store.data()?.days }} days. Stuck = units above the highest healthy stock, plus all stock that is not moving, × selling price.
              @if (store.cash().noPrice; as n) { {{ n }} {{ n === 1 ? 'product has' : 'products have' }} no selling price yet, so {{ n === 1 ? 'it is' : 'they are' }} left out. }</p>
            <p class="ct-mut">{{ profitNote() }}</p></section>
        } @else if (adding(); as list) {
          <section><h3>Add up every product</h3><p class="ct-mut">Click a product to see its own steps.</p>
            <div class="ct-eq"><div class="kx" [innerHTML]="draw(sumTex(list.length), true)"></div>
              <ul><li>(<span [innerHTML]="draw('P')"></span> = units sold per day, all products)</li><li>(<span [innerHTML]="draw('P_i')"></span> = units sold per day of one product)</li><li>(<span [innerHTML]="draw('\\\\sum')"></span> = add them all up)</li></ul></div></section>
          <section class="ct-pl">@for (r of list; track r.product.id) { <button type="button" (click)="store.productId.set(r.product.id)"><span>{{ store.name(r.product) }}</span><b>{{ pace(r.flow.perDay) }}</b></button> }</section>
        } @else {
          @for (s of steps(); track $index; let i = $index) {
            <section>
              <h3>{{ i ? i + '. ' : '' }}{{ s.title }}</h3>
              @if (s.text) { <p class="ct-mut">{{ s.text }}</p> }
              @if (s.calendar && flow(); as f) {
                <div class="ct-cal">@for (n of f.days; track $index) { <span [class.l7]="$index >= f.days!.length - 7" [class.hot]="f.cap && n > f.cap"><small>{{ store.dayName($index) }}</small>{{ pace(n) }}</span> }</div>
                <p class="ct-lgd"><span><i></i>Last 7 days</span>@if (f.cap) { <span><i class="h"></i>Very big day</span> }</p>
              }
              @if (s.tex) {
                <div class="ct-eq"><div class="kx" [innerHTML]="draw(s.tex, true)"></div>
                  @if (s.means) { <ul>@for (m of s.means; track m[0]) { <li>(<span [innerHTML]="draw(m[0])"></span> = {{ m[1] }})</li> }</ul> }</div>
              }
            </section>
          }
        }
      </div>
    </dialog>
  `,
})
export class CityMathComponent {
  readonly store = inject(CityStore);
  private readonly safe = inject(DomSanitizer);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  readonly pace = pace;
  readonly rupees = rupees;
  readonly view = this.store.math;
  private opener = '';

  readonly flow = computed(() => this.store.spot()?.flow ?? null);
  /** All products together: the list whose paces are added up. */
  readonly adding = computed(() => (this.store.product() ? null : this.store.inCity().filter((r) => r.flow.perDay > 0).sort((a, b) => b.flow.perDay - a.flow.perDay)));
  readonly steps = computed<MathStep[]>(() => {
    const flow = this.flow();
    const verdict = this.store.spot()?.verdict;
    if (!flow || !verdict || !this.store.product()) return [];
    if (this.view() === 'healthy') return verdict.healthy ? healthySteps(flow, verdict, this.store.settings(), this.store.ahead()) : [];
    return paceSteps(flow, (i) => this.store.dayName(i));
  });
  readonly title = computed(() => {
    const h = this.store.spot()?.verdict.healthy;
    if (this.view() === 'cash') return 'Cash in every city';
    if (this.view() === 'healthy' && h) return `How ${whole(h.low)} to ${whole(h.high)} units is worked out`;
    return `How ${pace(this.flow()?.perDay ?? 0)} a day is worked out`;
  });
  readonly under = computed(() => {
    const name = this.store.product() ? this.store.name(this.store.product()) : 'All products together';
    return this.view() === 'cash' ? name : `${name} in ${this.store.city()}`;
  });
  readonly cash = computed(() => {
    const rows = this.store.cash().all;
    return { rows, top: Math.max(1, ...rows.map((c) => Math.max(c.sold, c.stuck))) };
  });
  readonly profitNote = computed(() => {
    if (!this.store.cash().noCost) return 'Profit is what is left of the money sold after GST, product cost, commission and fees from your cost sheet, before ad spend.';
    return 'This is sales money, not profit. Profit shows here once every product has a cost on the Profit page.';
  });

  constructor() {
    afterNextRender(() => {
      this.opener = { pace: 'ctPace', healthy: 'ctHealthy', cash: 'ctCash', '': '' }[this.view()];
      this.dialog().nativeElement.showModal();
    });
  }

  /** The equations hold only our own numbers and names (core/city-plan.ts), and texToMathml escapes every text. */
  draw(tex: string, block = false): SafeHtml { return this.safe.bypassSecurityTrustHtml(texToMathml(tex, block)); }
  sumTex(n: number) { return `P=\\sum_{i=1}^{${n}}P_i=${pace(this.flow()?.perDay ?? 0)}`; }
  bar(rupeesHere: number) { return `calc((100% - 86px) * ${(rupeesHere / this.cash().top).toFixed(4)})`; }
  go(city: string) { this.store.pickOnMap(city, ''); this.dialog().nativeElement.close(); }
  closed() {
    this.view.set('');
    document.getElementById(this.opener)?.focus({ preventScroll: true });
  }
}
