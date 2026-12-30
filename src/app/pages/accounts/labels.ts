import type { AccountStatus, FailureKind, Role } from '../../accounts/accounts.service';

export const ROLE_LABELS: Record<Role, string> = {
  viewer: 'Viewer',
  editor: 'Editor',
  admin: 'Admin',
};

export const STATUS_LABELS: Record<AccountStatus, string> = {
  active: 'Aktiv',
  disabled: 'Deaktiviert',
  locked: 'Gesperrt',
};

export const ROLES = Object.keys(ROLE_LABELS) as Role[];
export const STATUSES = Object.keys(STATUS_LABELS) as AccountStatus[];

export const RATE_LIMITED_TEXT =
  'Gerade kommen zu viele Anfragen von dir. Bitte warte kurz und versuche es dann erneut.';

export const FAILURE_TEXTS: Record<FailureKind, string> = {
  unauthenticated: 'Du bist nicht mehr angemeldet.',
  forbidden: 'Dafür fehlt dir die Berechtigung.',
  invalid: 'Die Angaben sind ungültig. Bitte prüfe sie.',
  'not-found': 'Dieses Konto gibt es nicht mehr.',
  'user-name-taken': 'Diesen Benutzernamen gibt es schon.',
  'group-name-taken': 'Diese Gruppe gibt es schon.',
  'not-allowed': 'Diese Änderung ist für dieses Konto nicht erlaubt.',
  'rate-limited': RATE_LIMITED_TEXT,
  unavailable: 'Der Dienst ist gerade nicht erreichbar.',
};

// Während einer Anfrage nur `aria-disabled`: `disabled` nähme der Tastatur den Fokus.
const BUTTON =
  'inline-flex h-10 items-center justify-center rounded-md px-4 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 aria-disabled:opacity-50';
export const PRIMARY_BUTTON = `${BUTTON} bg-primary text-primary-foreground hover:bg-primary/90`;
export const SECONDARY_BUTTON = `${BUTTON} border border-border bg-background text-foreground hover:bg-muted`;
export const FIELD =
  'h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none aria-invalid:border-destructive disabled:opacity-50';
