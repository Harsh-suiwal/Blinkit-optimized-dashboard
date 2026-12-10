﻿import { Component, OnDestroy, computed, inject, signal } from '@angular/core';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { PAGE_KEYS, PermKey } from '../core/models';
import { Look, ThemeChoice, UiStateService } from '../core/ui-state.service';

/** Same colours as the Users page avatars. */
const ROLE_COLORS: Record<string, string> = { admin: '#A8DDFF', moderator: '#C9B6F2', ecom_manager: '#F2C46D', ecom_executive: '#7FD9A6' };
const PERMS: { key: PermKey; label: string }[] = [
  { key: 'profit', label: 'View profit' },
  { key: 'download', label: 'Download exports' },
  { key: 'allBrands', label: 'All brands' },
  { key: 'upload', label: 'Upload reports' },
  { key: 'deleteData', label: 'Delete data' },
  { key: 'manageUsers', label: 'Manage users' },
];
const CHECK = 'M5 12.5l4.5 4.5L19 7.5';

/**
 * The signed-in user's page (Dec 2026 rework): who is signed in, appearance (theme tiles Light / Dark / Match computer,
 * style tiles Pro / Glass, sidebar switch; each applies at once, saved on this computer) and read-only account + access.
 * Styles: "Profile page (Dec 2026)" block at the end of public/style.css (dark by default, light under html[data-theme="light"]).
 */
