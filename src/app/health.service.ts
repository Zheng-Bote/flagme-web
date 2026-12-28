import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Service, inject, signal } from '@angular/core';
import {
  catchError,
  exhaustMap,
  map,
  of,
  startWith,
  timeout,
  timer,
  type Observable,
  type Subscription,
} from 'rxjs';
import type { components } from './api/schema';

export type ComponentHealth = components['schemas']['ComponentHealth'];
export type Health = components['schemas']['Health'];
export type HealthResponse = components['schemas']['HealthResponse'];

export const HEALTH_POLL_INTERVAL_MS = 5000;
/** Kürzer als der Takt, damit eine hängende api die Anzeige nicht einfriert. */
export const HEALTH_TIMEOUT_MS = 4000;

const HEALTH_VALUES: ReadonlySet<string> = new Set<ComponentHealth>([
  'healthy',
  'unhealthy',
  'unknown',
]);

// Fehlt hier ein Code aus dem Vertrag, schlägt der Build fehl.
const ENVELOPE_CODES: Record<components['schemas']['Code'], true> = {
  OK: true,
  SERVICE_DEGRADED: true,
  NOT_FOUND: true,
  METHOD_NOT_ALLOWED: true,
  INTERNAL_ERROR: true,
};

const UNREACHABLE_HEALTH: Health = {
  api: 'unhealthy',
  iam: 'unknown',
  db: 'unknown',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isComponentHealth(value: unknown): value is ComponentHealth {
  return typeof value === 'string' && HEALTH_VALUES.has(value);
}

function parseHealthEnvelope(value: unknown): Health | null {
  if (!isRecord(value)) {
    return null;
  }

  const { id, status, code, title, detail, meta, data } = value;

  if (
    typeof id !== 'string' ||
    typeof status !== 'number' ||
    typeof code !== 'string' ||
    !Object.hasOwn(ENVELOPE_CODES, code) ||
    typeof title !== 'string' ||
    typeof detail !== 'string'
  ) {
    return null;
  }

  if (
    !isRecord(meta) ||
    typeof meta['timestamp'] !== 'string' ||
    typeof meta['version'] !== 'string'
  ) {
    return null;
  }

  if (!('data' in value) || !isRecord(data)) {
    return null;
  }

  const api = data['api'];
  const iam = data['iam'];
  const db = data['db'];

  if (!isComponentHealth(api) || !isComponentHealth(iam) || !isComponentHealth(db)) {
    return null;
  }

  return { api, iam, db };
}

@Service()
export class HealthService {
  private readonly http = inject(HttpClient);
  private readonly healthState = signal<Health>({
    api: 'unknown',
    iam: 'unknown',
    db: 'unknown',
  });
  private subscription?: Subscription;

  readonly health = this.healthState.asReadonly();

  start(): void {
    if (this.subscription) {
      return;
    }

    this.subscription = timer(HEALTH_POLL_INTERVAL_MS, HEALTH_POLL_INTERVAL_MS)
      .pipe(
        startWith(0),
        exhaustMap(() => this.fetchOnce()),
      )
      .subscribe((health) => this.healthState.set(health));
  }

  stop(): void {
    this.subscription?.unsubscribe();
    this.subscription = undefined;
  }

  private fetchOnce(): Observable<Health> {
    return this.http.get<unknown>('/health', { observe: 'response' }).pipe(
      timeout(HEALTH_TIMEOUT_MS),
      map((response) =>
        response.status === 200
          ? (parseHealthEnvelope(response.body) ?? UNREACHABLE_HEALTH)
          : UNREACHABLE_HEALTH,
      ),
      catchError((error: unknown) => {
        if (error instanceof HttpErrorResponse && error.status === 503) {
          return of(parseHealthEnvelope(error.error) ?? UNREACHABLE_HEALTH);
        }
        return of(UNREACHABLE_HEALTH);
      }),
    );
  }
}
