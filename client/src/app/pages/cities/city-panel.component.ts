import { Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { CityRow, CityStore } from './city-store';
import { CityBarsComponent } from './city-bars.component';
import { CitySymbolComponent } from './city-symbol.component';
import { STATUS_WORD, Status, advice, daysLeft, pace, trendOf, whole } from '../../core/city-plan';

/** The right side: the picked product in the picked city, one clear advice, and everything else in that city. */
@Component({
  selector: 'app-city-panel',
  imports: [FormsModule, CityBarsComponent, CitySymbolComponent],
  template: `
    <div class="ct-pick">
      <h2>{{ store.name(store.product()) }} in</h2>
      <select aria-label="City" [ngModel]="store.city()" (ngModelChange)="store.pickCity($event)">@for (c of store.feeders(); track c) { <option [value]="c">{{ c }}</option> }</select>
    </div>
    @if (store.spot(); as s) {
      @if (s.flow; as f) {
        <div class="ct-duel">
          <dl [class]="'ct-big s-' + s.status">
            <dt>Days left</dt><dd class="k">{{ left() }}</dd>
            <dt>Stock @if (store.ahead()) { <span class="ct-mut">in {{ store.ahead() }} days</span> }</dt><dd>{{ whole(f.stock) }}</dd>
          </dl>
          @if (store.product() && range(); as r) {
            <div class="ct-gg">
              <p><span>Healthy stock here</span>
                @if (s.verdict.own) { <b>{{ whole(r.low) }} to {{ whole(r.high) }}</b> }
                @else { <button type="button" class="ct-pn" id="ctHealthy" aria-haspopup="dialog" title="See the maths" (click)="store.math.set('healthy')">{{ whole(r.low) }} to {{ whole(r.high) }}</button> }</p>
              <div class="ct-gb" role="img" [attr.aria-label]="'Healthy from ' + r.low + ' to ' + r.high + ' units, you have ' + f.stock">
                <i class="s-order" [style.width.%]="r.a"></i><i class="s-ok" [style.width.%]="r.b - r.a"></i><i class="s-over"></i><u [style.left.%]="r.at"></u></div>
              <p class="ct-gw">{{ s.verdict.own ? 'You set this yourself.' : 'Keep at least ' + whole(r.low) + ' units, at most ' + whole(r.high) + '.' }}</p>
            </div>
          }
          <div class="ct-pc">
            <p><span>Sold per day now</span>
              @if (f.sold30) { <button type="button" class="ct-pn" id="ctPace" aria-haspopup="dialog" title="See the maths" (click)="store.math.set('pace')">{{ pace(f.perDay) }}</button> } @else { <b>0</b> }</p>
            @if (f.sold30) { <app-city-bars /> }
            <p class="ct-tw">@switch (trend()) { @case (1) { <i class="up">▲</i> } @case (-1) { <i class="dn">▼</i> } } {{ trendText() }}</p>
            @if (bigDays(); as text) { <p class="ct-gw">{{ text }}</p> }
          </div>
        </div>
      }
      <div>
        <div [class]="'ct-say s-' + (say().status)"><b>{{ say().head }}</b>{{ say().why }}</div>
        @if (s.flow && store.canEdit()) { <button type="button" class="ct-lk" (click)="store.openRules(true)">{{ s.verdict.mark ? 'Change your mark' : 'Mark it yourself' }}</button> }
      </div>
      @if (buyers(); as text) { <p class="ct-mut">{{ text }}</p> }
      <div class="ct-more">
        <h2>Everything in {{ store.city() }}@if (store.ahead()) {, in {{ store.ahead() }} days}</h2>
        <div class="ct-rows">
          @for (r of store.inCity(); track r.product.id) {
            <button type="button" [class]="'ct-r s-' + r.verdict.status" [class.on]="r.product.id === store.productId()" (click)="store.productId.set(r.product.id)">
              <svg [ctSymbol]="r.verdict.status" width="16" height="16"></svg><span>{{ store.name(r.product) }}</span><em>{{ word(r) }}</em>
            </button>
          } @empty { <p class="ct-mut ct-none">Nothing is stocked or sold here.</p> }
        </div>
      </div>
    }
  `,
})
export class CityPanelComponent {
  readonly store = inject(CityStore);
  readonly whole = whole;
  readonly pace = pace;

  private readonly flow = computed(() => this.store.spot()?.flow ?? null);
  readonly left = computed(() => { const f = this.flow(); return f ? daysLeft(f) : ''; });
  readonly trend = computed(() => { const f = this.flow(); return f ? trendOf(f) : 0; });
  readonly trendText = computed(() => {
    const f = this.flow();
    if (!f || !f.sold30) return 'No sales in 30 days';
    if (f.sold7 === f.sold30) return 'New here, all sales came in the last 7 days';
    if (f.sold30 < 8) return 'Too few sales to see a trend';
    const t = trendOf(f);
    return `${t > 0 ? 'Rising' : t < 0 ? 'Falling' : 'Steady'}${t && f.averages ? `, last 7 days were ${pace(f.averages[0])} a day` : ''}`;
  });
  readonly bigDays = computed(() => {
    const f = this.flow();
    if (!f?.cap || !f.days) return '';
    const big = f.days.map((n, i) => ({ n, i })).filter((d) => d.n > f.cap);
    return big.length === 1
      ? `${this.store.dayName(big[0].i)} was one very big day (${whole(big[0].n)} sold), so it counts as ${f.cap} only.`
      : `${big.length} very big days count as ${f.cap} only.`;
  });

  /** The healthy range with its places on the bar, in percent. */
  readonly range = computed(() => {
    const spot = this.store.spot();
    const r = spot?.verdict.own ?? spot?.verdict.healthy;
    if (!r || !spot?.flow) return null;
    const top = Math.max(r.high * 1.35, spot.flow.stock * 1.08);
    const at = (n: number) => Math.min(100, (n / top) * 100);
    return { low: r.low, high: r.high, a: at(r.low), b: at(r.high), at: at(spot.flow.stock) };
  });

  readonly say = computed<{ status: Status; head: string; why: string }>(() => {
    const spot = this.store.spot()!;
    if (this.store.product() || !spot.flow) {
      const [head, why] = advice(spot.flow, spot.verdict, this.store.ahead(), this.store.settings().lead);
      return { status: spot.status, head, why };
    }
    const n = spot.toOrder;
    return n
      ? { status: 'order', head: `${n} ${n === 1 ? 'product needs' : 'products need'} an order`, why: 'See the red ones below.' }
      : { status: 'ok', head: 'Nothing to order', why: 'No product here is running out.' };
  });

  /** Where this city's stock goes, from the sales reports. */
  readonly buyers = computed(() => {
    const list = (this.store.data()?.customers[this.store.city()] ?? []).slice(0, 5);
    return this.flow() && list.length > 1 ? `Buyers of the brand here: ${list.map(([name, pct]) => `${name} ${pct}%`).join(', ')}.` : '';
  });

  word(r: CityRow): string {
    const { mark, own, status, order } = r.verdict;
    const said = mark && !own ? `Marked: ${status === 'none' ? 'do not order' : STATUS_WORD[status]}` : STATUS_WORD[status];
    return order && !this.store.ahead() ? `${said} ${whole(order)}` : said;
  }
}