@Component({
  selector: 'app-profile-page',
  template: `
    <header class="topbar">
      <div class="topbar-left"><div><h1>@if (modern()) { <span class="md-qwrap"><span class="md-q">Profile</span></span> } @else { Profile }</h1>@if (!modern()) { <span class="muted">Your account, what you can see, and how the dashboard looks on this computer.</span> }</div></div>
    </header>
    @if (modern()) {
      <section class="cards mdx-kpis"><div class="card"><div class="card-label">Role</div><div class="card-value">{{ role() || '–' }}</div></div><div class="card"><div class="card-label">Brands</div><div class="card-value">{{ brandCount() }}</div></div><div class="card"><div class="card-label">Status</div><div class="card-value">Signed in</div></div><div class="card"><div class="card-label">Look</div><div class="card-value">Modern</div></div></section>
    }
    <section class="pf">
      <div class="pf-card pf-id" aria-label="Signed in as">
        <span class="pf-av" [style.background]="color()" aria-hidden="true">{{ initials() }}</span>
        <div class="pf-min pf-grow">
          <div class="pf-nm fit-line">{{ name() }}</div>
          <div class="pf-em fit-line">{{ user()?.email }}</div>
          <div class="pf-pills">
            <span class="pf-pill"><i [style.background]="color()"></i>{{ role() }}</span>
            <span class="pf-pill">{{ brandCount() }}</span>
            <span class="pf-pill ok"><i></i>Signed in</span>
          </div>
        </div>
        <button type="button" class="pf-btn pf-out" [disabled]="signingOut()" (click)="signOut()">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 8V6a2 2 0 0 0 -2 -2H5a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h7a2 2 0 0 0 2 -2v-2"/><path d="M9 12h12l-3 -3"/><path d="M18 15l3 -3"/></svg>{{ signingOut() ? 'Signing out…' : 'Sign out' }}
        </button>
      </div>

      <div class="pf-grid">
        <section class="pf-card pf-sec" aria-labelledby="pfAp">
          <div class="pf-sh"><h3 id="pfAp">Appearance</h3><span class="pf-note">Saved on this computer</span></div>
          <p class="pf-sub">Every choice applies the moment you pick it.</p>

          <div class="pf-lbl" id="pfTh">Theme</div>
          <div class="pf-tiles" role="radiogroup" aria-labelledby="pfTh">
            @for (t of themes; track t.key) {
              <button type="button" role="radio" class="pf-tile" [class.on]="ui.themeChoice() === t.key" [attr.aria-checked]="ui.themeChoice() === t.key" (click)="ui.setTheme(t.key)">
                <span [class]="'pf-mini pf-m-' + t.key" aria-hidden="true"><i></i><b></b><b></b><b></b></span>
                <span class="pf-cap"><span class="pf-tick" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="check"/></svg></span>{{ t.label }}@if (t.key === 'system') {<small>now {{ ui.theme() === 'dark' ? 'Dark' : 'Light' }}</small>}</span>
              </button>
            }
          </div>

          <div class="pf-lbl" id="pfSt">Style</div>
          <div class="pf-tiles" role="radiogroup" aria-labelledby="pfSt">
            @for (l of looks; track l.key) {
              <button type="button" role="radio" class="pf-tile" [class.on]="ui.look() === l.key" [attr.aria-checked]="ui.look() === l.key" (click)="ui.setLook(l.key)">
                <span [class]="'pf-mini short pf-m-' + l.key" aria-hidden="true"><i></i><b></b><b></b></span>
                <span class="pf-cap"><span class="pf-tick" aria-hidden="true"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="check"/></svg></span>{{ l.label }}<small>{{ l.tag }}</small></span>
              </button>
            }
          </div>
          <p class="pf-hint">{{ ui.look() === 'pro' ? 'Flat and quiet, made for client meetings. The reworked pages are built for Pro.' : ui.look() === 'modern' ? 'White rounded cards with the pages in a bar on top. Always light, so Theme is ignored while Modern is on.' : 'Translucent glass with colour accents: the original design, without the reworked cards.' }}</p>

          <div class="pf-lbl">Layout</div>
          <div class="pf-row">
            <div class="pf-min pf-grow"><b id="pfSb">Show sidebar</b><span>Off hides it fully so pages get the whole width. Shortcut <kbd>Ctrl+Shift+E</kbd></span></div>
            <button type="button" role="switch" class="pf-sw" [class.on]="!ui.collapsed()" [attr.aria-checked]="!ui.collapsed()" aria-labelledby="pfSb" (click)="ui.toggleSidebar()">
              <span class="pf-kn"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path [attr.d]="check"/></svg></span>
            </button>
          </div>
        </section>

        <div class="pf-col">
          <section class="pf-card pf-sec" aria-labelledby="pfAc">
            <div class="pf-sh"><h3 id="pfAc">Account</h3></div>
            <p class="pf-sub">Only an admin can change these, from the Users tab.</p>
            <dl class="pf-facts">
              @if (editingName()) {
                <div class="pf-edit-row"><dt><label for="pfName">Name</label></dt>
                  <dd><input id="pfName" class="pf-name-in" maxlength="80" [value]="nameDraft()" (input)="nameDraft.set($any($event.target).value)" (keydown.enter)="saveName()" (keydown.escape)="editingName.set(false)" autocomplete="name">
                    @if (nameError()) { <small class="pf-name-err" role="alert">{{ nameError() }}</small> }</dd>
                  <span class="pf-edit-btns"><button type="button" class="pf-ibtn" (click)="editingName.set(false)">Cancel</button><button type="button" class="pf-ibtn pf-save" [disabled]="savingName() || !nameDraft().trim()" (click)="saveName()">{{ savingName() ? 'Saving…' : 'Save' }}</button></span>
                </div>
              } @else {
                <div><dt>Name</dt><dd class="fit-line">{{ name() }}</dd><button type="button" class="pf-ibtn" aria-label="Edit your name" (click)="startName()">Edit</button></div>
              }
              <div><dt>Email</dt><dd class="fit-line">{{ user()?.email }}</dd><button type="button" class="pf-ibtn" [class.done]="copied()" aria-label="Copy email" (click)="copy()">{{ copied() ? 'Copied' : 'Copy' }}</button></div>
              <div><dt>Role</dt><dd class="fit-line">{{ role() }}</dd><span></span></div>
              <div><dt>Password</dt><dd class="pf-dim">Ask an admin to reset it</dd><span></span></div>
            </dl>
          </section>

          <section class="pf-card pf-sec" aria-labelledby="pfAx">
            <div class="pf-sh"><h3 id="pfAx">Your access</h3><span class="pf-note">From your role</span></div>
            <p class="pf-sub">Brands you can open and what your role allows.</p>
            <div class="pf-lbl first">{{ brandCount() }}</div>
            <div class="pf-chips">
              @if (allBrands()) { <span class="pf-chip all">All brands</span> }
              @for (b of brands(); track b.name) { <span class="pf-chip fit" [title]="b.title">{{ b.name }}@if (b.limited) {<em> · {{ b.limited }}</em>}</span> }
            </div>
            <div class="pf-lbl">Can do</div>
            <ul class="pf-perms">
              @for (p of perms(); track p.label) {
                <li [class.yes]="p.yes">
                  <span class="pf-pi" aria-hidden="true">@if (p.yes) {<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path [attr.d]="check"/></svg>} @else {<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M6 12h12"/></svg>}</span>
                  <span class="fit">{{ p.label }}</span><span class="pf-sr">{{ p.yes ? '(allowed)' : '(not allowed)' }}</span>
                </li>
              }
            </ul>
            <p class="pf-ask">Need another brand or permission? Ask an admin.</p>
          </section>
        </div>
      </div>
    </section>
  `,
})
export class ProfilePageComponent implements OnDestroy {
  readonly auth = inject(AuthService);
  private readonly api = inject(ApiService);
  /** Your own name: editable here (PATCH /api/me); the greeting and top bar use its first word. */
  readonly editingName = signal(false);
  readonly nameDraft = signal('');
  readonly savingName = signal(false);
  readonly nameError = signal('');

