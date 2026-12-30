import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { AuthService } from './auth/auth.service';

describe('App', () => {
  const permissions = signal<string[]>([]);
  const auth = {
    me: vi.fn(async () => ({ kind: 'unauthenticated' })),
    can: (name: string) => permissions().includes(name),
  };

  beforeEach(async () => {
    permissions.set([]);
    auth.me.mockClear();
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }],
    }).compileComponents();
  });

  it('renders the navigation with Start and Status and a router outlet', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    const nav = element.querySelector('nav');
    expect(nav?.getAttribute('aria-label')).toBe('Hauptnavigation');

    const links = Array.from(element.querySelectorAll('a'));
    expect(links.map((link) => link.textContent?.trim())).toEqual(['Start', 'Status']);
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/', '/status']);
    expect(element.querySelector('router-outlet')).not.toBeNull();
    expect(auth.me).toHaveBeenCalledOnce();
  });

  it('shows Konten only with user.read', async () => {
    const fixture = TestBed.createComponent(App);
    const element = fixture.nativeElement as HTMLElement;
    const link = () => element.querySelector('a[href="/admin/accounts"]');

    permissions.set(['media.view']);
    await fixture.whenStable();
    expect(link()).toBeNull();

    permissions.set(['user.read']);
    await fixture.whenStable();
    expect(link()?.textContent?.trim()).toBe('Konten');
  });
});
