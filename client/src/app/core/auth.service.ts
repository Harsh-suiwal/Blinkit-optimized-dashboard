import { Injectable, computed, inject, signal } from '@angular/core';
import { ApiService } from './api.service';
import { PAGE_KEYS, PageKey, PermKey, User } from './models';
import { UiStateService } from './ui-state.service';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly ui = inject(UiStateService);
  readonly user = signal<User | null>(null);
  /** True for an admin outside presentation mode. Every admin-only control checks this one rule. */
  readonly isAdmin = computed(() => this.user()?.role === 'admin' && !this.ui.presenting());

  /** One permission check for the signed-in role (from /api/me). Off while presenting. */
  can(key: PermKey): boolean {
    return Boolean(this.user()?.perms?.[key]) && !this.ui.presenting();
  }

  /** The tabs the signed-in person sees for a brand (Users page, per brand). No entry = every tab. */
  pagesFor(brand: string): PageKey[] {
    const pages = this.user()?.pages || {};
    const key = Object.keys(pages).find((b) => b.toLowerCase() === (brand || '').trim().toLowerCase());
    return key ? pages[key] : PAGE_KEYS;
  }

  /** Can the person open this tab for the selected brand? With no brand selected, any brand allowing it counts. */
  sees(page: PageKey): boolean {
    const brand = this.ui.focusedBrand();
    if (brand) return this.pagesFor(brand).includes(page);
    const lists = Object.values(this.user()?.pages || {});
    return !lists.length || lists.every((list) => list.includes(page));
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

  async logout(): Promise<void> {
    await this.api.logout();
    this.user.set(null);
    window.location.assign('/login');
  }
}
