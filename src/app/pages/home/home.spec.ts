import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthService,
  type AuthOutcome,
  type LogoutOutcome,
  type MeOutcome,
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
  const authService = { me, login, logout, setup: vi.fn() };

  beforeEach(async () => {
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
});
