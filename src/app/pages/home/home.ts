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
import { HlmCardImports } from '@spartan-ng/helm/card';
import { AuthService, type AuthOutcome } from '../../auth/auth.service';
import { FIELD, PRIMARY_BUTTON, RATE_LIMITED_TEXT, SECONDARY_BUTTON } from '../accounts/labels';
import { CODE_PATTERN, TotpSetupStep, plainCode } from '../totp/totp-setup';

type HomeState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'authenticated'; readonly userId: string }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'unavailable' };

@Component({
  selector: 'app-home-page',
  imports: [ReactiveFormsModule, TotpSetupStep, ...HlmCardImports],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class HomePage {
  private readonly auth = inject(AuthService);
  private readonly injector = inject(Injector);

  protected readonly field = FIELD;
  protected readonly primaryButton = PRIMARY_BUTTON;
  protected readonly secondaryButton = SECONDARY_BUTTON;
  protected readonly rateLimitedText = RATE_LIMITED_TEXT;

  protected readonly state = signal<HomeState>({ kind: 'loading' });
  protected readonly busy = signal(false);
  protected readonly message = signal<string | null>(null);
  protected readonly userId = computed(() => {
    const state = this.state();
    return state.kind === 'authenticated' ? state.userId : '';
  });

  protected readonly status = signal('');
  protected readonly settingUpTotp = signal(false);
  protected readonly canSetUpTotp = computed(() => this.auth.account()?.hasTotp === false);

  protected readonly codeForm = new FormGroup({
    userName: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(/\S/)],
    }),
    code: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, Validators.pattern(CODE_PATTERN)],
    }),
  });

  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');

  constructor() {
    void this.loadMe();
  }

  protected async loadMe(): Promise<void> {
    this.message.set(null);
    this.state.set({ kind: 'loading' });

    const result = await this.auth.me();

    if (result.kind === 'authenticated') {
      this.state.set({ kind: 'authenticated', userId: result.userId });
    } else {
      this.state.set({ kind: result.kind });
    }
  }

  protected async login(): Promise<void> {
    await this.logInBy(() => this.auth.login(), 'Die Anmeldung hat nicht geklappt.');
  }

  protected async loginWithCode(): Promise<void> {
    if (this.busy()) {
      return;
    }

    const { userName, code } = this.codeForm.controls;
    if (this.codeForm.invalid) {
      this.codeForm.markAllAsTouched();
      this.message.set('Bitte gib deinen Benutzernamen und die sechs Ziffern aus der App ein.');
      document.getElementById(userName.invalid ? 'login-user-name' : 'login-code')?.focus();
      return;
    }

    await this.logInBy(
      () => this.auth.loginWithTotp(userName.value.trim(), plainCode(code.value)),
      // Mehr verrät der Server nicht, auch nicht, ob gerade die Bremse wirkt.
      'Die Anmeldung hat nicht geklappt. Jeder Code gilt nur einmal. Nach mehreren Fehlversuchen hilft nur Warten, höchstens eine Stunde; mit deinem Passkey kommst du sofort hinein.',
    );
    // Ein Code ist nach dem Versuch wertlos.
    code.reset();
  }

  protected startTotpSetup(): void {
    if (!this.busy()) {
      this.message.set(null);
      this.status.set('');
      this.settingUpTotp.set(true);
    }
  }

  protected totpFinished(): void {
    this.settingUpTotp.set(false);
    this.status.set('Die Authenticator-App ist eingerichtet.');
    this.focusHeading();
  }

  protected totpSkipped(): void {
    this.settingUpTotp.set(false);
    this.focusHeading();
    // Vielleicht hat ein anderes Fenster TOTP inzwischen eingerichtet.
    void this.auth.me();
  }

  protected totpLoggedOut(): void {
    this.showLoggedOut();
    this.focusHeading();
  }

  private showLoggedOut(): void {
    this.settingUpTotp.set(false);
    this.status.set('');
    this.state.set({ kind: 'unauthenticated' });
  }

  private focusHeading(): void {
    afterNextRender(() => this.heading()?.nativeElement.focus(), { injector: this.injector });
  }

  private async logInBy(ask: () => Promise<AuthOutcome>, rejected: string): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.message.set(null);

    try {
      const result = await ask();

      switch (result.kind) {
        case 'success':
          this.state.set({ kind: 'authenticated', userId: result.userId });
          break;
        case 'cancelled':
          this.message.set('Anmeldung abgebrochen.');
          break;
        case 'rejected':
          this.message.set(rejected);
          break;
        case 'already-registered':
          this.message.set('Für dieses Gerät ist bereits ein Passkey eingerichtet.');
          break;
        case 'link-invalid':
          this.message.set('Dieser Link gilt nicht oder nicht mehr.');
          break;
        case 'rate-limited':
          this.message.set(RATE_LIMITED_TEXT);
          break;
        case 'unavailable':
          this.message.set('Der Dienst ist gerade nicht erreichbar.');
          break;
        case 'unsupported':
          this.message.set('Dieser Browser unterstützt keine Passkeys.');
          break;
      }
    } finally {
      this.busy.set(false);
    }
  }

  protected async logout(): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.message.set(null);

    try {
      const result = await this.auth.logout();

      if (result.kind === 'success') {
        this.showLoggedOut();
      } else {
        this.message.set(
          result.kind === 'rate-limited' ? RATE_LIMITED_TEXT : 'Das Abmelden hat nicht geklappt.',
        );
      }
    } finally {
      this.busy.set(false);
    }
  }
}
