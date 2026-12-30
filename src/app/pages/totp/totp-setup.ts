import {
  Component,
  type ElementRef,
  Injector,
  type Signal,
  afterNextRender,
  computed,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService, type TotpFailure, type TotpSetup } from '../../auth/auth.service';
import { FIELD, PRIMARY_BUTTON, RATE_LIMITED_TEXT, SECONDARY_BUTTON } from '../accounts/labels';

/** Heller Rand um den QR-Code in Modulen; ohne ihn erkennen ihn viele Kameras nicht. */
const QUIET_ZONE = 4;

/** Sechs Ziffern; Apps zeigen sie oft mit einer Lücke in der Mitte. */
export const CODE_PATTERN = /^\s*\d{3}\s*\d{3}\s*$/;

export function plainCode(code: string): string {
  return code.replace(/\s/g, '');
}

/** Ein Pfad aus waagerechten Balken für alle dunklen Module. */
export function qrPath(rows: readonly string[]): string {
  return rows
    .flatMap((row, y) =>
      Array.from(
        row.matchAll(/1+/g),
        ({ index, 0: run }) =>
          `M${index + QUIET_ZONE} ${y + QUIET_ZONE}h${run.length}v1h-${run.length}z`,
      ),
    )
    .join('');
}

const FAILURE_TEXTS: Record<TotpFailure, string> = {
  'code-invalid': 'Der Code stimmt nicht. Bitte gib den aktuellen Code aus der App ein.',
  'login-too-old':
    'Deine Anmeldung liegt mehr als 10 Minuten zurück. Bitte melde dich neu an und beginne dann noch einmal.',
  unauthenticated: 'Du bist nicht mehr angemeldet. Bitte melde dich neu an.',
  'not-allowed':
    'Dieser QR-Code gilt nicht mehr, oder dein Konto hat schon eine Authenticator-App.',
  'rate-limited': RATE_LIMITED_TEXT,
  unavailable: 'Der Dienst ist gerade nicht erreichbar.',
};

/** Der Server hat nichts geprüft; derselbe Versuch kann gleich noch gelingen. */
function passes(failure: TotpFailure | null): boolean {
  return failure === 'unavailable' || failure === 'rate-limited';
}

/** Zeigt Geheimnis und QR-Code genau einmal und nur, solange es selbst angezeigt wird. */
@Component({
  selector: 'app-totp-setup',
  imports: [ReactiveFormsModule],
  templateUrl: './totp-setup.html',
})
export class TotpSetupStep {
  private readonly auth = inject(AuthService);
  private readonly injector = inject(Injector);

  /** Beschriftung des Knopfs, der ohne TOTP weitergeht. */
  readonly skipLabel = input.required<string>();
  readonly finished = output<void>();
  readonly skipped = output<void>();
  /** Abgemeldet, damit eine neue Anmeldung folgen kann. */
  readonly loggedOut = output<void>();

  protected readonly field = FIELD;
  protected readonly primaryButton = PRIMARY_BUTTON;
  protected readonly secondaryButton = SECONDARY_BUTTON;

  protected readonly setup = signal<TotpSetup | null>(null);
  protected readonly busy = signal(false);
  protected readonly failure = signal<TotpFailure | null>(null);
  protected readonly failureText = computed(() => {
    const failure = this.failure();
    return failure === null ? null : FAILURE_TEXTS[failure];
  });
  protected readonly needsLogin = computed(() => {
    const failure = this.failure();
    return failure === 'login-too-old' || failure === 'unauthenticated';
  });
  protected readonly codeInvalid = computed(() => this.failure() === 'code-invalid');
  /** Der angezeigte QR-Code hilft nicht mehr oder fehlt noch. */
  protected readonly canRestart = computed(
    () => this.failure() === 'not-allowed' || (passes(this.failure()) && this.setup() === null),
  );
  protected readonly qrPath = computed(() => qrPath(this.setup()?.qrRows ?? []));
  protected readonly qrViewBox = computed(() => {
    const size = (this.setup()?.qrRows.length ?? 0) + 2 * QUIET_ZONE;
    return `0 0 ${size} ${size}`;
  });
  /** In Vierergruppen; die Lücken sind nur Abstand und kommen beim Kopieren nicht mit. */
  protected readonly secretGroups = computed(() => this.setup()?.secret.match(/.{1,4}/g) ?? []);

  protected readonly code = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.pattern(CODE_PATTERN)],
  });

  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly codeField = viewChild<ElementRef<HTMLElement>>('codeField');

  constructor() {
    void this.start();
    this.focus(this.heading);
  }

  protected async start(): Promise<void> {
    await this.run(async () => {
      this.setup.set(null);
      const result = await this.auth.startTotp();
      if (result.kind === 'success') {
        this.code.reset();
        this.setup.set(result.setup);
      } else {
        this.failure.set(result.kind);
      }
    });
  }

  protected async restart(): Promise<void> {
    await this.start();
    this.focus(this.heading);
  }

  protected async confirm(): Promise<void> {
    await this.run(async () => {
      const result = this.code.valid
        ? await this.auth.finishTotp(plainCode(this.code.value))
        : ({ kind: 'code-invalid' } as const);

      if (result.kind === 'success') {
        this.finished.emit();
        return;
      }

      this.failure.set(result.kind);
      if (result.kind === 'code-invalid') {
        this.focus(this.codeField);
      } else if (!passes(result.kind)) {
        // Das Formular verschwindet, und mit ihm der Fokus.
        this.setup.set(null);
        this.focus(this.heading);
      }
    });
  }

  protected skip(): void {
    if (!this.busy()) {
      this.skipped.emit();
    }
  }

  protected async logInAgain(): Promise<void> {
    await this.run(async () => {
      const result = await this.auth.logout();
      if (result.kind === 'success') {
        this.loggedOut.emit();
      } else {
        this.failure.set(result.kind);
      }
    });
  }

  private async run(work: () => Promise<void>): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.failure.set(null);
    try {
      await work();
    } finally {
      this.busy.set(false);
    }
  }

  private focus(target: Signal<ElementRef<HTMLElement> | undefined>): void {
    afterNextRender(() => target()?.nativeElement.focus(), { injector: this.injector });
  }
}
