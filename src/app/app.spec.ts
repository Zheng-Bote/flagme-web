import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './app';
import { HealthService, type Health } from './health.service';

const INITIAL_HEALTH: Health = {
  api: 'healthy',
  iam: 'unhealthy',
  db: 'unknown',
};

describe('App', () => {
  const health = signal<Health>(INITIAL_HEALTH);
  const healthService = {
    health: health.asReadonly(),
    start: vi.fn(),
    stop: vi.fn(),
  };

  beforeEach(async () => {
    health.set(INITIAL_HEALTH);
    healthService.start.mockClear();
    healthService.stop.mockClear();

    await TestBed.configureTestingModule({
      imports: [App],
      providers: [{ provide: HealthService, useValue: healthService }],
    }).compileComponents();
  });

  it('renders FlagMe and the German state labels', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('h1')?.textContent).toContain('FlagMe');
    expect(element.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(element.querySelector('[data-component="api"]')?.textContent).toContain('gesund');
    expect(element.querySelector('[data-component="iam"]')?.textContent).toContain('nicht gesund');
    expect(element.querySelector('[data-component="db"]')?.textContent).toContain('unbekannt');
    expect(healthService.start).toHaveBeenCalled();
  });

  it('updates the displayed states when health changes', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();

    health.set({ api: 'unhealthy', iam: 'unknown', db: 'healthy' });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('[data-component="api"]')?.textContent).toContain('nicht gesund');
    expect(element.querySelector('[data-component="iam"]')?.textContent).toContain('unbekannt');
    expect(element.querySelector('[data-component="db"]')?.textContent).toContain('gesund');
  });
});
