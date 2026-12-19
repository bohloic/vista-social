import crypto from 'crypto';

function getAuthSecret(): string {
  return process.env.SUPABASE_SERVICE_ROLE_KEY || '';
}

/**
 * Hash a password securely using scrypt with random salt.
 */
export function hashPassword(password: string): { hash: string; salt: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64);
  return {
    hash: derivedKey.toString('hex'),
    salt,
  };
}

/**
 * Verify password against stored scrypt hash in constant time (anti-timing attacks).
 */
export function verifyPassword(password: string, storedHash: string, salt: string): boolean {
  if (!password || !storedHash || !salt) return false;
  try {
    const derivedKey = crypto.scryptSync(password, salt, 64);
    const keyBuffer = Buffer.from(derivedKey.toString('hex'), 'hex');
    const hashBuffer = Buffer.from(storedHash, 'hex');

    if (keyBuffer.length !== hashBuffer.length) {
      return false;
    }

    return crypto.timingSafeEqual(keyBuffer, hashBuffer);
  } catch (err) {
    return false;
  }
}

/**
 * Sign session data with HMAC-SHA256.
 * Automatically stamps bounded lifecycle fields on user session tokens
 * without relative imports (for Node 22 native --test compatibility).
 */
export function createSignedSession(payload: Record<string, any>): string {
  const isUserSession = Boolean(
    payload &&
      (payload.id || payload.userId) &&
      !payload.factors &&
      !payload.codeHash &&
      !payload.otpHash &&
      !payload.nonce &&
      !payload.state
  );

  let finalPayload = payload;
  if (isUserSession) {
    const now = Date.now();
    const rawMax = Number(process.env.SESSION_MAX_AGE_SECONDS);
    const absMaxSec =
      Number.isFinite(rawMax) && rawMax > 0
        ? Math.max(300, Math.min(86400, Math.floor(rawMax)))
        : 8 * 60 * 60;
    const absMaxMs = absMaxSec * 1000;

    const iat =
      typeof payload.iat === 'number' && Number.isFinite(payload.iat)
        ? payload.iat
        : now;
    const absExp =
      typeof payload.absExp === 'number' && Number.isFinite(payload.absExp)
        ? Math.min(payload.absExp, iat + absMaxMs)
        : iat + absMaxMs;
    const lastActivity =
      typeof payload.lastActivity === 'number' && Number.isFinite(payload.lastActivity)
        ? payload.lastActivity
        : now;
    const exp =
      typeof payload.exp === 'number' && Number.isFinite(payload.exp)
        ? Math.min(payload.exp, absExp)
        : absExp;

    finalPayload = {
      ...payload,
      sv: 2,
      iat,
      lastActivity,
      absExp,
      exp,
    };
  }

  const data = JSON.stringify(finalPayload);
  const signature = crypto.createHmac('sha256', getAuthSecret()).update(data).digest('hex');
  return Buffer.from(JSON.stringify({ data, signature })).toString('base64');
}

/**
 * Verify HMAC-SHA256 session token and check expiration.
 */
export function verifySignedSession(token: string): Record<string, any> | null {
  try {
    const raw = Buffer.from(token, 'base64').toString('utf-8');
    const { data, signature } = JSON.parse(raw);

    const expectedSignature = crypto.createHmac('sha256', getAuthSecret()).update(data).digest('hex');
    const expectedBuf = Buffer.from(expectedSignature, 'hex');
    const actualBuf = Buffer.from(signature, 'hex');

    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return null;
    }

    const parsed = JSON.parse(data);
    const now = Date.now();
    if (typeof parsed.exp === 'number' && parsed.exp <= now) {
      return null;
    }
    if (typeof parsed.absExp === 'number' && parsed.absExp <= now) {
      return null;
    }

    return parsed;
  } catch (err) {
    return null;
  }
}

/**
 * Generate CSRF token for request protection.
 */
export function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('hex');
}
