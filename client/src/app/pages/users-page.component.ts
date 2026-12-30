// client/src/app/pages/users-page.component.ts
import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { AuthService } from '../core/auth.service';
import { AccessLogEntry, AdminUser, RoleOption } from '../core/models';
import { usePageNote } from '../core/page-note';

type PermKey = 'allBrands' | 'profit' | 'upload' | 'deleteData' | 'download' | 'manageUsers' | 'stockRules';
type RolePermsMap = Record<string, Record<PermKey, boolean>>;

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

const NO_PERMS: Record<PermKey, boolean> = { allBrands: false, profit: false, upload: false, deleteData: false, download: false, manageUsers: false, stockRules: false };
/** Unsaved work on this page, kept in this browser tab while a preview is open (never a password). */
const DRAFT_KEY = 'usersPageDraft';
const LOG_PAGE = 20;

const DEFAULT_PERM_META: PermMetaItem[] = [
  { key: 'allBrands',   label: 'All brands',       description: 'See every brand; when off, restricted to ticked brands only.' },
  { key: 'profit',      label: 'View profit',      description: 'See profit figures, margins, and cost tabs.' },
  { key: 'upload',      label: 'Upload reports',   description: 'Upload stock, sales, campaign, and cost files (requires All brands).' },
  { key: 'deleteData',  label: 'Delete data',      description: 'Delete stored stock, sales, monthly, or campaign data.' },
  { key: 'download',    label: 'Download exports', description: 'Export Excel workbooks.' },
  { key: 'manageUsers', label: 'Manage users',     description: 'Access Users page, manage accounts, and edit role permissions.' },
  { key: 'stockRules',  label: 'Change city rules', description: 'Cities page: change the healthy stock settings and mark exceptions.' },
];

/**
 * Users & Permissions page (route /users, permission manageUsers). A Super admin sees everything here; an Admin sees
 * only their own brands' people and the roles they may give. The server enforces both on every call.
 */
