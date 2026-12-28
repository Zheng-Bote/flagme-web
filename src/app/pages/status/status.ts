import { Component, computed, inject, OnDestroy } from '@angular/core';
import { HlmBadge } from '@spartan-ng/helm/badge';
import { HlmCardImports } from '@spartan-ng/helm/card';
import { HealthService, type ComponentHealth } from '../../health.service';

type HealthRow = {
  readonly id: string;
  readonly name: string;
  readonly state: ComponentHealth;
};

const STATE_LABELS: Record<ComponentHealth, string> = {
  healthy: 'gesund',
  unhealthy: 'nicht gesund',
  unknown: 'unbekannt',
};

const BADGE_VARIANTS: Record<ComponentHealth, 'default' | 'destructive' | 'outline'> = {
  healthy: 'default',
  unhealthy: 'destructive',
  unknown: 'outline',
};

@Component({
  selector: 'app-status-page',
  imports: [...HlmCardImports, HlmBadge],
  templateUrl: './status.html',
  styleUrl: './status.css',
})
export class StatusPage implements OnDestroy {
  private readonly healthService = inject(HealthService);

  protected readonly rows = computed<readonly HealthRow[]>(() => {
    const health = this.healthService.health();
    return [
      { id: 'api', name: 'api', state: health.api },
      { id: 'iam', name: 'iam', state: health.iam },
      { id: 'db', name: 'db', state: health.db },
      { id: 'webauthn', name: 'Passkey-Prüfung', state: health.webauthn },
    ];
  });

  constructor() {
    this.healthService.start();
  }

  ngOnDestroy(): void {
    this.healthService.stop();
  }

  protected stateLabel(state: ComponentHealth): string {
    return STATE_LABELS[state];
  }

  protected badgeVariant(state: ComponentHealth): 'default' | 'destructive' | 'outline' {
    return BADGE_VARIANTS[state];
  }
}
