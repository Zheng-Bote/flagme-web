import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  type TestRequest,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApiCode } from '../api/envelope';
import { AuthService } from './auth.service';

const CEREMONY_ID = '11111111-1111-4111-8111-111111111111';
const USER_ID = '22222222-2222-4222-8222-222222222222';

const originalCredentials = Object.getOwnPropertyDescriptor(navigator, 'credentials');

function envelope<T>(data: T, code: ApiCode = 'OK', status = 200) {
  return {
    id: '0f8fad5b-d9cb-469f-a165-70867728950e',
    status,
    code,
    title: 'Titel',
    detail: 'Beschreibung',
    meta: {
      timestamp: '2026-01-01T00:00:00.000Z',
      version: '0.2.0',
    },
    data,
  };
}

function makeCredentialsMock() {
  const create = vi.fn(
    async (_options?: CredentialCreationOptions): Promise<Credential | null> => null,
  );
  const get = vi.fn(
    async (_options?: CredentialRequestOptions): Promise<Credential | null> => null,
  );
  return { create, get };
}

function installWebAuthn() {
  const parseCreation = vi.fn(
    (options: PublicKeyCredentialCreationOptionsJSON) =>
      ({ parsed: options }) as unknown as PublicKeyCredentialCreationOptions,
  );
  const parseRequest = vi.fn(
    (options: PublicKeyCredentialRequestOptionsJSON) =>
      ({ parsed: options }) as unknown as PublicKeyCredentialRequestOptions,
  );
  vi.stubGlobal('PublicKeyCredential', {
    parseCreationOptionsFromJSON: parseCreation,
    parseRequestOptionsFromJSON: parseRequest,
  });
  return { parseCreation, parseRequest };
}