@Component({
  selector: 'app-users-page',
  imports: [FormsModule],
  template: `
    <header class="topbar">
      <div class="topbar-left">
        <div>
          <h1>User Access &amp; Permissions</h1>
          <span class="muted">{{ superAdmin() ? 'You manage every user, role and brand.' : 'You manage the people of your own brands.' }} Updates take effect on each user's next action.</span>
        </div>
      </div>
    </header>
    <section class="profile">
      @if (message()) { <p class="muted">{{ message() }}</p> }
      @if (error()) { <p class="muted users-error">{{ error() }}</p> }

      @if (superAdmin()) {
      <div class="overview-list profile-card sk-perms">
        <div class="perm-header">
          <div>
            <h3>Role permissions</h3>
            <p class="muted">Create bespoke roles and fine-tune access for each one. Super admin always has everything. Admin sees only ticked brands and manages their people. Upload requires All brands.</p>
          </div>
          <div class="perm-actions">
            @if (hasPermChanges()) {
              <span class="perm-dirty-badge">Pending changes</span>
            }
            <button type="button" class="secondary-btn" (click)="discardPerms()" [disabled]="busy() || !hasPermChanges()">Discard</button>
            <button type="button" class="secondary-btn" (click)="resetPerms()" [disabled]="busy()">Restore defaults</button>
            <button type="button" class="secondary-btn perm-save-btn" (click)="savePerms()" [disabled]="busy() || !hasPermChanges()">Save changes</button>
          </div>
        </div>

        <div class="profile-row perm-add-role">
          <input type="text" [(ngModel)]="newRoleLabel" placeholder="New role name" aria-label="New role name" />
          <div class="users-brands">
            @for (perm of permMeta(); track perm.key) {
              @if (perm.key !== 'manageUsers') {
                <label class="brand-chip" [title]="perm.description"><input type="checkbox" [checked]="newRolePerms[perm.key]" [disabled]="perm.key === 'upload' && !newRolePerms.allBrands" (change)="setNewRolePerm(perm.key, $any($event.target).checked)" /> {{ perm.label }}</label>
              }
            }
          </div>
          <div class="users-actions">
            <button type="button" class="secondary-btn" title="See the dashboard with these ticks. Nothing is saved." (click)="previewNewRole()" [disabled]="busy()">Preview</button>
            <button type="button" class="secondary-btn" (click)="addRole()" [disabled]="busy() || !newRoleLabel.trim()">Create role</button>
          </div>
        </div>
        <div class="profile-row perm-preview-brand">
          <span class="muted">Previews show this brand (for roles without All brands). A preview saves nothing.</span>
          <select [(ngModel)]="previewBrand" aria-label="Brand to preview with">
            @for (b of brands(); track b) { <option [value]="b">{{ b }}</option> }
          </select>
        </div>

        @if (roleKeys().length) {
          <div class="perm-table-wrap">
            <table class="perm-table">
              <thead>
                <tr>
                  <th>Permission</th>
                  @for (roleKey of roleKeys(); track roleKey) {
                    <th class="perm-role-col">
                      <span>{{ roleLabel(roleKey) }}</span>
                      @if (!isBuiltInRole(roleKey)) {
                        <button
                          type="button"
                          class="delete-btn perm-role-delete"
                          title="Delete role — available only when no user is assigned to it"
                          [disabled]="busy()"
                          (click)="deleteRole(roleKey)"
                        >×</button>
                      }
                    </th>
                  }
                </tr>
              </thead>
              <tbody>
                @for (perm of permMeta(); track perm.key) {
                  <tr>
                    <td>
                      <div class="perm-name">{{ perm.label }}</div>
                      <div class="muted perm-desc">{{ perm.description }}</div>
                    </td>
                    @for (roleKey of roleKeys(); track roleKey) {
                      <td class="perm-cell">
                        <label
                          class="perm-switch"
                          [class.is-disabled]="isPermLocked(roleKey, perm.key)"
                          [title]="permLockReason(roleKey, perm.key)"
                        >
                          <input
                            type="checkbox"
                            [checked]="permValue(roleKey, perm.key)"
                            [disabled]="busy() || isPermLocked(roleKey, perm.key)"
                            (change)="togglePerm(roleKey, perm.key, $any($event.target).checked)"
                          />
                          <span class="perm-slider"></span>
                        </label>
                      </td>
                    }
                  </tr>
                }
                <tr>
                  <td>
                    <div class="perm-name">Preview</div>
                    <div class="muted perm-desc">See the dashboard as this role, with the switches as they are now.</div>
                  </td>
                  @for (roleKey of roleKeys(); track roleKey) {
                    <td class="perm-cell">
                      @if (roleKey !== 'super_admin') { <button type="button" class="secondary-btn perm-preview" (click)="previewRole(roleKey)" [disabled]="busy()">Preview</button> }
                    </td>
                  }
                </tr>
              </tbody>
            </table>
          </div>
        } @else {
          <p class="muted">Loading role permissions…</p>
        }
      </div>

      <div class="overview-list profile-card sk-brands">
        <h3>Brands</h3>
        <p class="muted">Register a brand before any data is uploaded, then grant access to individual users.</p>
        <div class="profile-row">
          <input type="text" [(ngModel)]="newBrand" placeholder="Brand name" />
          <button type="button" class="secondary-btn" (click)="addBrand()" [disabled]="busy()">Add brand</button>
        </div>
        <div class="users-brands">
          @for (b of brands(); track b) {
            <span>{{ b }} <button type="button" class="delete-btn" title="Remove — available only when no data or users are linked to this brand" (click)="removeBrand(b)">×</button></span>
          }
        </div>
      </div>

      }

      <div class="overview-list profile-card sk-add-user">
        <h3>Add user</h3>
        <div class="profile-row"><span class="profile-label">Email</span><input type="email" [(ngModel)]="newUser.email" /></div>
        <div class="profile-row"><span class="profile-label">Name</span><input type="text" [(ngModel)]="newUser.name" /></div>
        <div class="profile-row"><span class="profile-label">Password</span><input type="password" [(ngModel)]="newUser.password" placeholder="Minimum 8 characters" /></div>
        <div class="profile-row">
          <span class="profile-label">Role</span>
          <select [(ngModel)]="newUser.role">
            @for (r of roles(); track r.value) { <option [value]="r.value">{{ r.label }}</option> }
          </select>
        </div>
        <div class="profile-row">
          <span class="profile-label">Brands</span>
          <div class="users-brands">
            @if (seesEveryBrand(newUser.role)) { <span class="muted">{{ roleLabel(newUser.role) }} sees every brand, so there is nothing to tick.</span> } @else {
            @if (brands().length) {
              <label class="brand-chip select-all">
                <input type="checkbox" [checked]="allSelected(newUser.brands)" (change)="toggleAll(newUser.brands, $any($event.target).checked)" /> Select all
              </label>
            }
            @for (b of brands(); track b) {
              <label class="brand-chip"><input type="checkbox" [checked]="newUser.brands.includes(b)" (change)="toggle(newUser.brands, b, $any($event.target).checked)" /> {{ b }}</label>
            }
            @if (!brands().length) { <span class="muted">No brands available yet.</span> }
            @else if (!newUser.brands.length) { <span class="muted">Tick at least one, or this person sees no brand.</span> }
            }
          </div>
        </div>
        <div class="profile-row"><span class="profile-label">Active</span><input type="checkbox" [(ngModel)]="newUser.active" /></div>
        @if (newUser.role !== 'super_admin') {
          <div class="profile-row"><span class="profile-label">Access ends after</span><span class="users-until"><span class="muted">{{ newUser.accessUntil ? 'Last day of access' : 'No end date' }}</span><input type="date" aria-label="Access ends after" [(ngModel)]="newUser.accessUntil" /></span></div>
        }
        <div class="users-actions">
          <button type="button" class="secondary-btn" (click)="create()" [disabled]="busy()">Create user</button>
          @if (superAdmin()) { <button type="button" class="secondary-btn" title="See the dashboard as this person would. Nothing is saved." (click)="previewPerson(newUser)" [disabled]="busy()">Preview</button> }
        </div>
      </div>

      <div class="overview-list profile-card sk-users">
        <h3>Users</h3>
        @for (u of users(); track u.id) {
          <div class="users-row">
            @if (editingId() === u.id) {
              <div class="profile-row"><span class="profile-label">Name</span><input type="text" [(ngModel)]="editDraft.name" /></div>
              <div class="profile-row">
                <span class="profile-label">Role</span>
                <select [(ngModel)]="editDraft.role">
                  @for (r of roles(); track r.value) { <option [value]="r.value">{{ r.label }}</option> }
                </select>
              </div>
              <div class="profile-row">
                <span class="profile-label">Brands</span>
                <div class="users-brands">
                  @if (seesEveryBrand(editDraft.role)) { <span class="muted">{{ roleLabel(editDraft.role) }} sees every brand, so there is nothing to tick.</span> } @else {
                  @if (brands().length) {
                    <label class="brand-chip select-all">
                      <input type="checkbox" [checked]="allSelected(editDraft.brands)" (change)="toggleAll(editDraft.brands, $any($event.target).checked)" /> Select all
                    </label>
                  }
                  @for (b of brands(); track b) {
                    <label class="brand-chip"><input type="checkbox" [checked]="editDraft.brands.includes(b)" (change)="toggle(editDraft.brands, b, $any($event.target).checked)" /> {{ b }}</label>
                  }
                  @if (!editDraft.brands.length) { <span class="muted">Tick at least one, or this person sees no brand.</span> }
                  }
                </div>
              </div>
              <div class="profile-row"><span class="profile-label">Active</span><input type="checkbox" [(ngModel)]="editDraft.active" /></div>
              @if (editDraft.role !== 'super_admin') {
                <div class="profile-row"><span class="profile-label">Access ends after</span><span class="users-until"><span class="muted">{{ editDraft.accessUntil ? 'Last day of access' : 'No end date' }}</span><input type="date" aria-label="Access ends after" [(ngModel)]="editDraft.accessUntil" /></span></div>
              }
              <div class="profile-row"><span class="profile-label">New password</span><input type="password" [(ngModel)]="passwordDraft" placeholder="Leave blank to keep the current password" /></div>
              <button type="button" class="secondary-btn" (click)="saveEdit(u)" [disabled]="busy()">Save</button>
              @if (superAdmin() && editDraft.role !== 'super_admin') { <button type="button" class="secondary-btn" title="See the dashboard with these changes before saving them." (click)="previewPerson(editDraft)" [disabled]="busy()">Preview</button> }
              <button type="button" class="secondary-btn" (click)="cancelEdit()">Cancel</button>
            } @else {
              <strong>{{ u.name || u.email }}</strong>
              <span class="muted">{{ u.email }} · {{ roleLabel(u.role) }} · {{ accessLabel(u) }}</span>
              <span class="muted">Brands: {{ seesEveryBrand(u.role) ? 'Every brand' : (u.brands.length ? u.brands.join(', ') : 'None ticked, sees no brand') }}</span>
              <span class="users-actions users-row-actions">
              <button type="button" class="secondary-btn" (click)="startEdit(u)">Edit</button>
              @if (superAdmin() && u.role !== 'super_admin') { <button type="button" class="secondary-btn" title="See the dashboard exactly as this person does" (click)="viewAs(u)" [disabled]="busy()">View as</button> }
              </span>
            }
          </div>
        }
      </div>

      @if (superAdmin()) {
        <div class="overview-list profile-card users-log">
          <h3>Activity log</h3>
          <p class="muted">Who changed whose access, role or brands. Newest first.</p>
          @if (log().length) {
            <div class="perm-table-wrap">
              <table class="perm-table">
                <thead><tr><th>When</th><th>Changed by</th><th>Who or what</th><th>Change</th></tr></thead>
                <tbody>
                  @for (entry of log(); track $index) {
                    <tr><td class="users-log-when">{{ when(entry.at) }}</td><td>{{ entry.by }}</td><td>{{ entry.who }}</td><td>{{ entry.what }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
            @if (logTotal() > log().length) { <button type="button" class="secondary-btn users-log-more" (click)="loadLog(log().length + 50)">Show more</button> }
          } @else { <p class="muted">Nothing yet. Changes made from now on are listed here.</p> }
        </div>
      }
    </section>
  `,
  styles: `
    .users-actions, .users-until { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .users-row:has(> strong) > .users-row-actions { grid-area: 1 / 2 / span 3 / 3; }
    .users-log { order: 7; grid-column: 1 / -1; }
    .users-log-when { white-space: nowrap; }
    .users-log-more { margin-top: 10px; }
    .perm-add-role { flex-wrap: wrap; gap: 10px; }
    .perm-preview { padding: 5px 10px; font-size: 12px; }
    .users-brands { display: flex; flex-wrap: wrap; gap: 8px; }
    .brand-chip {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 5px 10px; border: 1px solid #d0d5dd; border-radius: 6px;
      cursor: pointer; user-select: none; font-size: 13px;
    }
    .brand-chip:hover { background: rgba(127, 127, 127, 0.12); }
    .brand-chip input { cursor: pointer; accent-color: #4f46e5; }
    .brand-chip.select-all { font-weight: 600; border-style: dashed; }

    .perm-header {
      display: flex; flex-wrap: wrap; align-items: flex-start; justify-content: space-between;
      gap: 12px; margin-bottom: 12px;
    }
    .perm-header h3 { margin: 0 0 4px; }
    .perm-header p { margin: 0; font-size: 13px; }
    .perm-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .perm-add-role { margin-bottom: 10px; }
    .perm-dirty-badge {
      font-size: 12px; font-weight: 600; padding: 3px 8px; border-radius: 999px;
      background: rgba(79, 70, 229, 0.14); color: #4f46e5;
    }
    .perm-save-btn {
      background: #4f46e5; color: #fff; border-color: #4f46e5;
    }
    .perm-save-btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .perm-table-wrap { overflow-x: auto; }
    .perm-table { width: 100%; border-collapse: collapse; font-size: 13px; }
    .perm-table th, .perm-table td {
      padding: 10px 8px; border-bottom: 1px solid rgba(127, 127, 127, 0.18); text-align: left;
    }
    .perm-table th.perm-role-col, .perm-cell { text-align: center; min-width: 110px; }
    .perm-role-delete { margin-left: 4px; font-size: 14px; vertical-align: middle; }
    .perm-name { font-weight: 600; }
    .perm-desc { font-size: 12px; margin-top: 2px; }

    .perm-switch {
      position: relative; display: inline-block; width: 38px; height: 22px; cursor: pointer;
    }
    .perm-switch.is-disabled { opacity: 0.45; cursor: not-allowed; }
    .perm-switch input { opacity: 0; width: 0; height: 0; position: absolute; }
    .perm-slider {
      position: absolute; inset: 0; border-radius: 999px;
      background: rgba(127, 127, 127, 0.35); transition: background 0.16s ease;
    }
    .perm-slider::before {
      content: ''; position: absolute; left: 3px; top: 3px; width: 16px; height: 16px;
      border-radius: 50%; background: #fff; transition: transform 0.16s ease;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.25);
    }
    .perm-switch input:checked + .perm-slider { background: #4f46e5; }
    .perm-switch input:checked + .perm-slider::before { transform: translateX(16px); }
    .perm-switch input:focus-visible + .perm-slider { outline: 2px solid #4f46e5; outline-offset: 2px; }
  `,
})
export class UsersPageComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  readonly superAdmin = signal(false);
  readonly users = signal<AdminUser[]>([]);
  readonly roles = signal<RoleOption[]>([]);
  readonly brands = signal<string[]>([]);
  readonly roleLabels = signal<Record<string, string>>({});
  readonly builtInRoles = signal<string[]>(['super_admin', 'admin', 'moderator', 'ecom_manager', 'ecom_executive']);
  readonly permMeta = signal<PermMetaItem[]>(DEFAULT_PERM_META);
  readonly savedPerms = signal<RolePermsMap>({});
  readonly draftPerms = signal<RolePermsMap>({});
  readonly message = signal('');
  readonly error = signal('');
  readonly busy = signal(false);
  readonly editingId = signal<string | null>(null);

  readonly roleKeys = computed(() => {
    const fromRoles = this.roles().map((r) => r.value);
    return fromRoles.length ? fromRoles : Object.keys(this.draftPerms());
  });

  readonly hasPermChanges = computed(
    () => JSON.stringify(this.draftPerms()) !== JSON.stringify(this.savedPerms()),
  );

  newUser = { email: '', name: '', password: '', role: 'ecom_executive', brands: [] as string[], active: true, accessUntil: '' };
  editDraft = { name: '', role: '', brands: [] as string[], active: true, accessUntil: '' };
  passwordDraft = '';
  newBrand = '';
  newRoleLabel = '';
  newRolePerms = { ...NO_PERMS };
  previewBrand = '';
  readonly log = signal<AccessLogEntry[]>([]);
  readonly logTotal = signal(0);

  constructor() {
    usePageNote(() => "Updates take effect on each user's next action.");
  }

  async ngOnInit() {
    await this.load();
    this.restoreDraft();
  }

  async loadLog(limit = LOG_PAGE) {
    try {
      const { total, entries } = await this.api.accessLog(limit);
      this.log.set(entries);
      this.logTotal.set(total);
    } catch { /* the rest of the page still works without the log */ }
  }

  /** "24 Dec 2026, 6:05 pm", Indian time. */
  when(at: string) {
    return new Date(at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  accessLabel(u: AdminUser) {
    if (!u.active) return 'Deactivated';
    if (!u.accessUntil) return 'Active';
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const day = new Date(`${u.accessUntil}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' });
    return u.accessUntil < today ? `Access ended after ${day}` : `Active until ${day}`;
  }

  // --- Preview ("View as") ---------------------------------------------------------

  setNewRolePerm(key: PermKey, on: boolean) {
    this.newRolePerms[key] = on;
    if (key === 'allBrands' && !on) this.newRolePerms.upload = false;
  }

  previewNewRole() {
    return this.preview({ draft: { name: this.newRoleLabel.trim() || 'New role', role: '', perms: this.newRolePerms, brands: this.previewBrands() } });
  }

  previewRole(roleKey: string) {
    return this.preview({ draft: { name: 'Preview', role: roleKey, perms: this.draftPerms()[roleKey], brands: this.previewBrands() } });
  }

  /** A person as typed in the form, with the role's switches as they are on screen. */
  previewPerson(person: { name: string; role: string; brands: string[] }) {
    return this.preview({ draft: { name: person.name || 'New user', role: person.role, perms: this.draftPerms()[person.role], brands: person.brands } });
  }

  viewAs(u: AdminUser) {
    return this.preview({ userId: u.id });
  }

  private previewBrands() {
    return this.previewBrand ? [this.previewBrand] : [];
  }

  private async preview(body: Parameters<AuthService['startPreview']>[0]) {
    await this.run(async () => {
      this.keepDraft();
      await this.auth.startPreview(body);
    });
  }

  private keepDraft() {
    const draft = {
      newUser: { ...this.newUser, password: '' }, editingId: this.editingId(), editDraft: this.editDraft,
      newRoleLabel: this.newRoleLabel, newRolePerms: this.newRolePerms, previewBrand: this.previewBrand,
      perms: this.hasPermChanges() ? this.draftPerms() : null,
    };
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)); } catch { /* storage blocked: the form just starts empty again */ }
  }

  /** Puts back what was being typed before the preview. Not inside a preview of an Admin, who also has this page. */
  private restoreDraft() {
    if (!this.superAdmin()) return;
    try {
      const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || 'null');
      sessionStorage.removeItem(DRAFT_KEY);
      if (!draft) return;
      this.newUser = draft.newUser;
      this.newRoleLabel = draft.newRoleLabel;
      this.newRolePerms = draft.newRolePerms;
      if (this.brands().includes(draft.previewBrand)) this.previewBrand = draft.previewBrand;
      if (this.users().some((u) => u.id === draft.editingId)) {
        this.editDraft = draft.editDraft;
        this.editingId.set(draft.editingId);
      }
      if (draft.perms && Object.keys(draft.perms).join() === Object.keys(this.savedPerms()).join()) this.draftPerms.set(draft.perms);
    } catch { /* nothing to put back */ }
  }

  async load() {
    try {
      const data = await this.api.users();
      this.superAdmin.set(data.superAdmin);
      this.users.set(data.users);
      if (!data.superAdmin) {
        this.roles.set(data.roles);
        this.brands.set(data.brands);
        if (!data.roles.some((r) => r.value === this.newUser.role)) this.newUser.role = data.roles[0]?.value ?? '';
        return;
      }
      const permRes = await this.fetchJson<PermApiResponse>('/api/users/permissions');
      this.roles.set(permRes.roleOptions?.length ? permRes.roleOptions : data.roles);
      this.brands.set(data.brands);
      if (permRes.roleLabels) this.roleLabels.set(permRes.roleLabels);
      if (permRes.builtInRoles?.length) this.builtInRoles.set(permRes.builtInRoles);
      if (permRes.permMeta?.length) this.permMeta.set(permRes.permMeta);
      this.setPermsState(permRes.roles || {});
      if (!data.brands.includes(this.previewBrand)) this.previewBrand = data.brands[0] ?? '';
      void this.loadLog();
    } catch (err) {
      this.error.set((err as Error).message);
    }
  }

  private setPermsState(roles: RolePermsMap) {
    this.savedPerms.set(this.clonePerms(roles));
    this.draftPerms.set(this.clonePerms(roles));
  }

  private clonePerms(roles: RolePermsMap): RolePermsMap {
    const out: RolePermsMap = {};
    for (const [role, perms] of Object.entries(roles || {})) {
      out[role] = { ...perms };
    }
    return out;
  }

  isBuiltInRole(roleKey: string): boolean {
    return this.builtInRoles().includes(roleKey);
  }

  permValue(roleKey: string, key: PermKey): boolean {
    return Boolean(this.draftPerms()[roleKey]?.[key]);
  }

  /** Saved permissions, so a draft tick in the table above never changes what the user cards say. */
  seesEveryBrand(roleKey: string): boolean {
    return Boolean(this.savedPerms()[roleKey]?.allBrands);
  }

  isPermLocked(roleKey: string, key: PermKey): boolean {
    if (roleKey === 'super_admin') return true;
    if (roleKey === 'admin' && (key === 'manageUsers' || key === 'allBrands')) return true;
    if (key === 'upload' && !this.permValue(roleKey, 'allBrands')) return true;
    return false;
  }

  permLockReason(roleKey: string, key: PermKey): string {
    if (roleKey === 'super_admin') return 'Super admin always has every permission.';
    if (roleKey === 'admin' && key === 'manageUsers') return 'Admin always keeps the Users page, for their own brands.';
    if (roleKey === 'admin' && key === 'allBrands') return 'Admin sees only ticked brands. Use Super admin for every brand.';
    if (key === 'upload' && !this.permValue(roleKey, 'allBrands')) return 'Requires All brands to be enabled first.';
    return '';
  }

  togglePerm(roleKey: string, key: PermKey, on: boolean) {
    if (this.isPermLocked(roleKey, key)) return;
    const next = this.clonePerms(this.draftPerms());
    if (!next[roleKey]) return;
    next[roleKey][key] = on;
    if (key === 'allBrands' && !on) next[roleKey].upload = false;
    this.draftPerms.set(next);
  }

  async addRole() {
    const label = this.newRoleLabel.trim();
    if (!label) return;
    await this.run(async () => {
      const res = await this.fetchJson<PermApiResponse & { key: string; label: string }>('/api/users/roles', {
        method: 'POST',
        body: JSON.stringify({ label, perms: this.newRolePerms }),
      });
      if (res.roleLabels) this.roleLabels.set(res.roleLabels);
      if (res.roleOptions) this.roles.set(res.roleOptions);
      if (res.builtInRoles) this.builtInRoles.set(res.builtInRoles);
      this.setPermsState(res.roles);
      this.newRoleLabel = '';
      this.newRolePerms = { ...NO_PERMS };
      this.message.set(`Role "${res.label}" created. You can still change its permissions in the table.`);
    });
  }

  async deleteRole(roleKey: string) {
    await this.run(async () => {
      const res = await this.fetchJson<PermApiResponse>(`/api/users/roles/${encodeURIComponent(roleKey)}`, {
        method: 'DELETE',
      });
      if (res.roleLabels) this.roleLabels.set(res.roleLabels);
      if (res.roleOptions) this.roles.set(res.roleOptions);
      this.setPermsState(res.roles);
      this.message.set(`Role "${this.roleLabel(roleKey)}" deleted.`);
    });
  }

  discardPerms() {
    this.draftPerms.set(this.clonePerms(this.savedPerms()));
    this.error.set('');
    this.message.set('');
  }

  async savePerms() {
    await this.run(async () => {
      const res = await this.fetchJson<PermApiResponse>('/api/users/permissions', {
        method: 'PUT',
        body: JSON.stringify({ roles: this.draftPerms() }),
      });
      if (res.roleLabels) this.roleLabels.set(res.roleLabels);
      if (res.roleOptions) this.roles.set(res.roleOptions);
      this.setPermsState(res.roles);
      this.message.set('Permissions saved. Changes take effect on each user\'s next action.');
    });
  }

  async resetPerms() {
    await this.run(async () => {
      const res = await this.fetchJson<PermApiResponse>('/api/users/permissions/reset', {
        method: 'POST',
      });
      if (res.roleLabels) this.roleLabels.set(res.roleLabels);
      if (res.roleOptions) this.roles.set(res.roleOptions);
      this.setPermsState(res.roles);
      this.message.set('Built-in roles restored to their default permissions.');
    });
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

  async addBrand() {
    await this.run(async () => {
      const result = await this.api.addBrand(this.newBrand);
      this.brands.set(result.brands);
      this.newBrand = '';
      this.message.set('Brand added. Access can now be granted to users.');
    });
  }

  async removeBrand(name: string) {
    await this.run(async () => {
      const result = await this.api.removeBrand(name);
      this.brands.set(result.brands);
      this.message.set(`Brand "${name}" deleted.`);
    });
  }

  toggle(list: string[], brand: string, on: boolean) {
    const at = list.indexOf(brand);
    if (on && at === -1) list.push(brand);
    if (!on && at !== -1) list.splice(at, 1);
  }

  allSelected(list: string[]) {
    const all = this.brands();
    return all.length > 0 && all.every((b) => list.includes(b));
  }

  toggleAll(list: string[], on: boolean) {
    list.length = 0;
    if (on) list.push(...this.brands());
  }

  roleLabel(value: string) {
    return this.roleLabels()[value] || this.roles().find((r) => r.value === value)?.label || value;
  }

  async create() {
    await this.run(async () => {
      await this.api.createUser({ ...this.newUser, accessUntil: this.newUser.role === 'super_admin' ? '' : this.newUser.accessUntil || '' });
      this.newUser = { email: '', name: '', password: '', role: 'ecom_executive', brands: [], active: true, accessUntil: '' };
      await this.load();
      this.message.set('User created successfully.');
    });
  }

  startEdit(u: AdminUser) {
    this.editingId.set(u.id);
    this.editDraft = { name: u.name, role: u.role, brands: [...u.brands], active: u.active, accessUntil: u.accessUntil };
    this.passwordDraft = '';
  }

  cancelEdit() {
    this.editingId.set(null);
    this.passwordDraft = '';
  }

  async saveEdit(u: AdminUser) {
    await this.run(async () => {
      await this.api.updateUser(u.id, { ...this.editDraft, accessUntil: this.editDraft.role === 'super_admin' ? '' : this.editDraft.accessUntil || '' });
      if (this.passwordDraft) await this.api.setUserPassword(u.id, this.passwordDraft);
      this.cancelEdit();
      await this.load();
      this.message.set('Saved. Sessions were revoked if the account was deactivated or the password was updated.');
    });
  }

  private async run(action: () => Promise<void>) {
    this.busy.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await action();
      if (this.superAdmin()) void this.loadLog(Math.max(LOG_PAGE, this.log().length));
    } catch (err) {
      this.error.set((err as Error).message);
    } finally {
      this.busy.set(false);
    }
  }
}