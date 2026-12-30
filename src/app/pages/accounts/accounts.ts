import { DatePipe } from '@angular/common';
import {
  Component,
  type ElementRef,
  Injector,
  afterNextRender,
  computed,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmCardImports } from '@spartan-ng/helm/card';
import {
  ACCOUNTS_PER_PAGE,
  type Account,
  type AccountChange,
  AccountsService,
  type Failed,
  type Group,
  type Role,
  type SetupLink,
} from '../../accounts/accounts.service';
import { AuthService } from '../../auth/auth.service';
import { AccountEditor } from './account-editor';
import { GroupPicker } from './group-picker';
import {
  FAILURE_TEXTS,
  FIELD,
  PRIMARY_BUTTON,
  ROLES,
  ROLE_LABELS,
  SECONDARY_BUTTON,
  STATUS_LABELS,
} from './labels';

type PageState =
  'loading' | 'ready' | 'unauthenticated' | 'forbidden' | 'rate-limited' | 'unavailable';

/** Wo eine Meldung hingehört. */
type Place = 'create' | 'group' | 'list' | 'edit' | 'reset';

@Component({
  selector: 'app-accounts-page',
  imports: [
    AccountEditor,
    DatePipe,
    GroupPicker,
    HlmBadge,
    ReactiveFormsModule,
    RouterLink,
    ...HlmCardImports,
  ],
  templateUrl: './accounts.html',
})
export class AccountsPage {
  private readonly auth = inject(AuthService);
  private readonly service = inject(AccountsService);
  private readonly injector = inject(Injector);

  protected readonly failureTexts = FAILURE_TEXTS;
  protected readonly roles = ROLES;
  protected readonly roleLabels = ROLE_LABELS;
  protected readonly statusLabels = STATUS_LABELS;
  protected readonly field = FIELD;
  protected readonly primaryButton = PRIMARY_BUTTON;
  protected readonly secondaryButton = SECONDARY_BUTTON;

  protected readonly state = signal<PageState>('loading');
  protected readonly accounts = signal<readonly Account[]>([]);
  protected readonly groups = signal<readonly Group[]>([]);
  protected readonly total = signal(0);
  protected readonly offset = signal(0);
  protected readonly busy = signal(false);
  protected readonly editing = signal<string | null>(null);
  /** Das Konto, für das die Rückfrage vor dem Zurücksetzen offen ist. */
  protected readonly confirming = signal<string | null>(null);
  protected readonly error = signal<{ readonly place: Place; readonly text: string } | null>(null);
  protected readonly status = signal('');
  /** Direkt am Knopf zum Kopieren, nicht oben auf der Seite. */
  protected readonly copied = signal('');
  /** Nur hier und nur bis zum Schließen; die api gibt den Link kein zweites Mal heraus. */
  protected readonly link = signal<{
    readonly accountId: string;
    readonly name: string;
    readonly link: SetupLink;
  } | null>(null);

  protected readonly canManage = computed(() => this.auth.can('user.manage'));
  protected readonly ownId = computed(() => this.auth.account()?.userId);
  protected readonly hasPrevious = computed(() => this.offset() > 0);
  protected readonly hasNext = computed(
    () => this.offset() + this.accounts().length < this.total(),
  );
  private readonly groupNames = computed(
    () => new Map(this.groups().map((group) => [group.id, group.name])),
  );

