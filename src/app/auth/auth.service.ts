import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Service, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { envelopeCodeOf, isEnvelope, isRecord, type ApiCode } from '../api/envelope';
import type { components } from '../api/schema';

export type AuthOutcome =
  | { readonly kind: 'success'; readonly userId: string }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'already-registered' }
  | { readonly kind: 'link-invalid' }
  | { readonly kind: 'rejected' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'unsupported' };

export type MeOutcome =
  | { readonly kind: 'authenticated'; readonly userId: string }
  | { readonly kind: 'unauthenticated' }
  | { readonly kind: 'rate-limited' }
  | { readonly kind: 'unavailable' };

export type TotpSetup = components['schemas']['TotpSetup'];

export type TotpFailure =
  | 'code-invalid'
  | 'login-too-old'
  | 'unauthenticated'
  | 'not-allowed'
  | 'rate-limited'
  | 'unavailable';

export type TotpStartOutcome =
  { readonly kind: 'success'; readonly setup: TotpSetup } | { readonly kind: TotpFailure };

export type TotpFinishOutcome = { readonly kind: 'success' } | { readonly kind: TotpFailure };

export type LogoutOutcome = { readonly kind: 'success' | 'rate-limited' | 'unavailable' };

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

  // Fehlt die Liste, etwa bei einer älteren api, blendet die Oberfläche nur mehr aus.
  const names = value.data['permissions'];
  const permissions = Array.isArray(names)
    ? names.filter((name): name is string => typeof name === 'string')
    : [];

  // Eine ältere api kennt TOTP nicht; dann gibt es auch nichts einzurichten.
  const hasTotp = value.data['hasTotp'] !== false;

  return { userId, permissions, hasTotp };
}

function parseTotpSetup(value: unknown): TotpSetup | null {
  if (!isEnvelope(value) || value.code !== 'OK' || !isRecord(value.data)) {
    return null;
  }

  const { secret, qrRows } = value.data;
  if (typeof secret !== 'string' || secret.length === 0 || !Array.isArray(qrRows)) {
    return null;
  }

  const rows = qrRows.filter((row): row is string => typeof row === 'string');
  const square =
    rows.length > 0 &&
    rows.length === qrRows.length &&
    rows.every((row) => row.length === rows.length && /^[01]+$/.test(row));
  return square ? { secret, qrRows: rows } : null;
}

function parseOk(value: unknown): true | null {
  return isEnvelope(value) && value.code === 'OK' ? true : null;
}

function isRateLimited(result: PostOutcome<unknown>): boolean {
  return result.kind === 'http-error' && result.code === 'RATE_LIMITED';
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
  private readonly currentAccount = signal<Me | null>(null);
  private pendingMe: Promise<MeOutcome> | null = null;

  /** Das angemeldete Konto, soweit bekannt; Grundlage für Menü und Seiten. */
  readonly account = this.currentAccount.asReadonly();

  /** Nur zum Ausblenden: Geprüft wird jede Aktion auf dem Server (AD-10). */
  can(permission: string): boolean {
    return this.account()?.permissions.includes(permission) ?? false;
  }

  /** Gleichzeitige Fragen, etwa von Menü und Seite, teilen sich eine Anfrage. */
  me(): Promise<MeOutcome> {
    if (this.pendingMe) {
      return this.pendingMe;
    }

    const pending = this.askMe().finally(() => {
      if (this.pendingMe === pending) {
        this.pendingMe = null;
      }
    });
    this.pendingMe = pending;
    return pending;
  }

  /** Eine noch laufende Frage stammt von vorher; wer jetzt fragt, bekommt eine neue. */
  private changeAccount(account: Me | null): void {
    this.pendingMe = null;
    this.currentAccount.set(account);
  }

  private async askMe(): Promise<MeOutcome> {
    const before = this.account();
    // Eine Anmeldung oder Abmeldung in der Zwischenzeit weiß es besser.
    const know = (account: Me | null): void => {
      if (this.account() === before) {
        this.currentAccount.set(account);
      }
    };

    try {
      const response = await firstValueFrom(
        this.http.get<unknown>('/api/v1/me', { observe: 'response' }),
      );

      if (response.status !== 200) {
        return { kind: 'unavailable' };
      }

      const me = parseMe(response.body);
      if (!me) {
        return { kind: 'unavailable' };
      }
      know(me);
      return { kind: 'authenticated', userId: me.userId };
    } catch (error) {
      if (error instanceof HttpErrorResponse && error.status === 401) {
        know(null);
        return { kind: 'unauthenticated' };
      }
      if (error instanceof HttpErrorResponse && envelopeCodeOf(error.error) === 'RATE_LIMITED') {
        return { kind: 'rate-limited' };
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

    this.changeAccount(finish.value);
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

    this.changeAccount(finish.value);
    return { kind: 'success', userId: finish.value.userId };
  }

  async loginWithTotp(userName: string, code: string): Promise<AuthOutcome> {
    const result = await this.postJson<Me>(
      '/api/v1/login/totp',
      { userName, code } satisfies components['schemas']['TotpLoginRequest'],
      parseMe,
    );
    if (result.kind !== 'ok') {
      return this.outcomeForFailedRequest(result);
    }

    this.changeAccount(result.value);
    return { kind: 'success', userId: result.value.userId };
  }

  /** Jeder Aufruf erzeugt ein neues Geheimnis, das vorige gilt dann nicht mehr. */
  async startTotp(): Promise<TotpStartOutcome> {
    const result = await this.postJson<TotpSetup>('/api/v1/totp/start', {}, parseTotpSetup);
    return result.kind === 'ok'
      ? { kind: 'success', setup: result.value }
      : { kind: this.totpFailure(result) };
  }

  async finishTotp(code: string): Promise<TotpFinishOutcome> {
    const result = await this.postJson(
      '/api/v1/totp/finish',
      { code } satisfies components['schemas']['TotpFinishRequest'],
      parseOk,
    );
    if (result.kind !== 'ok') {
      return { kind: this.totpFailure(result) };
    }

    const account = this.account();
    if (account) {
      this.changeAccount({ ...account, hasTotp: true });
    }
    return { kind: 'success' };
  }

  async logout(): Promise<LogoutOutcome> {
    const result = await this.postJson('/api/v1/logout', null, parseOk);

    if (result.kind !== 'ok') {
      return { kind: isRateLimited(result) ? 'rate-limited' : 'unavailable' };
    }

    this.changeAccount(null);
    return { kind: 'success' };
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

  private totpFailure(result: Exclude<PostOutcome<unknown>, { readonly kind: 'ok' }>): TotpFailure {
    switch (result.kind === 'http-error' ? result.code : null) {
      case 'TOTP_CODE_INVALID':
        return 'code-invalid';
      case 'LOGIN_TOO_OLD':
        return 'login-too-old';
      case 'UNAUTHENTICATED':
        return 'unauthenticated';
      case 'CHANGE_NOT_ALLOWED':
        return 'not-allowed';
      case 'RATE_LIMITED':
        return 'rate-limited';
      default:
        return 'unavailable';
    }
  }

  private outcomeForFailedRequest(
    result: Exclude<PostOutcome<unknown>, { readonly kind: 'ok' }>,
  ): AuthOutcome {
    if (result.kind === 'unavailable') {
      return { kind: 'unavailable' };
    }

    if (isRateLimited(result)) {
      return { kind: 'rate-limited' };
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
