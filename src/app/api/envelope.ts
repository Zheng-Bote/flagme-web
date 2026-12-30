import type { components } from './schema';

export type ApiCode = components['schemas']['Code'];
export type ApiEnvelope = components['schemas']['Envelope'];

// Fehlt hier ein Code aus dem Vertrag, schlägt der Build fehl.
const ENVELOPE_CODES: Record<ApiCode, true> = {
  OK: true,
  SERVICE_DEGRADED: true,
  NOT_FOUND: true,
  METHOD_NOT_ALLOWED: true,
  INTERNAL_ERROR: true,
  INVALID_REQUEST: true,
  UNAUTHENTICATED: true,
  FORBIDDEN: true,
  SETUP_LINK_INVALID: true,
  SETUP_FAILED: true,
  LOGIN_FAILED: true,
  SERVICE_UNAVAILABLE: true,
  USER_NAME_TAKEN: true,
  GROUP_NAME_TAKEN: true,
  CHANGE_NOT_ALLOWED: true,
  TOTP_CODE_INVALID: true,
  LOGIN_TOO_OLD: true,
  CSRF_TOKEN_INVALID: true,
  RATE_LIMITED: true,
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isEnvelopeCode(value: unknown): value is ApiCode {
  return typeof value === 'string' && Object.hasOwn(ENVELOPE_CODES, value);
}

export function envelopeCodeOf(value: unknown): ApiCode | null {
  if (!isRecord(value)) {
    return null;
  }

  const code = value['code'];
  return isEnvelopeCode(code) ? code : null;
}

export function isEnvelope(value: unknown): value is ApiEnvelope {
  if (!isRecord(value)) {
    return false;
  }

  const { id, status, code, title, detail, meta } = value;

  if (
    typeof id !== 'string' ||
    typeof status !== 'number' ||
    !isEnvelopeCode(code) ||
    typeof title !== 'string' ||
    typeof detail !== 'string' ||
    !isRecord(meta) ||
    typeof meta['timestamp'] !== 'string' ||
    typeof meta['version'] !== 'string' ||
    !('data' in value)
  ) {
    return false;
  }

  return true;
}
