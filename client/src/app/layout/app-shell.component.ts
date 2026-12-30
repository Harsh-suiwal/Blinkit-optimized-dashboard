import { Component, HostListener, OnInit, computed, effect, inject, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { UiStateService } from '../core/ui-state.service';
import { BrandNotesComponent } from '../shared/brand-notes.component';
import { SkMotionDirective, SkNavMarkDirective } from '../shared/sk-motion.directive';

@Component({
  selector: 'app-shell',
  imports: [FormsModule, RouterLink, RouterLinkActive, RouterOutlet, BrandNotesComponent, SkMotionDirective, SkNavMarkDirective],
  styles: `
    .preview-bar {
      position: fixed; left: 50%; bottom: 18px; transform: translateX(-50%); z-index: 1200;
      display: flex; align-items: center; gap: 14px; max-width: calc(100vw - 32px); box-sizing: border-box;
      padding: 10px 12px 10px 18px; border-radius: 8px; background: #14323a; color: #ffffff;
      font-size: 13px; line-height: 18px; box-shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
    }
    .preview-bar button {
      flex: none; padding: 7px 14px; border: 0; border-radius: 6px; background: #ffffff; color: #14323a;
      font: inherit; font-weight: 600; cursor: pointer;
    }
    .preview-bar button:focus-visible { outline: 2px solid #ffffff; outline-offset: 2px; }
  `,
  template: `
    @if (auth.user()?.preview; as preview) {
      <div class="preview-bar" role="status">
        <span>You are seeing the dashboard as <b>{{ preview.name }}</b> ({{ previewRole() }}). Nothing can be changed here.</span>
        <button type="button" (click)="auth.stopPreview()">Exit preview</button>
      </div>
    }
    @if (ui.modern() && !ui.presenting()) {
    <!-- Modern look (Dec 2026): a top bar instead of the sidebar. Brand pill, the six brand pages, Present and the user menu (other pages live there). -->
    @for (k of [navTick()]; track k) { <span class="mv-loadbar" aria-hidden="true"></span> }
    <header class="mv-top mv-chrome">
      <label class="mv-brand" title="Brand">
        <span class="mv-brand-av" aria-hidden="true">{{ brandInitial() }}</span>
        <span class="mv-brand-name">{{ ui.focusedBrand() || 'All brands' }}</span>
        <svg class="mv-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6l6 -6"/></svg>
        <select class="mv-overlay" aria-label="Brand" [ngModel]="ui.focusedBrand()" (ngModelChange)="ui.setBrand($event)">
          @if (auth.user()?.perms?.allBrands) { <option value="">All brands</option> }
          @for (brand of selectableBrands(); track brand) { <option [value]="brand">{{ brand }}</option> }
        </select>
      </label>
      <nav class="mv-nav" aria-label="Main">
        <a routerLink="/overview" routerLinkActive="on" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2.5"/><rect x="13" y="3" width="8" height="8" rx="2.5"/><rect x="3" y="13" width="8" height="8" rx="2.5"/><rect x="13" y="13" width="8" height="8" rx="2.5"/></svg>Overview</a>
        <a routerLink="/sales-performance" routerLinkActive="on" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h16"/><path d="M6 16v-5"/><path d="M11 16v-9"/><path d="M16 16v-6"/></svg>Sales</a>
        <a routerLink="/inventory" routerLinkActive="on" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5v9l-8 4.5l-8 -4.5v-9z"/><path d="M12 12l8 -4.5"/><path d="M12 12v9"/><path d="M12 12l-8 -4.5"/></svg>Stock</a>
        <a routerLink="/cities" routerLinkActive="on" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5 -5.6 -6.5 -10.5a6.5 6.5 0 0 1 13 0c0 4.9 -6.5 10.5 -6.5 10.5z"/><path d="M12 8.5a2 2 0 1 0 0 4a2 2 0 0 0 0 -4"/></svg>Cities</a>
        <a routerLink="/campaign-analysis" routerLinkActive="on" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a3 3 0 0 1 0 6"/><path d="M12 8l4.5 -3.8a.9 .9 0 0 1 1.5 .7v12.2a.9 .9 0 0 1 -1.5 .7l-4.5 -3.8h-8a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1z"/></svg>Advertising</a>
        <a routerLink="/monthly-comparison" routerLinkActive="on" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6 -6l4 4l8 -8"/><path d="M14 7h7v7"/></svg>Trends</a>
        <a routerLink="/reports" routerLinkActive="on" ariaCurrentWhenActive="page"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z"/></svg>Reports</a>
      </nav>
      <span class="mv-flex"></span>
      <button type="button" class="mv-ic" title="Present (needs a brand)" aria-label="Present" [disabled]="!ui.focusedBrand()" (click)="ui.startPresenting()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h18"/><path d="M4 4v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-10"/><path d="M12 16v4"/><path d="M9 20h6"/><path d="M8 12l3 -3l2 2l3 -3"/></svg></button>
      <div class="mv-user">
        <button type="button" class="mv-chip" aria-haspopup="menu" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">
          <span class="mv-av" aria-hidden="true">{{ initials() }}</span>
          <span class="mv-who"><b>{{ firstName() }}</b><small>{{ auth.user()?.roleLabel || auth.user()?.role }}</small></span>
          <svg class="mv-chev" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="M6 9l6 6l6 -6"/></svg>
        </button>
        @if (menuOpen()) {
          <div class="mv-menu" role="menu" (click)="menuOpen.set(false)">
            @if (auth.can('profit')) { <a role="menuitem" routerLink="/profit" routerLinkActive="on">Profit</a> }
            <a role="menuitem" routerLink="/strategy" routerLinkActive="on">Strategy</a>
            @if (auth.can('upload')) { <a role="menuitem" routerLink="/uploads" routerLinkActive="on">Uploads</a> }
            @if (auth.can('manageUsers')) { <a role="menuitem" routerLink="/users" routerLinkActive="on">Users</a> }
            <a role="menuitem" routerLink="/profile" routerLinkActive="on">Profile and look</a>
            @if (ui.focusedBrand() && auth.can('deleteData') && auth.can('upload')) { <button type="button" role="menuitem" class="mv-menu-danger" (click)="wipeFocusedBrand()">Delete {{ ui.focusedBrand() }} data…</button> }
            <hr>
            <button type="button" role="menuitem" (click)="auth.logout()">Log out</button>
          </div>
        }
      </div>
    </header>
    }

    @if (!ui.presenting() && !ui.modern()) {
    <nav class="sidebar" [class.collapsed]="ui.collapsed()">
      <div class="sidebar-focus sidebar-workspace">
        <label class="sidebar-focus-label" for="brandFocusSelect">Brand</label>
        <div class="brand-switcher">
          <span class="brand-avatar" aria-hidden="true">{{ brandInitial() }}</span>
          <select id="brandFocusSelect" class="sidebar-focus-select" [ngModel]="ui.focusedBrand()" (ngModelChange)="ui.setBrand($event)">
            @if (auth.user()?.perms?.allBrands) { <option value="">All brands</option> }
            @for (brand of selectableBrands(); track brand) { <option [value]="brand">{{ brand }}</option> }
          </select>
          @if (ui.focusedBrand() && auth.can('deleteData') && auth.can('upload')) {
            <!-- Every-brand accounts only: takes you to the Uploads page with the "Delete brand" confirmation open for this brand. Nothing is deleted by this click. -->
            <button type="button" class="brand-wipe-btn" [title]="'Delete all data of ' + ui.focusedBrand() + ' (asks you to confirm first)'" [attr.aria-label]="'Delete all data of ' + ui.focusedBrand()" (click)="wipeFocusedBrand()">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
            </button>
          }
        </div>
      </div>
      <ul class="sidebar-nav" skNavMark>
        <li><a routerLink="/overview" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 4h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1"/><path d="M5 16h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1"/><path d="M15 12h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-6a1 1 0 0 1 1 -1"/><path d="M15 4h4a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1v-2a1 1 0 0 1 1 -1"/></svg></span><span class="sidebar-label">Overview</span></a></li>
        <li><a routerLink="/sales-performance" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 13a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z"/><path d="M15 9a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v10a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z"/><path d="M9 5a1 1 0 0 1 1 -1h4a1 1 0 0 1 1 1v14a1 1 0 0 1 -1 1h-4a1 1 0 0 1 -1 -1z"/><path d="M4 20h14"/></svg></span><span class="sidebar-label">Sales</span></a></li>
        <li><a routerLink="/inventory" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 4.5l0 9l-8 4.5l-8 -4.5l0 -9l8 -4.5"/><path d="M12 12l8 -4.5"/><path d="M12 12l0 9"/><path d="M12 12l-8 -4.5"/><path d="M16 5.25l-8 4.5"/></svg></span><span class="sidebar-label">Stock</span></a></li>
        <li><a routerLink="/cities" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 21s-6.5 -5.6 -6.5 -10.5a6.5 6.5 0 0 1 13 0c0 4.9 -6.5 10.5 -6.5 10.5z"/><path d="M12 8.5a2 2 0 1 0 0 4a2 2 0 0 0 0 -4"/></svg></span><span class="sidebar-label">Cities</span></a></li>
        <li><a routerLink="/campaign-analysis" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a3 3 0 0 1 0 6"/><path d="M10 8v11a1 1 0 0 1 -1 1h-1a1 1 0 0 1 -1 -1v-5"/><path d="M12 8h0l4.524 -3.77a.9 .9 0 0 1 1.476 .692v12.156a.9 .9 0 0 1 -1.476 .692l-4.524 -3.77h-8a1 1 0 0 1 -1 -1v-4a1 1 0 0 1 1 -1h8"/></svg></span><span class="sidebar-label">Advertising</span></a></li>
        <li><a routerLink="/monthly-comparison" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11.795 21h-6.795a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v4"/><path d="M18 14v4h4"/><path d="M18 18m-4 0a4 4 0 1 0 8 0a4 4 0 1 0 -8 0"/><path d="M15 3v4"/><path d="M7 3v4"/><path d="M3 11h16"/></svg></span><span class="sidebar-label">Trends</span></a></li>
        
        @if (auth.can('profit')) {
          <li><a routerLink="/profit" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 17l6 -6l4 4l8 -8"/><path d="M14 7l7 0l0 7"/></svg></span><span class="sidebar-label">Profit</span></a></li>
        }
        <li><a routerLink="/reports" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z"/><path d="M9 9l1 0"/><path d="M9 13l6 0"/><path d="M9 17l6 0"/></svg></span><span class="sidebar-label">Reports</span></a></li>
        <li><a routerLink="/strategy" routerLinkActive="active"><span class="sidebar-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 12m-9 0a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"/><path d="M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0 -10 0"/><path d="M12 12m-1 0a1 1 0 1 0 2 0a1 1 0 1 0 -2 0"/></svg></span><span class="sidebar-label">Strategy</span></a></li>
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
        <button type="button" class="sidebar-logout" (click)="auth.logout()" title="Log out" aria-label="Log out">Logout</button>
      </div>
      <div class="sidebar-resize-handle" title="Drag to resize" (mousedown)="startResize($event)"></div>
    </nav>

    <button type="button" class="sidebar-collapse-toggle" [class.collapsed]="ui.collapsed()" [style.left.px]="ui.collapsed() ? 0 : ui.sidebarWidth() - 14" [attr.aria-expanded]="!ui.collapsed()" (click)="ui.toggleSidebar()" title="Collapse sidebar (Ctrl+Shift+E)">
      <span class="arrow">→</span>
    </button>
    }

    @if (leaderActive()) {
      <div class="shortcut-hint" role="status" aria-live="polite">
        <strong>Go to:</strong> <kbd>O</kbd> Overview <kbd>S</kbd> Sales <kbd>I</kbd> Stock <kbd>T</kbd> Cities <kbd>C</kbd> Advertising <kbd>M</kbd> Trends
      </div>
    }

    @if (ui.presenting()) {
      <header class="present-bar" aria-label="Presentation">
        <span class="present-brand">{{ ui.focusedBrand() }}</span>
        <nav class="present-tabs" aria-label="Pages">
          <a routerLink="/overview" routerLinkActive="active">Overview</a>
          <a routerLink="/sales-performance" routerLinkActive="active">Sales</a>
          <a routerLink="/inventory" routerLinkActive="active">Stock</a>
          <a routerLink="/cities" routerLinkActive="active">Cities</a>
          <a routerLink="/campaign-analysis" routerLinkActive="active">Advertising</a>
          <a routerLink="/monthly-comparison" routerLinkActive="active">Trends</a>
          <a routerLink="/strategy" routerLinkActive="active">Strategy</a>
        </nav>
        <button type="button" class="present-exit" (click)="ui.stopPresenting()" title="Exit presentation (Esc)">Exit</button>
      </header>
    }

    <main skMotion class="main-content" [class.sidebar-collapsed]="ui.collapsed()" [class.presenting]="ui.presenting()" [class.mv-main]="ui.modern()">
      @if (ui.sleek()) {
        <!-- Sleek look (Dec 2026): a teal line sweeps across on every page change, and a slim top bar beside the sidebar. -->
        @for (k of [navTick()]; track k) { <span class="sk-sweep" aria-hidden="true"></span> }
        @if (!ui.presenting()) {
          <header class="sk-top">
            <span class="sk-crumb">Blinkit <i aria-hidden="true">|</i> {{ ui.pageNote() || ui.focusedBrand() || 'All brands' }}</span>
            <button type="button" class="sk-top-link" [disabled]="!ui.focusedBrand()" [title]="ui.focusedBrand() ? 'Show ' + ui.focusedBrand() + ' full screen for a meeting' : 'Pick a brand first'" (click)="ui.startPresenting()"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4l18 0"/><path d="M4 4v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2 -2v-10"/><path d="M12 16l0 4"/><path d="M9 20l6 0"/><path d="M8 12l3 -3l2 2l3 -3"/></svg>Present</button>
            <a class="sk-top-link" routerLink="/reports"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21h-10a2 2 0 0 1 -2 -2v-14a2 2 0 0 1 2 -2h7l5 5v11a2 2 0 0 1 -2 2z"/><path d="M9 13l6 0"/><path d="M9 17l6 0"/></svg>Create report</a>
            <div class="sk-user">
              <button type="button" class="sk-user-btn" aria-haspopup="menu" [attr.aria-expanded]="menuOpen()" (click)="menuOpen.set(!menuOpen())">
                <span class="sk-user-av" aria-hidden="true">{{ initials() }}</span>
                <span class="sk-user-name">{{ firstName() }}</span>
                <svg class="sk-user-caret" width="10" height="6" viewBox="0 0 10 6" aria-hidden="true"><path d="M0 0H10L5 6Z" fill="currentColor"/></svg>
              </button>
              @if (menuOpen()) {
                <div class="sk-user-menu" role="menu" (click)="menuOpen.set(false)">
                  <span class="sk-user-role">{{ auth.user()?.email }}<br>{{ auth.user()?.roleLabel || auth.user()?.role }}</span>
                  <a role="menuitem" routerLink="/profile">Profile and look</a>
                  <button type="button" role="menuitem" (click)="auth.logout()">Log out</button>
                </div>
              }
            </div>
          </header>
        }
      }
      @if (noBrandAssigned()) {
        <section class="overview-empty no-brand">
          <h2>No brand assigned</h2>
          <p class="muted">Your account has no brands yet. Ask an admin to tick a brand for you on the Users page.</p>
          <a routerLink="/profile" class="secondary-btn">Profile</a>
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
  readonly brands = signal<string[]>([]);
  readonly leaderActive = signal(false);
  /** Modern and Sleek top bar: user menu open, and a counter that replays the loading bar on every page change. */
  readonly menuOpen = signal(false);
  readonly navTick = signal(0);
  /** First name of the signed-in person (first word of their name, else the part of the email before the @). */
  readonly firstName = computed(() => {
    const u = this.auth.user();
    return (u?.name || '').trim().split(/\s+/)[0] || (u?.email || '').split('@')[0] || 'You';
  });
  readonly initials = computed(() => {
    const u = this.auth.user();
    const words = (u?.name || '').trim().split(/\s+/).filter(Boolean);
    const text = words.length > 1 ? words[0][0] + words[words.length - 1][0] : (words[0] || u?.email || '?').slice(0, 2);
    return text.toUpperCase();
  });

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

  /** The previewed role's name; a role that is not created yet has none. */
  previewRole() {
    const user = this.auth.user();
    return user?.role === 'preview_role' ? 'new role' : user?.roleLabel || '';
  }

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
      // Modern: a new brand replays the loading bar too.
      this.ui.focusedBrand();
      untracked(() => this.navTick.update((n) => n + 1));
    });
    effect(() => {
      // Re-read the brand list after an upload / clear, without a page reload.
      if (this.ui.lookupsVersion() > 0) void this.loadBrands();
    });
  }

  async ngOnInit() {
    await this.auth.loadSession();
    await this.loadBrands();
    this.enforceBrand();
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.navTick.update((n) => n + 1);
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

  /** Modern and Sleek user menu: a click anywhere outside it closes it. */
  @HostListener('document:click', ['$event'])
  closeMenu(event: Event) {
    if (this.menuOpen() && !(event.target as HTMLElement | null)?.closest('.mv-user, .sk-user')) this.menuOpen.set(false);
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

  /** Esc leaves presentation mode (not while typing in a field, where Esc clears or closes things). Sleek: it first closes the user menu. */
  @HostListener('document:keydown.escape', ['$event'])
  leavePresenting(event: Event) {
    if (this.ui.sleek() && this.menuOpen()) { this.menuOpen.set(false); return; }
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
        t: '/cities',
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
