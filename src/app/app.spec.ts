import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';
import { App } from './app';

describe('App', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter([])],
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
  });
});
