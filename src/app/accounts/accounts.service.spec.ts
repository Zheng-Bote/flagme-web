import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { ApiCode } from '../api/envelope';
import { AccountsService, type FailureKind } from './accounts.service';

const ID = '22222222-2222-4222-8222-222222222222';
const GROUP = { id: '33333333-3333-4333-8333-333333333333', name: 'Familie' };
const ACCOUNT = {
  id: ID,
  userName: 'eva',
  displayName: 'Eva',
  status: 'active',
  role: 'editor',
  groupIds: [GROUP.id],
  hasPasskey: false,
};
const LINK = {
  url: 'http://localhost:4200/setup#token=geheim',
  expiresAt: '2026-12-31T12:00:00Z',
};

function envelope(data: unknown, code: ApiCode = 'OK', status = 200, meta = {}) {
  return {
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    status,
    code,
    title: 'Titel',
    detail: 'Beschreibung',
    meta: { timestamp: '2026-01-01T00:00:00.000Z', version: '0.6.0', ...meta },
    data,
  };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('AccountsService', () => {
  let service: AccountsService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AccountsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('reads one page of accounts', async () => {
    const result = service.list(50);
    http
      .expectOne('/api/v1/accounts?limit=50&offset=50')
      .flush(envelope([ACCOUNT], 'OK', 200, { count: 51, limit: 50, offset: 50 }));
    expect(await result).toEqual({ kind: 'success', value: { accounts: [ACCOUNT], total: 51 } });
  });

  it('collects every page of groups', async () => {
    const other = { ...GROUP, id: ID, name: 'Verein' };
    const result = service.groups();
    http
      .expectOne('/api/v1/groups?limit=100&offset=0')
      .flush(envelope([GROUP], 'OK', 200, { count: 2 }));
    await tick();
    http
      .expectOne('/api/v1/groups?limit=100&offset=1')
      .flush(envelope([other], 'OK', 200, { count: 2 }));
    expect(await result).toEqual({ kind: 'success', value: [GROUP, other] });
  });

  it('sends each change to its endpoint', async () => {
    const account = { userName: 'eva', displayName: 'Eva', role: 'editor' as const, groupIds: [] };
    const cases = [
      {
        call: () => service.create(account),
        url: '/api/v1/accounts',
        method: 'POST',
        body: account,
        status: 201,
        data: { account: ACCOUNT, setupLink: LINK },
      },
      {
        call: () => service.update(ID, { status: 'locked' }),
        url: `/api/v1/accounts/${ID}`,
        method: 'PATCH',
        body: { status: 'locked' },
        status: 200,
        data: ACCOUNT,
      },
      {
        call: () => service.createSetupLink(ID),
        url: `/api/v1/accounts/${ID}/setup-link`,
        method: 'POST',
        body: {},
        status: 201,
        data: LINK,
      },
      {
        call: () => service.resetFactors(ID),
        url: `/api/v1/accounts/${ID}/reset-factors`,
        method: 'POST',
        body: {},
        status: 200,
        data: { account: ACCOUNT, setupLink: LINK },
      },
      {
        call: () => service.resetFactors(ID),
        url: `/api/v1/accounts/${ID}/reset-factors`,
        method: 'POST',
        body: {},
        status: 200,
        data: { account: { ...ACCOUNT, status: 'locked' } },
      },
      {
        call: () => service.createGroup('Familie'),
        url: '/api/v1/groups',
        method: 'POST',
        body: { name: 'Familie' },
        status: 201,
        data: GROUP,
      },
    ];

    for (const { call, url, method, body, status, data } of cases) {
      const result = call();
      const request = http.expectOne(url);
      expect([request.request.method, request.request.body]).toEqual([method, body]);
      request.flush(envelope(data, 'OK', status), { status, statusText: 'Gut' });
      expect(await result).toEqual({ kind: 'success', value: data });
    }
  });

  it('names every failure of the contract', async () => {
    const cases: readonly [ApiCode, number, FailureKind][] = [
      ['UNAUTHENTICATED', 401, 'unauthenticated'],
      ['FORBIDDEN', 403, 'forbidden'],
      ['INVALID_REQUEST', 400, 'invalid'],
      ['NOT_FOUND', 404, 'not-found'],
      ['USER_NAME_TAKEN', 409, 'user-name-taken'],
      ['GROUP_NAME_TAKEN', 409, 'group-name-taken'],
      ['CHANGE_NOT_ALLOWED', 409, 'not-allowed'],
      ['RATE_LIMITED', 429, 'rate-limited'],
      ['SERVICE_UNAVAILABLE', 503, 'unavailable'],
    ];
    for (const [code, status, kind] of cases) {
      const result = service.update(ID, { role: 'viewer' });
      http
        .expectOne(`/api/v1/accounts/${ID}`)
        .flush(envelope(null, code, status), { status, statusText: 'Fehler' });
      expect(await result).toEqual({ kind });
    }
  });

  it('never hides that the link of an active account is missing', async () => {
    for (const data of [
      { account: ACCOUNT },
      { account: ACCOUNT, setupLink: null },
      { account: { ...ACCOUNT, status: 'locked' }, setupLink: { url: '' } },
      { setupLink: LINK },
    ]) {
      const result = service.resetFactors(ID);
      http.expectOne(`/api/v1/accounts/${ID}/reset-factors`).flush(envelope(data));
      expect(await result).toEqual({ kind: 'unavailable' });
    }
  });

  it('treats unexpected content as unavailable', async () => {
    for (const data of [
      [{ ...ACCOUNT, role: 'root' }],
      [{ ...ACCOUNT, role: 'toString' }],
      [{ ...ACCOUNT, status: 'gone' }],
      [{ ...ACCOUNT, groupIds: null }],
      [{ ...ACCOUNT, hasPasskey: undefined }],
      {},
    ]) {
      const result = service.list(0);
      http
        .expectOne('/api/v1/accounts?limit=50&offset=0')
        .flush(envelope(data, 'OK', 200, { count: 1 }));
      expect(await result).toEqual({ kind: 'unavailable' });
    }
  });
});
