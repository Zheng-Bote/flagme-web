import {
  HttpClient,
  type HttpErrorResponse,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import {
  HttpTestingController,
  type TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CSRF_HEADER, CSRF_URL, csrfInterceptor } from './csrf.interceptor';
import type { ApiCode } from './envelope';

function envelope(data: unknown, code: ApiCode = 'OK', status = 200) {
  return {
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    status,
    code,
    title: 'Titel',
    detail: 'Beschreibung',
    meta: { timestamp: '2026-01-01T00:00:00.000Z', version: '0.9.0' },
    data,
  };
}

function refuse(request: TestRequest, code: ApiCode, status: number): void {
  request.flush(envelope(null, code, status), { status, statusText: 'Abgelehnt' });
}

describe('csrfInterceptor', () => {
  let client: HttpClient;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([csrfInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    client = TestBed.inject(HttpClient);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  const post = (url = '/api/v1/logout') => firstValueFrom(client.post(url, { a: 1 }));
  const failure = (pending: Promise<unknown>) =>
    pending.then(
      () => null,
      (error: HttpErrorResponse) => error,
    );
  const giveToken = (token: string) => http.expectOne(CSRF_URL).flush(envelope({ token }));
  const expectSent = (token: string, url = '/api/v1/logout') => {
    const request = http.expectOne(url);
    expect(request.request.headers.get(CSRF_HEADER)).toBe(token);
    expect(request.request.body).toEqual({ a: 1 });
    return request;
  };

  it('asks for a token once and sends it with every change', async () => {
    const first = post();
    giveToken('t1');
    expectSent('t1').flush('eins');
    expect(await first).toBe('eins');

    const second = firstValueFrom(client.patch('/api/v1/accounts/1', { a: 1 }));
    expectSent('t1', '/api/v1/accounts/1').flush('zwei');
    expect(await second).toBe('zwei');
  });

  it('shares one token between changes sent at the same time', async () => {
    const both = Promise.all([post('/api/v1/a'), post('/api/v1/b')]);
    giveToken('t1');
    expectSent('t1', '/api/v1/a').flush(1);
    expectSent('t1', '/api/v1/b').flush(2);
    expect(await both).toEqual([1, 2]);
  });

  it('leaves reads and other origins alone', async () => {
    const read = firstValueFrom(client.get('/api/v1/me'));
    const get = http.expectOne('/api/v1/me');
    expect(get.request.headers.has(CSRF_HEADER)).toBe(false);
    get.flush(1);
    await read;

    for (const url of ['https://example.org/api/v1/logout', '//example.org/api/v1/logout']) {
      const foreign = post(url);
      const request = http.expectOne(url);
      expect(request.request.headers.has(CSRF_HEADER)).toBe(false);
      request.flush(1);
      await foreign;
    }

    const own = post(`${location.origin}/api/v1/logout`);
    giveToken('t1');
    expectSent('t1', `${location.origin}/api/v1/logout`).flush(1);
    await own;
  });

  it('replaces a stale token and repeats the request exactly once', async () => {
    const works = post();
    giveToken('t1');
    refuse(expectSent('t1'), 'CSRF_TOKEN_INVALID', 403);
    giveToken('t2');
    expectSent('t2').flush('gut');
    expect(await works).toBe('gut');

    const fails = failure(post());
    refuse(expectSent('t2'), 'CSRF_TOKEN_INVALID', 403);
    giveToken('t3');
    refuse(expectSent('t3'), 'CSRF_TOKEN_INVALID', 403);
    expect((await fails)?.status).toBe(403);
  });

  it('fetches one new token when several requests find theirs stale', async () => {
    const both = Promise.all([post('/api/v1/a'), post('/api/v1/b')]);
    giveToken('t1');
    const [a, b] = [expectSent('t1', '/api/v1/a'), expectSent('t1', '/api/v1/b')];
    refuse(a, 'CSRF_TOKEN_INVALID', 403);
    giveToken('t2');
    expectSent('t2', '/api/v1/a').flush(1);
    refuse(b, 'CSRF_TOKEN_INVALID', 403);
    expectSent('t2', '/api/v1/b').flush(2);
    expect(await both).toEqual([1, 2]);
  });

  it('does not repeat any other refusal', async () => {
    for (const [code, status] of [
      ['FORBIDDEN', 403],
      ['RATE_LIMITED', 429],
    ] as const) {
      const refused = failure(post());
      http.match(CSRF_URL).forEach((request) => request.flush(envelope({ token: 't1' })));
      refuse(expectSent('t1'), code, status);
      expect((await refused)?.error.code).toBe(code);
    }
  });

  it('passes on why there is no token and asks again next time', async () => {
    const limited = failure(post());
    refuse(http.expectOne(CSRF_URL), 'RATE_LIMITED', 429);
    expect((await limited)?.error.code).toBe('RATE_LIMITED');

    const unreadable = failure(post());
    http.expectOne(CSRF_URL).flush(envelope({}));
    expect(await unreadable).toBeInstanceOf(Error);

    const works = post();
    giveToken('t1');
    expectSent('t1').flush('gut');
    expect(await works).toBe('gut');
  });
});
