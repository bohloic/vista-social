import crypto from 'node:crypto';

export const VAULT_COOKIE_NAME = 'pulsesocial_sa_vault';
export const VAULT_INTERNAL_GATE_HEADER = 'x-sa-internal-gate';
export const VAULT_CLIENT_GATE_HEADER = 'x-sa-gate';

export const VAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes inactivity timeout
export const VAULT_ABSOLUTE_TTL_MS = 4 * 60 * 60 * 1000; // 4 hours max session
export const VAULT_STEP_UP_TTL_MS = 5 * 60 * 1000; // 5 minutes step-up window
export const VAULT_MAX_FAILED_ATTEMPTS = 5;
export const VAULT_LOCKOUT_MS = 30 * 60 * 1000; // 30 minutes lockout

export const RESERVED_SLUGS = new Set([
  'admin',
  'super-admin',
  'superadmin',
  'dashboard',
  'login',
  'settings',
  'api',
  'sa-vault-portal',
  'vault',
  'console',
  'panel',
  'root',
  'setup',
  'maintenance',
  'billing',
]);

const SLUG_REGEX = /^[a-zA-Z0-9_-]{10,64}$/;

/**
 * Validates that a vault route slug is non-predictable, URL-safe, and not a reserved SaaS path.
 */
export function isValidVaultSlug(slug: string | null | undefined): slug is string {
  if (!slug || typeof slug !== 'string') return false;
  const trimmed = slug.trim().replace(/^\/+|\/+$/g, '');
  if (!SLUG_REGEX.test(trimmed)) return false;
  if (RESERVED_SLUGS.has(trimmed.toLowerCase())) return false;
  return true;
}

/**
 * Reads the server-only secret slug for the Super-Admin Vault.
 * Fail-closed: returns null if missing, malformed, or too predictable.
 */
export function getVaultRouteSlug(): string | null {
  const raw = (process.env.SUPER_ADMIN_ROUTE_SLUG || '').trim().replace(/^\/+|\/+$/g, '');
  return isValidVaultSlug(raw) ? raw : null;
}

/**
 * Timing-safe verification of a candidate vault slug against the configured server slug.
 */
export function verifyVaultGateSlug(candidate: string | null | undefined): boolean {
  const configured = getVaultRouteSlug();
  if (!configured || !candidate) return false;
  const cleanCandidate = String(candidate).trim().replace(/^\/+|\/+$/g, '');
  const expectedBuf = Buffer.from(configured, 'utf8');
  const candidateBuf = Buffer.from(cleanCandidate, 'utf8');
  if (expectedBuf.length !== candidateBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

/**
 * Isolated HMAC signing secret for the Super-Admin Vault cookie & internal gate.
 * Uses SUPER_ADMIN_SESSION_SECRET if >= 32 chars, or a domain-separated SHA-256
 * derivation that is strictly distinct from pulsesocial_session's signing key.
 * Matches Edge middleware's key derivation byte-for-byte.
 */
export function getVaultSessionSecret(): string {
  const explicit = (process.env.SUPER_ADMIN_SESSION_SECRET || '').trim();
  if (explicit.length >= 32) {
    return explicit;
  }
  const baseSessionSecret = (process.env.SESSION_SECRET || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!baseSessionSecret && !serviceKey) {
    return '';
  }
  return crypto
    .createHash('sha256')
    .update(`sa-vault-v1-isolated:${baseSessionSecret}:${serviceKey}`)
    .digest('hex');
}

/**
 * Optional server-pinned owner email (recommended in production).
 */
export function getVaultOwnerEmail(): string | null {
  const raw = (process.env.SUPER_ADMIN_OWNER_EMAIL || '').trim().toLowerCase();
  return raw.includes('@') ? raw : null;
}

/**
 * Optional IP / IP-prefix allowlist configured via SUPER_ADMIN_ALLOWED_IPS (comma-separated).
 */
export function getVaultAllowedIps(): string[] {
  const raw = (process.env.SUPER_ADMIN_ALLOWED_IPS || '').trim();
  if (!raw) return [];
  return raw
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
}

/**
 * Checks whether a client IP satisfies SUPER_ADMIN_ALLOWED_IPS (when configured).
 */
export function isIpAllowedForVault(clientIp: string): boolean {
  const allowlist = getVaultAllowedIps();
  if (allowlist.length === 0) return true;
  const cleanIp = String(clientIp || '').trim();
  if (!cleanIp) return false;

  for (const allowed of allowlist) {
    if (allowed === '*') continue; // Reject wildcard '*' for Zero-Trust safety
    if (allowed.endsWith('*') || allowed.endsWith('.')) {
      const prefix = allowed.replace(/\*+$/, '');
      if (prefix && cleanIp.startsWith(prefix)) return true;
    } else if (cleanIp === allowed) {
      return true;
    }
  }
  return false;
}

/**
 * RFC 4180 CSV cell sanitizer with anti-formula injection protection (Excel/Sheets).
 */
export function sanitizeCsvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const trimmedLeading = raw.replace(/^[\u0000-\u0020]+/, '');
  const isFormulaRisk = /^[=+\-@\t\r]/.test(raw) || /^[=+\-@]/.test(trimmedLeading);
  const safe = isFormulaRisk ? `'${raw}` : raw;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

/**
 * Builds an RFC 4180 formula-safe CSV payload with UTF-8 BOM for Excel compatibility.
 */
export function buildSafeCsv(headers: string[], rows: Array<Array<unknown>>): string {
  const headerLine = headers.map((h) => sanitizeCsvCell(h)).join(',');
  const dataLines = rows.map((row) => row.map((cell) => sanitizeCsvCell(cell)).join(','));
  return '\uFEFF' + [headerLine, ...dataLines].join('\r\n');
}