function makeCredential(json: Record<string, unknown> = { id: 'cred-1', type: 'public-key' }) {
  const toJSON = vi.fn(() => json);
  const credential = { toJSON } as unknown as PublicKeyCredential;
  return { credential, toJSON, json };
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('AuthService', () => {
  let service: AuthService;
  let http: HttpTestingController;
  let credentials: ReturnType<typeof makeCredentialsMock>;

  beforeEach(() => {
    credentials = makeCredentialsMock();
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: credentials,
    });

    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    service = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    vi.unstubAllGlobals();
    if (originalCredentials) {
      Object.defineProperty(navigator, 'credentials', originalCredentials);
    } else {
      Reflect.deleteProperty(navigator, 'credentials');
    }
  });

  it('runs the full setup ceremony with the exact request bodies', async () => {
    const { parseCreation } = installWebAuthn();
    const { credential, json } = makeCredential({
      id: 'cred-setup',
      type: 'public-key',
      response: { clientDataJSON: 'abc' },
    });
    credentials.create.mockResolvedValue(credential);
    const options = {
      challenge: 'Y2hhbGxlbmdl',
      rp: { name: 'FlagMe' },
      user: { id: 'dXNlcg', name: 'user', displayName: 'User' },
      pubKeyCredParams: [],
    };

    const resultPromise = service.setup('setup-token');

    const start = http.expectOne('/api/v1/setup/start');
    expect(start.request.method).toBe('POST');
    expect(start.request.body).toEqual({ token: 'setup-token' });
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options }));
    await tick();

    expect(parseCreation).toHaveBeenCalledWith(options);
    expect(credentials.create).toHaveBeenCalledOnce();
    const createOptions = credentials.create.mock.calls[0]?.[0];
    expect(createOptions).toBeDefined();
    expect(Object.keys(createOptions ?? {})).toEqual(['publicKey']);
    expect(createOptions?.publicKey).toBe(parseCreation.mock.results[0]?.value);

    const finish = http.expectOne('/api/v1/setup/finish');
    expect(finish.request.method).toBe('POST');
    expect(finish.request.body).toEqual({ ceremonyId: CEREMONY_ID, credential: json });
    finish.flush(envelope({ userId: USER_ID }));

    expect(await resultPromise).toEqual({ kind: 'success', userId: USER_ID });
  });

  it('runs the full login ceremony with the exact request bodies', async () => {
    const { parseRequest } = installWebAuthn();
    const { credential, json } = makeCredential({
      id: 'cred-login',
      type: 'public-key',
      response: { authenticatorData: 'xyz' },
    });
    credentials.get.mockResolvedValue(credential);
    const options = {
      challenge: 'Y2hhbGxlbmdl',
      allowCredentials: [],
    };

    const resultPromise = service.login();

    const start = http.expectOne('/api/v1/login/start');
    expect(start.request.method).toBe('POST');
    expect(start.request.body).toBeNull();
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options }));
    await tick();

    expect(parseRequest).toHaveBeenCalledWith(options);
    expect(credentials.get).toHaveBeenCalledOnce();
    const getOptions = credentials.get.mock.calls[0]?.[0];
    expect(getOptions).toBeDefined();
    expect(Object.keys(getOptions ?? {})).toEqual(['publicKey']);
    expect(getOptions?.publicKey).toBe(parseRequest.mock.results[0]?.value);

    const finish = http.expectOne('/api/v1/login/finish');
    expect(finish.request.method).toBe('POST');
    expect(finish.request.body).toEqual({ ceremonyId: CEREMONY_ID, credential: json });
    finish.flush(envelope({ userId: USER_ID }));

    expect(await resultPromise).toEqual({ kind: 'success', userId: USER_ID });
  });

  it('returns cancelled for NotAllowedError', async () => {
    installWebAuthn();
    credentials.get.mockRejectedValue(new DOMException('abgebrochen', 'NotAllowedError'));

    const resultPromise = service.login();
    const start = http.expectOne('/api/v1/login/start');
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options: { challenge: 'abc' } }));
    await tick();

    expect(await resultPromise).toEqual({ kind: 'cancelled' });
    http.expectNone('/api/v1/login/finish');
  });

  it('returns cancelled for AbortError', async () => {
    installWebAuthn();
    credentials.create.mockRejectedValue(new DOMException('abgebrochen', 'AbortError'));

    const resultPromise = service.setup('token');
    const start = http.expectOne('/api/v1/setup/start');
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options: { challenge: 'abc' } }));
    await tick();

    expect(await resultPromise).toEqual({ kind: 'cancelled' });
    http.expectNone('/api/v1/setup/finish');
  });

  it('returns already-registered for InvalidStateError', async () => {
    installWebAuthn();
    credentials.create.mockRejectedValue(
      new DOMException('bereits vorhanden', 'InvalidStateError'),
    );

    const resultPromise = service.setup('token');
    const start = http.expectOne('/api/v1/setup/start');
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options: { challenge: 'abc' } }));
    await tick();

    expect(await resultPromise).toEqual({ kind: 'already-registered' });
  });

  it('returns link-invalid based on the envelope code, not its text', async () => {
    installWebAuthn();

    const resultPromise = service.setup('token');
    const start = http.expectOne('/api/v1/setup/start');
    start.flush(envelope(null, 'SETUP_LINK_INVALID', 410), {
      status: 410,
      statusText: 'Gone',
    });

    expect(await resultPromise).toEqual({ kind: 'link-invalid' });
    expect(credentials.create).not.toHaveBeenCalled();
  });

  it('returns rejected for SETUP_FAILED from finish', async () => {
    installWebAuthn();
    const { credential } = makeCredential();
    credentials.create.mockResolvedValue(credential);

    const resultPromise = service.setup('token');
    const start = http.expectOne('/api/v1/setup/start');
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options: { challenge: 'abc' } }));
    await tick();

    const finish = http.expectOne('/api/v1/setup/finish');
    finish.flush(envelope(null, 'SETUP_FAILED', 400), {
      status: 400,
      statusText: 'Bad Request',
    });

    expect(await resultPromise).toEqual({ kind: 'rejected' });
  });

  it('returns rejected for LOGIN_FAILED from finish', async () => {
    installWebAuthn();
    const { credential } = makeCredential();
    credentials.get.mockResolvedValue(credential);

    const resultPromise = service.login();
    const start = http.expectOne('/api/v1/login/start');
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options: { challenge: 'abc' } }));
    await tick();

    const finish = http.expectOne('/api/v1/login/finish');
    finish.flush(envelope(null, 'LOGIN_FAILED', 401), {
      status: 401,
      statusText: 'Unauthorized',
    });

    expect(await resultPromise).toEqual({ kind: 'rejected' });
  });

  it('returns unavailable for a 503 envelope even if its text sounds rejected', async () => {
    installWebAuthn();

    const resultPromise = service.login();
    const start = http.expectOne('/api/v1/login/start');
    start.flush(envelope(null, 'SERVICE_UNAVAILABLE', 503), {
      status: 503,
      statusText: 'Service Unavailable',
    });

    expect(await resultPromise).toEqual({ kind: 'unavailable' });
  });

  it('returns unavailable on a network error', async () => {
    installWebAuthn();

    const resultPromise = service.setup('token');
    const start = http.expectOne('/api/v1/setup/start');
    start.error(new ProgressEvent('error'));

    expect(await resultPromise).toEqual({ kind: 'unavailable' });
  });

  it('returns unavailable for an unexpected 200 response', async () => {
    installWebAuthn();

    const resultPromise = service.setup('token');
    const start = http.expectOne('/api/v1/setup/start');
    start.flush({ unexpected: 'payload' }, { status: 200, statusText: 'OK' });

    expect(await resultPromise).toEqual({ kind: 'unavailable' });
  });

  it('returns unavailable when parsing the options fails', async () => {
    const { parseCreation } = installWebAuthn();
    parseCreation.mockImplementationOnce(() => {
      throw new TypeError('ungültige Optionen');
    });

    const resultPromise = service.setup('token');
    const start = http.expectOne('/api/v1/setup/start');
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options: { challenge: 'abc' } }));

    expect(await resultPromise).toEqual({ kind: 'unavailable' });
  });

  it('returns unsupported when Passkey functions are missing', async () => {
    const { parseRequest } = installWebAuthn();
    vi.stubGlobal('PublicKeyCredential', { parseRequestOptionsFromJSON: parseRequest });

    expect(await service.setup('token')).toEqual({ kind: 'unsupported' });
    http.expectNone('/api/v1/setup/start');

    installWebAuthn();
    Object.defineProperty(navigator, 'credentials', {
      configurable: true,
      value: { create: credentials.create },
    });

    expect(await service.login()).toEqual({ kind: 'unsupported' });
    http.expectNone('/api/v1/login/start');
  });

  it('returns unsupported when the credential has no toJSON', async () => {
    installWebAuthn();
    credentials.create.mockResolvedValue({} as PublicKeyCredential);

    const resultPromise = service.setup('token');
    const start = http.expectOne('/api/v1/setup/start');
    start.flush(envelope({ ceremonyId: CEREMONY_ID, options: { challenge: 'abc' } }));
    await tick();

    expect(await resultPromise).toEqual({ kind: 'unsupported' });
    http.expectNone('/api/v1/setup/finish');
  });

  it('returns the authenticated account from me', async () => {
    const resultPromise = service.me();
    const request = http.expectOne('/api/v1/me');
    expect(request.request.method).toBe('GET');
    request.flush(envelope({ userId: USER_ID }));

    expect(await resultPromise).toEqual({ kind: 'authenticated', userId: USER_ID });
  });

  it('knows the permissions from me and forgets them after 401 or logout', async () => {
    const know = async (): Promise<void> => {
      const known = service.me();
      http
        .expectOne('/api/v1/me')
        .flush(envelope({ userId: USER_ID, permissions: ['user.read', 7] }));
      await known;
      expect(service.can('user.read')).toBe(true);
      expect(service.can('user.manage')).toBe(false);
    };

    expect(service.can('user.read')).toBe(false);
    await know();
    const gone = service.me();
    http
      .expectOne('/api/v1/me')
      .flush(envelope(null, 'UNAUTHENTICATED', 401), { status: 401, statusText: 'Unauthorized' });
    await gone;
    expect(service.can('user.read')).toBe(false);

    await know();
    const logout = service.logout();
    http.expectOne('/api/v1/logout').flush(envelope(null));
    await logout;
    expect(service.account()).toBeNull();
  });

  it('shares one request between simultaneous questions', async () => {
    const both = Promise.all([service.me(), service.me()]);
    http.expectOne('/api/v1/me').flush(envelope({ userId: USER_ID }));
    expect(await both).toHaveLength(2);

    void service.me();
    http.expectOne('/api/v1/me');
  });

  it('does not let an older answer undo a logout', async () => {
    const known = service.me();
    http.expectOne('/api/v1/me').flush(envelope({ userId: USER_ID, permissions: ['user.read'] }));
    await known;

    const slow = service.me();
    const pending = http.expectOne('/api/v1/me');
    const logout = service.logout();
    http.expectOne('/api/v1/logout').flush(envelope(null));
    await logout;
    pending.flush(envelope({ userId: USER_ID, permissions: ['user.read'] }));
    await slow;
    expect(service.can('user.read')).toBe(false);
  });

  it('asks again after setup, login and logout instead of sharing an older question', async () => {
    installWebAuthn();
    credentials.create.mockResolvedValue(makeCredential().credential);
    credentials.get.mockResolvedValue(makeCredential().credential);
    const signIn = async (path: string, result: Promise<unknown>): Promise<void> => {
      http
        .expectOne(`/api/v1/${path}/start`)
        .flush(envelope({ ceremonyId: CEREMONY_ID, options: { challenge: 'abc' } }));
      await tick();
      http.expectOne(`/api/v1/${path}/finish`).flush(envelope({ userId: USER_ID }));
      expect(await result).toEqual({ kind: 'success', userId: USER_ID });
    };
    const signOut = async (): Promise<void> => {
      const result = service.logout();
      http.expectOne('/api/v1/logout').flush(envelope(null));
      expect(await result).toEqual({ kind: 'success' });
    };
    const authenticated = { kind: 'authenticated', userId: USER_ID };
    const unauthenticated = { kind: 'unauthenticated' };

    for (const [change, before, after] of [
      [() => signIn('setup', service.setup('token')), unauthenticated, authenticated],
      [signOut, authenticated, unauthenticated],
      [() => signIn('login', service.login()), unauthenticated, authenticated],
    ] as const) {
      const answer = (request: TestRequest, outcome: { kind: string }): void =>
        outcome.kind === 'authenticated'
          ? request.flush(envelope({ userId: USER_ID }))
          : request.flush(envelope(null, 'UNAUTHENTICATED', 401), {
              status: 401,
              statusText: 'Unauthorized',
            });

      const older = service.me();
      const olderRequest = http.expectOne('/api/v1/me');
      await change();
      const newer = service.me();
      const newerRequest = http.expectOne('/api/v1/me');

      answer(olderRequest, before);
      expect(await older).toEqual(before);
      // Die ältere Antwort beendet die neuere Frage nicht: Sie wird weiter geteilt.
      const shared = service.me();
      http.expectNone('/api/v1/me');
      answer(newerRequest, after);
      expect(await newer).toEqual(after);
      expect(await shared).toEqual(after);
    }
  });

  it('returns unauthenticated for 401 from me', async () => {
    const resultPromise = service.me();
    const request = http.expectOne('/api/v1/me');
    request.flush(envelope(null, 'UNAUTHENTICATED', 401), {
      status: 401,
      statusText: 'Unauthorized',
    });

    expect(await resultPromise).toEqual({ kind: 'unauthenticated' });
  });

  it('returns unavailable for 503 from me', async () => {
    const resultPromise = service.me();
    const request = http.expectOne('/api/v1/me');
    request.flush(envelope(null, 'SERVICE_UNAVAILABLE', 503), {
      status: 503,
      statusText: 'Service Unavailable',
    });

    expect(await resultPromise).toEqual({ kind: 'unavailable' });
  });

  it('returns unavailable for invalid content from me', async () => {
    const resultPromise = service.me();
    const request = http.expectOne('/api/v1/me');
    request.flush(envelope({ unexpected: true }));

    expect(await resultPromise).toEqual({ kind: 'unavailable' });
  });

  it('logs out without a request body', async () => {
    const resultPromise = service.logout();
    const request = http.expectOne('/api/v1/logout');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toBeNull();
    request.flush(envelope(null));

    expect(await resultPromise).toEqual({ kind: 'success' });
  });

  it('returns unavailable when logout fails', async () => {
    const resultPromise = service.logout();
    const request = http.expectOne('/api/v1/logout');
    request.flush(envelope(null, 'SERVICE_UNAVAILABLE', 503), {
      status: 503,
      statusText: 'Service Unavailable',
    });

    expect(await resultPromise).toEqual({ kind: 'unavailable' });
  });

  it('logs in with user name and code and knows the account', async () => {
    const pending = service.loginWithTotp('eva', '123456');
    const request = http.expectOne('/api/v1/login/totp');
    expect(request.request.body).toEqual({ userName: 'eva', code: '123456' });
    request.flush(envelope({ userId: USER_ID, permissions: ['user.read'], hasTotp: true }));

    expect(await pending).toEqual({ kind: 'success', userId: USER_ID });
    expect(service.account()).toEqual({
      userId: USER_ID,
      permissions: ['user.read'],
      hasTotp: true,
    });
  });

  it('reports every rejected code the same way', async () => {
    const pending = service.loginWithTotp('eva', '123456');
    http
      .expectOne('/api/v1/login/totp')
      .flush(envelope(null, 'LOGIN_FAILED', 401), { status: 401, statusText: 'Unauthorized' });
    expect(await pending).toEqual({ kind: 'rejected' });
    expect(service.account()).toBeNull();
  });

  it('starts and confirms TOTP and remembers that the account has it', async () => {
    const me = service.me();
    http
      .expectOne('/api/v1/me')
      .flush(envelope({ userId: USER_ID, permissions: [], hasTotp: false }));
    await me;
    expect(service.account()?.hasTotp).toBe(false);

    const starting = service.startTotp();
    const start = http.expectOne('/api/v1/totp/start');
    expect(start.request.body).toEqual({});
    const setup = { secret: 'GEZDGNBV', qrRows: ['10', '01'] };
    start.flush(envelope(setup));
    expect(await starting).toEqual({ kind: 'success', setup });
    expect(service.account()?.hasTotp).toBe(false);

    const finishing = service.finishTotp('123456');
    const finish = http.expectOne('/api/v1/totp/finish');
    expect(finish.request.body).toEqual({ code: '123456' });
    finish.flush(envelope(null));
    expect(await finishing).toEqual({ kind: 'success' });
    expect(service.account()?.hasTotp).toBe(true);
  });

  it('names the reason why TOTP is not set up', async () => {
    for (const [code, status, kind] of [
      ['TOTP_CODE_INVALID', 400, 'code-invalid'],
      ['LOGIN_TOO_OLD', 403, 'login-too-old'],
      ['UNAUTHENTICATED', 401, 'unauthenticated'],
      ['CHANGE_NOT_ALLOWED', 409, 'not-allowed'],
      ['RATE_LIMITED', 429, 'rate-limited'],
      ['SERVICE_UNAVAILABLE', 503, 'unavailable'],
    ] as const) {
      const refusal = envelope(null, code, status);
      const starting = service.startTotp();
      http.expectOne('/api/v1/totp/start').flush(refusal, { status, statusText: 'Fehler' });
      expect(await starting).toEqual({ kind });
      const finishing = service.finishTotp('123456');
      http.expectOne('/api/v1/totp/finish').flush(refusal, { status, statusText: 'Fehler' });
      expect(await finishing).toEqual({ kind });
    }
  });

  it('refuses a QR code that is not a square of modules', async () => {
    for (const qrRows of [[], ['10'], ['1x', '01'], ['10', 1], 'x']) {
      const starting = service.startTotp();
      http.expectOne('/api/v1/totp/start').flush(envelope({ secret: 'GEZDGNBV', qrRows }));
      expect(await starting).toEqual({ kind: 'unavailable' });
    }
  });

  it('offers nothing about TOTP when an older api does not mention it', async () => {
    const me = service.me();
    http.expectOne('/api/v1/me').flush(envelope({ userId: USER_ID, permissions: [] }));
    await me;
    expect(service.account()?.hasTotp).toBe(true);
  });

  it('says when there were too many requests, for every call', async () => {
    installWebAuthn();
    for (const [ask, url] of [
      [() => service.me(), '/api/v1/me'],
      [() => service.setup('t'), '/api/v1/setup/start'],
      [() => service.login(), '/api/v1/login/start'],
      [() => service.loginWithTotp('eva', '123456'), '/api/v1/login/totp'],
      [() => service.logout(), '/api/v1/logout'],
    ] as const) {
      const asked = ask();
      http
        .expectOne(url)
        .flush(envelope(null, 'RATE_LIMITED', 429), { status: 429, statusText: 'Zu viele' });
      expect(await asked, url).toEqual({ kind: 'rate-limited' });
    }
  });
});
