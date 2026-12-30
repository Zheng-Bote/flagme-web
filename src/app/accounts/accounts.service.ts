import { HttpClient, HttpErrorResponse, type HttpResponse } from '@angular/common/http';
import { Service, inject } from '@angular/core';
import { firstValueFrom, type Observable } from 'rxjs';
import { envelopeCodeOf, isEnvelope, isRecord, type ApiCode } from '../api/envelope';
import type { components } from '../api/schema';

export type Account = components['schemas']['Account'];
export type Group = components['schemas']['Group'];
export type SetupLink = components['schemas']['SetupLink'];
export type NewAccount = components['schemas']['AccountCreateRequest'];
export type AccountChange = components['schemas']['AccountUpdateRequest'];
export type AccountCreated = components['schemas']['AccountCreated'];
export type FactorsReset = components['schemas']['FactorsReset'];
export type Role = components['schemas']['Role'];
export type AccountStatus = components['schemas']['AccountStatus'];

export type FailureKind =
  | 'unauthenticated'
  | 'forbidden'
  | 'invalid'
  | 'not-found'
  | 'user-name-taken'
  | 'group-name-taken'
  | 'not-allowed'
  | 'rate-limited'
  | 'unavailable';

export type Failed = { readonly kind: FailureKind };
export type Outcome<T> = { readonly kind: 'success'; readonly value: T } | Failed;

export interface AccountPage {
  readonly accounts: readonly Account[];
  /** Zahl aller Konten, nicht nur dieser Seite. */
  readonly total: number;
}

export const ACCOUNTS_PER_PAGE = 50;
const MAX_LIMIT = 100;

const FAILURES: Partial<Record<ApiCode, FailureKind>> = {
  UNAUTHENTICATED: 'unauthenticated',
  FORBIDDEN: 'forbidden',
  INVALID_REQUEST: 'invalid',
  NOT_FOUND: 'not-found',
  USER_NAME_TAKEN: 'user-name-taken',
  GROUP_NAME_TAKEN: 'group-name-taken',
  CHANGE_NOT_ALLOWED: 'not-allowed',
  RATE_LIMITED: 'rate-limited',
};

const ROLES: Record<Role, true> = { viewer: true, editor: true, admin: true };
const STATUSES: Record<AccountStatus, true> = { active: true, disabled: true, locked: true };

