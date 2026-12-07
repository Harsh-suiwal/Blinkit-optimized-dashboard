import { Routes } from '@angular/router';
import { authGuard } from './core/auth.guard';
import { AppShellComponent } from './layout/app-shell.component';
import { InventoryPageComponent } from './pages/inventory-page.component';
import { SalesPageComponent } from './pages/sales-page.component';
import { CampaignPageComponent } from './pages/campaign-page.component';
import { BrandOverviewPageComponent } from './pages/brand-overview-page.component';
import { MonthlyPageComponent } from './pages/monthly-page.component';
import { ComingSoonPageComponent } from './pages/coming-soon-page.component';
import { ProfilePageComponent } from './pages/profile-page.component';
import { ProfitPageComponent } from './pages/profit-page.component';
import { UploadsPageComponent } from './pages/uploads-page.component';
import { ReportsPageComponent } from './pages/reports-page.component';
import { notWhilePresentingGuard, presentGuard } from './core/present.guard';
import { permGuard } from './core/perm.guard';
import { StrategyPageComponent } from './pages/strategy-page.component';

export const routes: Routes = [
  {
    path: '',
    component: AppShellComponent,
    canActivate: [authGuard],
    children: [
      { path: '', pathMatch: 'full', redirectTo: 'overview' },
      { path: 'overview', component: BrandOverviewPageComponent },
      { path: 'inventory', component: InventoryPageComponent },
      { path: 'sales-performance', component: SalesPageComponent },
      { path: 'monthly-comparison', component: MonthlyPageComponent },
      { path: 'profile', component: ProfilePageComponent, canActivate: [notWhilePresentingGuard] },
      { path: 'profit', component: ProfitPageComponent, canActivate: [notWhilePresentingGuard, permGuard('profit')] },
      { path: 'strategy', component: StrategyPageComponent },
      // Planned features: each shows a "Coming soon" page until it is built.
      { path: 'reports', component: ReportsPageComponent, canActivate: [notWhilePresentingGuard], data: { title: 'Reports', description: 'Create a client-ready report for one brand: pick the months and sections, then download it as a PDF.' } },
      { path: 'uploads', component: UploadsPageComponent, canActivate: [notWhilePresentingGuard, permGuard('upload')], data: { title: 'Uploads', description: 'One place to upload every report, see what was uploaded for each brand, and undo an upload.' } },
      { path: 'present', canActivate: [presentGuard], children: [] },
      { path: 'platforms/all', component: ComingSoonPageComponent, canActivate: [notWhilePresentingGuard], data: { title: 'All platforms', description: 'One combined view of a brand across Blinkit, Zepto and Flipkart Minutes.' } },
      { path: 'platforms/zepto', component: ComingSoonPageComponent, canActivate: [notWhilePresentingGuard], data: { title: 'Zepto', description: "A brand's Zepto sales, stock and advertising, as soon as Zepto reports can be uploaded." } },
      { path: 'platforms/flipkart-minutes', component: ComingSoonPageComponent, canActivate: [notWhilePresentingGuard], data: { title: 'Flipkart Minutes', description: "A brand's Flipkart Minutes sales, stock and advertising, as soon as its reports can be uploaded." } },
      { path: 'campaign-analysis', component: CampaignPageComponent },
      { path: 'users', loadComponent: () => import('./pages/users-page.component').then((m) => m.UsersPageComponent), canActivate: [permGuard('manageUsers')] }, // own chunk: keeps the initial bundle under the 1 MB budget
    ],
  },
  { path: '**', redirectTo: '' },
];
