import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SESSION_VERSION,
  buildUserSessionPayload,
  getSessionAbsoluteMaxAgeSec,
  getSessionIdleTimeoutSec,
  isSessionRevokedByTimestamp,
  validateUserSessionLifecycle,
} from '../lib/session-policy.ts';

const ROOT = process.cwd();
const readSource = (relPath) => fs.readFileSync(path.join(ROOT, relPath), 'utf8');

test('1. buildUserSessionPayload stamps sv=2, bounded 8h absExp and 2h idle exp', () => {
  const now = 1_700_000_000_000;
  const absMaxSec = getSessionAbsoluteMaxAgeSec();
  const idleSec = getSessionIdleTimeoutSec();
  assert.equal(absMaxSec, 8 * 60 * 60);
  assert.equal(idleSec, 2 * 60 * 60);

  const built = buildUserSessionPayload({ id: 'u1', email: 'a@b.com', role: 'admin' }, null, now);
  assert.equal(built.payload.sv, SESSION_VERSION);
  assert.equal(built.payload.iat, now);
  assert.equal(built.payload.lastActivity, now);
  assert.equal(built.payload.absExp, now + absMaxSec * 1000);
  assert.equal(built.payload.exp, now + idleSec * 1000);
  assert.equal(built.cookieMaxAgeSec, absMaxSec);
});

test('2. buildUserSessionPayload never extends absExp during refresh or privilege sync', () => {
  const start = 1_700_000_000_000;
  const initial = buildUserSessionPayload({ id: 'u1', email: 'a@b.com', role: 'admin' }, null, start);
  const later = start + 6 * 60 * 60 * 1000; // +6h
  const refreshed = buildUserSessionPayload(
    { id: 'u1', email: 'a@b.com', role: 'client' },
    initial.payload,
    later
  );

  assert.equal(refreshed.payload.iat, start);
  assert.equal(refreshed.payload.absExp, initial.payload.absExp);
  assert.equal(refreshed.payload.exp, initial.payload.absExp); // capped at remaining 2h
  assert.equal(refreshed.cookieMaxAgeSec, 2 * 60 * 60);
});

test('3. validateUserSessionLifecycle rejects legacy 30-day cookies immediately', () => {
  const now = 1_700_000_000_000;
  const legacyCookie = {
    id: 'u-legacy',
    email: 'old@example.com',
    role: 'admin',
    exp: now + 30 * 24 * 60 * 60 * 1000,
  };
  const check = validateUserSessionLifecycle(legacyCookie, now);
  assert.equal(check.valid, false);
  assert.equal(check.reason, 'session_legacy');
});

test('4. validateUserSessionLifecycle rejects expired absolute TTL and idle timeout', () => {
  const start = 1_700_000_000_000;
  const built = buildUserSessionPayload({ id: 'u1', email: 'a@b.com', role: 'client' }, null, start);

  // Valid at +1h
  assert.deepEqual(validateUserSessionLifecycle(built.payload, start + 60 * 60 * 1000), { valid: true });

  // Idle expired at +2h + 1ms
  const idleRes = validateUserSessionLifecycle(built.payload, start + 2 * 60 * 60 * 1000 + 1);
  assert.equal(idleRes.valid, false);
  assert.equal(idleRes.reason, 'session_idle');

  // Absolute expired at +8h + 1ms even if lastActivity is fresh
  const fakeFreshIdle = { ...built.payload, lastActivity: start + 8 * 60 * 60 * 1000 };
  const absRes = validateUserSessionLifecycle(fakeFreshIdle, start + 8 * 60 * 60 * 1000 + 1);
  assert.equal(absRes.valid, false);
  assert.equal(absRes.reason, 'session_expired');

  // Tampered absExp exceeding max window is rejected
  const tampered = { ...built.payload, absExp: start + 30 * 24 * 60 * 60 * 1000 };
  const tamperedRes = validateUserSessionLifecycle(tampered, start + 1000);
  assert.equal(tamperedRes.valid, false);
  assert.equal(tamperedRes.reason, 'invalid_session');
});

test('5. isSessionRevokedByTimestamp rejects sessions minted at or before revocation', () => {
  const t0 = 1_700_000_000_000;
  const revokedIso = new Date(t0).toISOString();

  assert.equal(isSessionRevokedByTimestamp({ iat: t0 - 1000 }, revokedIso), true);
  assert.equal(isSessionRevokedByTimestamp({ iat: t0 }, revokedIso), true);
  assert.equal(isSessionRevokedByTimestamp({ iat: undefined }, revokedIso), true);
  assert.equal(isSessionRevokedByTimestamp({ iat: t0 + 1000 }, revokedIso), false);
  assert.equal(isSessionRevokedByTimestamp({ iat: t0 - 1000 }, null), false);
});

