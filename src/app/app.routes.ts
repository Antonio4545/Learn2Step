import type { Routes } from '@angular/router';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { AccountService } from './auth/account.service';

const requireRole = (minimum: 'vip' | 'admin') => async () => {
  const router = inject(Router);
  const account = inject(AccountService);
  if (!account.isLoggedIn()) return router.parseUrl('/login');
  const role = await account.getRole();
  if (minimum === 'admin' && role !== 'admin') return router.parseUrl('/home?access=admin');
  if (minimum === 'vip' && role === 'user') return router.parseUrl('/home?access=vip');
  return true;
};

export const routes: Routes = [
  {
    path: 'home',
    loadComponent: () => import('./home/home.page').then((m) => m.HomePage),
  },
  {
    path: 'vip',
    canActivate: [requireRole('vip')],
    loadComponent: () => import('./vip/vip.page').then((m) => m.VipPage),
  },
  {
    path: 'videos',
    loadComponent: () => import('./videos/videos.page').then((m) => m.VideosPage),
  },
  {
    path: 'onboarding',
    loadComponent: () => import('./onboarding/onboarding.page').then((m) => m.OnboardingPage),
  },
  {
    path: 'create-account',
    loadComponent: () => import('./signup/signup.page').then((m) => m.SignupPage),
  },
  {
    path: 'login',
    loadComponent: () => import('./login/login.page').then((m) => m.LoginPage),
  },
  {
    path: 'profile',
    canActivate: [() => inject(AccountService).isLoggedIn() || inject(Router).parseUrl('/login')],
    loadComponent: () => import('./profile/profile.page').then((m) => m.ProfilePage),
  },
  {
    path: 'radio',
    loadComponent: () => import('./radio/radio.page').then((m) => m.RadioPage),
  },
  { path: 'instructors', loadComponent: () => import('./instructors/instructors.page').then((m) => m.InstructorsPage) },
  { path: 'contact', loadComponent: () => import('./contact/contact.page').then((m) => m.ContactPage) },
  { path: 'admin', canActivate: [requireRole('admin')], loadComponent: () => import('./admin/admin.page').then((m) => m.AdminPage) },
  {
    path: '',
    redirectTo: 'onboarding',
    pathMatch: 'full',
  },
];
