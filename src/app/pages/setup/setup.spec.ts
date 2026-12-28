import { Location } from '@angular/common';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService, type AuthOutcome } from '../../auth/auth.service';
import { SetupPage } from './setup';

const USER_ID = '22222222-2222-4222-8222-222222222222';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function buttonByText(element: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    Array.from(element.querySelectorAll('button')).find(
      (candidate) => candidate.textContent?.trim() === text,
    ) ?? null
  );
}

async function settle(fixture: { detectChanges: () => void }): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  fixture.detectChanges();
}

function storageContent(storage: Storage): string {
  const entries: string[] = [];
  for (let i = 0; i < storage.length; i += 1) {
    const key = storage.key(i);
    if (key !== null) {
      entries.push(`${key}=${storage.getItem(key) ?? ''}`);
    }
  }
  return entries.join('\n');
}

@Component({ template: 'Startseite' })
class HomeStub {}

async function open(url: string) {
  const harness = await RouterTestingHarness.create(url);
  await settle(harness);
  return harness;
}

describe('SetupPage', () => {
  const setup = vi.fn(async (_token: string): Promise<AuthOutcome> => ({ kind: 'cancelled' }));
  const authService = { setup, me: vi.fn(), login: vi.fn(), logout: vi.fn() };

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    setup.mockReset();
    setup.mockResolvedValue({ kind: 'cancelled' });

    await TestBed.configureTestingModule({
      imports: [SetupPage],
      providers: [
        { provide: AuthService, useValue: authService },
        provideRouter([
          { path: 'setup', component: SetupPage },
          { path: '', component: HomeStub },
        ]),
      ],
    }).compileComponents();
  });

  it('removes the fragment immediately and keeps the token out of HTML and storage', async () => {
    const token = 'geheim-token-123';

    const fixture = await open(`/setup#token=${token}`);
    const element = fixture.routeNativeElement as HTMLElement;

    expect(TestBed.inject(Location).path(true)).toBe('/setup');
    expect(TestBed.inject(Router).url).toBe('/setup');
    expect(setup).not.toHaveBeenCalled();
    expect(element.innerHTML).not.toContain(token);
    expect(element.textContent).not.toContain(token);
    expect(storageContent(localStorage)).not.toContain(token);
    expect(storageContent(sessionStorage)).not.toContain(token);
    expect(JSON.stringify(TestBed.inject(Location).getState())).not.toContain(token);

    const button = buttonByText(element, 'Passkey einrichten');
    expect(button?.type).toBe('button');
  });

  it('shows a hint without a token and offers no button', async () => {
    const fixture = await open('/setup');
    const element = fixture.routeNativeElement as HTMLElement;

    expect(element.querySelectorAll('h1')).toHaveLength(1);
    expect(element.querySelector('h1')?.textContent).toContain('Passkey einrichten');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('vollständige Link');
    expect(buttonByText(element, 'Passkey einrichten')).toBeNull();
    expect(setup).not.toHaveBeenCalled();
  });

  it('runs setup on click and navigates to / after success', async () => {
    setup.mockResolvedValue({ kind: 'success', userId: USER_ID });
    const fixture = await open('/setup#token=setup-token');
    const element = fixture.routeNativeElement as HTMLElement;

    const button = buttonByText(element, 'Passkey einrichten');
    expect(button?.type).toBe('button');
    button?.click();
    await settle(fixture);

    expect(setup).toHaveBeenCalledOnce();
    expect(setup).toHaveBeenCalledWith('setup-token');
    expect(TestBed.inject(Router).url).toBe('/');
  });

  it('shows the invalid-link message and offers no retry', async () => {
    setup.mockResolvedValue({ kind: 'link-invalid' });
    const fixture = await open('/setup#token=setup-token');
    const element = fixture.routeNativeElement as HTMLElement;

    buttonByText(element, 'Passkey einrichten')?.click();
    await settle(fixture);

    expect(element.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      'Dieser Link gilt nicht oder nicht mehr.',
    );
    expect(buttonByText(element, 'Passkey einrichten')).toBeNull();
    expect(setup).toHaveBeenCalledOnce();
  });

  it('accepts a new link in the same tab', async () => {
    setup.mockResolvedValue({ kind: 'link-invalid' });
    const fixture = await open('/setup#token=alt');
    const element = fixture.routeNativeElement as HTMLElement;
    buttonByText(element, 'Passkey einrichten')?.click();
    await settle(fixture);
    expect(buttonByText(element, 'Passkey einrichten')).toBeNull();

    for (const token of ['neu', 'neu']) {
      setup.mockClear();
      await TestBed.inject(Router).navigateByUrl(`/setup#token=${token}`);
      await settle(fixture);
      expect(TestBed.inject(Location).path(true)).toBe('/setup');
      buttonByText(element, 'Passkey einrichten')?.click();
      await settle(fixture);
      expect(setup).toHaveBeenCalledExactlyOnceWith(token);
    }
  });

  it('allows a retry with the same token after cancellation and SETUP_FAILED', async () => {
    setup.mockResolvedValueOnce({ kind: 'cancelled' }).mockResolvedValueOnce({ kind: 'rejected' });
    const fixture = await open('/setup#token=setup-token');
    const element = fixture.routeNativeElement as HTMLElement;

    buttonByText(element, 'Passkey einrichten')?.click();
    await settle(fixture);

    expect(setup).toHaveBeenNthCalledWith(1, 'setup-token');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('abgebrochen');
    const retry = buttonByText(element, 'Passkey einrichten');
    expect(retry?.disabled).toBe(false);

    retry?.click();
    await settle(fixture);

    expect(setup).toHaveBeenCalledTimes(2);
    expect(setup).toHaveBeenNthCalledWith(2, 'setup-token');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('nicht geklappt');
    expect(TestBed.inject(Router).url).toBe('/setup');
  });

  it('starts only one flow when the button is clicked twice', async () => {
    const pending = deferred<AuthOutcome>();
    setup.mockReturnValue(pending.promise);
    const fixture = await open('/setup#token=setup-token');
    const element = fixture.routeNativeElement as HTMLElement;
    const button = buttonByText(element, 'Passkey einrichten');

    button?.click();
    button?.click();
    fixture.detectChanges();

    expect(setup).toHaveBeenCalledOnce();
    expect(button?.disabled).toBe(true);

    pending.resolve({ kind: 'cancelled' });
    await settle(fixture);
    expect(buttonByText(element, 'Passkey einrichten')?.disabled).toBe(false);
  });
});
