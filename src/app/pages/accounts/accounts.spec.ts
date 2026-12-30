import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type Account,
  type AccountPage,
  AccountsService,
  type Group,
  type Outcome,
} from '../../accounts/accounts.service';
import { AuthService, type MeOutcome } from '../../auth/auth.service';
import { AccountsPage } from './accounts';

const ADMIN: Account = {
  id: 'a-1',
  userName: 'chef',
  displayName: 'Chefin',
  status: 'active',
  role: 'admin',
  groupIds: [],
  hasPasskey: true,
};
const EVA: Account = {
  id: 'a-2',
  userName: 'eva',
  displayName: 'Eva',
  status: 'active',
  role: 'viewer',
  groupIds: ['g-1'],
  hasPasskey: false,
};
const GROUPS: Group[] = [
  { id: 'g-1', name: 'Familie' },
  { id: 'g-2', name: 'Verein' },
];
const LINK = { url: 'http://localhost:4200/setup#token=geheim', expiresAt: '2026-12-31T12:00:00Z' };

describe('AccountsPage', () => {
  const permissions = signal<string[]>([]);
  const auth = {
    me: vi.fn<() => Promise<MeOutcome>>(),
    can: (name: string) => permissions().includes(name),
    account: () => ({ userId: ADMIN.id, permissions: permissions() }),
  };
  const service = {
    list: vi.fn<AccountsService['list']>(),
    groups: vi.fn<AccountsService['groups']>(),
    create: vi.fn<AccountsService['create']>(),
    update: vi.fn<AccountsService['update']>(),
    createSetupLink: vi.fn<AccountsService['createSetupLink']>(),
    resetFactors: vi.fn<AccountsService['resetFactors']>(),
    createGroup: vi.fn<AccountsService['createGroup']>(),
  };
  let fixture: ComponentFixture<AccountsPage>;
  let element: HTMLElement;

  const page = (accounts: Account[], total = accounts.length): Outcome<AccountPage> => ({
    kind: 'success',
    value: { accounts, total },
  });

  beforeEach(() => {
    vi.resetAllMocks();
    permissions.set(['user.read', 'user.manage']);
    auth.me.mockResolvedValue({ kind: 'authenticated', userId: ADMIN.id });
    service.list.mockResolvedValue(page([ADMIN, EVA]));
    service.groups.mockResolvedValue({ kind: 'success', value: GROUPS });
    TestBed.configureTestingModule({
      imports: [AccountsPage],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: AccountsService, useValue: service },
      ],
    });
  });

  afterEach(() => {
    fixture.nativeElement.remove();
    Reflect.deleteProperty(navigator, 'clipboard');
  });

  async function settle(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await fixture.whenStable();
  }

  async function show(): Promise<void> {
    fixture = TestBed.createComponent(AccountsPage);
    element = fixture.nativeElement as HTMLElement;
    // Nur im Dokument lässt sich der Fokus prüfen.
    document.body.append(element);
    await settle();
  }

  const text = () => element.textContent ?? '';
  const alert = () => element.querySelector('[role=alert]')?.textContent?.trim();

  function button(name: string): HTMLButtonElement | undefined {
    return Array.from(element.querySelectorAll('button')).find(
      (candidate) =>
        (candidate.getAttribute('aria-label') ?? candidate.textContent)?.trim() === name,
    );
  }

  async function click(name: string): Promise<void> {
    const found = button(name);
    expect(found, name).toBeDefined();
    found?.click();
    await settle();
  }

  function enter(selector: string, value: string, event = 'input'): void {
    const field = element.querySelector<HTMLInputElement | HTMLSelectElement>(selector);
    expect(field, selector).not.toBeNull();
    field!.value = value;
    field!.dispatchEvent(new Event(event));
  }

  it('asks for no account data without user.read', async () => {
    permissions.set(['media.view']);
    await show();
    expect(alert()).toBe('Dafür fehlt dir die Berechtigung.');
    expect(service.list).not.toHaveBeenCalled();
    expect(service.groups).not.toHaveBeenCalled();
    expect(element.querySelector('li, form, input')).toBeNull();
  });

  it('asks for no account data without a session', async () => {
    auth.me.mockResolvedValue({ kind: 'unauthenticated' });
    await show();
    expect(alert()).toContain('Du bist nicht angemeldet.');
    expect(service.list).not.toHaveBeenCalled();
  });

  it('lists accounts with role, status and groups', async () => {
    await show();
    const eva = element.querySelector('[data-account=eva]')?.textContent;
    for (const part of ['Eva', 'Viewer', 'Aktiv', 'Ohne Passkey', 'Familie']) {
      expect(eva).toContain(part);
    }
    expect(button('Neuer Link für Eva')).toBeDefined();
    expect(button('Neuer Link für Chefin')).toBeUndefined();
  });

  it('offers no changes without user.manage', async () => {
    permissions.set(['user.read']);
    await show();
    expect(text()).toContain('Chefin');
    expect(element.querySelector('button, form')).toBeNull();
  });

  it('turns pages', async () => {
    service.list.mockResolvedValue(page([ADMIN], 51));
    await show();
    expect(button('Zurück')?.disabled).toBe(true);
    await click('Weiter');
    expect(service.list).toHaveBeenLastCalledWith(50);
    expect(button('Weiter')?.disabled).toBe(true);
    expect(document.activeElement?.textContent).toContain('Alle Konten');
  });

  it('creates an account and shows its link until it is closed', async () => {
    service.create.mockResolvedValue({
      kind: 'success',
      value: { account: EVA, setupLink: LINK },
    });
    await show();
    enter('#user-name', 'eva');
    enter('#display-name', ' Eva ');
    enter('#new-role', 'editor', 'change');
    element.querySelector<HTMLInputElement>('form app-group-picker input')?.click();
    await click('Konto anlegen');

    expect(service.create).toHaveBeenCalledExactlyOnceWith({
      userName: 'eva',
      displayName: 'Eva',
      role: 'editor',
      groupIds: ['g-1'],
    });
    const field = element.querySelector<HTMLInputElement>('input[readonly]');
    expect(field?.value).toBe(LINK.url);
    expect(document.activeElement?.textContent).toContain('Einrichtungslink für Eva');
    expect(element.querySelector<HTMLInputElement>('#user-name')?.value).toBe('');

    await click('Schließen');
    expect(element.querySelector('input[readonly]')).toBeNull();
    expect(element.innerHTML).not.toContain('geheim');
  });

  it('keeps the link when reloading the list fails', async () => {
    service.createSetupLink.mockResolvedValue({ kind: 'success', value: LINK });
    service.create.mockResolvedValue({ kind: 'success', value: { account: EVA, setupLink: LINK } });
    await show();
    service.list.mockResolvedValue({ kind: 'unavailable' });
    enter('#user-name', 'eva');
    enter('#display-name', 'Eva');
    await click('Konto anlegen');
    expect(element.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(LINK.url);
    expect(alert()).toBe('Der Dienst ist gerade nicht erreichbar.');
  });

  it('keeps link and page when paging fails', async () => {
    service.createSetupLink.mockResolvedValue({ kind: 'success', value: LINK });
    service.list.mockResolvedValue(page([ADMIN, EVA], 51));
    await show();
    await click('Neuer Link für Eva');
    service.list.mockResolvedValue({ kind: 'unavailable' });
    await click('Weiter');
    expect(alert()).toBe('Der Dienst ist gerade nicht erreichbar.');
    expect(element.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(LINK.url);
    expect(text()).toContain('Chefin');
    expect(button('Zurück')?.disabled).toBe(true);
  });

  it('closes the link of an account that is no longer active, but no other link', async () => {
    const other: Account = { ...EVA, id: 'a-3', userName: 'ben', displayName: 'Ben' };
    service.list.mockResolvedValue(page([ADMIN, EVA, other]));
    service.createSetupLink.mockResolvedValue({ kind: 'success', value: LINK });
    await show();
    await click('Neuer Link für Eva');
    const link = () => element.querySelector('input[readonly]');

    for (const [account, change, open] of [
      [other, { status: 'locked' }, true],
      [EVA, { role: 'editor' }, true],
      [EVA, { status: 'disabled' }, false],
    ] as const) {
      service.update.mockResolvedValue({ kind: 'success', value: { ...account, ...change } });
      const [[field, value]] = Object.entries(change);
      await click(`${account.displayName} bearbeiten`);
      enter(`app-account-editor [formControlName=${field}]`, value, 'change');
      await click('Speichern');
      expect(link() !== null, `${account.displayName} ${value}`).toBe(open);
    }
  });

  it('ignores cancelling while a save is running', async () => {
    for (const [outcome, open] of [
      [{ kind: 'unavailable' }, true],
      [{ kind: 'success', value: { ...EVA, role: 'editor' } }, false],
    ] as const) {
      let finish!: (value: Outcome<Account>) => void;
      service.update.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      await show();
      await click('Eva bearbeiten');
      enter('app-account-editor [formControlName=role]', 'editor', 'change');
      await click('Speichern');
      await click('Abbrechen');
      expect(element.querySelector('app-account-editor')).not.toBeNull();

      finish(outcome);
      await settle();
      expect(element.querySelector('app-account-editor') !== null).toBe(open);
      expect(alert()).toBe(open ? 'Der Dienst ist gerade nicht erreichbar.' : undefined);
      element.remove();
    }
  });

  it('copies the link, or selects it when that is not possible', async () => {
    const writeText = vi.fn(async (_text: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    service.createSetupLink.mockResolvedValue({ kind: 'success', value: LINK });
    await show();
    await click('Neuer Link für Eva');
    expect(service.createSetupLink).toHaveBeenCalledExactlyOnceWith(EVA.id);
    await click('Link kopieren');
    expect(writeText).toHaveBeenCalledExactlyOnceWith(LINK.url);
    expect(text()).toContain('Der Link ist kopiert.');

    writeText.mockRejectedValue(new Error('verboten'));
    await click('Link kopieren');
    expect(text()).toContain('Der Link ist markiert.');
    const field = element.querySelector<HTMLInputElement>('input[readonly]');
    expect(field?.selectionEnd).toBe(LINK.url.length);
  });

  it('sends nothing for invalid input and points to the field', async () => {
    await show();
    enter('#user-name', 'Eva');
    enter('#display-name', 'Eva');
    await click('Konto anlegen');
    await click('Gruppe anlegen');
    expect(service.create).not.toHaveBeenCalled();
    expect(service.createGroup).not.toHaveBeenCalled();
    expect(element.querySelector('#user-name')?.getAttribute('aria-invalid')).toBe('true');
    expect(element.querySelector('#display-name')?.getAttribute('aria-invalid')).toBeNull();
    expect(document.activeElement?.id).toBe('group-name');
  });

  it('keeps the input when the name is taken', async () => {
    service.create.mockResolvedValue({ kind: 'user-name-taken' });
    await show();
    enter('#user-name', 'eva');
    enter('#display-name', 'Eva');
    await click('Konto anlegen');
    expect(alert()).toBe('Diesen Benutzernamen gibt es schon.');
    expect(element.querySelector<HTMLInputElement>('#user-name')?.value).toBe('eva');
  });

  it('sends only what changed', async () => {
    const locked: Account = { ...EVA, status: 'locked' };
    service.update.mockResolvedValue({ kind: 'success', value: locked });
    await show();
    await click('Eva bearbeiten');
    expect(document.activeElement?.textContent).toContain('Eva bearbeiten');
    enter('app-account-editor [formControlName=status]', 'locked', 'change');
    await click('Speichern');
    expect(service.update).toHaveBeenCalledExactlyOnceWith(EVA.id, { status: 'locked' });
    expect(element.querySelector('[data-account=eva]')?.textContent).toContain('Gesperrt');
    expect(button('Neuer Link für Eva')).toBeUndefined();
    expect(text()).toContain('Eva ist geändert.');
    expect(document.activeElement).toBe(button('Eva bearbeiten'));

    // Ohne Änderung keine Anfrage.
    await click('Eva bearbeiten');
    await click('Speichern');
    expect(service.update).toHaveBeenCalledOnce();
  });

  it('leaves own role and status alone but not own groups', async () => {
    service.update.mockResolvedValue({ kind: 'success', value: { ...ADMIN, groupIds: ['g-2'] } });
    await show();
    await click('Chefin bearbeiten');
    const selects = element.querySelectorAll<HTMLSelectElement>('app-account-editor select');
    expect(Array.from(selects, (select) => select.disabled)).toEqual([true, true]);
    element.querySelectorAll<HTMLInputElement>('app-account-editor input')[1].click();
    await click('Speichern');
    expect(service.update).toHaveBeenCalledExactlyOnceWith(ADMIN.id, { groupIds: ['g-2'] });
  });

  it('shows a refused change at the form and keeps it open', async () => {
    service.update.mockResolvedValue({ kind: 'not-allowed' });
    await show();
    await click('Eva bearbeiten');
    enter('app-account-editor [formControlName=role]', 'editor', 'change');
    await click('Speichern');
    expect(element.querySelector('app-account-editor [role=alert]')?.textContent).toContain(
      'Diese Änderung ist für dieses Konto nicht erlaubt.',
    );
  });

  it('clears all account data once session or permission are gone', async () => {
    for (const kind of ['unauthenticated', 'forbidden'] as const) {
      service.createSetupLink.mockResolvedValue({ kind });
      await show();
      await click('Neuer Link für Eva');
      expect(text()).not.toContain('Chefin');
      expect(element.querySelector('li, form, input')).toBeNull();
      element.remove();
    }
  });

  describe('resetting factors', () => {
    const BEN: Account = {
      ...EVA,
      id: 'a-3',
      userName: 'ben',
      displayName: 'Ben',
      hasPasskey: true,
    };
    const ASK = 'Faktoren zurücksetzen für Ben';
    const YES = 'Ja, zurücksetzen';

    beforeEach(() => service.list.mockResolvedValue(page([ADMIN, EVA, BEN])));

    it('is offered only for others with a passkey', async () => {
      await show();
      expect(button(ASK)).toBeDefined();
      expect(button('Faktoren zurücksetzen für Chefin')).toBeUndefined();
      expect(button('Faktoren zurücksetzen für Eva')).toBeUndefined();
    });

    it('asks first and sends nothing when cancelled', async () => {
      await show();
      await click(ASK);
      expect(document.activeElement?.textContent).toContain('Faktoren von Ben zurücksetzen?');
      expect(text()).toContain('Das lässt sich nicht rückgängig machen.');
      expect(button('Ben bearbeiten')).toBeUndefined();
      await click('Abbrechen');
      expect(service.resetFactors).not.toHaveBeenCalled();
      expect(button(YES)).toBeUndefined();
      expect(document.activeElement).toBe(button(ASK));

      // Eine andere Aktion beendet die Rückfrage.
      await click(ASK);
      await click('Eva bearbeiten');
      expect(button(YES)).toBeUndefined();
      expect(service.resetFactors).not.toHaveBeenCalled();
    });

    it('shows the new link once', async () => {
      service.resetFactors.mockResolvedValue({
        kind: 'success',
        value: { account: { ...BEN, hasPasskey: false }, setupLink: LINK },
      });
      await show();
      await click(ASK);
      await click(YES);
      expect(service.resetFactors).toHaveBeenCalledExactlyOnceWith(BEN.id);
      expect(element.querySelector<HTMLInputElement>('input[readonly]')?.value).toBe(LINK.url);
      expect(document.activeElement?.textContent).toContain('Einrichtungslink für Ben');
      expect(button(ASK)).toBeUndefined();
      expect(button('Neuer Link für Ben')).toBeDefined();
      await click('Schließen');
      expect(element.innerHTML).not.toContain('geheim');
    });

    it('explains where the link of an inactive account comes from', async () => {
      const locked: Account = { ...BEN, status: 'locked' };
      service.list.mockResolvedValue(page([ADMIN, locked]));
      service.resetFactors.mockResolvedValue({
        kind: 'success',
        value: { account: { ...locked, hasPasskey: false } },
      });
      await show();
      await click(ASK);
      expect(text()).toContain('erst, wenn das Konto wieder aktiv ist');
      await click(YES);
      expect(element.querySelector('input[readonly]')).toBeNull();
      expect(element.querySelector('[role=status]')?.textContent).toContain('nach dem Aktivieren');
      expect(document.activeElement).toBe(button('Ben bearbeiten'));
      expect(button(ASK)).toBeUndefined();
    });

    it('sends one request at a time and stays open after an outage', async () => {
      let finish!: (value: Outcome<never>) => void;
      service.resetFactors.mockReturnValue(new Promise((resolve) => (finish = resolve)));
      await show();
      await click(ASK);
      await click(YES);
      await click(YES);
      await click('Abbrechen');
      expect(service.resetFactors).toHaveBeenCalledOnce();
      expect(button(YES)).toBeDefined();
      finish({ kind: 'unavailable' });
      await settle();
      expect(element.querySelector('[data-account=ben] [role=alert]')?.textContent).toBe(
        'Der Dienst ist gerade nicht erreichbar.',
      );
      expect(button(YES)).toBeDefined();
    });

    it('shows the current state when there was nothing left to reset', async () => {
      service.resetFactors.mockResolvedValue({ kind: 'not-allowed' });
      await show();
      service.list.mockResolvedValue(page([ADMIN, { ...BEN, hasPasskey: false }]));
      await click(ASK);
      await click(YES);
      expect(alert()).toBe('Diese Änderung ist für dieses Konto nicht erlaubt.');
      expect(button('Neuer Link für Ben')).toBeDefined();
      expect(button(YES)).toBeUndefined();
    });

    it('reports the outage when the current state cannot be loaded', async () => {
      service.resetFactors.mockResolvedValue({ kind: 'not-allowed' });
      await show();
      service.list.mockResolvedValue({ kind: 'unavailable' });
      await click(ASK);
      await click(YES);
      expect(alert()).toBe('Der Dienst ist gerade nicht erreichbar.');
      expect(text()).not.toContain('nicht erlaubt');
      expect(button(ASK)).toBeDefined();
    });
  });

  it('creates a group and offers it at once', async () => {
    service.createGroup.mockResolvedValue({ kind: 'success', value: { id: 'g-3', name: 'Chor' } });
    await show();
    enter('#group-name', ' Chor ');
    await click('Gruppe anlegen');
    expect(service.createGroup).toHaveBeenCalledExactlyOnceWith('Chor');
    const offered = Array.from(element.querySelectorAll('app-group-picker label'), (label) =>
      label.textContent?.trim(),
    );
    expect(offered).toEqual(['Chor', 'Familie', 'Verein']);
  });

  it('can retry after an outage', async () => {
    service.list.mockResolvedValueOnce({ kind: 'unavailable' });
    await show();
    expect(alert()).toBe('Der Dienst ist gerade nicht erreichbar.');
    await click('Erneut versuchen');
    expect(text()).toContain('Chefin');
  });

  it('explains too many requests and keeps what is already there', async () => {
    service.list.mockResolvedValueOnce({ kind: 'rate-limited' });
    await show();
    expect(alert()).toContain('zu viele Anfragen');
    service.list.mockResolvedValue(page([ADMIN, EVA], 51));
    await click('Erneut versuchen');
    expect(text()).toContain('Chefin');

    service.list.mockResolvedValue({ kind: 'rate-limited' });
    await click('Weiter');
    expect(alert()).toContain('zu viele Anfragen');
    expect(text()).toContain('Chefin');
  });
});
