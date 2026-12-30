import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthService,
  type LogoutOutcome,
  type TotpFinishOutcome,
  type TotpStartOutcome,
} from '../../auth/auth.service';
import { TotpSetupStep, qrPath } from './totp-setup';

const SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const STARTED: TotpStartOutcome = {
  kind: 'success',
  setup: { secret: SECRET, qrRows: ['110', '001', '101'] },
};

function buttonByText(element: HTMLElement, text: string): HTMLButtonElement | null {
  return (
    Array.from(element.querySelectorAll('button')).find(
      (candidate) => candidate.textContent?.trim() === text,
    ) ?? null
  );
}

describe('TotpSetupStep', () => {
  const startTotp = vi.fn(async (): Promise<TotpStartOutcome> => STARTED);
  const finishTotp = vi.fn(async (_: string): Promise<TotpFinishOutcome> => ({ kind: 'success' }));
  const logout = vi.fn(async (): Promise<LogoutOutcome> => ({ kind: 'success' }));

  beforeEach(async () => {
    startTotp.mockReset().mockResolvedValue(STARTED);
    finishTotp.mockReset().mockResolvedValue({ kind: 'success' });
    logout.mockReset().mockResolvedValue({ kind: 'success' });
    await TestBed.configureTestingModule({
      imports: [TotpSetupStep],
      providers: [{ provide: AuthService, useValue: { startTotp, finishTotp, logout } }],
    }).compileComponents();
  });

  async function open() {
    const fixture = TestBed.createComponent(TotpSetupStep);
    const events: string[] = [];
    fixture.componentRef.setInput('skipLabel', 'Überspringen');
    fixture.componentInstance.finished.subscribe(() => events.push('finished'));
    fixture.componentInstance.skipped.subscribe(() => events.push('skipped'));
    fixture.componentInstance.loggedOut.subscribe(() => events.push('loggedOut'));
    const element = fixture.nativeElement as HTMLElement;
    document.body.append(element);
    const settle = async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const confirm = async (code: string) => {
      const field = element.querySelector<HTMLInputElement>('#totp-setup-code')!;
      field.value = code;
      field.dispatchEvent(new Event('input'));
      buttonByText(element, 'Code bestätigen')!.click();
      await settle();
    };
    await settle();
    return { element, events, settle, confirm };
  }

  it('draws dark modules as bars inside the quiet zone', () => {
    expect(qrPath(['110', '001', '101'])).toBe('M4 4h2v1h-2zM6 5h1v1h-1zM4 6h1v1h-1zM6 6h1v1h-1z');
  });

  it('shows the QR code with a name and the secret as text, and focuses the heading', async () => {
    const { element } = await open();

    const image = element.querySelector('svg')!;
    expect(image.getAttribute('role')).toBe('img');
    expect(image.getAttribute('aria-label')).toContain('QR-Code');
    expect(image.getAttribute('viewBox')).toBe('0 0 11 11');
    expect(element.querySelector('[data-testid="secret"]')?.textContent?.trim()).toBe(SECRET);
    expect(document.activeElement).toBe(element.querySelector('h2'));
    expect(startTotp).toHaveBeenCalledOnce();
  });

  it('confirms with the digits only', async () => {
    const { events, confirm } = await open();
    await confirm(' 123 456 ');

    expect(finishTotp).toHaveBeenCalledExactlyOnceWith('123456');
    expect(events).toEqual(['finished']);
  });

  it('keeps the QR code after a wrong code and leads back to the field', async () => {
    finishTotp.mockResolvedValueOnce({ kind: 'code-invalid' });
    const { element, events, confirm } = await open();
    await confirm('000000');

    const field = element.querySelector('#totp-setup-code')!;
    const alert = element.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain('Der Code stimmt nicht');
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(field.getAttribute('aria-describedby')).toContain(alert.id);
    expect(document.activeElement).toBe(field);
    expect(element.querySelector('svg')).not.toBeNull();
    expect(events).toEqual([]);

    await confirm('123456');
    expect(events).toEqual(['finished']);
    expect(startTotp).toHaveBeenCalledOnce();
  });

  it('does not ask the server about something that is no code', async () => {
    const { element, confirm } = await open();
    await confirm('12345');

    expect(finishTotp).not.toHaveBeenCalled();
    expect(element.querySelector('[role="alert"]')).not.toBeNull();
  });

  it('can be skipped', async () => {
    const { element, events } = await open();
    buttonByText(element, 'Überspringen')!.click();

    expect(events).toEqual(['skipped']);
    expect(finishTotp).not.toHaveBeenCalled();
  });

  it('asks for a new login when the last one is too old', async () => {
    startTotp.mockResolvedValue({ kind: 'login-too-old' });
    const { element, events, settle } = await open();

    expect(element.querySelector('[role="alert"]')?.textContent).toContain('melde dich neu an');
    expect(element.querySelector('svg')).toBeNull();
    buttonByText(element, 'Neu anmelden')!.click();
    await settle();
    expect(logout).toHaveBeenCalledOnce();
    expect(events).toEqual(['loggedOut']);
  });

  it('hides a QR code that no longer counts and offers a new one', async () => {
    finishTotp.mockResolvedValue({ kind: 'not-allowed' });
    const { element, settle, confirm } = await open();
    await confirm('123456');

    expect(element.textContent).not.toContain(SECRET.slice(0, 4));
    expect(element.querySelector('svg')).toBeNull();
    buttonByText(element, 'Neu beginnen')!.click();
    await settle();
    expect(startTotp).toHaveBeenCalledTimes(2);
    expect(element.querySelector('svg')).not.toBeNull();
  });

  it('offers another try when the service is unavailable', async () => {
    startTotp.mockResolvedValueOnce({ kind: 'unavailable' });
    const { element, settle } = await open();

    expect(element.querySelector('[role="alert"]')?.textContent).toContain('nicht erreichbar');
    buttonByText(element, 'Neu beginnen')!.click();
    await settle();
    expect(element.querySelector('svg')).not.toBeNull();
  });

  it('keeps the QR code when there were too many requests', async () => {
    finishTotp.mockResolvedValueOnce({ kind: 'rate-limited' });
    const { element, events, confirm } = await open();
    await confirm('123456');
    expect(element.querySelector('[role="alert"]')?.textContent).toContain('zu viele Anfragen');
    expect(element.querySelector('svg')).not.toBeNull();

    await confirm('123456');
    expect(events).toEqual(['finished']);
  });
});