  protected readonly accountForm = new FormGroup({
    userName: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/^[a-z0-9._-]{1,64}$/)],
    }),
    displayName: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)],
    }),
    role: new FormControl<Role>('viewer', { nonNullable: true }),
  });
  protected readonly newGroupIds = signal<readonly string[]>([]);
  protected readonly groupName = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.pattern(/\S/), Validators.maxLength(100)],
  });

  private readonly linkHeading = viewChild<ElementRef<HTMLElement>>('linkHeading');
  private readonly linkField = viewChild<ElementRef<HTMLInputElement>>('linkField');
  private readonly resetHeading = viewChild<ElementRef<HTMLElement>>('resetHeading');
  private readonly listHeading = viewChild<ElementRef<HTMLElement>>('listHeading');

  constructor() {
    void this.start();
  }

  protected async start(): Promise<void> {
    this.state.set('loading');
    const me = await this.auth.me();

    if (me.kind !== 'authenticated') {
      this.state.set(me.kind);
    } else if (!this.auth.can('user.read')) {
      // Gar nicht erst fragen: Jede Ablehnung wäre ein Eintrag im Audit-Log.
      this.state.set('forbidden');
    } else {
      await this.load(0);
    }
  }

  protected errorAt(place: Place): string | null {
    const error = this.error();
    return error?.place === place ? error.text : null;
  }

  protected groupsOf(account: Account): string {
    return account.groupIds.map((id) => this.groupNames().get(id) ?? id).join(', ');
  }

  protected async turnPage(direction: 1 | -1): Promise<void> {
    await this.run('list', async () => {
      this.editing.set(null);
      await this.load(Math.max(0, this.offset() + direction * ACCOUNTS_PER_PAGE), 'list');
      if (!this.error()) {
        this.focus(this.listHeading);
      }
    });
  }

  protected async create(): Promise<void> {
    if (this.accountForm.invalid) {
      this.accountForm.markAllAsTouched();
      this.error.set({ place: 'create', text: FAILURE_TEXTS.invalid });
      const { userName } = this.accountForm.controls;
      document.getElementById(userName.invalid ? 'user-name' : 'display-name')?.focus();
      return;
    }

    await this.run('create', async () => {
      const { userName, displayName, role } = this.accountForm.getRawValue();
      const created = await this.service.create({
        userName,
        displayName: displayName.trim(),
        role,
        groupIds: [...this.newGroupIds()],
      });

      if (created.kind !== 'success') {
        this.fail('create', created);
        return;
      }

      // Zuerst der Link: Er darf nicht verloren gehen, falls das Neuladen scheitert.
      this.show(created.value.account, created.value.setupLink);
      this.accountForm.reset();
      this.newGroupIds.set([]);
      await this.load(this.offset(), 'list');
    });
  }

  protected async renewLink(account: Account): Promise<void> {
    await this.run('list', async () => {
      const link = await this.service.createSetupLink(account.id);
      if (link.kind === 'success') {
        this.show(account, link.value);
      } else {
        this.fail('list', link);
      }
    });
  }

  protected edit(account: Account): void {
    if (this.busy()) {
      return;
    }

    this.error.set(null);
    this.status.set('');
    this.confirming.set(null);
    this.editing.set(account.id);
  }

  protected askReset(account: Account): void {
    if (this.busy()) {
      return;
    }

    this.error.set(null);
    this.status.set('');
    this.editing.set(null);
    this.confirming.set(account.id);
    this.focus(this.resetHeading);
  }

  protected cancelReset(account: Account): void {
    if (!this.busy()) {
      this.error.set(null);
      this.confirming.set(null);
      this.focusId(`reset-${account.id}`);
    }
  }

  protected async resetFactors(account: Account): Promise<void> {
    await this.run('reset', async () => {
      const reset = await this.service.resetFactors(account.id);
      if (reset.kind === 'not-allowed') {
        // Schon zurückgesetzt, etwa weil eine Antwort verloren ging: Den Stand neu zeigen,
        // dann steht „Neuer Link“ bereit.
        this.confirming.set(null);
        await this.load(this.offset(), 'list');
        if (this.state() === 'ready') {
          // Scheitert das Neuladen, zählt dessen Meldung: Die Zeile ist dann noch alt.
          if (!this.error()) {
            this.fail('list', reset);
          }
          this.focus(this.listHeading);
        }
        return;
      }
      if (reset.kind !== 'success') {
        this.fail('reset', reset);
        return;
      }

      const { account: updated, setupLink } = reset.value;
      this.replace(updated);
      this.confirming.set(null);
      if (setupLink) {
        this.show(updated, setupLink);
        return;
      }
      if (this.link()?.accountId === account.id) {
        this.link.set(null);
      }
      this.status.set(
        `Die Faktoren von ${account.displayName} sind zurückgesetzt. Einen Einrichtungslink gibt es nach dem Aktivieren mit „Neuer Link“.`,
      );
      this.focusId(`edit-${account.id}`);
    });
  }

  protected async save(account: Account, change: AccountChange): Promise<void> {
    await this.run('edit', async () => {
      const updated = await this.service.update(account.id, change);
      if (updated.kind !== 'success') {
        this.fail('edit', updated);
        return;
      }

      this.replace(updated.value);
      // Mit dem Status hat iam auch den offenen Link dieses Kontos ungültig gemacht.
      if (updated.value.status !== 'active' && this.link()?.accountId === account.id) {
        this.link.set(null);
      }
      this.status.set(`${account.displayName} ist geändert.`);
      this.stopEditing(account);
    });
  }

  /** Nicht während des Speicherns: Ein Fehler danach stünde sonst nirgends. */
  protected cancelEditing(account: Account): void {
    if (!this.busy()) {
      this.stopEditing(account);
    }
  }

  private stopEditing(account: Account): void {
    this.error.set(null);
    this.editing.set(null);
    this.focusId(`edit-${account.id}`);
  }

  private replace(account: Account): void {
    this.accounts.update((accounts) =>
      accounts.map((other) => (other.id === account.id ? account : other)),
    );
  }

  /** Der Knopf, mit dem es begann, erscheint erst nach dem nächsten Zeichnen wieder. */
  private focusId(id: string): void {
    afterNextRender(() => document.getElementById(id)?.focus(), { injector: this.injector });
  }

  protected async createGroup(): Promise<void> {
    if (this.groupName.invalid) {
      this.groupName.markAsTouched();
      this.error.set({ place: 'group', text: FAILURE_TEXTS.invalid });
      document.getElementById('group-name')?.focus();
      return;
    }

    await this.run('group', async () => {
      const name = this.groupName.value.trim();
      const created = await this.service.createGroup(name);
      if (created.kind !== 'success') {
        this.fail('group', created);
        return;
      }

      this.groups.update((groups) =>
        [...groups, created.value].sort((a, b) => a.name.localeCompare(b.name, 'de')),
      );
      this.groupName.reset();
      this.status.set(`Die Gruppe ${name} ist angelegt.`);
    });
  }

  protected async copyLink(url: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(url);
      this.copied.set('Der Link ist kopiert.');
    } catch {
      // Ohne Zugriff auf die Zwischenablage bleibt das Kopieren von Hand.
      this.linkField()?.nativeElement.select();
      this.copied.set('Kopieren ging nicht. Der Link ist markiert.');
    }
  }

  protected closeLink(): void {
    this.link.set(null);
    this.status.set('');
    this.focus(this.listHeading);
  }

  private show(account: Account, link: SetupLink): void {
    this.copied.set('');
    this.link.set({ accountId: account.id, name: account.displayName, link });
    this.focus(this.linkHeading);
  }

  private focus(target: () => ElementRef<HTMLElement> | undefined): void {
    afterNextRender(() => target()?.nativeElement.focus(), { injector: this.injector });
  }

  /** Eine Aktion zur Zeit; alte Meldungen gelten dann nicht mehr. */
  private async run(place: Place, action: () => Promise<void>): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.error.set(null);
    this.status.set('');
    if (place !== 'edit') {
      this.editing.set(null);
    }
    if (place !== 'reset') {
      this.confirming.set(null);
    }
    try {
      await action();
    } finally {
      this.busy.set(false);
    }
  }

  /** Mit `place` bleibt bei einem Ausfall stehen, was schon da ist. */
  private async load(offset: number, place?: Place): Promise<void> {
    const [accounts, groups] = await Promise.all([
      this.service.list(offset),
      this.service.groups(),
    ]);
    const failed = accounts.kind !== 'success' ? accounts : groups;

    if (accounts.kind === 'success' && groups.kind === 'success') {
      this.accounts.set(accounts.value.accounts);
      this.total.set(accounts.value.total);
      this.offset.set(offset);
      this.groups.set(groups.value);
      this.state.set('ready');
    } else if (failed.kind !== 'success') {
      if (place && (failed.kind === 'unavailable' || failed.kind === 'rate-limited')) {
        this.fail(place, failed);
      } else {
        this.leave(failed);
      }
    }
  }

  private fail(place: Place, failed: Failed): void {
    if (failed.kind === 'unauthenticated' || failed.kind === 'forbidden') {
      this.leave(failed);
    } else {
      this.error.set({ place, text: FAILURE_TEXTS[failed.kind] });
    }
  }

  /** Ohne Session oder Berechtigung bleibt nichts von den Konten stehen. */
  private leave(failed: Failed): void {
    this.accounts.set([]);
    this.groups.set([]);
    this.link.set(null);
    this.editing.set(null);
    this.confirming.set(null);
    const { kind } = failed;
    const known = kind === 'unauthenticated' || kind === 'forbidden';
    this.state.set(known || kind === 'rate-limited' ? kind : 'unavailable');
    if (known) {
      // Auch das Menü soll wissen, was noch gilt.
      void this.auth.me();
    }
  }
}
