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

function stateOf(element: HTMLElement, component: string): string | undefined {
  return element
    .querySelector(
      `[data-component="${component}"] [data-slot="badge"], [data-component="${component}"] [hlmBadge]`,
    )
    ?.textContent?.trim();
}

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
    expect(stateOf(element, 'api')).toBe('gesund');
    expect(stateOf(element, 'iam')).toBe('nicht gesund');
    expect(stateOf(element, 'db')).toBe('unbekannt');
    expect(healthService.start).toHaveBeenCalled();
  });

  it('updates the displayed states when health changes', async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();

    health.set({ api: 'unhealthy', iam: 'unknown', db: 'healthy' });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(stateOf(element, 'api')).toBe('nicht gesund');
    expect(stateOf(element, 'iam')).toBe('unbekannt');
    expect(stateOf(element, 'db')).toBe('gesund');
  });
});
