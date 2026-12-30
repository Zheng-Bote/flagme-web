import type { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    pathMatch: 'full',
    loadComponent: () => import('./pages/home/home').then((m) => m.HomePage),
  },
  {
    path: 'setup',
    loadComponent: () => import('./pages/setup/setup').then((m) => m.SetupPage),
  },
  {
    path: 'admin/accounts',
    loadComponent: () => import('./pages/accounts/accounts').then((m) => m.AccountsPage),
  },
  {
    path: 'status',
    loadComponent: () => import('./pages/status/status').then((m) => m.StatusPage),
  },
  {
    path: '**',
    redirectTo: '',
  },
];
