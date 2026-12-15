import crypto from 'node:crypto';

export interface VaultCookiePayload {
  sid: string;
  token: string;
  email: string;
  iat: number;
  exp: number;
}

export interface RecoveryCodeEntry {
  hash: string;
  salt: string;
  usedAt: string | null;
}

function resolveIsolatedVaultSecret(explicitSecret?: string): string {
  if (explicitSecret && explicitSecret.length >= 32) return explicitSecret;
  const explicit = (process.env.SUPER_ADMIN_SESSION_SECRET || '').trim();
  if (explicit.length >= 32) return explicit;
  const baseSessionSecret = (process.env.SESSION_SECRET || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!baseSessionSecret && !serviceKey) return '';
  return crypto
    .createHash('sha256')
    .update(`sa-vault-v1-isolated:${baseSessionSecret}:${serviceKey}`)
    .digest('hex');
}

function scryptHashSecret(value: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(value, salt, 64);
  return { hash: derivedKey.toString('hex'), salt };
}

function scryptVerifySecret(value: string, storedHash: string, salt: string): boolean {
  if (!value || !storedHash || !salt) return false;
  try {
    const derivedKey = crypto.scryptSync(value, salt, 64);
    const keyBuffer = Buffer.from(derivedKey.toString('hex'), 'hex');
    const hashBuffer = Buffer.from(storedHash, 'hex');
    if (keyBuffer.length !== hashBuffer.length) return false;
    return crypto.timingSafeEqual(keyBuffer, hashBuffer);
  } catch {
    return false;
  }
}

export function hashOpaqueToken(raw: string): string {
  return crypto.createHash('sha256').update(String(raw || '')).digest('hex');
}

export function computeUaHash(ua: string): string {
  const secret = resolveIsolatedVaultSecret() || 'ua-fallback';
  return crypto
    .createHmac('sha256', secret)
    .update(`ua:${String(ua || '').trim().slice(0, 512)}`)
    .digest('hex');
}

export function computeIpSubnetHash(ip: string): string {
  const clean = String(ip || '').trim();
  let prefix = clean;
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      prefix = `${parts[0]}.${parts[1]}.${parts[2]}.0/24`;
    }
  } else if (clean.includes(':')) {
    prefix = clean.split(':').slice(0, 4).join(':') + '::/64';
  }
  const secret = resolveIsolatedVaultSecret() || 'ip-fallback';
  return crypto.createHmac('sha256', secret).update(`subnet:${prefix}`).digest('hex');
}

/**
 * Signs the Super-Admin Vault session cookie using the isolated Vault secret.
 */
export function signVaultCookie(payload: VaultCookiePayload, secretOverride?: string): string {
  const secret = resolveIsolatedVaultSecret(secretOverride);
  if (!secret) {
    throw new Error('SUPER_ADMIN_SESSION_SECRET indisponible');
  }
  const data = JSON.stringify(payload);
  const signature = crypto.createHmac('sha256', secret).update(data).digest('hex');
  return Buffer.from(JSON.stringify({ data, signature }), 'utf8').toString('base64url');
}

/**
 * Verifies the isolated Super-Admin Vault cookie in constant time.
 * Never accepts tokens signed with pulsesocial_session's key.
 */
export function verifyVaultCookie(
  cookieValue: string | undefined | null,
  secretOverride?: string
): VaultCookiePayload | null {
  try {
    if (!cookieValue) return null;
    const secret = resolveIsolatedVaultSecret(secretOverride);
    if (!secret) return null;

    let rawStr: string;
    try {
      rawStr = Buffer.from(cookieValue, 'base64url').toString('utf8');
    } catch {
      rawStr = Buffer.from(cookieValue, 'base64').toString('utf8');
    }

    const parsedOuter = JSON.parse(rawStr) as { data?: string; signature?: string };
    if (!parsedOuter?.data || !parsedOuter?.signature) return null;

    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(parsedOuter.data)
      .digest('hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    const actualBuf = Buffer.from(parsedOuter.signature, 'hex');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return null;
    }

    const payload = JSON.parse(parsedOuter.data) as VaultCookiePayload;
    if (!payload?.sid || !payload?.token || !payload?.email) return null;
    if (typeof payload.exp !== 'number' || payload.exp <= Date.now()) return null;

    return payload;
  } catch {
    return null;
  }
}

/**
 * Signs the short-lived internal header injected by middleware when rewriting /<SLUG> -> /sa-vault-portal.
 * Format: "<tsMs>.<hmacHex>"
 */
