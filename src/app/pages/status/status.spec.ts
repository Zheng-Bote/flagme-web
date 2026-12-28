import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HealthService, type Health } from '../../health.service';
import { StatusPage } from './status';

const INITIAL_HEALTH: Health = {
  api: 'healthy',
  iam: 'unhealthy',
  db: 'unknown',
  webauthn: 'healthy',
};

function stateOf(element: HTMLElement, component: string): string | undefined {
  return element
    .querySelector(
      `[data-component="${component}"] [data-slot="badge"], [data-component="${component}"] [hlmBadge]`,
    )
    ?.textContent?.trim();
}

describe('StatusPage', () => {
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
      imports: [StatusPage],
      providers: [{ provide: HealthService, useValue: healthService }],
    }).compileComponents();
  });

  it('renders FlagMe, the German state labels and the webauthn row', async () => {
    const fixture = TestBed.createComponent(StatusPage);
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelectorAll('h1')).toHaveLength(1);
    expect(element.querySelector('h1')?.textContent).toContain('FlagMe');
    expect(element.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(stateOf(element, 'api')).toBe('gesund');
    expect(stateOf(element, 'iam')).toBe('nicht gesund');
    expect(stateOf(element, 'db')).toBe('unbekannt');
    expect(stateOf(element, 'webauthn')).toBe('gesund');
    expect(element.querySelector('[data-component="webauthn"]')?.textContent).toContain(
      'Passkey-Prüfung',
    );
    expect(healthService.start).toHaveBeenCalled();
  });

  it('updates the displayed states when health changes', async () => {
    const fixture = TestBed.createComponent(StatusPage);
    await fixture.whenStable();

    health.set({ api: 'unhealthy', iam: 'unknown', db: 'healthy', webauthn: 'unknown' });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(stateOf(element, 'api')).toBe('nicht gesund');
    expect(stateOf(element, 'iam')).toBe('unbekannt');
    expect(stateOf(element, 'db')).toBe('gesund');
    expect(stateOf(element, 'webauthn')).toBe('unbekannt');
  });

  it('stops polling when the page is left', async () => {
    const fixture = TestBed.createComponent(StatusPage);
    await fixture.whenStable();
    expect(healthService.stop).not.toHaveBeenCalled();

    fixture.destroy();

    expect(healthService.stop).toHaveBeenCalledOnce();
  });
});
