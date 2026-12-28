import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { envelopeCodeOf, isEnvelope, isRecord, type ApiCode } from '../api/envelope';
import type { components } from '../api/schema';

export type AuthOutcome =
  | { readonly kind: 'success'; readonly userId: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'already-registered' }
  | { readonly kind: 'link-invalid' }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'unsupported' };

export type MeOutcome =
  | { readonly kind: 'authenticated'; readonly userId: string }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'unavailable' };

export type LogoutOutcome = { readonly kind: 'success' } | { readonly kind: 'unavailable' };

type Ceremony = components['schemas']['Ceremony'];
type CeremonyFinishRequest = components['schemas']['CeremonyFinishRequest'];
type Me = components['schemas']['Me'];

type PostOutcome<T> =
  | { readonly kind: 'ok'; readonly value: T }
  | { readonly kind: 'http-error'; readonly code: ApiCode | null }
  | { readonly kind: 'unavailable' };

type FinishBuild =
  | { readonly ok: true; readonly body: CeremonyFinishRequest }
  | { readonly ok: false; readonly outcome: AuthOutcome };

function parseCeremony(value: unknown): Ceremony | null {
  if (!isEnvelope(value) || value.code !== 'OK' || !isRecord(value.data)) {
    return null;
  }

  const ceremonyId = value.data['ceremonyId'];
  const options = value.data['options'];

  if (typeof ceremonyId !== 'string' || ceremonyId.length === 0 || !isRecord(options)) {
    return null;
  }

  return { ceremonyId, options };
}

function parseMe(value: unknown): Me | null {
  if (!isEnvelope(value) || value.code !== 'OK' || !isRecord(value.data)) {
    return null;
  }

  const userId = value.data['userId'];

  if (typeof userId !== 'string' || userId.length === 0) {
    return null;
  }

  return { userId };
}

function errorName(error: unknown): string | null {
  if (!isRecord(error)) {
    return null;
  }

  const name = error['name'];
  return typeof name === 'string' ? name : null;
}

@Service()
export class AuthService {
  private readonly http = inject(HttpClient);

