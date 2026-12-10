// client/src/app/pages/users-page.component.ts
import { Component, HostListener, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { UiStateService } from '../core/ui-state.service';
import { AdminUser, BrandPages, PAGE_KEYS, PageKey, PermKey as RolePermKey, RoleOption } from '../core/models';

type PermKey = 'allBrands' | 'profit' | 'upload' | 'deleteData' | 'download' | 'manageUsers';
type RolePermsMap = Record<string, Record<PermKey, boolean>>;
type Tab = 'people' | 'roles' | 'brands';

interface PermMetaItem {
  key: PermKey;
  label: string;
  description: string;
}

interface PermApiResponse {
  roles: RolePermsMap;
  roleLabels?: Record<string, string>;
  roleOptions?: RoleOption[];
  builtInRoles?: string[];
  permMeta?: PermMetaItem[];
}

interface Draft {
  id: string | null; // null = new person
  email: string;
  name: string;
  role: string;
  brands: string[];
  active: boolean;
  password: string;
  pages: BrandPages;
}

interface Toast {
  text: string;
  error?: boolean;
  undo?: () => Promise<void>;
}

const DEFAULT_PERM_META: PermMetaItem[] = [
  { key: 'allBrands',   label: 'All brands',       description: 'Sees every brand. Off: only the brands ticked for the person.' },
  { key: 'profit',      label: 'View profit',      description: 'Profit figures, margins and cost tabs.' },
  { key: 'upload',      label: 'Upload reports',   description: 'Stock, sales, campaign and cost files. Needs All brands.' },
  { key: 'deleteData',  label: 'Delete data',      description: 'Remove stored stock, sales, monthly or campaign data.' },
  { key: 'download',    label: 'Download exports', description: 'Excel workbooks and report PDFs.' },
  { key: 'manageUsers', label: 'Manage users',     description: 'This page: people, roles and brands.' },
];

/** Built-in role colours (avatars, dots); custom roles take the next colour of CUSTOM_COLORS. */
const ROLE_COLORS: Record<string, string> = {
  admin: '#A8DDFF',
  moderator: '#C9B6F2',
  ecom_manager: '#F2C46D',
  ecom_executive: '#7FD9A6',
};
/** Columns of the per-brand tab grid (side panel). */
const TABS: { key: PageKey; label: string; short: string }[] = [
  { key: 'overview', label: 'Overview', short: 'Overview' },
  { key: 'sales', label: 'Sales', short: 'Sales' },
  { key: 'stock', label: 'Stock', short: 'Stock' },
  { key: 'ads', label: 'Advertising', short: 'Ads' },
  { key: 'trends', label: 'Trends', short: 'Trends' },
  { key: 'profit', label: 'Profit', short: 'Profit' },
  { key: 'reports', label: 'Reports', short: 'Reports' },
  { key: 'strategy', label: 'Strategy', short: 'Strategy' },
];
/** "Client view" (the person's rule, 7 Dec 2026): every tab EXCEPT Reports and Strategy. */
const CLIENT_PAGES: PageKey[] = PAGE_KEYS.filter((k) => k !== 'reports' && k !== 'strategy');
type PageKind = 'full' | 'client' | 'custom';

const CUSTOM_COLORS = ['#F2A0B4', '#B8C4CC', '#F5B38A', '#9ED8D2', '#D7C27A'];

/**
 * Admin-only Users & access page (route /users), redesigned Dec 2026.
 * Tabs: People (table + side panel to add/edit), Roles & permissions (switch grid), Brands (tiles).
 * Toggle rule (from the person): a switch applies the moment it is flipped and is never paired with Save;
 * a "Saved · Undo" note confirms it. Typed fields (name, password) still use Save.
 * Styles: "Users page (Dec 2026)" block at the end of public/style.css (too big for the component budget).
 * The server enforces manageUsers on every call.
 */
@Component({
  selector: 'app-users-page',
  imports: [FormsModule],
  template: `
    <header class="topbar">
      <div class="topbar-left">
        <div>
          <h1>@if (modern()) { <span class="md-qwrap"><span class="md-q">Users &amp; access</span></span> } @else { Users &amp; access }</h1>
          @if (!modern()) { <span class="muted">Who can sign in, what each role may do, and which brands each person sees.</span> }
        </div>
      </div>
      <button type="button" class="up-btn up-pri" (click)="openNew()">
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>Add user
      </button>
    </header>

    @if (modern()) {
      <section class="cards mdx-kpis"><div class="card" [title]="stats().active + ' active · ' + stats().off + ' deactivated'"><div class="card-label">People</div><div class="card-value">{{ stats().people }}</div></div><div class="card" [title]="stats().builtIn + ' built-in · ' + stats().custom + ' custom'"><div class="card-label">Roles</div><div class="card-value">{{ stats().roles }}</div></div><div class="card" [title]="stats().unassigned + ' with nobody assigned'"><div class="card-label">Brands</div><div class="card-value">{{ stats().brands }}</div></div><div class="card"><div class="card-label">Can manage users</div><div class="card-value">{{ stats().admins }}</div></div></section>
    }
    <section class="up">
      <div class="up-stats" [hidden]="modern()">
        <div class="up-card up-stat">
          <span class="up-tile" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.6 3.4-5.5 6.5-5.5s5.7 1.9 6.5 5.5"/><circle cx="17.5" cy="9" r="2.5"/><path d="M17 14.6c2.3.2 4 1.8 4.6 4.4"/></svg></span>
          <div class="up-min"><div class="up-n">{{ stats().people }}</div><div class="up-l fit-line"><b>{{ stats().active }} active</b> · {{ stats().off }} deactivated</div></div>
        </div>
        <div class="up-card up-stat">
          <span class="up-tile" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg></span>
          <div class="up-min"><div class="up-n">{{ stats().roles }}</div><div class="up-l fit-line">{{ stats().builtIn }} built-in · {{ stats().custom }} custom</div></div>
        </div>
        <div class="up-card up-stat">
          <span class="up-tile" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.6 13.4l-7.2 7.2a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><circle cx="7.5" cy="7.5" r="1.5"/></svg></span>
          <div class="up-min"><div class="up-n">{{ stats().brands }}</div><div class="up-l fit-line">brands · {{ stats().unassigned }} with nobody assigned</div></div>
        </div>
        <div class="up-card up-stat">
          <span class="up-tile" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></svg></span>
          <div class="up-min"><div class="up-n">{{ stats().admins }}</div><div class="up-l fit-line">can manage users</div></div>
        </div>
      </div>

      <div class="up-seg" role="tablist" aria-label="Section">
        <button type="button" role="tab" [class.on]="tab() === 'people'" [attr.aria-selected]="tab() === 'people'" (click)="tab.set('people')">People<span class="up-ct">{{ users().length }}</span></button>
        <button type="button" role="tab" [class.on]="tab() === 'roles'" [attr.aria-selected]="tab() === 'roles'" (click)="tab.set('roles')">Roles &amp; permissions<span class="up-ct">{{ roleKeys().length }}</span></button>
        <button type="button" role="tab" [class.on]="tab() === 'brands'" [attr.aria-selected]="tab() === 'brands'" (click)="tab.set('brands')">Brands<span class="up-ct">{{ brands().length }}</span></button>
      </div>

      @if (loadError()) { <p class="up-err" role="alert">{{ loadError() }}</p> }

      @switch (tab()) {
        @case ('people') {
          <section class="up-card up-panel" aria-label="People">
            <div class="up-bar">
              <label class="up-search">
                <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/></svg>
                <input type="search" placeholder="Search name or email" aria-label="Search people" [ngModel]="query()" (ngModelChange)="query.set($event)" />
              </label>
              <div class="up-chips" role="group" aria-label="Role">
                <button type="button" class="up-chip" [class.on]="roleFilter() === 'all'" [attr.aria-pressed]="roleFilter() === 'all'" (click)="roleFilter.set('all')">All roles</button>
                @for (r of roleKeys(); track r) {
                  <button type="button" class="up-chip" [class.on]="roleFilter() === r" [attr.aria-pressed]="roleFilter() === r" (click)="roleFilter.set(r)">{{ roleLabel(r) }}</button>
                }
              </div>
              <span class="up-grow"></span>
              <div class="up-chips" role="group" aria-label="Status">
                <button type="button" class="up-chip" [class.on]="statusFilter() === 'all'" [attr.aria-pressed]="statusFilter() === 'all'" (click)="statusFilter.set('all')">Everyone</button>
                <button type="button" class="up-chip" [class.on]="statusFilter() === 'active'" [attr.aria-pressed]="statusFilter() === 'active'" (click)="statusFilter.set('active')">Active</button>
                <button type="button" class="up-chip" [class.on]="statusFilter() === 'off'" [attr.aria-pressed]="statusFilter() === 'off'" (click)="statusFilter.set('off')">Deactivated</button>
              </div>
            </div>
            <div class="up-tablewrap">
              <table class="up-table">
                <colgroup><col style="width: 34%"><col style="width: 17%"><col style="width: 31%"><col style="width: 12%"><col style="width: 6%"></colgroup>
                <thead><tr><th>Person</th><th>Role</th><th>Brands</th><th>Status</th><th><span class="up-sr">Edit</span></th></tr></thead>
                <tbody>
                  @for (u of visibleUsers(); track u.id) {
                    <tr [class.off]="!u.active" [class.sel]="draft()?.id === u.id" (click)="openEdit(u)">
                      <td>
                        <div class="up-who">
                          <span class="up-av" [style.background]="roleColor(u.role)" aria-hidden="true">{{ initials(u.name || u.email) }}</span>
                          <div class="up-min"><div class="up-nm fit-line">{{ u.name || u.email }}</div><div class="up-em fit-line">{{ u.email }}</div></div>
                        </div>
                      </td>
                      <td><span class="up-role"><i [style.background]="roleColor(u.role)"></i><span class="fit">{{ roleLabel(u.role) }}</span></span></td>
                      <td>
                        <div class="up-bchips" [title]="brandSummary(u)">
                          @if (seesAll(u.role)) { <span class="up-bchip all">All brands</span>@if (limitedCount(u); as n) { <span class="up-bchip lim">{{ n }} limited</span> } }
                          @else if (!u.brands.length) { <span class="up-bchip more">None yet</span> }
                          @else {
                            @for (b of u.brands.slice(0, 2); track b) { <span class="up-bchip fit" [class.lim]="chipNote(u, b)">{{ b }}{{ chipNote(u, b) }}</span> }
                            @if (u.brands.length > 2) { <span class="up-bchip more">+{{ u.brands.length - 2 }}</span> }
                          }
                        </div>
                      </td>
                      <td><span class="up-st" [class.on]="u.active"><i></i>{{ u.active ? 'Active' : 'Deactivated' }}</span></td>
                      <td class="up-right">
                        <button type="button" class="up-edit" [attr.aria-label]="'Edit ' + (u.name || u.email)" (click)="$event.stopPropagation(); openEdit(u)">
                          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/></svg>
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
            @if (!visibleUsers().length) {
              <div class="up-empty">{{ users().length ? 'Nobody matches. Clear the search or pick another filter.' : 'Loading people…' }}</div>
            }
          </section>
        }

        @case ('roles') {
          <section class="up-card up-mx" aria-label="Roles and permissions">
            <div class="up-mxh">
              <div>
                <h3>What each role can do</h3>
                <p>Each switch takes effect straight away. Upload needs All brands first. Admin always keeps Manage users. A custom role can be deleted once nobody has it.</p>
              </div>
              <div class="up-newrole">
                <input class="up-in" type="text" placeholder="New role name" aria-label="New role name" [(ngModel)]="newRoleLabel" (keyup.enter)="addRole()" />
                <button type="button" class="up-btn" (click)="addRole()" [disabled]="busy() || !newRoleLabel.trim()">Create role</button>
              </div>
            </div>
            @if (roleKeys().length) {
              <div class="up-tablewrap">
                <table class="up-table up-mt">
                  <thead>
                    <tr>
                      <th class="up-pcol">Permission</th>
                      @for (r of roleKeys(); track r) {
                        <th class="up-rc">
                          <span class="up-rh"><i [style.background]="roleColor(r)"></i><span class="fit">{{ roleLabel(r) }}</span>
                            @if (!isBuiltInRole(r)) {
                              <button type="button" class="up-del" [attr.aria-label]="'Delete role ' + roleLabel(r)" [title]="peopleIn(r) ? 'Move its people to another role first' : 'Delete this role'" [disabled]="busy()" (click)="deleteRole(r)">×</button>
                            }
                          </span>
                          <div class="up-cnt">{{ peopleIn(r) }} {{ peopleIn(r) === 1 ? 'person' : 'people' }}</div>
                        </th>
                      }
                    </tr>
                  </thead>
                  <tbody>
                    @for (perm of permMeta(); track perm.key) {
                      <tr>
                        <td><div class="up-pn">{{ perm.label }}</div><div class="up-pd">{{ perm.description }}</div></td>
                        @for (r of roleKeys(); track r) {
                          <td class="up-cc">
                            <button type="button" role="switch" class="up-sw" [class.on]="permValue(r, perm.key)" [class.lock]="isPermLocked(r, perm.key)"
                              [attr.aria-checked]="permValue(r, perm.key)" [attr.aria-label]="perm.label + ' for ' + roleLabel(r)"
                              [title]="permLockReason(r, perm.key)" [attr.aria-disabled]="isPermLocked(r, perm.key)" (click)="togglePerm(r, perm.key)">
                              <span class="up-kn" aria-hidden="true">
                                <svg class="ck" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
                                <svg class="lk" width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/></svg>
                              </span>
                            </button>
                          </td>
                        }
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <div class="up-foot"><span class="up-note">Every switch saves the moment you flip it.</span><button type="button" class="up-link" [disabled]="busy()" (click)="resetPerms()">Restore defaults</button></div>
            } @else {
              <div class="up-empty">Loading role permissions…</div>
            }
          </section>
        }

        @case ('brands') {
          <section class="up-bgrid" aria-label="Brands">
            @for (b of brandTiles(); track b.name) {
              <div class="up-card up-btile">
                <div class="up-bt1">
                  <span class="up-mono" aria-hidden="true">{{ initials(b.name) }}</span>
                  <div class="up-min"><div class="up-nm fit-line">{{ b.name }}</div><div class="up-sub">{{ b.sub }}</div></div>
                  <button type="button" class="up-del" [attr.aria-label]="'Remove brand ' + b.name" [disabled]="busy() || b.direct > 0"
                    [title]="b.direct > 0 ? 'Untick it for those people first. A brand with uploaded data cannot be removed either.' : 'Remove this brand'" (click)="removeBrand(b.name)">×</button>
                </div>
                <div class="up-stack">
                  @for (p of b.people.slice(0, 5); track p.id) { <span class="up-av" [style.background]="roleColor(p.role)" [title]="p.name || p.email">{{ initials(p.name || p.email) }}</span> }
                  <small>{{ b.people.length > 5 ? '+' + (b.people.length - 5) + ' more' : b.people.length + ' can see it' }}</small>
                </div>
              </div>
            }
            <div class="up-addb">
              <b>Add a brand</b>
              <span class="up-note">Register it before any report is uploaded, then give people access.</span>
              <div class="up-row">
                <input class="up-in" type="text" placeholder="Brand name" aria-label="Brand name" [(ngModel)]="newBrand" (keyup.enter)="addBrand()" />
                <button type="button" class="up-btn" (click)="addBrand()" [disabled]="busy() || !newBrand.trim()">Add</button>
              </div>
            </div>
          </section>
        }
      }
    </section>

    @if (draft(); as d) {
      <div class="up-scrim" (click)="closeDrawer()"></div>
      <aside class="up-drawer" role="dialog" aria-modal="true" [attr.aria-label]="d.id ? 'Edit ' + (d.name || d.email) : 'Add a person'">
        <div class="up-dh">
          <span class="up-av" [style.background]="roleColor(d.role)" aria-hidden="true">{{ initials(d.name || d.email || '?') }}</span>
          <div class="up-min">
            <h2 class="fit-line">{{ d.id ? (d.name || d.email) : 'Add a person' }}</h2>
            <p class="fit-line">{{ d.id ? d.email : 'They sign in with this email and password' }}</p>
          </div>
          <button type="button" class="up-x" aria-label="Close" (click)="closeDrawer()"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        </div>
        <div class="up-db">
          <label class="up-fld"><span>Name</span><input class="up-in" type="text" [ngModel]="d.name" (ngModelChange)="patchDraft({ name: $event })" /></label>
          <label class="up-fld"><span>Email</span><input class="up-in" type="email" [ngModel]="d.email" (ngModelChange)="patchDraft({ email: $event })" [readOnly]="!!d.id" /></label>
          <div class="up-fld">
            <span>Role</span>
            <div class="up-roles" role="group" aria-label="Role">
              @for (r of roleKeys(); track r) {
                <button type="button" class="up-ropt" [class.on]="d.role === r" [attr.aria-pressed]="d.role === r" (click)="patchDraft({ role: r })"><i [style.background]="roleColor(r)"></i><span class="fit">{{ roleLabel(r) }}</span></button>
              }
            </div>
            <div class="up-hint">{{ roleHint(d.role) }}</div>
          </div>
          <div class="up-fld">
            <span>Brands and what they see</span>
            @if (!brands().length) {
              <div class="up-hint">No brands yet. Add one on the Brands tab.</div>
            } @else {
              <div class="up-pre">
                <span class="up-hint">Set every ticked brand to</span>
                <div class="up-segs" role="group" aria-label="Quick set">
                  <button type="button" [class.on]="presetNow() === 'full'" [attr.aria-pressed]="presetNow() === 'full'" title="Every tab their role allows" (click)="applyPreset('full')">Full dashboard</button>
                  <button type="button" [class.on]="presetNow() === 'client'" [attr.aria-pressed]="presetNow() === 'client'" title="Every tab except Reports and Strategy" (click)="applyPreset('client')">Client view</button>
                  <button type="button" [class.on]="presetNow() === 'custom'" [attr.aria-pressed]="presetNow() === 'custom'" title="Mixed: pick tabs in the grid below" (click)="0">Custom</button>
                </div>
              </div>
              <div class="up-ag" role="table" aria-label="Brands and tabs this person can see">
                <div class="up-ag-r up-ag-h" role="row">
                  <span class="up-ag-n" role="columnheader">Brand</span>
                  @for (t of tabs; track t.key) { <span class="up-ag-c" role="columnheader" [title]="t.label">{{ t.short }}</span> }
                </div>
                @for (b of brands(); track b) {
                  <div class="up-ag-r" [class.off]="!brandOn(b)" role="row">
                    <button type="button" class="up-ag-n up-ag-b" role="checkbox" [attr.aria-checked]="brandOn(b)" [disabled]="seesAll(d.role)"
                      [title]="seesAll(d.role) ? 'This role sees every brand' : (brandOn(b) ? 'Untick to remove this brand' : 'Tick to give access to this brand')" (click)="toggleBrand(b)">
                      <span class="up-box" [class.on]="brandOn(b)">@if (brandOn(b)) { <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg> }</span>
                      <span class="fit">{{ b }}</span>
                      @if (brandOn(b)) { <span class="up-tag" [class.cl]="kindOf(b) === 'client'">{{ kindLabel(kindOf(b)) }}</span> }
                    </button>
                    @for (t of tabs; track t.key) {
                      <span class="up-ag-c" role="cell">
                        <button type="button" class="up-cbx" role="checkbox" [class.on]="tabShownOn(b, t.key)" [class.dis]="tabLocked(b, t.key)"
                          [attr.aria-checked]="tabShownOn(b, t.key)" [attr.aria-disabled]="tabLocked(b, t.key)" [attr.aria-label]="t.label + ' for ' + b"
                          [title]="!brandOn(b) ? 'Tick the brand first' : (t.key === 'profit' && !rolePerm(d.role, 'profit') ? 'This role cannot view profit' : t.label)"
                          (click)="toggleTab(b, t.key)"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button>
                      </span>
                    }
                  </div>
                }
              </div>
              <div class="up-hint">Tick a brand, then pick its tabs. Client view hides Reports and Strategy. Hidden tabs leave the sidebar and their data is blocked on the server too.</div>
            }
          </div>
          @if (d.id) {
            <div class="up-tog">
              <div><b>Can sign in</b><small>{{ d.active ? 'Turning this off signs them out everywhere. Saves at once.' : 'Deactivated: they cannot sign in. Saves at once.' }}</small></div>
              <button type="button" role="switch" class="up-sw" [class.on]="d.active" [attr.aria-checked]="d.active" aria-label="Can sign in" [disabled]="busy()" (click)="toggleActive()">
                <span class="up-kn" aria-hidden="true"><svg class="ck" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></span>
              </button>
            </div>
          } @else {
            <div class="up-fld">
              <span>Access</span>
              <div class="up-segs" role="group" aria-label="Access">
                <button type="button" [class.on]="d.active" [attr.aria-pressed]="d.active" (click)="patchDraft({ active: true })">Can sign in</button>
                <button type="button" [class.on]="!d.active" [attr.aria-pressed]="!d.active" (click)="patchDraft({ active: false })">Not yet</button>
              </div>
            </div>
          }
          <label class="up-fld">
            <span>{{ d.id ? 'New password' : 'Password' }}</span>
            <span class="up-pw">
              <input class="up-in" [type]="showPw() ? 'text' : 'password'" [ngModel]="d.password" (ngModelChange)="patchDraft({ password: $event })" [placeholder]="d.id ? 'Leave blank to keep the current one' : 'At least 8 characters'" autocomplete="new-password" />
              <button type="button" (click)="showPw.set(!showPw())">{{ showPw() ? 'Hide' : 'Show' }}</button>
            </span>
          </label>
          @if (drawerError()) { <p class="up-err" role="alert">{{ drawerError() }}</p> }
        </div>
        <div class="up-df">
          <button type="button" class="up-btn up-ghost" (click)="closeDrawer()">Cancel</button>
          <button type="button" class="up-btn up-pri" [disabled]="busy()" (click)="saveDrawer()">{{ d.id ? 'Save' : 'Create user' }}</button>
        </div>
      </aside>
    }

    @if (toast(); as t) {
      <div class="up-toast" [class.bad]="t.error" role="status">
        <span class="up-ok" aria-hidden="true">
          @if (t.error) { <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" aria-hidden="true"><path d="M12 7v6M12 17h.01"/></svg> }
          @else { <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg> }
        </span>
        <span class="up-tx fit">{{ t.text }}</span>
        @if (t.undo) { <button type="button" class="up-btn up-ghost up-sm" [disabled]="busy()" (click)="runUndo()">Undo</button> }
        <button type="button" class="up-x up-sm" aria-label="Dismiss" (click)="toast.set(null)"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
    }
  `,
})
export class UsersPageComponent implements OnInit, OnDestroy {
  private readonly api = inject(ApiService);
  private readonly ui = inject(UiStateService);
  readonly modern = computed(() => this.ui.look() === 'modern');
  private toastTimer: ReturnType<typeof setTimeout> | undefined;

  readonly users = signal<AdminUser[]>([]);
  readonly roles = signal<RoleOption[]>([]);
  readonly brands = signal<string[]>([]);
  readonly roleLabels = signal<Record<string, string>>({});
  readonly builtInRoles = signal<string[]>(['admin', 'moderator', 'ecom_manager', 'ecom_executive']);
  readonly permMeta = signal<PermMetaItem[]>(DEFAULT_PERM_META);
  readonly perms = signal<RolePermsMap>({});
  readonly busy = signal(false);
  readonly loadError = signal('');

  readonly tab = signal<Tab>('people');
  readonly query = signal('');
  readonly roleFilter = signal('all');
  readonly statusFilter = signal<'all' | 'active' | 'off'>('all');

  readonly draft = signal<Draft | null>(null);
  readonly drawerError = signal('');
  readonly showPw = signal(false);
  readonly toast = signal<Toast | null>(null);

  newRoleLabel = '';
  newBrand = '';
  readonly tabs = TABS;

  readonly roleKeys = computed(() => {
    const fromRoles = this.roles().map((r) => r.value);
    return fromRoles.length ? fromRoles : Object.keys(this.perms());
  });

  readonly visibleUsers = computed(() => {
    const q = this.query().trim().toLowerCase();
    const role = this.roleFilter();
    const status = this.statusFilter();
    return this.users().filter((u) =>
      (role === 'all' || u.role === role)
      && (status === 'all' || (status === 'active') === u.active)
      && (!q || `${u.name} ${u.email}`.toLowerCase().includes(q)));
  });

  readonly stats = computed(() => {
    const users = this.users();
    const active = users.filter((u) => u.active).length;
    const seen = new Set<string>();
    for (const u of users) for (const b of this.seesAll(u.role) ? this.brands() : u.brands) seen.add(b);
    const keys = this.roleKeys();
    const builtIn = keys.filter((k) => this.isBuiltInRole(k)).length;
    return {
      people: users.length,
      active,
      off: users.length - active,
      roles: keys.length,
      builtIn,
      custom: keys.length - builtIn,
      brands: this.brands().length,
      unassigned: this.brands().filter((b) => !seen.has(b)).length,
      admins: users.filter((u) => u.active && this.perms()[u.role]?.manageUsers).length,
    };
  });

  readonly brandTiles = computed(() => this.brands().map((name) => {
    const people = this.users().filter((u) => this.seesAll(u.role) || u.brands.includes(name));
    const direct = this.users().filter((u) => !this.seesAll(u.role) && u.brands.includes(name)).length;
    return {
      name,
      people,
      direct,
      sub: direct ? `${direct} ${direct === 1 ? 'person picked it' : 'people picked it'}` : 'Only all-brand roles see it',
    };
  }));

  async ngOnInit() {
    await this.load();
  }

  ngOnDestroy() {
    clearTimeout(this.toastTimer);
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    if (this.draft()) this.closeDrawer();
  }

  async load() {
    try {
      const [data, permRes] = await Promise.all([
        this.api.users(),
        this.fetchJson<PermApiResponse>('/api/users/permissions'),
      ]);
      this.users.set(data.users);
      this.roles.set(permRes.roleOptions?.length ? permRes.roleOptions : data.roles);
      this.brands.set(data.brands);
      if (permRes.builtInRoles?.length) this.builtInRoles.set(permRes.builtInRoles);
      if (permRes.permMeta?.length) this.permMeta.set(permRes.permMeta);
      this.applyPermRes(permRes);
      this.loadError.set('');
    } catch (err) {
      this.loadError.set((err as Error).message);
    }
  }

  private applyPermRes(res: PermApiResponse) {
    if (res.roleLabels) this.roleLabels.set(res.roleLabels);
    if (res.roleOptions) this.roles.set(res.roleOptions);
    if (res.builtInRoles) this.builtInRoles.set(res.builtInRoles);
    if (res.roles) this.perms.set(this.clonePerms(res.roles));
  }

  private clonePerms(roles: RolePermsMap): RolePermsMap {
    const out: RolePermsMap = {};
    for (const [role, perms] of Object.entries(roles || {})) out[role] = { ...perms };
    return out;
  }

  // ---------- labels and helpers ----------

  roleLabel(value: string) {
    return this.roleLabels()[value] || this.roles().find((r) => r.value === value)?.label || value;
  }

  roleColor(role: string) {
    if (ROLE_COLORS[role]) return ROLE_COLORS[role];
    const custom = this.roleKeys().filter((k) => !ROLE_COLORS[k]);
    const at = Math.max(0, custom.indexOf(role));
    return CUSTOM_COLORS[at % CUSTOM_COLORS.length];
  }

  initials(text: string) {
    return text.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  }

  isBuiltInRole(roleKey: string) {
    return this.builtInRoles().includes(roleKey);
  }

  /** Whether a role sees every brand (saved permissions). */
  seesAll(role: string) {
    return Boolean(this.perms()[role]?.allBrands);
  }

  brandSummary(u: AdminUser) {
    const brands = this.seesAll(u.role) ? this.brands() : u.brands;
    if (!brands.length) return 'No brands yet';
    const text = brands.map((b) => b + this.chipNote(u, b)).join(', ');
    return this.seesAll(u.role) ? `Every brand: ${text}` : text;
  }

  /** How many brands hide some tabs for an all-brands person. */
  limitedCount(u: AdminUser) {
    return Object.keys(u.pages || {}).length;
  }

  peopleIn(role: string) {
    return this.users().filter((u) => u.role === role).length;
  }

  roleHint(role: string) {
    const p = this.perms()[role];
    const can = this.permMeta().filter((m) => m.key !== 'allBrands' && p?.[m.key]).map((m) => m.label.toLowerCase());
    return `${this.roleLabel(role)} ${can.length ? 'can: ' + can.join(', ') + '.' : 'can only view the brands ticked below.'}`;
  }

  // ---------- permissions: every switch saves at once ----------

  permValue(roleKey: string, key: PermKey) {
    return Boolean(this.perms()[roleKey]?.[key]);
  }

  isPermLocked(roleKey: string, key: PermKey) {
    if (roleKey === 'admin' && key === 'manageUsers') return true;
    if (key === 'upload' && !this.permValue(roleKey, 'allBrands')) return true;
    return false;
  }

  permLockReason(roleKey: string, key: PermKey) {
    if (roleKey === 'admin' && key === 'manageUsers') return 'Admin always keeps Manage users.';
    if (key === 'upload' && !this.permValue(roleKey, 'allBrands')) return 'Turn on All brands first.';
    return '';
  }

  async togglePerm(roleKey: string, key: PermKey) {
    if (this.busy() || this.isPermLocked(roleKey, key)) return;
    const before = this.clonePerms(this.perms());
    const next = this.clonePerms(before);
    if (!next[roleKey]) return;
    const on = !next[roleKey][key];
    next[roleKey][key] = on;
    if (key === 'allBrands' && !on) next[roleKey].upload = false;
    this.perms.set(next); // the switch moves at once
    const label = this.permMeta().find((m) => m.key === key)?.label || key;
    const ok = await this.savePerms(next, before);
    if (ok) this.say(`${label} turned ${on ? 'on' : 'off'} for ${this.roleLabel(roleKey)}. Saved.`, () => this.savePerms(before, next).then(() => undefined));
  }

  /** PUT the whole map; on failure put the switches back and say why. */
  private async savePerms(roles: RolePermsMap, fallback: RolePermsMap): Promise<boolean> {
    this.busy.set(true);
    try {
      const res = await this.fetchJson<PermApiResponse>('/api/users/permissions', { method: 'PUT', body: JSON.stringify({ roles }) });
      this.applyPermRes(res);
      return true;
    } catch (err) {
      this.perms.set(fallback);
      this.sayError(`Not saved: ${(err as Error).message}`);
      return false;
    } finally {
      this.busy.set(false);
    }
  }

  async resetPerms() {
    const before = this.clonePerms(this.perms());
    await this.run(async () => {
      const res = await this.fetchJson<PermApiResponse>('/api/users/permissions/reset', { method: 'POST' });
      this.applyPermRes(res);
      this.say('Built-in roles are back to their default permissions. Saved.', () => this.savePerms(before, this.perms()).then(() => undefined));
    });
  }

  async addRole() {
    const label = this.newRoleLabel.trim();
    if (!label) return;
    await this.run(async () => {
      const res = await this.fetchJson<PermApiResponse & { key: string; label: string }>('/api/users/roles', { method: 'POST', body: JSON.stringify({ label }) });
      this.applyPermRes(res);
      this.newRoleLabel = '';
      this.say(`Role "${res.label}" created. Switch on what it may do.`);
    });
  }

  async deleteRole(roleKey: string) {
    const label = this.roleLabel(roleKey);
    await this.run(async () => {
      const res = await this.fetchJson<PermApiResponse>(`/api/users/roles/${encodeURIComponent(roleKey)}`, { method: 'DELETE' });
      this.applyPermRes(res);
      if (this.roleFilter() === roleKey) this.roleFilter.set('all');
      this.say(`Role "${label}" deleted.`);
    });
  }

  // ---------- brands ----------

  async addBrand() {
    const name = this.newBrand.trim();
    if (!name) return;
    await this.run(async () => {
      const result = await this.api.addBrand(name);
      this.brands.set(result.brands);
      this.newBrand = '';
      this.say(`Brand "${name}" added. Tick it for people on the People tab.`);
    });
  }

  async removeBrand(name: string) {
    await this.run(async () => {
      const result = await this.api.removeBrand(name);
      this.brands.set(result.brands);
      this.say(`Brand "${name}" removed.`);
    });
  }

  // ---------- people: side panel ----------

  openNew() {
    this.drawerError.set('');
    this.showPw.set(false);
    this.draft.set({ id: null, email: '', name: '', role: 'ecom_executive', brands: [], active: true, password: '', pages: {} });
  }

  openEdit(u: AdminUser) {
    this.drawerError.set('');
    this.showPw.set(false);
    this.draft.set({ id: u.id, email: u.email, name: u.name, role: u.role, brands: [...u.brands], active: u.active, password: '', pages: this.clonePages(u.pages) });
  }

  closeDrawer() {
    this.draft.set(null);
    this.drawerError.set('');
  }

  patchDraft(change: Partial<Draft>) {
    const d = this.draft();
    if (d) this.draft.set({ ...d, ...change });
  }

  toggleBrand(brand: string) {
    const d = this.draft();
    if (!d) return;
    this.patchDraft({ brands: d.brands.includes(brand) ? d.brands.filter((b) => b !== brand) : [...d.brands, brand] });
  }

  toggleAllBrands() {
    const d = this.draft();
    if (!d) return;
    this.patchDraft({ brands: d.brands.length === this.brands().length ? [] : [...this.brands()] });
  }

  // ---------- per-brand tabs (side panel grid) ----------

  private clonePages(pages?: BrandPages): BrandPages {
    const out: BrandPages = {};
    for (const [b, list] of Object.entries(pages || {})) out[b] = [...list];
    return out;
  }

  rolePerm(role: string, key: RolePermKey) {
    return Boolean(this.perms()[role]?.[key]);
  }

  /** Is the brand ticked in the draft (or seen anyway because the role has All brands)? */
  brandOn(brand: string) {
    const d = this.draft();
    return Boolean(d && (this.seesAll(d.role) || d.brands.includes(brand)));
  }

  /** The draft's tab list for a brand; no entry = every tab. */
  private draftTabs(brand: string): PageKey[] {
    return this.draft()?.pages[brand] ?? [...PAGE_KEYS];
  }

  tabShownOn(brand: string, key: PageKey) {
    const d = this.draft();
    if (!d || !this.brandOn(brand)) return false;
    if (key === 'profit' && !this.rolePerm(d.role, 'profit')) return false;
    return this.draftTabs(brand).includes(key);
  }

  tabLocked(brand: string, key: PageKey) {
    const d = this.draft();
    return !d || !this.brandOn(brand) || (key === 'profit' && !this.rolePerm(d.role, 'profit'));
  }

  toggleTab(brand: string, key: PageKey) {
    const d = this.draft();
    if (!d || this.tabLocked(brand, key)) return;
    const list = this.draftTabs(brand);
    const next = list.includes(key) ? list.filter((k) => k !== key) : PAGE_KEYS.filter((k) => k === key || list.includes(k));
    this.patchDraft({ pages: { ...d.pages, [brand]: next } });
  }

  /** Full / Client view / Custom for one brand. Profit counts as on when the role can't see it anyway. */
  kindOf(brand: string, list = this.draftTabs(brand)): PageKind {
    const has = (k: PageKey) => list.includes(k) || (k === 'profit' && !this.rolePerm(this.draft()?.role || '', 'profit'));
    if (PAGE_KEYS.every(has)) return 'full';
    if (CLIENT_PAGES.every(has) && !list.includes('reports') && !list.includes('strategy')) return 'client';
    return 'custom';
  }

  kindLabel(kind: PageKind) {
    return kind === 'full' ? 'Full' : kind === 'client' ? 'Client view' : 'Custom';
  }

  /** What the quick-set shows: one kind when every ticked brand agrees, else Custom. */
  presetNow(): PageKind {
    const ticked = this.brands().filter((b) => this.brandOn(b));
    if (!ticked.length) return 'full';
    const kinds = ticked.map((b) => this.kindOf(b));
    return kinds.every((k) => k === kinds[0]) ? kinds[0] : 'custom';
  }

  applyPreset(kind: 'full' | 'client') {
    const d = this.draft();
    if (!d) return;
    const pages = { ...d.pages };
    for (const b of this.brands().filter((x) => this.brandOn(x))) {
      if (kind === 'full') delete pages[b];
      else pages[b] = [...CLIENT_PAGES];
    }
    this.patchDraft({ pages });
  }

  /** Pages to send: only ticked brands, and only brands that hide something. */
  private pagesToSave(d: Draft): BrandPages {
    const out: BrandPages = {};
    for (const b of this.brands()) {
      if (!(this.seesAll(d.role) || d.brands.includes(b))) continue;
      const list = d.pages[b];
      if (list && PAGE_KEYS.some((k) => !list.includes(k))) out[b] = PAGE_KEYS.filter((k) => list.includes(k));
    }
    return out;
  }

  /** Short note for a brand chip in the People table. */
  chipNote(u: AdminUser, brand: string) {
    const list = u.pages?.[brand];
    if (!list || PAGE_KEYS.every((k) => list.includes(k))) return '';
    const client = !list.includes('reports') && !list.includes('strategy') && CLIENT_PAGES.every((k) => list.includes(k) || (k === 'profit' && !this.rolePerm(u.role, 'profit')));
    return client ? ' · Client view' : ` · ${list.length} tabs`;
  }

  /** "Can sign in" is a switch, so it saves the moment it is flipped (existing people only). */
  async toggleActive() {
    const d = this.draft();
    if (!d?.id || this.busy()) return;
    const id = d.id;
    const on = !d.active;
    this.patchDraft({ active: on });
    this.busy.set(true);
    try {
      await this.api.updateUser(id, { active: on });
      this.users.update((list) => list.map((u) => (u.id === id ? { ...u, active: on } : u)));
      const who = d.name || d.email;
      this.say(on ? `${who} can sign in again. Saved.` : `${who} is deactivated and signed out. Saved.`, async () => {
        await this.api.updateUser(id, { active: !on });
        this.users.update((list) => list.map((u) => (u.id === id ? { ...u, active: !on } : u)));
        if (this.draft()?.id === id) this.patchDraft({ active: !on });
      });
    } catch (err) {
      this.patchDraft({ active: !on });
      this.sayError(`Not saved: ${(err as Error).message}`);
    } finally {
      this.busy.set(false);
    }
  }

  async saveDrawer() {
    const d = this.draft();
    if (!d || this.busy()) return;
    this.drawerError.set('');
    const brands = this.seesAll(d.role) ? d.brands : d.brands.filter((b) => this.brands().includes(b));
    this.busy.set(true);
    try {
      if (!d.id) {
        if (!d.email.trim()) throw new Error('Enter an email address.');
        await this.api.createUser({ email: d.email.trim(), name: d.name.trim(), password: d.password, role: d.role, brands, active: d.active, pages: this.pagesToSave(d) });
        await this.load();
        this.draft.set(null);
        this.say(`${d.name.trim() || d.email.trim()} added.`);
      } else {
        await this.api.updateUser(d.id, { name: d.name.trim(), role: d.role, brands, pages: this.pagesToSave(d) });
        if (d.password) await this.api.setUserPassword(d.id, d.password);
        await this.load();
        this.draft.set(null);
        this.say(d.password ? 'Saved. The new password signed them out of other sessions.' : 'Saved.');
      }
    } catch (err) {
      this.drawerError.set((err as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  // ---------- toast ----------

  private say(text: string, undo?: () => Promise<void>) {
    clearTimeout(this.toastTimer);
    this.toast.set({ text, undo });
    this.toastTimer = setTimeout(() => this.toast.set(null), undo ? 6000 : 4000);
  }

  private sayError(text: string) {
    clearTimeout(this.toastTimer);
    this.toast.set({ text, error: true });
    this.toastTimer = setTimeout(() => this.toast.set(null), 8000);
  }

  async runUndo() {
    const t = this.toast();
    if (!t?.undo) return;
    clearTimeout(this.toastTimer);
    this.toast.set(null);
    try {
      await t.undo();
      this.say('Undone.');
    } catch (err) {
      this.sayError(`Undo failed: ${(err as Error).message}`);
    }
  }

  // ---------- plumbing ----------

  private async run(action: () => Promise<void>) {
    this.busy.set(true);
    try {
      await action();
    } catch (err) {
      this.sayError((err as Error).message);
    } finally {
      this.busy.set(false);
    }
  }

  private async fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
      ...init,
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status}).`);
    return body as T;
  }
}