test('6. Guards, /api/auth/me, middleware, and admin endpoints enforce strict revocation & zero cookie fallback', () => {
  const guardsSrc = readSource('src/lib/security/guards.ts');
  assert.ok(guardsSrc.includes("ACCOUNT_DELETED"), 'guards.ts must reject deleted accounts');
  assert.ok(guardsSrc.includes("SESSION_REVOKED"), 'guards.ts must reject revoked sessions');
  assert.ok(guardsSrc.includes("SESSION_IDLE_EXPIRED"), 'guards.ts must reject idle sessions');
  assert.ok(!guardsSrc.includes('profile.workspace_id || wsId'), 'guards.ts must never fall back to cookie workspaceId');
  assert.ok(guardsSrc.includes('purgeAuthCookies(res)'), 'handleApiError must purge auth cookies on session termination');

  const meSrc = readSource('src/app/api/auth/me/route.ts');
  assert.ok(meSrc.includes("reason: 'account_deleted'"), '/api/auth/me must return 401 account_deleted');
  assert.ok(meSrc.includes("reason: 'session_revoked'"), '/api/auth/me must return 401 session_revoked');
  assert.ok(meSrc.includes('purgeAuthCookies(res, req)'), '/api/auth/me must purge cookies on invalid/deleted/revoked session');
  assert.ok(meSrc.includes('buildUserSessionPayload'), '/api/auth/me must preserve iat/absExp when refreshing');

  const mwSrc = readSource('src/middleware.ts');
  assert.ok(mwSrc.includes('validateUserSessionLifecycle'), 'middleware must enforce strict sv=2 lifecycle');
  assert.ok(mwSrc.includes("request.nextUrl.searchParams.has('reason')"), 'middleware must avoid /login redirect loop on ?reason=');
  assert.ok(mwSrc.includes('SA_VAULT_COOKIE_NAME'), 'middleware cookie purge must never clear sa_vault cookie');

  const vaultSrc = readSource('src/app/api/sa-vault/overview/route.ts');
  assert.ok(vaultSrc.includes('revoke_user_sessions'), 'sa-vault must expose force session revocation');
  assert.ok(vaultSrc.includes('session_revoked_at'), 'sa-vault must bump session_revoked_at on role/workspace/suspension changes');
  assert.ok(vaultSrc.includes("signOut(targetUserId, 'global')"), 'sa-vault delete must revoke Supabase auth tokens');

  const teamSrc = readSource('src/app/api/team/members/route.ts');
  assert.ok(teamSrc.includes('session_revoked_at'), 'team/members must revoke sessions on role change or removal');

  const cookiesSrc = readSource('src/lib/security/session-cookies.ts');
  assert.ok(cookiesSrc.includes('name === SA_VAULT_COOKIE_NAME'), 'purgeAuthCookies must protect sa_vault cookie');
});

test('7. Zero hardcoded 30-day session cookie TTL remains in auth minting routes', () => {
  const routes = [
    'src/app/api/auth/verify-email/route.ts',
    'src/app/api/auth/callback/route.ts',
    'src/app/api/auth/google/callback/route.ts',
    'src/app/api/auth/google/verify/route.ts',
    'src/app/api/auth/profile/route.ts',
    'src/app/api/auth/mfa/route.ts',
    'src/app/api/billing/saspay/verify/route.ts',
    'src/app/api/workspaces/route.ts',
    'src/app/api/setup/route.ts',
  ];
  for (const rel of routes) {
    let src = readSource(rel);
    // pulsesocial_mfa_factors stores TOTP factor enrollment (not login session TTL)
    if (rel === 'src/app/api/auth/mfa/route.ts') {
      src = src.replace(/function saveUserFactorsToCookie[\s\S]*?\n\}/, '');
    }
    assert.ok(!src.includes('Max-Age=2592000'), `${rel} must not hardcode 30d Max-Age`);
    assert.ok(!src.includes('maxAge: 30 * 24 * 60 * 60'), `${rel} must not hardcode 30d maxAge`);
    assert.ok(!src.includes('maxAge: 60 * 60 * 24 * 30'), `${rel} must not hardcode 30d maxAge`);
    assert.ok(!src.includes('maxAge: 7 * 24 * 60 * 60'), `${rel} must not hardcode 7d maxAge`);
  }
});

test('8. Auth queries disambiguate user_profiles -> workspaces FK to prevent PostgREST PGRST201', () => {
  const files = [
    'src/app/api/auth/login/route.ts',
    'src/app/api/auth/me/route.ts',
    'src/app/api/auth/verify-email/route.ts',
    'src/lib/oauth-user.ts',
  ];
  for (const rel of files) {
    const src = readSource(rel);
    assert.ok(
      src.includes('workspaces:workspaces!user_profiles_workspace_id_fkey('),
      `${rel} must disambiguate user_profiles_workspace_id_fkey`
    );
    assert.ok(
      !src.includes("select('*, workspaces(*)')"),
      `${rel} must not use ambiguous workspaces(*) embed`
    );
  }
});
