import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthService,
  type AuthOutcome,
  type LogoutOutcome,
  type MeOutcome,
  type TotpStartOutcome,
} from '../../auth/auth.service';
import { HomePage } from './home';

const USER_ID = '22222222-2222-4222-8222-222222222222';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

function buttonByText(element: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(element.querySelectorAll('button')).find(
    (candidate) => candidate.textContent?.trim() === text,
  );
  if (!button) {
    throw new Error(`Knopf nicht gefunden: ${text}`);
  }
  return button;
}

async function settle(fixture: { detectChanges: () => void }): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await Promise.resolve();
  }
  fixture.detectChanges();
}

describe('HomePage', () => {
  const me = vi.fn(async (): Promise<MeOutcome> => ({ kind: 'unauthenticated' }));
  const login = vi.fn(async (): Promise<AuthOutcome> => ({ kind: 'cancelled' }));
  const logout = vi.fn(async (): Promise<LogoutOutcome> => ({ kind: 'success' }));
  const loginWithTotp = vi.fn(async (_name: string, _code: string): Promise<AuthOutcome> => ({
    kind: 'rejected',
  }));
  const startTotp = vi.fn(async (): Promise<TotpStartOutcome> => ({ kind: 'login-too-old' }));
  const finishTotp = vi.fn(async () => ({ kind: 'success' }) as const);
  const account = signal<{ userId: string; permissions: string[]; hasTotp: boolean } | null>(null);
  const authService = {
    me,
    login,
    logout,
    setup: vi.fn(),
    loginWithTotp,
    startTotp,
    finishTotp,
    account,
  };

  beforeEach(async () => {
    account.set(null);
    loginWithTotp.mockReset().mockResolvedValue({ kind: 'rejected' });
    startTotp.mockReset().mockResolvedValue({ kind: 'login-too-old' });
    me.mockReset();
    me.mockResolvedValue({ kind: 'unauthenticated' });
    login.mockReset();
    login.mockResolvedValue({ kind: 'cancelled' });
    logout.mockReset();
    logout.mockResolvedValue({ kind: 'success' });

    await TestBed.configureTestingModule({
      imports: [HomePage],
      providers: [{ provide: AuthService, useValue: authService }],
    }).compileComponents();
  });

  async function createWithMe(result: MeOutcome) {
    me.mockResolvedValue(result);
    const fixture = TestBed.createComponent(HomePage);
    await settle(fixture);
    return fixture;
  }

  it('shows a neutral loading state while me is pending', async () => {
    const pending = deferred<MeOutcome>();
    me.mockReturnValue(pending.promise);

    const fixture = TestBed.createComponent(HomePage);
    fixture.detectChanges();
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelectorAll('h1')).toHaveLength(1);
    expect(element.querySelector('[role="status"]')?.textContent).toContain('Anmeldung');
    expect(element.textContent).not.toContain('Mit Passkey anmelden');
    expect(element.textContent).not.toContain('abgemeldet');

    pending.resolve({ kind: 'unauthenticated' });
    await settle(fixture);
    expect(element.textContent).toContain('Mit Passkey anmelden');
  });

  it('shows the account id and logout button when me returns 200', async () => {
    const fixture = await createWithMe({ kind: 'authenticated', userId: USER_ID });
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('[role="status"]')?.textContent?.trim()).toBe(
      'Du bist angemeldet.',
    );
    expect(element.textContent).toContain(USER_ID);
    expect(buttonByText(element, 'Abmelden').type).toBe('button');
  });

  it('shows the passkey login button when me returns 401', async () => {
    const fixture = await createWithMe({ kind: 'unauthenticated' });
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelectorAll('h1')).toHaveLength(1);
    const button = buttonByText(element, 'Mit Passkey anmelden');
    expect(button.type).toBe('button');
    expect(element.textContent).not.toContain('Du bist angemeldet.');
  });

  it('shows the unavailable message and retries me on click', async () => {
    me.mockResolvedValueOnce({ kind: 'unavailable' });
    const fixture = TestBed.createComponent(HomePage);
    await settle(fixture);
    const element = fixture.nativeElement as HTMLElement;

    expect(element.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      'Der Dienst ist gerade nicht erreichbar.',
    );
    const retry = buttonByText(element, 'Erneut versuchen');
    expect(retry.type).toBe('button');

    const pending = deferred<MeOutcome>();
    me.mockReturnValueOnce(pending.promise);
    retry.click();
    fixture.detectChanges();

    expect(element.querySelector('[role="status"]')?.textContent).toContain('Anmeldung');
    expect(element.textContent).not.toContain('Mit Passkey anmelden');

    pending.resolve({ kind: 'authenticated', userId: USER_ID });
    await settle(fixture);
    expect(element.textContent).toContain('Du bist angemeldet.');
  });

  it('shows the rejected message after a rejected login', async () => {
    const fixture = await createWithMe({ kind: 'unauthenticated' });
    login.mockResolvedValue({ kind: 'rejected' });
    const element = fixture.nativeElement as HTMLElement;

    buttonByText(element, 'Mit Passkey anmelden').click();
    await settle(fixture);

    expect(element.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      'Die Anmeldung hat nicht geklappt.',
    );
    expect(buttonByText(element, 'Mit Passkey anmelden')).toBeDefined();
  });

  it('shows the cancelled message after an aborted login', async () => {
    const fixture = await createWithMe({ kind: 'unauthenticated' });
    login.mockResolvedValue({ kind: 'cancelled' });
    const element = fixture.nativeElement as HTMLElement;

    buttonByText(element, 'Mit Passkey anmelden').click();
    await settle(fixture);

    expect(element.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      'Anmeldung abgebrochen.',
    );
  });

  it('switches to authenticated after a successful login', async () => {
    const fixture = await createWithMe({ kind: 'unauthenticated' });
    login.mockResolvedValue({ kind: 'success', userId: USER_ID });
    const element = fixture.nativeElement as HTMLElement;

    buttonByText(element, 'Mit Passkey anmelden').click();
    await settle(fixture);

    expect(element.textContent).toContain('Du bist angemeldet.');
    expect(element.textContent).toContain(USER_ID);
  });

  it('starts only one login when the button is clicked twice', async () => {
    const fixture = await createWithMe({ kind: 'unauthenticated' });
    const pending = deferred<AuthOutcome>();
    login.mockReturnValue(pending.promise);
    const element = fixture.nativeElement as HTMLElement;
    const button = buttonByText(element, 'Mit Passkey anmelden');

    button.click();
    button.click();
    fixture.detectChanges();

    expect(login).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);

    pending.resolve({ kind: 'cancelled' });
    await settle(fixture);
    expect(buttonByText(element, 'Mit Passkey anmelden').disabled).toBe(false);
  });

  it('switches to unauthenticated after a successful logout', async () => {
    const fixture = await createWithMe({ kind: 'authenticated', userId: USER_ID });
    logout.mockResolvedValue({ kind: 'success' });
    const element = fixture.nativeElement as HTMLElement;

    const button = buttonByText(element, 'Abmelden');
    expect(button.type).toBe('button');
    button.click();
    await settle(fixture);

    expect(element.textContent).not.toContain('Du bist angemeldet.');
    expect(buttonByText(element, 'Mit Passkey anmelden')).toBeDefined();
  });

  it('stays authenticated and shows a message when logout fails', async () => {
    const fixture = await createWithMe({ kind: 'authenticated', userId: USER_ID });
    logout.mockResolvedValue({ kind: 'unavailable' });
    const element = fixture.nativeElement as HTMLElement;

    buttonByText(element, 'Abmelden').click();
    await settle(fixture);

    expect(element.textContent).toContain('Du bist angemeldet.');
    expect(element.textContent).toContain(USER_ID);
    expect(element.querySelector('[role="alert"]')?.textContent?.trim()).toBe(
      'Das Abmelden hat nicht geklappt.',
    );
    expect(buttonByText(element, 'Abmelden')).toBeDefined();
  });

  function fill(element: HTMLElement, name: string, code: string): void {
    for (const [selector, value] of [
      ['#login-user-name', name],
      ['#login-code', code],
    ]) {
      const field = element.querySelector<HTMLInputElement>(selector)!;
      field.value = value;
      field.dispatchEvent(new Event('input'));
    }
  }

  it('logs in with user name and code', async () => {
    const fixture = await createWithMe({ kind: 'unauthenticated' });
    loginWithTotp.mockResolvedValue({ kind: 'success', userId: USER_ID });
    const element = fixture.nativeElement as HTMLElement;
    for (const id of ['login-user-name', 'login-code']) {
      expect(element.querySelector(`label[for="${id}"]`)).not.toBeNull();
    }

    fill(element, ' eva ', '123 456');
    buttonByText(element, 'Mit Code anmelden').click();
    await settle(fixture);

    expect(loginWithTotp).toHaveBeenCalledExactlyOnceWith('eva', '123456');
    expect(element.textContent).toContain('Du bist angemeldet.');
  });

  it('explains after a rejected code that only waiting or the passkey helps', async () => {
    const fixture = await createWithMe({ kind: 'unauthenticated' });
    const element = fixture.nativeElement as HTMLElement;

    fill(element, 'eva', '123456');
    buttonByText(element, 'Mit Code anmelden').click();
    await settle(fixture);

    const alert = element.querySelector('[role="alert"]')?.textContent;
    expect(alert).toContain('hilft nur Warten');
    expect(alert).toContain('Passkey');
    expect(element.querySelector<HTMLInputElement>('#login-code')?.value).toBe('');
    expect(element.querySelector<HTMLInputElement>('#login-user-name')?.value).toBe('eva');
  });

  it('does not send an incomplete login', async () => {
    const fixture = await createWithMe({ kind: 'unauthenticated' });
    const element = fixture.nativeElement as HTMLElement;
    document.body.append(element);

    fill(element, 'eva', '12345');
    buttonByText(element, 'Mit Code anmelden').click();
    await settle(fixture);

    expect(loginWithTotp).not.toHaveBeenCalled();
    const code = element.querySelector('#login-code');
    expect(code?.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(code);
  });

  it('offers TOTP only to an account without it', async () => {
    account.set({ userId: USER_ID, permissions: [], hasTotp: true });
    const fixture = await createWithMe({ kind: 'authenticated', userId: USER_ID });
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).not.toContain('Authenticator-App einrichten');

    account.set({ userId: USER_ID, permissions: [], hasTotp: false });
    await settle(fixture);
    startTotp.mockResolvedValue({
      kind: 'success',
      setup: { secret: 'GEZDGNBV', qrRows: ['1'] },
    });
    buttonByText(element, 'Authenticator-App einrichten').click();
    await settle(fixture);
    await settle(fixture);
    expect(element.querySelector('app-totp-setup svg')).not.toBeNull();

    buttonByText(element, 'Abbrechen').click();
    await settle(fixture);
    expect(element.querySelector('app-totp-setup')).toBeNull();
    expect(buttonByText(element, 'Authenticator-App einrichten')).toBeDefined();
  });

  it('returns to the login when setting up TOTP needs a new one', async () => {
    account.set({ userId: USER_ID, permissions: [], hasTotp: false });
    const fixture = await createWithMe({ kind: 'authenticated', userId: USER_ID });
    const element = fixture.nativeElement as HTMLElement;
    buttonByText(element, 'Authenticator-App einrichten').click();
    await settle(fixture);
    await settle(fixture);
    buttonByText(element, 'Neu anmelden').click();
    await settle(fixture);
    await settle(fixture);

    expect(logout).toHaveBeenCalledOnce();
    expect(buttonByText(element, 'Mit Passkey anmelden')).toBeDefined();
  });

  it('explains too many requests when loading, logging in and logging out', async () => {
    const alert = (fixture: { nativeElement: HTMLElement }) =>
      fixture.nativeElement.querySelector('[role="alert"]')?.textContent;
    const loading = await createWithMe({ kind: 'rate-limited' });
    expect(alert(loading)).toContain('zu viele Anfragen');
    expect(buttonByText(loading.nativeElement, 'Erneut versuchen')).toBeDefined();

    login.mockResolvedValue({ kind: 'rate-limited' });
    const loggingIn = await createWithMe({ kind: 'unauthenticated' });
    buttonByText(loggingIn.nativeElement, 'Mit Passkey anmelden').click();
    await settle(loggingIn);
    expect(alert(loggingIn)).toContain('zu viele Anfragen');

    logout.mockResolvedValue({ kind: 'rate-limited' });
    const loggingOut = await createWithMe({ kind: 'authenticated', userId: USER_ID });
    buttonByText(loggingOut.nativeElement, 'Abmelden').click();
    await settle(loggingOut);
    expect(alert(loggingOut)).toContain('zu viele Anfragen');
  });
});
