import { Component, computed, inject, signal } from '@angular/core';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { AuthService } from '../../auth/auth.service';

type HomeState =
  | { readonly kind: 'loading' }
  | { readonly kind: 'authenticated'; readonly userId: string }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'unavailable' };

@Component({
  selector: 'app-home-page',
  imports: [...HlmCardImports],
  templateUrl: './home.html',
  styleUrl: './home.css',
})
export class HomePage {
  private readonly auth = inject(AuthService);

  protected readonly state = signal<HomeState>({ kind: 'loading' });
  protected readonly busy = signal(false);
  protected readonly message = signal<string | null>(null);
  protected readonly userId = computed(() => {
    const state = this.state();
    return state.kind === 'authenticated' ? state.userId : '';
  });

  constructor() {
    void this.loadMe();
  }

  protected async loadMe(): Promise<void> {
    this.message.set(null);
    this.state.set({ kind: 'loading' });

    const result = await this.auth.me();

    if (result.kind === 'authenticated') {
      this.state.set({ kind: 'authenticated', userId: result.userId });
    } else if (result.kind === 'unauthenticated') {
      this.state.set({ kind: 'unauthenticated' });
    } else {
      this.state.set({ kind: 'unavailable' });
    }
  }

  protected async login(): Promise<void> {
    if (this.busy()) {
      return;
    }

    this.busy.set(true);
    this.message.set(null);

    try {
      const result = await this.auth.login();

      switch (result.kind) {
        case 'success':
          this.state.set({ kind: 'authenticated', userId: result.userId });
          break;
        case 'cancelled':
          this.message.set('Anmeldung abgebrochen.');
          break;
        case 'rejected':
          this.message.set('Die Anmeldung hat nicht geklappt.');
          break;
        case 'already-registered':
          this.message.set('Für dieses Gerät ist bereits ein Passkey eingerichtet.');
          break;
        case 'link-invalid':
          this.message.set('Dieser Link gilt nicht oder nicht mehr.');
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
        this.state.set({ kind: 'unauthenticated' });
      } else {
        this.message.set('Das Abmelden hat nicht geklappt.');
      }
    } finally {
      this.busy.set(false);
    }
  }
}
