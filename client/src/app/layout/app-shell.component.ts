import { MdGlideDirective } from '../shared/md-glide.directive';
import { Component, HostListener, OnInit, computed, effect, inject, signal, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { UiStateService } from '../core/ui-state.service';
import { PageKey } from '../core/models';
import { BrandNotesComponent } from '../shared/brand-notes.component';

@Component({
  selector: 'app-shell',
  imports: [FormsModule, RouterLink, RouterLinkActive, RouterOutlet, BrandNotesComponent, MdGlideDirective],
  template: `
    @if (modern() && !ui.presenting()) {
      <!-- Modern look (Dec 2026): pages in a white pill bar on top; Profit, Strategy, Uploads, Users, Profile and Log out in the user chip's menu -->
      <header class="md-top">
        <label class="md-brand" title="Brand">
          <span class="md-brand-dot" aria-hidden="true">{{ brandInitial() }}</span>
          <select aria-label="Brand" [ngModel]="ui.focusedBrand()" (ngModelChange)="ui.setBrand($event)">
            @if (auth.user()?.perms?.allBrands) { <option value="">All brands</option> }
            @for (brand of selectableBrands(); track brand) { <option [value]="brand">{{ brand }}</option> }
          </select>
        </label>
        <nav class="md-nav" aria-label="Main" mdxGlide>
          @if (auth.sees('overview')) { <a routerLink="/overview" routerLinkActive="active" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="4" width="6.5" height="6.5" rx="2"/><rect x="4" y="13.5" width="6.5" height="6.5" rx="2"/><rect x="13.5" y="13.5" width="6.5" height="6.5" rx="2"/></svg>Overview</a> }
          @if (auth.sees('sales')) { <a routerLink="/sales-performance" routerLinkActive="active" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h16"/><path d="M6 16v-5"/><path d="M11 16v-9"/><path d="M16 16v-6"/></svg>Sales</a> }
          @if (auth.sees('stock')) { <a routerLink="/inventory" routerLinkActive="active" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9z"/><path d="M12 12l8 -4.5"/><path d="M12 12v9"/><path d="M12 12l-8 -4.5"/></svg>Stock</a> }
          @if (auth.sees('ads')) { <a routerLink="/campaign-analysis" routerLinkActive="active" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a3 3 0 0 1 0 6"/><path d="M12 8l4.5 -3.8a.9 .9 0 0 1 1.5 .7v12.2a.9 .9 0 0 1 -1.5 .7l-4.5 -3.8h-8a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z"/></svg>Advertising</a> }
          @if (auth.sees('trends')) { <a routerLink="/monthly-comparison" routerLinkActive="active" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6 -6l4 4l8 -8"/><path d="M14 7h7v7"/></svg>Trends</a> }
          @if (auth.sees('reports')) { <a routerLink="/reports" routerLinkActive="active" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z"/></svg>Reports</a> }
        </nav>
        <span class="md-gap"></span>
        <button type="button" class="md-ic" title="Present" aria-label="Present" (click)="ui.startPresenting()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18"/><path d="M4 4v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-10"/><path d="M12 16v4"/><path d="M9 20h6"/><path d="M8 12l3 -3l2 2l3 -3"/></svg></button>
        @if (ui.focusedBrand() && !noBrandAssigned()) {
          <button type="button" class="md-ic" title="Notifications" [attr.aria-label]="notesUrgent() ? 'Notifications, ' + notesUrgent() + ' urgent' : 'Notifications'" (click)="openNotes()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6"/><path d="M9 17v1a3 3 0 0 0 6 0v-1"/></svg>@if (notesUrgent()) { <span class="md-ic-dot" aria-hidden="true"></span> }</button>
        }
        <div class="md-user-wrap" (mouseleave)="userMenu.set(false)">
          <button type="button" class="md-user" aria-haspopup="menu" [attr.aria-expanded]="userMenu()" (click)="userMenu.set(!userMenu())" (mouseenter)="userMenu.set(true)">
            <span class="md-user-av" aria-hidden="true">{{ userInitials() }}</span>
            <span class="md-user-txt"><b>{{ firstName() }}</b><small>{{ auth.user()?.roleLabel || auth.user()?.role }}</small></span>
            <svg class="md-user-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6l6 -6"/></svg>
          </button>
          @if (userMenu()) {
            <nav class="md-menu" role="menu" aria-label="More pages" (click)="userMenu.set(false)">
              @if (auth.can('profit') && auth.sees('profit')) { <a role="menuitem" routerLink="/profit" routerLinkActive="active">Profit</a> }
              @if (auth.sees('strategy')) { <a role="menuitem" routerLink="/strategy" routerLinkActive="active">Strategy</a> }
              @if (auth.can('upload')) { <a role="menuitem" routerLink="/uploads" routerLinkActive="active">Uploads</a> }
              @if (auth.can('manageUsers')) { <a role="menuitem" routerLink="/users" routerLinkActive="active">Users</a> }
              <a role="menuitem" routerLink="/profile" routerLinkActive="active">Profile</a>
              <button type="button" role="menuitem" class="md-menu-out" (click)="auth.logout()">Log out</button>
            </nav>
          }
        </div>
      </header>
    }
    @if (!ui.presenting() && !modern()) {
    <nav class="sidebar" [class.collapsed]="ui.collapsed()">
      <div class="sidebar-focus sidebar-workspace">
        <label class="sidebar-focus-label" for="brandFocusSelect">Brand</label>
        <div class="brand-switcher">
          <span class="brand-avatar" aria-hidden="true">{{ brandInitial() }}</span>
          <select id="brandFocusSelect" class="sidebar-focus-select" [ngModel]="ui.focusedBrand()" (ngModelChange)="ui.setBrand($event)">
            @if (auth.user()?.perms?.allBrands) { <option value="">All brands</option> }
            @for (brand of selectableBrands(); track brand) { <option [value]="brand">{{ brand }}</option> }
          </select>
          @if (ui.focusedBrand() && auth.can('deleteData')) {
            <!-- Admins only: takes you to the Uploads page with the "Delete brand" confirmation open for this brand. Nothing is deleted by this click. -->
            <button type="button" class="brand-wipe-btn" [title]="'Delete all data of ' + ui.focusedBrand() + ' (asks you to confirm first)'" [attr.aria-label]="'Delete all data of ' + ui.focusedBrand()" (click)="wipeFocusedBrand()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button>
          }
        </div>
      </div>
      <ul class="sidebar-nav">
        @if (auth.sees('overview')) {
          <li><a routerLink="/overview" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1"/><path d="M5 16h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1"/><path d="M15 12h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1"/><path d="M15 4h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1"/></svg></span><span class="sidebar-label">Overview</span></a></li>
        }
        @if (auth.sees('sales')) {
          <li><a routerLink="/sales-performance" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z"/><path d="M15 9a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z"/><path d="M9 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z"/><path d="M4 20h14"/></svg></span><span class="sidebar-label">Sales</span></a></li>
        }
        @if (auth.sees('stock')) {
          <li><a routerLink="/inventory" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5"/><path d="M12 12l8 -4.5"/><path d="M12 12l0 9"/><path d="M12 12l-8 -4.5"/><path d="M16 5.25l-8 4.5"/></svg></span><span class="sidebar-label">Stock</span></a></li>
        }
        @if (auth.sees('ads')) {
          <li><a routerLink="/campaign-analysis" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a3 3 0 0 1 0 6"/><path d="M10 8v11a1 1 0 0 1 -1 1h-1a1 1 0 0 1 -1 -1v-5"/><path d="M12 8h0l4.524 -3.77a.9 .9 0 0 1 1.476 .692v12.156a.9 .9 0 0 1 -1.476 .692l-4.524 -3.77h-8a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h8"/></svg></span><span class="sidebar-label">Advertising</span></a></li>
        }
        @if (auth.sees('trends')) {
          <li><a routerLink="/monthly-comparison" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.795 21h-6.795a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v4"/><path d="M18 14v4h4"/><path d="M18 18m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0"/><path d="M15 3v4"/><path d="M7 3v4"/><path d="M3 11h16"/></svg></span><span class="sidebar-label">Trends</span></a></li>
        }
        
        @if (auth.can('profit') && auth.sees('profit')) {
          <li><a routerLink="/profit" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6 -6l4 4l8 -8"/><path d="M14 7l7 0l0 7"/></svg></span><span class="sidebar-label">Profit</span></a></li>
        }
        @if (auth.sees('reports')) {
          <li><a routerLink="/reports" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z"/><path d="M9 9l1 0"/><path d="M9 13l6 0"/><path d="M9 17l6 0"/></svg></span><span class="sidebar-label">Reports</span></a></li>
        }
        @if (auth.sees('strategy')) {
          <li><a routerLink="/strategy" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0"/><path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/></svg></span><span class="sidebar-label">Strategy</span></a></li>
        }
        <li><a routerLink="/profile" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0"/><path d="M6 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2"/></svg></span><span class="sidebar-label">Profile</span></a></li>
        @if (auth.can('upload') || auth.can('manageUsers')) {
          <li class="sidebar-section-label" aria-hidden="true">Admin</li>
        }
        @if (auth.can('upload')) {
          <li><a routerLink="/uploads" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-2"/><path d="M7 9l5 -5l5 5"/><path d="M12 4l0 12"/></svg></span><span class="sidebar-label">Uploads</span></a></li>
        }
        @if (auth.can('manageUsers')) {
          <li><a routerLink="/users" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 7a4 4 0 1 0 8 0a4 4 0 0 0 -8 0"/><path d="M6 21v-2a4 4 0 0 1 4 -4h4a4 4 0 0 1 4 4v2"/></svg></span><span class="sidebar-label">Users</span></a></li>
        }
      </ul>

      <div class="sidebar-footer">
        <button type="button" class="theme-switch" role="switch" [attr.aria-checked]="ui.theme() === 'dark'" (click)="ui.toggleTheme()" aria-label="Dark mode" title="Toggle theme (Alt+T)">
          <span class="theme-switch-thumb"></span>
          <span class="theme-switch-icon">☀️</span><span class="theme-switch-icon">🌙</span>
        </button>
        <button type="button" class="sidebar-logout" (click)="auth.logout()" title="Log out" aria-label="Log out"><svg class="sidebar-logout-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 8V6a2 2 0 0 0 -2 -2H5a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7a2 2 0 0 0 2 -2v-2"/><path d="M9 12h12l-3 -3"/><path d="M18 15l3 -3"/></svg><span class="sidebar-logout-text">Logout</span></button>
      </div>
      <div class="sidebar-resize-handle" title="Drag to resize" (mousedown)="startResize($event)"></div>
    </nav>

    <button type="button" class="sidebar-collapse-toggle" [class.collapsed]="ui.collapsed()" [style.left.px]="ui.collapsed() ? 0 : (rail() ? 62 : ui.sidebarWidth() - 14)" [attr.aria-expanded]="!ui.collapsed()" (click)="ui.toggleSidebar()" title="Collapse sidebar (Ctrl+Shift+E)">
      <span class="arrow">→</span>
    </button>
    }

    @if (leaderActive()) {
      <div class="shortcut-hint" role="status" aria-live="polite">
        <strong>Go to:</strong> <kbd>O</kbd> Overview <kbd>S</kbd> Sales <kbd>I</kbd> Stock <kbd>C</kbd> Advertising <kbd>M</kbd> Trends
      </div>
    }

    @if (ui.presenting()) {
      <header class="present-bar" aria-label="Presentation">
        <span class="present-brand">{{ ui.focusedBrand() }}</span>
        <nav class="present-tabs" aria-label="Pages">
          @if (auth.sees('overview')) { <a routerLink="/overview" routerLinkActive="active">Overview</a> }
          @if (auth.sees('sales')) { <a routerLink="/sales-performance" routerLinkActive="active">Sales</a> }
          @if (auth.sees('stock')) { <a routerLink="/inventory" routerLinkActive="active">Stock</a> }
          @if (auth.sees('ads')) { <a routerLink="/campaign-analysis" routerLinkActive="active">Advertising</a> }
          @if (auth.sees('trends')) { <a routerLink="/monthly-comparison" routerLinkActive="active">Trends</a> }
          @if (auth.sees('strategy')) { <a routerLink="/strategy" routerLinkActive="active">Strategy</a> }
        </nav>
        <button type="button" class="present-exit" (click)="ui.stopPresenting()" title="Exit presentation (Esc)">Exit</button>
      </header>
    }

    <main class="main-content" [class.sidebar-collapsed]="ui.collapsed()" [class.presenting]="ui.presenting()" [class.md-main]="modern()">
      @if (noBrandAssigned()) {
        <section class="overview-empty no-brand">
          <h2>No brand assigned</h2>
          <p class="muted">Your account has no brands yet. Ask an admin to tick a brand for you on the Users page.</p>
          <a routerLink="/profile" class="secondary-btn">Profile</a>
        </section>
      } @else if (hiddenTab(); as tab) {
        <section class="overview-empty no-brand">
          <h2>{{ tab }} isn't available for {{ ui.focusedBrand() }}</h2>
          <p class="muted">Your account doesn't include this tab for this brand. Pick another tab or brand, or ask an admin.</p>
          @if (firstVisible(); as first) { <a [routerLink]="first.url" class="secondary-btn">Go to {{ first.label }}</a> }
        </section>
      } @else {
        <router-outlet />
      }
    </main>
    <!-- Brand notes: hinge on the right edge on every page; internal remarks, so not while presenting -->
    @if (ui.focusedBrand() && !ui.presenting() && !noBrandAssigned()) { <app-brand-notes [brand]="ui.focusedBrand()" /> }
  `,
})
export class AppShellComponent implements OnInit {
  private readonly router = inject(Router);
  readonly auth = inject(AuthService);
  readonly api = inject(ApiService);
  readonly ui = inject(UiStateService);
  /** Pro look (dark and, since Dec 2026, light): the sidebar is a 64px icon rail (12px from the edge) that opens as a drawer on hover. */
  readonly rail = computed(() => this.ui.look() === 'pro');
  /** Modern look: top bar + right-edge drawer instead of the sidebar. */
  readonly modern = computed(() => this.ui.look() === 'modern');
  /** The notes panel (hinge hidden in Modern; the Notes button in the top bar opens it). */
  readonly notesPanel = viewChild(BrandNotesComponent);
  /** Modern: the user chip opens a small menu with the pages that are not in the top bar. */
  readonly userMenu = signal(false);
  readonly notesUrgent = computed(() => this.notesPanel()?.urgentCount() ?? 0);
  /** First name of the signed-in person: first word of their Users-page name, else the part of the email before the @. */
  readonly firstName = computed(() => {
    const u = this.auth.user();
    const name = (u?.name || '').trim().split(/\s+/)[0];
    return name || (u?.email || '').split('@')[0] || 'You';
  });
  readonly userInitials = computed(() => {
    const u = this.auth.user();
    const parts = (u?.name || u?.email?.split('@')[0] || '?').trim().split(/[\s._-]+/).filter(Boolean);
    return ((parts[0]?.[0] || '?') + (parts[1]?.[0] || '')).toUpperCase();
  });

  openNotes() {
    this.notesPanel()?.hingeClick();
  }
  readonly brands = signal<string[]>([]);
  readonly leaderActive = signal(false);
  /** The current URL path, kept up to date on every navigation (for the per-brand tab check). */
  readonly currentUrl = signal(this.router.url);

  /** Tab key and name for each brand route (Users page: per-person, per-brand tabs). */
  private static readonly TAB_ROUTES: { url: string; key: PageKey; label: string }[] = [
    { url: '/overview', key: 'overview', label: 'Overview' },
    { url: '/sales-performance', key: 'sales', label: 'Sales' },
    { url: '/inventory', key: 'stock', label: 'Stock' },
    { url: '/campaign-analysis', key: 'ads', label: 'Advertising' },
    { url: '/monthly-comparison', key: 'trends', label: 'Trends' },
    { url: '/profit', key: 'profit', label: 'Profit' },
    { url: '/reports', key: 'reports', label: 'Reports' },
    { url: '/strategy', key: 'strategy', label: 'Strategy' },
  ];

  /** Name of the tab on screen when the person may not see it for the selected brand, else ''. */
  readonly hiddenTab = computed(() => {
    const path = this.currentUrl().split(/[?#]/)[0];
    const tab = AppShellComponent.TAB_ROUTES.find((t) => path === t.url || path.startsWith(t.url + '/'));
    return tab && this.auth.user() && !this.auth.sees(tab.key) ? tab.label : '';
  });

  /** The first tab the person can open for the selected brand. */
  readonly firstVisible = computed(() => AppShellComponent.TAB_ROUTES.find((t) => this.auth.sees(t.key) && (t.key !== 'profit' || this.auth.can('profit'))) || null);

  /** Brands this account may pick. All brands for admin/moderator (brands is null). */
  readonly visibleBrands = computed(() => {
    const mine = this.auth.user()?.brands;
    if (!mine) return this.brands();
    return this.brands().filter((b) => mine.some((m) => m.toLowerCase() === b.toLowerCase()));
  });

  /**
   * The dropdown's brands: visibleBrands plus the brand currently picked, even when it has no data left (so deleting a report never
   * blanks the picker). A restricted account only ever gets one of its own brands added.
   */
  readonly selectableBrands = computed(() => {
    const list = this.visibleBrands();
    const current = this.ui.focusedBrand();
    if (!current || list.some((b) => b.toLowerCase() === current.toLowerCase())) return list;
    const mine = this.auth.user()?.brands;
    if (mine && !mine.some((b) => b.toLowerCase() === current.toLowerCase())) return list;
    return [...list, current].sort((a, b) => a.localeCompare(b));
  });

  /** True for a restricted account with no brands ticked. False while the account is still loading. */
  readonly noBrandAssigned = computed(() => {
    const mine = this.auth.user()?.brands;
    return Array.isArray(mine) && mine.length === 0;
  });

  /** The cross beside the selected brand: opens the Uploads page with the delete confirmation for that brand. */
  wipeFocusedBrand() {
    const brand = this.ui.focusedBrand();
    if (brand) void this.router.navigate(['/uploads'], { queryParams: { wipe: brand } });
  }

  /** First letter of the selected brand for the switcher badge ("A" for All brands). */
  brandInitial() {
    return (this.ui.focusedBrand().trim().charAt(0) || 'A').toUpperCase();
  }
  private resizing = false;
  private leaderTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    effect(() => {
      // Re-read the brand list after an upload / clear, without a page reload.
      if (this.ui.lookupsVersion() > 0) void this.loadBrands();
    });
    // Modern Overview: one screen, never scrolls. <html class="md-fit"> locks the page and shows the glass plane. The top bar
    // keeps its size on every page; only the Overview below it is zoomed down (--md-zoom) when the window is smaller than the
    // 1440 x 900 design, and --md-avail is the height under the top bar in design px.
    effect(() => {
      const path = this.currentUrl().split(/[?#]/)[0];
      this.fitOn = this.modern() && !this.ui.presenting() && (path === '/' || path.startsWith('/overview'));
      this.applyFit();
    });
  }

  private fitOn = false;

  @HostListener('window:resize')
  applyFit() {
    const root = document.documentElement;
    if (!this.fitOn || window.innerWidth < 700) {
      root.classList.remove('md-fit');
      root.style.removeProperty('--md-zoom');
      root.style.removeProperty('--md-avail');
      return;
    }
    // The top bar is drawn at 70% (36px), 2px from the top as on the other pages. The Overview below it is drawn up to 6%
    // larger than the 1440 x 900 design when the window has room, and zoomed down to fit when it does not.
    const top = 2 + 37 + 4;
    const avail = window.innerHeight - top;
    const zoom = Math.min(1.06, avail / (900 - 80), (window.innerWidth / 1440) * 1.06);
    root.classList.add('md-fit');
    root.style.setProperty('--md-zoom', String(zoom));
    root.style.setProperty('--md-avail', `${avail / zoom}px`);
  }

  async ngOnInit() {
    await this.auth.loadSession();
    await this.loadBrands();
    this.enforceBrand();
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.currentUrl.set(event.urlAfterRedirects);
        void this.refreshAccess();
      }
    });
  }

  /** Restricted accounts always have one of their own brands selected (no "All brands"). */
  private enforceBrand() {
    const mine = this.auth.user()?.brands;
    if (!mine) return;
    const current = this.ui.focusedBrand();
    if (current && mine.some((b) => b.toLowerCase() === current.toLowerCase())) return;
    this.ui.setBrand(mine[0] ?? '');
  }

  /** Re-reads the account (role, brands, active) and the brand list. Runs on every page change and when the window regains focus. */
  async refreshAccess() {
    await this.auth.loadSession();
    await this.loadBrands();
    this.enforceBrand();
  }

  @HostListener('window:focus')
  onWindowFocus() {
    void this.refreshAccess();
  }

  private async loadBrands() {
    try {
      this.brands.set((await this.api.brandNames()).brands);
    } catch {
      // An empty list is expected before the first upload.
    }
  }

  startResize(event: MouseEvent) {
    this.resizing = true;
    event.preventDefault();
  }

  @HostListener('document:mousemove', ['$event'])
  resize(event: MouseEvent) {
    if (this.resizing) this.ui.setSidebarWidth(event.clientX);
  }

  @HostListener('document:mouseup')
  stopResize() {
    this.resizing = false;
  }

  /** Esc leaves presentation mode (not while typing in a field, where Esc clears or closes things). */
  @HostListener('document:keydown.escape', ['$event'])
  leavePresenting(event: Event) {
    if (!this.ui.presenting()) return;
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    this.ui.stopPresenting();
  }

  @HostListener('document:keydown', ['$event'])
  shortcuts(event: KeyboardEvent) {
    const target = event.target as HTMLElement | null;
    const typing = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT' || Boolean(target?.isContentEditable);

    if (event.ctrlKey && event.shiftKey && event.key.toLowerCase() === 'e') {
      event.preventDefault();
      this.ui.toggleSidebar();
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && event.key.toLowerCase() === 't') {
      event.preventDefault();
      this.ui.toggleTheme();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || typing) return;

    const key = event.key.toLowerCase();
    if (this.leaderActive()) {
      this.leaderActive.set(false);
      clearTimeout(this.leaderTimer);
      const routes: Record<string, string> = {
        o: '/overview',
        i: '/inventory',
        s: '/sales-performance',
        m: '/monthly-comparison',
        c: '/campaign-analysis',
      };
      if (routes[key]) {
        event.preventDefault();
        void this.router.navigateByUrl(routes[key]);
      }
      return;
    }
    if (key === 'g') {
      event.preventDefault();
      this.leaderActive.set(true);
      clearTimeout(this.leaderTimer);
      this.leaderTimer = setTimeout(() => this.leaderActive.set(false), 1500);
    }
  }
}
