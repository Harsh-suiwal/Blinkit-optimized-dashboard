import { Component, computed, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { whole } from '../../core/city-plan';
import { usePageNote } from '../../core/page-note';
import { BrandNoDataComponent } from '../../shared/brand-no-data.component';
import { CityMapComponent } from './city-map.component';
import { CityMathComponent } from './city-math.component';
import { CityPanelComponent } from './city-panel.component';
import { CityRulesComponent } from './city-rules.component';
import { CityStore } from './city-store';


/**
 * Cities (route /cities): stock against sales for every product in every feeder city, and whether to order.
 * Left the products, middle the India map with the look-ahead slider, right the picked product in the picked city.
 * State and saving: city-store.ts. Maths: core/city-plan.ts. Data: GET /api/cities. Styles: public/cities.css.
 */
@Component({
  selector: 'app-cities-page',
  imports: [FormsModule, RouterLink, BrandNoDataComponent, CityMapComponent, CityMathComponent, CityPanelComponent, CityRulesComponent],
  providers: [CityStore],
  template: `
    @if (store.ui.modern()) {
      <section class="mv-titlebar mv-chrome"><div class="mv-title"><h1>Cities</h1><p>{{ note() }}</p></div></section>
    } @else {
      <header class="topbar topbar-static"><div class="topbar-left"><div><h1>Cities</h1><span class="muted">{{ note() }}</span></div></div></header>
    }
    @if (!store.brand()) {
      <section class="overview-empty"><h2>Pick a brand</h2><p class="muted">Cities shows one brand at a time. Pick it in the brand menu.</p></section>
    } @else if (store.error()) {
      <section class="overview-empty"><h2>This page could not load</h2><p class="muted">{{ store.error() }}</p><button type="button" class="secondary-btn" (click)="store.load(store.brand())">Try again</button></section>
    } @else if (store.data(); as data) {
      @if (!data.stock) {
        <app-brand-no-data tab="stock" [brand]="store.brand()" [canUpload]="canUpload()" />
      } @else if (!data.products.length) {
        <section class="overview-empty"><h2>Nothing to show yet</h2><p class="muted">No stock and no sales were found in the feeder cities.</p></section>
      } @else {
        <div class="ct">
          @for (n of notices(); track n) { <p class="ct-note">{{ n }} @if (canUpload()) { <a routerLink="/uploads">Go to Uploads</a> }</p> }
          <div class="ct-cols">
            <section class="ct-card ct-list" aria-label="Products">
              <label class="ct-search"><input type="search" placeholder="Search products" aria-label="Search products" [ngModel]="store.query()" (ngModelChange)="store.query.set($event)"></label>
              <div class="ct-items" (dragend)="drag = ''; over = ''">
                @if (!store.query()) {
                  <div class="ct-it" [class.on]="!store.productId()"><button type="button" class="nm" [attr.aria-pressed]="!store.productId()" (click)="store.productId.set('')">All products together<small>{{ data.products.length }} products</small></button></div>
                }
                @for (g of groups(); track g.title) {
                  <h3>{{ g.title }}</h3>
                  @for (r of g.rows; track r.product.id) {
                    <div class="ct-it" draggable="true" [class.on]="r.product.id === store.productId()" [class.drop]="over === r.product.id && drag !== over"
                      (dragstart)="start($event, r.product.id)" (dragover)="move($event, r.product.id)" (drop)="drop($event, r.product.id)">
                      <button type="button" class="nm" [attr.aria-pressed]="r.product.id === store.productId()" (click)="store.productId.set(r.product.id)">{{ r.name }}
                        <small>{{ r.pace }}/day @if (r.trend > 0) { <i class="up" title="Sales rising">▲</i> } @else if (r.trend < 0) { <i class="dn" title="Sales falling">▼</i> } · {{ whole(r.stock) }} left@if (r.toOrder) {<strong> {{ r.toOrder }} to order</strong> }</small></button>
                      <button type="button" class="pin" [attr.aria-pressed]="r.pinned" [title]="r.pinned ? 'Unpin' : 'Pin to top'" [attr.aria-label]="(r.pinned ? 'Unpin ' : 'Pin ') + r.name" (click)="store.togglePin(r.product.id)">
                        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 6 4 4v2H6v-2l4-4z" /><path d="M12 15v6" /></svg></button>
                    </div>
                  }
                } @empty { <p class="ct-mut ct-none">No product with that name.</p> }
              </div>
            </section>

            <section class="ct-card ct-middle">
              <app-city-map />
              <div class="ct-time">
                <label for="ctTime">Look ahead: <b>{{ aheadText() }}</b></label>
                <input id="ctTime" type="range" min="0" max="30" step="5" [style.--p.%]="(store.ahead() / 30) * 100" [attr.aria-valuetext]="aheadText()" [ngModel]="store.ahead()" (ngModelChange)="store.ahead.set(+$event)">
                <div class="tk"><button type="button" (click)="store.ahead.set(0)">Today</button><button type="button" (click)="store.ahead.set(15)">15 days</button><button type="button" (click)="store.ahead.set(30)">30 days</button></div>
                @if (store.ahead()) { <p class="ct-mut">This is a guess. It assumes sales stay the same as now, and that stock on the way arrives on day {{ store.settings().lead }}.</p> }
              </div>
            </section>

            <app-city-panel class="ct-card ct-det" />
          </div>
          @if (store.rulesOpen()) { <app-city-rules /> }
          @if (store.math()) { <app-city-math /> }
        </div>
      }
    } @else if (store.loading()) {
      <section class="overview-empty"><p class="muted">Loading cities...</p></section>
    }
  `,
})
export class CitiesPageComponent {
  readonly store = inject(CityStore);
  private readonly auth = inject(AuthService);
  readonly whole = whole;
  drag = '';
  over = '';

  readonly canUpload = computed(() => this.auth.can('upload'));
  readonly aheadText = computed(() => (this.store.ahead() ? `In ${this.store.ahead()} days` : 'Today'));
  readonly groups = computed(() => {
    const list = this.store.list();
    const pinned = list.filter((r) => r.pinned);
    const rest = list.filter((r) => !r.pinned);
    return [{ title: 'Pinned', rows: pinned }, { title: pinned.length ? 'Other products' : 'Products', rows: rest }].filter((g) => g.rows.length);
  });

  /** "Sales 13 Oct to 11 Nov 2026, stock uploaded 12 Nov 2026". */
  readonly note = computed(() => {
    const d = this.store.data();
    if (!d?.stock) return '';
    const sales = d.soldFrom === 'sales' ? `Sales ${this.date(d.from, false)} to ${this.date(d.to)}` : 'Units sold from the stock report';
    return `${sales}${d.stock.date ? `, stock uploaded ${this.date(d.stock.date)}` : ''}`;
  });

  /** What is missing for exact numbers, in plain words. Not shown to clients in a meeting. */
  readonly notices = computed(() => {
    const d = this.store.data();
    if (!d || this.store.ui.presenting()) return [];
    const out: string[] = [];
    if (d.missingMonths.length) {
      out.push(`Upload the ${this.store.missingMonths()} sales ${d.missingMonths.length > 1 ? 'reports' : 'report'} once more, so this page can read which city every order was sent from.`
        + (d.soldFrom === 'stock' ? ' Until then the units sold come from the stock report.' : ''));
    } else if (d.soldFrom === 'stock') {
      out.push('Units sold come from the stock report, because there are not enough days of sales yet. Upload the latest sales report to see true daily sales.');
    } else if (d.days < 30) {
      out.push(`Only ${d.days} days of sales are uploaded. Upload the month before as well, so the numbers cover 30 days.`);
    }
    const gap = d.soldFrom === 'sales' && d.to && d.stock?.date ? Math.round((Date.parse(d.stock.date) - Date.parse(d.to)) / 86400000) : 0;
    if (gap > 7) out.push(`The newest sales are from ${this.date(d.to)}, ${gap} days older than the stock. Upload the latest sales report, so the advice fits today.`);
    if (d.unknown.warehouses.length) out.push(`Not on the map yet, so not counted: ${d.unknown.warehouses.join(', ')}.`);
    if (d.unknown.supplyCities.length) out.push(`Sales sent from these cities are not counted yet: ${d.unknown.supplyCities.join(', ')}.`);
    return out;
  });

  constructor() { usePageNote(() => this.note()); }

  private date(iso: string | null, year = true) {
    return iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...(year ? { year: 'numeric' } : {}) }) : '';
  }
  start(event: DragEvent, id: string) {
    this.drag = id;
    event.dataTransfer?.setData('text/plain', id);
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  }
  move(event: DragEvent, id: string) { if (this.drag) { event.preventDefault(); this.over = id; } }
  drop(event: DragEvent, id: string) {
    event.preventDefault();
    if (this.drag && this.drag !== id) this.store.move(this.drag, id);
    this.drag = this.over = '';
  }
}