export function signInternalGateHeader(slug: string, nowMs = Date.now(), secretOverride?: string): string {
  const secret = resolveIsolatedVaultSecret(secretOverride);
  if (!secret || !slug) return '';
  const ts = String(nowMs);
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`internal-gate:${slug}:${ts}`)
    .digest('hex');
  return `${ts}.${sig}`;
}

/**
 * Verifies the middleware-injected x-sa-internal-gate header (max age 60s).
 */
export function verifyInternalGateHeader(
  headerValue: string | null | undefined,
  expectedSlug: string | null | undefined,
  nowMs = Date.now(),
  secretOverride?: string
): boolean {
  try {
    if (!headerValue || !expectedSlug) return false;
    const secret = resolveIsolatedVaultSecret(secretOverride);
    if (!secret) return false;
    const dotIdx = headerValue.indexOf('.');
    if (dotIdx <= 0) return false;
    const tsStr = headerValue.slice(0, dotIdx);
    const sigHex = headerValue.slice(dotIdx + 1);
    const ts = Number(tsStr);
    if (!Number.isFinite(ts) || Math.abs(nowMs - ts) > 60_000) {
      return false;
    }
    const expectedSig = crypto
      .createHmac('sha256', secret)
      .update(`internal-gate:${expectedSlug}:${tsStr}`)
      .digest('hex');
    const expBuf = Buffer.from(expectedSig, 'hex');
    const gotBuf = Buffer.from(sigHex, 'hex');
    if (expBuf.length !== gotBuf.length) return false;
    return crypto.timingSafeEqual(expBuf, gotBuf);
  } catch {
    return false;
  }
}

/**
 * Validates Master Passphrase strength (min 14 chars + upper, lower, digit, symbol).
 */
export function validateMasterPassphraseStrength(passphrase: string): {
  valid: boolean;
  error?: string;
} {
  if (typeof passphrase !== 'string' || passphrase.length < 14) {
    return {
      valid: false,
      error: 'La phrase secrète maître doit contenir au moins 14 caractères.',
    };
  }
  if (passphrase.length > 128) {
    return { valid: false, error: 'La phrase secrète ne doit pas dépasser 128 caractères.' };
  }
  if (!/[a-z]/.test(passphrase)) {
    return { valid: false, error: 'La phrase secrète doit contenir au moins une minuscule.' };
  }
  if (!/[A-Z]/.test(passphrase)) {
    return { valid: false, error: 'La phrase secrète doit contenir au moins une majuscule.' };
  }
  if (!/[0-9]/.test(passphrase)) {
    return { valid: false, error: 'La phrase secrète doit contenir au moins un chiffre.' };
  }
  if (!/[^a-zA-Z0-9]/.test(passphrase)) {
    return {
      valid: false,
      error: 'La phrase secrète doit contenir au moins un caractère spécial.',
    };
  }
  return { valid: true };
}

/**
 * Generates N single-use recovery codes (format: XXXX-XXXX-XXXX) and their salted scrypt hashes.
 */
export function generateRecoveryCodes(count = 8): {
  plainCodes: string[];
  hashedEntries: RecoveryCodeEntry[];
} {
  const plainCodes: string[] = [];
  const hashedEntries: RecoveryCodeEntry[] = [];
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  for (let i = 0; i < count; i++) {
    const bytes = crypto.randomBytes(12);
    let raw = '';
    for (let j = 0; j < 12; j++) {
      raw += alphabet[bytes[j] % alphabet.length];
    }
    const formatted = `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;
    const { hash, salt } = scryptHashSecret(formatted.replace(/-/g, ''));
    plainCodes.push(formatted);
    hashedEntries.push({ hash, salt, usedAt: null });
  }

  return { plainCodes, hashedEntries };
}

/**
 * Verifies a recovery code in constant time and marks it as consumed if unused.
 */
export function verifyAndConsumeRecoveryCode(
  inputCode: string,
  entries: RecoveryCodeEntry[]
): { matched: boolean; updatedEntries: RecoveryCodeEntry[] } {
  const normalized = String(inputCode || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (normalized.length < 10 || !Array.isArray(entries)) {
    return { matched: false, updatedEntries: entries || [] };
  }

  let matchedIndex = -1;
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i];
    if (!entry || entry.usedAt) continue;
    if (scryptVerifySecret(normalized, entry.hash, entry.salt)) {
      matchedIndex = i;
      break;
    }
  }

  if (matchedIndex === -1) {
    return { matched: false, updatedEntries: entries };
  }

  const nowIso = new Date().toISOString();
  const updatedEntries = entries.map((entry, idx) =>
    idx === matchedIndex ? { ...entry, usedAt: nowIso } : entry
  );

  return { matched: true, updatedEntries };
}