function isText(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function parseAccount(value: unknown): Account | null {
  if (!isRecord(value)) {
    return null;
  }

  const { id, userName, displayName, status, role, groupIds, hasPasskey } = value;

  if (
    !isText(id) ||
    !isText(userName) ||
    !isText(displayName) ||
    !isText(status) ||
    !Object.hasOwn(STATUSES, status) ||
    !isText(role) ||
    !Object.hasOwn(ROLES, role) ||
    !Array.isArray(groupIds) ||
    !groupIds.every(isText) ||
    typeof hasPasskey !== 'boolean'
  ) {
    return null;
  }

  return {
    id,
    userName,
    displayName,
    status: status as AccountStatus,
    role: role as Role,
    groupIds,
    hasPasskey,
  };
}

function parseGroup(value: unknown): Group | null {
  if (!isRecord(value)) {
    return null;
  }

  const { id, name } = value;
  return isText(id) && isText(name) ? { id, name } : null;
}

function parseSetupLink(value: unknown): SetupLink | null {
  if (!isRecord(value)) {
    return null;
  }

  const { url, expiresAt } = value;
  return isText(url) && isText(expiresAt) && !Number.isNaN(Date.parse(expiresAt))
    ? { url, expiresAt }
    : null;
}

function parseCreated(value: unknown): AccountCreated | null {
  if (!isRecord(value)) {
    return null;
  }

  const account = parseAccount(value['account']);
  const setupLink = parseSetupLink(value['setupLink']);
  return account && setupLink ? { account, setupLink } : null;
}

function parseReset(value: unknown): FactorsReset | null {
  if (!isRecord(value)) {
    return null;
  }

  const account = parseAccount(value['account']);
  if (account && value['setupLink'] === undefined) {
    // Nur einem Konto, das nicht aktiv ist, darf der Link fehlen.
    return account.status === 'active' ? null : { account };
  }
  return parseCreated(value);
}

function parseList<T>(value: unknown, parse: (item: unknown) => T | null): T[] | null {
  if (!Array.isArray(value)) {
    return null;
  }

  const items = value.map(parse).filter((item): item is T & {} => item !== null);
  return items.length === value.length ? items : null;
}

@Service()
export class AccountsService {
  private readonly http = inject(HttpClient);

  async list(offset: number): Promise<Outcome<AccountPage>> {
    const result = await this.page('/api/v1/accounts', ACCOUNTS_PER_PAGE, offset, parseAccount);
    return result.kind === 'success'
      ? { kind: 'success', value: { accounts: result.value.items, total: result.value.total } }
      : result;
  }

  /** Alle Gruppen: Zur Auswahl braucht es jede, nicht nur eine Seite. */
  async groups(): Promise<Outcome<readonly Group[]>> {
    const groups: Group[] = [];
    for (;;) {
      const result = await this.page('/api/v1/groups', MAX_LIMIT, groups.length, parseGroup);
      if (result.kind !== 'success') {
        return result;
      }
      groups.push(...result.value.items);
      if (result.value.items.length === 0 || groups.length >= result.value.total) {
        return { kind: 'success', value: groups };
      }
    }
  }

  create(account: NewAccount): Promise<Outcome<AccountCreated>> {
    return this.request(this.post('/api/v1/accounts', account), 201, parseCreated);
  }

  update(id: string, change: AccountChange): Promise<Outcome<Account>> {
    const url = `/api/v1/accounts/${encodeURIComponent(id)}`;
    const response = this.http.patch<unknown>(url, change, { observe: 'response' });
    return this.request(response, 200, parseAccount);
  }

  /** Macht einen früheren Link ungültig. */
  createSetupLink(id: string): Promise<Outcome<SetupLink>> {
    const url = `/api/v1/accounts/${encodeURIComponent(id)}/setup-link`;
    return this.request(this.post(url, {}), 201, parseSetupLink);
  }

  /** Löscht Passkeys, TOTP und Sessions; ein aktives Konto bekommt einen neuen Link. */
  resetFactors(id: string): Promise<Outcome<FactorsReset>> {
    const url = `/api/v1/accounts/${encodeURIComponent(id)}/reset-factors`;
    return this.request(this.post(url, {}), 200, parseReset);
  }

  createGroup(name: string): Promise<Outcome<Group>> {
    const body: components['schemas']['GroupCreateRequest'] = { name };
    return this.request(this.post('/api/v1/groups', body), 201, parseGroup);
  }

  private post(url: string, body: unknown): Observable<HttpResponse<unknown>> {
    return this.http.post<unknown>(url, body, { observe: 'response' });
  }

  private page<T>(
    url: string,
    limit: number,
    offset: number,
    parse: (item: unknown) => T | null,
  ): Promise<Outcome<{ readonly items: T[]; readonly total: number }>> {
    const response = this.http.get<unknown>(url, {
      observe: 'response',
      params: { limit, offset },
    });
    return this.request(response, 200, (data, meta) => {
      const items = parseList(data, parse);
      const total = meta['count'];
      return items && typeof total === 'number' ? { items, total } : null;
    });
  }

  private async request<T>(
    pending: Observable<HttpResponse<unknown>>,
    expected: number,
    parse: (data: unknown, meta: Record<string, unknown>) => T | null,
  ): Promise<Outcome<T>> {
    try {
      const { status, body } = await firstValueFrom(pending);
      if (status !== expected || !isEnvelope(body) || body.code !== 'OK') {
        return { kind: 'unavailable' };
      }
      const value = parse(body.data, { ...body.meta });
      return value === null ? { kind: 'unavailable' } : { kind: 'success', value };
    } catch (error) {
      const code = error instanceof HttpErrorResponse ? envelopeCodeOf(error.error) : null;
      return { kind: (code && FAILURES[code]) ?? 'unavailable' };
    }
  }
}