  async me(): Promise<MeOutcome> {
    try {
      const response = await firstValueFrom(
        this.http.get<unknown>('/api/v1/me', { observe: 'response' }),
      );

      if (response.status !== 200) {
        return { kind: 'unavailable' };
      }

      const me = parseMe(response.body);
      return me ? { kind: 'authenticated', userId: me.userId } : { kind: 'unavailable' };
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        return { kind: 'unauthenticated' };
      }
      return { kind: 'unavailable' };
    }
  }

  async setup(token: string): Promise<AuthOutcome> {
    if (!this.supportsSetup()) {
      return { kind: 'unsupported' };
    }

    const start = await this.postJson<Ceremony>(
      '/api/v1/setup/start',
      { token } satisfies components['schemas']['SetupStartRequest'],
      parseCeremony,
    );

    if (start.kind !== 'ok') {
      return this.outcomeForFailedRequest(start);
    }

    let creationOptions: PublicKeyCredentialCreationOptions;
    try {
      creationOptions = PublicKeyCredential.parseCreationOptionsFromJSON(
        start.value.options as unknown as PublicKeyCredentialCreationOptionsJSON,
      );
    } catch {
      return { kind: 'unavailable' };
    }

    let credential: Credential | null;
    try {
      credential = await navigator.credentials.create({ publicKey: creationOptions });
    } catch (error) {
      return this.outcomeForCeremonyError(error);
    }

    const finishBody = this.finishRequest(start.value.ceremonyId, credential);
    if (!finishBody.ok) {
      return finishBody.outcome;
    }

    const finish = await this.postJson<Me>('/api/v1/setup/finish', finishBody.body, parseMe);
    if (finish.kind !== 'ok') {
      return this.outcomeForFailedRequest(finish);
    }

    return { kind: 'success', userId: finish.value.userId };
  }

  async login(): Promise<AuthOutcome> {
    if (!this.supportsLogin()) {
      return { kind: 'unsupported' };
    }

    const start = await this.postJson<Ceremony>('/api/v1/login/start', null, parseCeremony);

    if (start.kind !== 'ok') {
      return this.outcomeForFailedRequest(start);
    }

    let requestOptions: PublicKeyCredentialRequestOptions;
    try {
      requestOptions = PublicKeyCredential.parseRequestOptionsFromJSON(
        start.value.options as unknown as PublicKeyCredentialRequestOptionsJSON,
      );
    } catch {
      return { kind: 'unavailable' };
    }

    let credential: Credential | null;
    try {
      credential = await navigator.credentials.get({ publicKey: requestOptions });
    } catch (error) {
      return this.outcomeForCeremonyError(error);
    }

    const finishBody = this.finishRequest(start.value.ceremonyId, credential);
    if (!finishBody.ok) {
      return finishBody.outcome;
    }

    const finish = await this.postJson<Me>('/api/v1/login/finish', finishBody.body, parseMe);
    if (finish.kind !== 'ok') {
      return this.outcomeForFailedRequest(finish);
    }

    return { kind: 'success', userId: finish.value.userId };
  }

  async logout(): Promise<LogoutOutcome> {
    const result = await this.postJson('/api/v1/logout', null, (value) =>
      isEnvelope(value) && value.code === 'OK' ? true : null,
    );

    return result.kind === 'ok' ? { kind: 'success' } : { kind: 'unavailable' };
  }

  private supportsSetup(): boolean {
    const credentials = this.credentialsContainer();
    return (
      typeof PublicKeyCredential !== 'undefined' &&
      typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function' &&
      credentials !== null &&
      typeof credentials.create === 'function'
    );
  }

  private supportsLogin(): boolean {
    const credentials = this.credentialsContainer();
    return (
      typeof PublicKeyCredential !== 'undefined' &&
      typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function' &&
      credentials !== null &&
      typeof credentials.get === 'function'
    );
  }

  private credentialsContainer(): CredentialsContainer | null {
    if (typeof navigator === 'undefined' || !navigator.credentials) {
      return null;
    }
    return navigator.credentials;
  }

  private finishRequest(ceremonyId: string, credential: Credential | null): FinishBuild {
    if (credential === null) {
      return { ok: false, outcome: { kind: 'unavailable' } };
    }

    const publicKeyCredential = credential as PublicKeyCredential;
    if (typeof publicKeyCredential.toJSON !== 'function') {
      return { ok: false, outcome: { kind: 'unsupported' } };
    }

    let credentialJson: unknown;
    try {
      credentialJson = publicKeyCredential.toJSON();
    } catch {
      return { ok: false, outcome: { kind: 'unavailable' } };
    }

    if (!isRecord(credentialJson)) {
      return { ok: false, outcome: { kind: 'unavailable' } };
    }

    return { ok: true, body: { ceremonyId, credential: credentialJson } };
  }

  private async postJson<T>(
    url: string,
    body: unknown,
    parse: (value: unknown) => T | null,
  ): Promise<PostOutcome<T>> {
    try {
      const response = await firstValueFrom(
        this.http.post<unknown>(url, body, { observe: 'response' }),
      );

      if (response.status !== 200) {
        return { kind: 'http-error', code: envelopeCodeOf(response.body) };
      }

      const value = parse(response.body);
      return value === null ? { kind: 'unavailable' } : { kind: 'ok', value };
    } catch (error) {
      if (error instanceof HttpErrorResponse) {
        return { kind: 'http-error', code: envelopeCodeOf(error.error) };
      }
      return { kind: 'unavailable' };
    }
  }

  private outcomeForFailedRequest(
    result: Exclude<PostOutcome<unknown>, { readonly kind: 'ok' }>,
  ): AuthOutcome {
    if (result.kind === 'unavailable') {
      return { kind: 'unavailable' };
    }

    if (result.code === 'SETUP_LINK_INVALID') {
      return { kind: 'link-invalid' };
    }

    if (result.code === 'SETUP_FAILED' || result.code === 'LOGIN_FAILED') {
      return { kind: 'rejected' };
    }

    return { kind: 'unavailable' };
  }

  private outcomeForCeremonyError(error: unknown): AuthOutcome {
    const name = errorName(error);

    if (name === 'NotAllowedError' || name === 'AbortError') {
      return { kind: 'cancelled' };
    }

    if (name === 'InvalidStateError') {
      return { kind: 'already-registered' };
    }

    return { kind: 'unavailable' };
  }
}
