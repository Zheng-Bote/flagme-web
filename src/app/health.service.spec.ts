import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HEALTH_POLL_INTERVAL_MS,
  HealthService,
  type Health,
  type HealthResponse,
} from './health.service';

const FALLBACK_HEALTH: Health = {
  api: 'unhealthy',
  iam: 'unknown',
  db: 'unknown',
  webauthn: 'unknown',
};

function envelope(data: Health, status: 200 | 503 = 200): HealthResponse {
  return {
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    status,
    code: status === 200 ? 'OK' : 'SERVICE_DEGRADED',
    title: status === 200 ? 'Alle Teile sind gesund.' : 'Mindestens ein Teil ist nicht gesund.',
    detail: '',
    meta: {
      timestamp: '2026-01-01T00:00:00.000Z',
      version: '0.2.0',
    },
    data,
  };
}

describe('HealthService', () => {
  let service: HealthService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(HealthService);
    http = TestBed.inject(HttpTestingController);
    vi.useFakeTimers();
  });

  afterEach(() => {
    service.stop();
    http.verify();
    vi.useRealTimers();
  });

  function flushHealth(data: Health, status: 200 | 503 = 200): void {
    const request = http.expectOne('/health');
    request.flush(envelope(data, status), {
      status,
      statusText: status === 200 ? 'OK' : 'Service Unavailable',
    });
  }

  it('shows all components as healthy for a valid 200 response', () => {
    service.start();

    flushHealth({ api: 'healthy', iam: 'healthy', db: 'healthy', webauthn: 'healthy' });

    expect(service.health()).toEqual({
      api: 'healthy',
      iam: 'healthy',
      db: 'healthy',
      webauthn: 'healthy',
    });
  });

  it('uses the envelope data for a 503 response with iam unhealthy and db unknown', () => {
    service.start();

    flushHealth({ api: 'healthy', iam: 'unhealthy', db: 'unknown', webauthn: 'healthy' }, 503);

    expect(service.health()).toEqual({
      api: 'healthy',
      iam: 'unhealthy',
      db: 'unknown',
      webauthn: 'healthy',
    });
  });

  it('uses the envelope data for a 503 response with iam and db unhealthy', () => {
    service.start();

    flushHealth({ api: 'healthy', iam: 'unhealthy', db: 'unhealthy', webauthn: 'unhealthy' }, 503);

    expect(service.health()).toEqual({
      api: 'healthy',
      iam: 'unhealthy',
      db: 'unhealthy',
      webauthn: 'unhealthy',
    });
  });

  it('falls back to api unhealthy and the other components unknown on a network error', () => {
    service.start();

    const request = http.expectOne('/health');
    request.error(new ProgressEvent('error'));

    expect(service.health()).toEqual(FALLBACK_HEALTH);
  });

  it('falls back to api unhealthy and the other components unknown for invalid 200 content', () => {
    service.start();

    const request = http.expectOne('/health');
    request.flush({ unexpected: 'payload' }, { status: 200, statusText: 'OK' });

    expect(service.health()).toEqual(FALLBACK_HEALTH);
  });

  it('falls back to webauthn unknown when the field is missing', () => {
    service.start();

    const request = http.expectOne('/health');
    request.flush(
      envelope({ api: 'healthy', iam: 'healthy', db: 'healthy' } as unknown as Health),
      { status: 200, statusText: 'OK' },
    );

    expect(service.health()).toEqual(FALLBACK_HEALTH);
  });

  it('requests the next health status after 5 seconds', () => {
    service.start();

    flushHealth({ api: 'healthy', iam: 'healthy', db: 'healthy', webauthn: 'healthy' });
    expect(service.health()).toEqual({
      api: 'healthy',
      iam: 'healthy',
      db: 'healthy',
      webauthn: 'healthy',
    });

    vi.advanceTimersByTime(4999);
    http.expectNone('/health');

    vi.advanceTimersByTime(1);
    flushHealth({ api: 'unhealthy', iam: 'unhealthy', db: 'unknown', webauthn: 'unknown' }, 503);

    expect(service.health()).toEqual({
      api: 'unhealthy',
      iam: 'unhealthy',
      db: 'unknown',
      webauthn: 'unknown',
    });
  });

  it('gives up on a hanging request and polls again', () => {
    service.start();
    flushHealth({ api: 'healthy', iam: 'healthy', db: 'healthy', webauthn: 'healthy' });

    vi.advanceTimersByTime(5000);
    const hanging = http.expectOne('/health');
    vi.advanceTimersByTime(4000);
    expect(hanging.cancelled).toBe(true);
    expect(service.health()).toEqual(FALLBACK_HEALTH);

    vi.advanceTimersByTime(1000);
    flushHealth({ api: 'healthy', iam: 'healthy', db: 'healthy', webauthn: 'healthy' });
    expect(service.health().api).toBe('healthy');
  });

  it('does not start a second request while one is still pending', () => {
    service.start();

    const firstRequest = http.expectOne('/health');
    vi.advanceTimersByTime(3999);
    http.expectNone('/health');

    firstRequest.flush(
      envelope({ api: 'healthy', iam: 'healthy', db: 'healthy', webauthn: 'healthy' }),
      {
        status: 200,
        statusText: 'OK',
      },
    );

    expect(service.health()).toEqual({
      api: 'healthy',
      iam: 'healthy',
      db: 'healthy',
      webauthn: 'healthy',
    });
  });

  it('stops polling after stop', () => {
    service.start();
    flushHealth({ api: 'healthy', iam: 'healthy', db: 'healthy', webauthn: 'healthy' });

    service.stop();

    vi.advanceTimersByTime(10000);
    http.expectNone('/health');
  });

  it('keeps the last state when it asked too often', () => {
    service.start();
    const known: Health = { api: 'healthy', iam: 'healthy', db: 'healthy', webauthn: 'healthy' };
    flushHealth(known);

    vi.advanceTimersByTime(HEALTH_POLL_INTERVAL_MS);
    http.expectOne('/health').flush(null, { status: 429, statusText: 'Zu viele' });
    expect(service.health()).toEqual(known);
  });
});