  startName() {
    this.nameDraft.set(this.user()?.name || '');
    this.nameError.set('');
    this.editingName.set(true);
    setTimeout(() => (document.getElementById('pfName') as HTMLInputElement | null)?.select());
  }

  async saveName() {
    const name = this.nameDraft().trim();
    if (!name || this.savingName()) return;
    this.savingName.set(true);
    this.nameError.set('');
    try {
      const { user } = await this.api.updateMyName(name);
      this.auth.user.set(user);
      this.editingName.set(false);
    } catch (err) {
      this.nameError.set(err instanceof Error ? err.message : 'Could not save your name.');
    } finally {
      this.savingName.set(false);
    }
  }
  readonly ui = inject(UiStateService);
  readonly modern = computed(() => this.ui.look() === 'modern');
  readonly check = CHECK;
  readonly themes: { key: ThemeChoice; label: string }[] = [
    { key: 'light', label: 'Light' },
    { key: 'dark', label: 'Dark' },
    { key: 'system', label: 'Match computer' },
  ];
  readonly looks: { key: Look; label: string; tag: string }[] = [
    { key: 'modern', label: 'Modern', tag: 'Default' },
    { key: 'pro', label: 'Pro', tag: 'Dark or light' },
    { key: 'glass', label: 'Glass', tag: 'Original' },
  ];
  readonly copied = signal(false);
  readonly signingOut = signal(false);
  private copyTimer = 0;

  readonly user = this.auth.user;
  readonly name = computed(() => this.user()?.name || (this.user()?.email || '').split('@')[0] || 'You');
  readonly role = computed(() => this.user()?.roleLabel || this.user()?.role || '');
  readonly color = computed(() => ROLE_COLORS[this.user()?.role || ''] || '#D9D9DB');
  readonly initials = computed(() => this.name().split(/[\s._-]+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?');
  readonly allBrands = computed(() => Boolean(this.user()?.perms?.allBrands) || this.user()?.brands == null);
  /** Brands the person is limited to, each with the tabs it shows when that is not the full set. */
  readonly brands = computed(() => {
    const u = this.user();
    const pages = u?.pages || {};
    const names = this.allBrands() ? Object.keys(pages) : (u?.brands || []);
    return names.map((name) => {
      const own = pages[Object.keys(pages).find((b) => b.toLowerCase() === name.toLowerCase()) || ''];
      const short = own && own.length < PAGE_KEYS.length ? own.map((k) => k[0].toUpperCase() + k.slice(1)).join(', ') : '';
      return { name, limited: short ? `${own!.length} tabs` : '', title: short ? `${name}: ${short}` : name };
    });
  });
  readonly brandCount = computed(() => (this.allBrands() ? 'All brands' : `${this.brands().length} brand${this.brands().length === 1 ? '' : 's'}`));
  readonly perms = computed(() => PERMS.map((p) => ({ label: p.label, yes: Boolean(this.user()?.perms?.[p.key]) })));

  async copy() {
    const email = this.user()?.email || '';
    try { await navigator.clipboard.writeText(email); } catch { return; }
    this.copied.set(true);
    clearTimeout(this.copyTimer);
    this.copyTimer = window.setTimeout(() => this.copied.set(false), 1600);
  }

  async signOut() {
    this.signingOut.set(true);
    try { await this.auth.logout(); } catch { this.signingOut.set(false); }
  }

  ngOnDestroy() {
    clearTimeout(this.copyTimer);
  }
}
