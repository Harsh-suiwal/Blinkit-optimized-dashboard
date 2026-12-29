import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { PermKey, User } from './models';
import { UiStateService } from './ui-state.service';

const PREVIEW_BRAND_KEY = 'viewAsBrandBefore';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly ui = inject(UiStateService);
  readonly user = signal<User | null>(null);
  /** True for a Super admin outside presentation mode (roles, brands and every user). Other controls use can(). */
  readonly isSuperAdmin = computed(() => this.user()?.role === 'super_admin' && !this.ui.presenting());

  /** One permission check for the signed-in role (from /api/me). Off while presenting. */
  can(key: PermKey): boolean {
    return Boolean(this.user()?.perms?.[key]) && !this.ui.presenting();
  }

  constructor(private readonly api: ApiService) {}

  async loadSession(): Promise<boolean> {
    try {
      this.user.set((await this.api.me()).user);
      return true;
    } catch {
      this.user.set(null);
      return false;
    }
  }

  /** Starts "View as". The page reloads, so no figure of the real account is left on screen. */
  async startPreview(body: Parameters<ApiService['viewAs']>[0]): Promise<void> {
    await this.api.viewAs(body);
    try { sessionStorage.setItem(PREVIEW_BRAND_KEY, this.ui.focusedBrand()); } catch { /* storage blocked: the brand is just not put back */ }
    window.location.assign('/app/overview');
  }

  /** Back to the real account, on the Users page, with the brand that was selected before. */
  async stopPreview(): Promise<void> {
    await this.api.viewAs({ stop: true });
    try {
      this.ui.setBrand(sessionStorage.getItem(PREVIEW_BRAND_KEY) || '');
      sessionStorage.removeItem(PREVIEW_BRAND_KEY);
    } catch { /* storage blocked */ }
    window.location.assign('/app/users');
  }

  async logout(): Promise<void> {
    await this.api.logout();
    this.user.set(null);
    window.location.assign('/login');
  }
}
