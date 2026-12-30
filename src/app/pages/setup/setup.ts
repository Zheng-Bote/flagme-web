import { Location } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { AuthService } from '../../auth/auth.service';
import { RATE_LIMITED_TEXT } from '../accounts/labels';
import { TotpSetupStep } from '../totp/totp-setup';

@Component({
  selector: 'app-setup-page',
  imports: [TotpSetupStep, ...HlmCardImports],
  templateUrl: './setup.html',
  styleUrl: './setup.css',
})
export class SetupPage {
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private readonly location = inject(Location);
  private token: string | null = null;

  protected readonly hasToken = signal(false);
  protected readonly busy = signal(false);
  /** Der Passkey gilt und das Mitglied ist angemeldet; TOTP ist nur noch ein Angebot. */
  protected readonly passkeyDone = signal(false);
  protected readonly linkInvalid = signal(false);
  protected readonly message = signal<string | null>(null);

  constructor() {
    // Ein neuer Link im selben Tab ändert nur das Fragment und lädt die Seite nicht neu.
    inject(ActivatedRoute)
      .fragment.pipe(takeUntilDestroyed())
      .subscribe((fragment) => {
        if (fragment !== null) {
          this.accept(fragment);
        }
      });
  }

  protected async setup(): Promise<void> {
    const token = this.token;
    if (!token || this.busy() || this.linkInvalid()) {
      return;
    }

    this.busy.set(true);
    this.message.set(null);

    try {
      const result = await this.auth.setup(token);

      switch (result.kind) {
        case 'success':
          this.token = null;
          this.passkeyDone.set(true);
          break;
        case 'cancelled':
          this.message.set('Die Einrichtung wurde abgebrochen.');
          break;
        case 'already-registered':
          this.message.set('Auf diesem Gerät ist bereits ein Passkey eingerichtet.');
          break;
        case 'link-invalid':
          this.linkInvalid.set(true);
          this.message.set('Dieser Link gilt nicht oder nicht mehr.');
          break;
        case 'rejected':
          this.message.set('Die Einrichtung hat nicht geklappt.');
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

  protected async leave(): Promise<void> {
    await this.router.navigateByUrl('/');
  }

  private accept(fragment: string): void {
    this.token = new URLSearchParams(fragment).get('token') || null;
    this.hasToken.set(this.token !== null);
    this.linkInvalid.set(false);
    this.passkeyDone.set(false);
    this.message.set(null);

    // Sofort aus Adresszeile und Verlauf, danach auch aus dem Zustand des Routers.
    this.location.replaceState('/setup');
    queueMicrotask(() => void this.router.navigateByUrl('/setup', { replaceUrl: true }));
  }
}
