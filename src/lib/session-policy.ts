export const SESSION_VERSION = 2;
export const SESSION_COOKIE_NAME = 'pulsesocial_session';
export const SA_VAULT_COOKIE_NAME = 'pulsesocial_sa_vault';

export const DEFAULT_SESSION_ABSOLUTE_MAX_AGE_SEC = 8 * 60 * 60; // 8h
export const DEFAULT_SESSION_IDLE_TIMEOUT_SEC = 2 * 60 * 60; // 2h

export const KNOWN_AUTH_COOKIES = [
  'pulsesocial_session',
  'pulsesocial_mfa_factors',
  'pulsesocial_email_otp',
  'pulsesocial_email_verified',
  'pulsesocial_oauth_state',
  'pulsesocial_google_oauth_state',
] as const;

export type SessionLifecycleFailureReason =
  | 'invalid_session'
  | 'session_legacy'
  | 'session_expired'
  | 'session_idle';

export interface SessionLifecycleResult {
  valid: boolean;
  reason?: SessionLifecycleFailureReason;
}

function clampInt(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, Math.floor(value)));
}

export function getSessionAbsoluteMaxAgeSec(): number {
  const raw = process.env.SESSION_MAX_AGE_SECONDS;
  if (!raw) return DEFAULT_SESSION_ABSOLUTE_MAX_AGE_SEC;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_SESSION_ABSOLUTE_MAX_AGE_SEC;
  }
  return clampInt(parsed, 300, 86400);
}

export function getSessionIdleTimeoutSec(): number {
  const absMax = getSessionAbsoluteMaxAgeSec();
  const maxIdle = Math.min(43200, absMax);
  const raw = process.env.SESSION_IDLE_TIMEOUT_SECONDS;
  if (!raw) return Math.min(DEFAULT_SESSION_IDLE_TIMEOUT_SEC, maxIdle);
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return Math.min(DEFAULT_SESSION_IDLE_TIMEOUT_SEC, maxIdle);
  }
  return clampInt(parsed, 300, maxIdle);
}

export function buildUserSessionPayload(
  claims: Record<string, any>,
  existingSession?: Record<string, any> | null,
  now = Date.now()
): { payload: Record<string, any>; cookieMaxAgeSec: number } {
  const absMaxMs = getSessionAbsoluteMaxAgeSec() * 1000;
  const idleMs = getSessionIdleTimeoutSec() * 1000;

  let iat = now;
  let absExp = now + absMaxMs;

  if (
    existingSession &&
    existingSession.sv === SESSION_VERSION &&
    typeof existingSession.iat === 'number' &&
    Number.isFinite(existingSession.iat) &&
    typeof existingSession.absExp === 'number' &&
    Number.isFinite(existingSession.absExp) &&
    existingSession.absExp > now
  ) {
    iat = existingSession.iat;
    absExp = Math.min(existingSession.absExp, existingSession.iat + absMaxMs);
  }

  const exp = Math.min(absExp, now + idleMs);
  const payload: Record<string, any> = {
    ...claims,
    sv: SESSION_VERSION,
    iat,
    lastActivity: now,
    absExp,
    exp,
  };

  return {
    payload,
    cookieMaxAgeSec: Math.max(0, Math.floor((absExp - now) / 1000)),
  };
}

export function validateUserSessionLifecycle(
  parsed: Record<string, any> | null | undefined,
  now = Date.now()
): SessionLifecycleResult {
  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, reason: 'invalid_session' };
  }

  if (parsed.sv !== SESSION_VERSION) {
    return { valid: false, reason: 'session_legacy' };
  }

  const { iat, absExp, exp, lastActivity } = parsed;
  if (
    typeof iat !== 'number' ||
    !Number.isFinite(iat) ||
    typeof absExp !== 'number' ||
    !Number.isFinite(absExp) ||
    typeof exp !== 'number' ||
    !Number.isFinite(exp)
  ) {
    return { valid: false, reason: 'invalid_session' };
  }

  const absMaxMs = getSessionAbsoluteMaxAgeSec() * 1000;
  const idleMs = getSessionIdleTimeoutSec() * 1000;

  if (absExp <= iat || absExp - iat > absMaxMs + 60_000) {
    return { valid: false, reason: 'invalid_session' };
  }

  if (now >= absExp) {
    return { valid: false, reason: 'session_expired' };
  }

  if (now >= exp) {
    return { valid: false, reason: 'session_idle' };
  }

  if (typeof lastActivity === 'number' && Number.isFinite(lastActivity)) {
    if (now - lastActivity > idleMs) {
      return { valid: false, reason: 'session_idle' };
    }
  }

  return { valid: true };
}

export function isSessionRevokedByTimestamp(
  session: { iat?: unknown } | null | undefined,
  revokedAtIso?: string | null
): boolean {
  if (!revokedAtIso) return false;
  const revokedMs = Date.parse(revokedAtIso);
  if (!Number.isFinite(revokedMs)) return false;
  return (
    typeof session?.iat !== 'number' ||
    !Number.isFinite(session.iat) ||
    session.iat <= revokedMs
  );
}

export function getUserSessionCookieOptions(maxAgeSec: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: Math.max(0, Math.floor(maxAgeSec)),
  };
}
