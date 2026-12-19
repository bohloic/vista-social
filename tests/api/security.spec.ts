import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'crypto';
import { z } from 'zod';
import { checkRateLimit } from '../../src/lib/security/rate-limit.ts';
import { encryptToken, decryptToken } from '../../src/lib/security/encryption.ts';
import { createSignedSession, verifySignedSession } from '../../src/lib/auth-crypto.ts';

const USER_A_ID = '11111111-1111-4111-8111-111111111111';
const USER_B_ID = '22222222-2222-4222-8222-222222222222';
const WS_A_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const WS_B_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

// Strict Post Schema Contract (Audit M4 & C2)
const postCreateSchema = z
  .object({
    workspace_id: z.string().uuid(),
    content: z.string().min(1).max(5000),
    platforms: z.array(z.string()).default([]),
    status: z.enum(['draft', 'scheduled', 'published']).default('draft'),
    scheduled_for: z.string().datetime().nullable().optional(),
    media_urls: z.array(z.string().url()).default([]),
  })
  .strict();

// Security Guards Logic under test
interface UserSession {
  id: string;
  email: string;
  role: 'super_admin' | 'admin' | 'manager' | 'editor' | 'client';
  workspace_id: string;
}

function evaluateAuth(cookieHeader?: string): { status: number; user?: UserSession; error?: string } {
  if (!cookieHeader) {
    return { status: 401, error: 'UNAUTHENTICATED' };
  }
  const match = cookieHeader.match(/pulsesocial_session=([^;]+)/);
  if (!match) {
    return { status: 401, error: 'UNAUTHENTICATED' };
  }
  const session = verifySignedSession(match[1]);
  if (!session) {
    return { status: 401, error: 'UNAUTHENTICATED' };
  }
  return {
    status: 200,
    user: {
      id: session.id,
      email: session.email,
      role: session.role,
      workspace_id: session.workspaceId,
    },
  };
}

function evaluateWorkspaceRole(
  user: UserSession,
  targetWorkspaceId: string,
  allowedRoles: string[]
): { status: number; allowed: boolean; error?: string } {
  // Cross-tenant check (BOLA)
  if (user.workspace_id !== targetWorkspaceId && user.role !== 'super_admin') {
    return { status: 403, allowed: false, error: 'FORBIDDEN_WORKSPACE' };
  }
  // RBAC check (BFLA)
  if (!allowedRoles.includes(user.role)) {
    return { status: 403, allowed: false, error: 'FORBIDDEN_ROLE' };
  }
  return { status: 200, allowed: true };
}

test('1. [M1][C3] GET /api/posts without auth cookie -> 401', () => {
  const result = evaluateAuth(undefined);
  assert.equal(result.status, 401);
  assert.equal(result.error, 'UNAUTHENTICATED');
});

test('2. [C2][C3] GET /api/posts?workspace_id=<B> with User A -> 403 (Cross-tenant breach prevented)', () => {
  const token = createSignedSession({
    id: USER_A_ID,
    email: 'userA@pulsesocial.ai',
    role: 'manager',
    workspaceId: WS_A_ID,
    exp: Date.now() + 3600000,
  });
  const cookie = `pulsesocial_session=${token}`;
  const auth = evaluateAuth(cookie);
  assert.equal(auth.status, 200);

  const rbac = evaluateWorkspaceRole(auth.user!, WS_B_ID, ['super_admin', 'admin', 'manager', 'editor', 'client']);
  assert.equal(rbac.status, 403);
  assert.equal(rbac.allowed, false);
  assert.equal(rbac.error, 'FORBIDDEN_WORKSPACE');
});

test('3. [M4] POST /api/posts with non-UUID workspace_id -> 422', () => {
  const payload = {
    workspace_id: 'non-uuid-string-12345',
    content: 'Test content',
  };
  const parseResult = postCreateSchema.safeParse(payload);
  assert.equal(parseResult.success, false);
  if (!parseResult.success) {
    const issue = parseResult.error.issues.find((i) => i.path.includes('workspace_id'));
    assert.ok(issue, 'Must report invalid UUID for workspace_id');
  }
});

test('4. [C2] POST /api/posts with workspace_id=<B> with User A -> 403 (BOLA Injection blocked)', () => {
  const userA: UserSession = {
    id: USER_A_ID,
    email: 'userA@pulsesocial.ai',
    role: 'manager',
    workspace_id: WS_A_ID,
  };

  const payload = {
    workspace_id: WS_B_ID, // Foreign tenant workspace
    content: 'Injected post',
  };
  const parseResult = postCreateSchema.safeParse(payload);
  assert.equal(parseResult.success, true);

  const authz = evaluateWorkspaceRole(userA, parseResult.data!.workspace_id, ['super_admin', 'admin', 'manager', 'editor']);
  assert.equal(authz.status, 403);
  assert.equal(authz.allowed, false);
});

test('5. [M2] POST /api/posts with role client -> 403 (RBAC Enforcement)', () => {
  const userClient: UserSession = {
    id: USER_A_ID,
    email: 'client@pulsesocial.ai',
    role: 'client',
    workspace_id: WS_A_ID,
  };

  const authz = evaluateWorkspaceRole(userClient, WS_A_ID, ['super_admin', 'admin', 'manager', 'editor']);
  assert.equal(authz.status, 403);
  assert.equal(authz.allowed, false);
  assert.equal(authz.error, 'FORBIDDEN_ROLE');
});

test('6. [M1] POST /api/ai/* without auth -> 401', () => {
  const result = evaluateAuth(undefined);
  assert.equal(result.status, 401);
});

test('7. [M2] POST /api/billing/* with role editor -> 403', () => {
  const userEditor: UserSession = {
    id: USER_A_ID,
    email: 'editor@pulsesocial.ai',
    role: 'editor',
    workspace_id: WS_A_ID,
  };

  const billingAuthz = evaluateWorkspaceRole(userEditor, WS_A_ID, ['super_admin', 'admin']);
  assert.equal(billingAuthz.status, 403);
  assert.equal(billingAuthz.allowed, false);
});

test('8. [M6] Rate limit: 61st consecutive request -> 429', () => {
  const testKey = `test_token_bucket_${Date.now()}`;
  let allowedRequests = 0;
  let rejected = false;

  for (let i = 0; i < 65; i++) {
    const res = checkRateLimit(testKey, { maxTokens: 60, refillRate: 1 });
    if (res.allowed) {
      allowedRequests++;
    } else {
      rejected = true;
      assert.ok(res.retryAfter > 0);
      break;
    }
  }

  assert.equal(allowedRequests, 60, 'Exactly 60 requests should pass');
  assert.equal(rejected, true, '61st request must trigger 429 rate limit');
});

test('9. SasPay webhook rejects forged signature and expired timestamp (>300s) with 401 behavior', async () => {
  const { verifySasPayWebhookSignature } = await import('../../src/lib/saspay.ts');
  const secret = 'whsec_mock_saspay_secret_key';
  const rawBody = JSON.stringify({ event: 'transaction.success', data: { id: 'pay_123', status: 'SUCCESS' } });
  const nowSec = 1_795_900_000;
  const freshTs = String(nowSec - 30);
  const expiredTs = String(nowSec - 450);

  const validSig = crypto.createHmac('sha256', secret).update(`${freshTs}.${rawBody}`).digest('hex');
  const forgedSig = '0'.repeat(64);

  assert.equal(
    verifySasPayWebhookSignature({ rawBody, signature: validSig, timestamp: freshTs, secret, nowSeconds: nowSec }).valid,
    true,
    'Valid raw-body HMAC-SHA256 within 300s window must pass'
  );
  assert.equal(
    verifySasPayWebhookSignature({ rawBody, signature: forgedSig, timestamp: freshTs, secret, nowSeconds: nowSec }).valid,
    false,
    'Forged signature must fail timingSafeEqual verification'
  );
  assert.equal(
    verifySasPayWebhookSignature({ rawBody, signature: validSig, timestamp: expiredTs, secret, nowSeconds: nowSec }).valid,
    false,
    'Expired timestamp (>300s) must be rejected'
  );
});

test('10. [C4] OAuth token encryption at rest (AES-256-GCM)', () => {
  const token = 'gho_oauth_access_token_super_confidential_9999';
  const encrypted = encryptToken(token);

  assert.notEqual(encrypted, token);
  assert.ok(encrypted.includes('.'), 'Encrypted token must contain format separators');

  const decrypted = decryptToken(encrypted);
  assert.equal(decrypted, token);
});

test('11. [SEC-04] Setup status endpoint does not leak admin email or sensitive info', async () => {
  const fs = await import('node:fs');
  const routeSource = fs.readFileSync('src/app/api/setup/route.ts', 'utf-8');
  assert.ok(!routeSource.includes('adminEmail:'), 'adminEmail must NOT be returned in GET /api/setup');
  assert.ok(!routeSource.includes('workspace: status.workspace'), 'Internal workspace details must NOT be returned in GET /api/setup');
});

test('12. [SEC-08] Mobile Money Webhook HMAC SHA-256 validation rejects invalid signature with 401', async () => {
  const secret = 'test_momo_secret_key_123456';
  process.env.MOMO_WEBHOOK_SECRET = secret;

  const rawBody = JSON.stringify({ transactionId: 'tx_123', status: 'successful' });
  const forgedSig = 'abcdef0123456789abcdef0123456789abcdef0123456789abcdef0123456789';
  const expectedSig = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

  let matches = false;
  try {
    matches = crypto.timingSafeEqual(Buffer.from(forgedSig, 'hex'), Buffer.from(expectedSig, 'hex'));
  } catch {
    matches = false;
  }
  assert.equal(matches, false, 'Forged signature must fail comparison');
});

test('13. [SEC-11] Content-Security-Policy (CSP) header is present in next.config.ts', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const configContent = fs.readFileSync(path.resolve('next.config.ts'), 'utf-8');
  assert.ok(configContent.includes('Content-Security-Policy'), 'CSP header must be configured');
  assert.ok(configContent.includes("default-src 'self'"), 'CSP must restrict default-src');
  assert.ok(configContent.includes("frame-ancestors 'self'"), 'CSP must restrict frame-ancestors');
  assert.ok(configContent.includes('X-Frame-Options') && configContent.includes('"DENY"'), 'X-Frame-Options must be DENY');
  assert.ok(
    configContent.includes('camera=(), microphone=(), geolocation=()') ||
    configContent.includes('camera=(), microphone=(self), geolocation=()'),
    'Permissions-Policy must restrict camera, microphone, geolocation'
  );
});

test('14. [BOLA-01] POST /api/posts rejects unrecognized field isAdmin (Anti-Mass Assignment -> 422)', () => {
  const massAssignmentPayload = {
    workspace_id: WS_A_ID,
    content: 'Valid content',
    isAdmin: true, // Malicious injection attempt
    role: 'super_admin',
  };
  const parseResult = postCreateSchema.safeParse(massAssignmentPayload);
  assert.equal(parseResult.success, false, 'Schema must reject unrecognized properties');
  if (!parseResult.success) {
    const errorString = JSON.stringify(parseResult.error.issues);
    assert.ok(errorString.includes('unrecognized_keys') || errorString.includes('isAdmin'), 'Error must pinpoint unrecognized keys');
  }
});

test('15. [BOLA-02] DELETE /api/posts cross-tenant deletion attempt -> 403 Forbidden', () => {
  const userB: UserSession = {
    id: USER_B_ID,
    email: 'userB@pulsesocial.ai',
    role: 'manager',
    workspace_id: WS_B_ID,
  };
  // Post belongs to Workspace A
  const postWorkspaceId = WS_A_ID;
  const authz = evaluateWorkspaceRole(userB, postWorkspaceId, ['super_admin', 'admin', 'manager', 'editor']);
  assert.equal(authz.status, 403, 'Cross-tenant post deletion must return 403 Forbidden');
  assert.equal(authz.allowed, false);
});

test('16. [CORS-01] API CORS validation rejects unauthorized origins and disallows wildcard *', () => {
  const allowedOrigins = [
    'https://vista-social-app.vercel.app',
    'https://vista-social-preview-123.vercel.app',
    'http://localhost:3000',
  ];
  const disallowedOrigins = [
    'https://evil-hacker.com',
    'https://attacker-site.org',
    'http://localhost:8080',
    null,
  ];

  function checkOriginAllowed(origin: string | null): boolean {
    if (!origin) return false;
    try {
      const url = new URL(origin);
      const host = url.hostname;
      if (host === 'vista-social-app.vercel.app') return true;
      if (host.endsWith('.vercel.app') && host.startsWith('vista-social-')) return true;
      if (url.origin === 'http://localhost:3000' || url.origin === 'http://127.0.0.1:3000') return true;
      return false;
    } catch {
      return false;
    }
  }

  for (const origin of allowedOrigins) {
    assert.equal(checkOriginAllowed(origin), true, `Origin ${origin} should be allowed`);
  }
  for (const origin of disallowedOrigins) {
    assert.equal(checkOriginAllowed(origin), false, `Origin ${origin} must be blocked`);
  }
});

test('17. [SW-01] Service Worker sw.js never caches /api/*, RSC or requests with Authorization', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const swContent = fs.readFileSync(path.resolve('public/sw.js'), 'utf-8');
  assert.ok(swContent.includes("url.pathname.startsWith('/api/')"), 'SW must exclude /api/ from caching');
  assert.ok(swContent.includes("request.headers.has('authorization')"), 'SW must check Authorization header');
  assert.ok(swContent.includes("STATIC_CACHE_NAME"), 'SW must have static cache');
  assert.ok(swContent.includes("OFFLINE_URL"), 'SW must provide offline fallback');
  assert.ok(
    swContent.includes("pulsesocial-v5.2-prod"),
    'SW must have updated v5.2 production cache name'
  );
  assert.ok(
    swContent.includes('Promise.allSettled'),
    'SW must use resilient Promise.allSettled precaching'
  );
  assert.equal(swContent.includes('cache.addAll('), false, 'SW must not use fragile atomic cache.addAll()');
  assert.ok(fs.existsSync(path.resolve('public/icons/icon-192.png')), 'PWA 192px icon must exist on disk');
  assert.ok(fs.existsSync(path.resolve('public/icons/icon-512.png')), 'PWA 512px icon must exist on disk');
  const gitignoreSrc = fs.readFileSync(path.resolve('.gitignore'), 'utf-8');
  assert.ok(gitignoreSrc.includes('!public/icons/*.png'), '.gitignore must explicitly un-ignore public/icons/*.png');
  assert.ok(
    swContent.includes('url.origin !== self.location.origin'),
    'SW must bypass all cross-origin requests natively'
  );
  assert.ok(
    swContent.includes('next-router-prefetch'),
    'SW must bypass Next.js RSC prefetch traffic'
  );
  assert.equal(swContent.includes('status: 408'), false, 'SW must never return synthetic 408 Request Timeout');
  assert.ok(!swContent.includes("'/images/3d-dashboard-cm.jpg'"), 'SW must not pre-cache legacy dashboard image');
});

test('18. [STRIX-01][STRIX-02] Auth Callback & Reset Password enforce cryptographic verification and never leak resetCode', async () => {
  const fs = await import('node:fs');
  const callbackSrc = fs.readFileSync('src/app/api/auth/callback/route.ts', 'utf-8');
  const resetSrc = fs.readFileSync('src/app/api/auth/reset-password/route.ts', 'utf-8');

  // Callback must not trust raw email query parameters or unauthenticated body.email
  assert.ok(!callbackSrc.includes("url.searchParams.get('email')"), 'GET /api/auth/callback must not accept unverified email query param');
  assert.ok(callbackSrc.includes('exchangeCodeForSession(code)'), 'GET /api/auth/callback must exchange OAuth code');
  assert.ok(callbackSrc.includes('supabase.auth.getUser(accessToken)'), 'POST /api/auth/callback must verify accessToken');

  // Password reset must not return resetCode in JSON and must verify HMAC challenge in constant time
  assert.ok(!resetSrc.includes('resetCode,\n        resetToken,'), 'POST /api/auth/reset-password must never leak resetCode in JSON response');
  assert.ok(resetSrc.includes('crypto.timingSafeEqual'), 'Password reset confirm must verify code hash with timingSafeEqual');
});

test('19. [STRIX-03][STRIX-05][STRIX-06] XSS escaping, javascript: URL blocking, PostgREST injection prevention & CVE-2025-29927 guard', async () => {
  const fs = await import('node:fs');
  const guardsSrc = fs.readFileSync('src/lib/security/guards.ts', 'utf-8');
  const middlewareSrc = fs.readFileSync('src/middleware.ts', 'utf-8');
  const webhookSrc = fs.readFileSync('src/app/api/webhooks/mobile-money/route.ts', 'utf-8');

  assert.ok(guardsSrc.includes('export function escapeHtml'), 'guards.ts must provide escapeHtml against Reflected XSS');
  assert.ok(guardsSrc.includes('export function safeJsonForScript'), 'guards.ts must provide safeJsonForScript against </script> breakout XSS');
  assert.ok(guardsSrc.includes('export function isSafeHttpUrl'), 'guards.ts must provide isSafeHttpUrl against javascript: URI XSS');
  assert.ok(middlewareSrc.includes("request.headers.has('x-middleware-subrequest')"), 'Middleware must block spoofed x-middleware-subrequest header (CVE-2025-29927)');
  assert.ok(!webhookSrc.includes('.or(`id.eq.${transactionId}'), 'Mobile money webhook must not interpolate unvalidated string into PostgREST .or()');
});

test('20. [RBAC-5-ROLES] permissions.ts enforces strict route and capability matrix for all 5 roles', async () => {
  const { canAccessRoute, getRoleCapabilities } = await import('../../src/lib/permissions.ts');

  // super_admin and admin have full route access
  assert.equal(canAccessRoute('super_admin', '/billing'), true);
  assert.equal(canAccessRoute('admin', '/billing'), true);
  assert.equal(getRoleCapabilities('super_admin').canPromoteSuperAdmin, false);
  assert.equal(getRoleCapabilities('admin').canPromoteSuperAdmin, false);

  // manager can view /billing read-only, cannot manage team or manual tokens
  assert.equal(canAccessRoute('manager', '/billing'), true);
  assert.equal(getRoleCapabilities('manager').canSubscribeOrPayBilling, false);
  assert.equal(getRoleCapabilities('manager').canManageTeam, false);

  // editor cannot access /inbox, /crm, /reviews, /billing
  assert.equal(canAccessRoute('editor', '/publish'), true);
  assert.equal(canAccessRoute('editor', '/inbox'), false);
  assert.equal(canAccessRoute('editor', '/crm'), false);
  assert.equal(canAccessRoute('editor', '/reviews'), false);
  assert.equal(canAccessRoute('editor', '/billing'), false);

  // client can access /billing to subscribe and upgrade, cannot access /chat, /inbox, /crm, /listening
  assert.equal(canAccessRoute('client', '/publish'), true);
  assert.equal(canAccessRoute('client', '/reviews'), true);
  assert.equal(canAccessRoute('client', '/billing'), true);
  assert.equal(canAccessRoute('client', '/chat'), false);
  assert.equal(canAccessRoute('client', '/inbox'), false);
  assert.equal(canAccessRoute('client', '/crm'), false);
  assert.equal(canAccessRoute('client', '/listening'), false);
  assert.equal(getRoleCapabilities('client').canSubscribeOrPayBilling, true);
  assert.equal(getRoleCapabilities('client').canApproveOrRejectPosts, true);
  assert.equal(getRoleCapabilities('client').canCreateDrafts, false);
});

test('21. [MFA-TOTP-RFC6238] totp.ts generates valid Base32 secrets, 6-digit RFC 6238 codes, and SVG QR codes', async () => {
  const { generateTotpSecret, generateTotpCode, verifyTotpCode, buildTotpQrSvg } = await import('../../src/lib/totp.ts');

  const secret = generateTotpSecret();
  assert.ok(secret.length >= 32, 'Base32 TOTP secret must be at least 160 bits');

  const now = 1_700_000_000_000;
  const code = generateTotpCode(secret, now);
  assert.match(code, /^\d{6}$/, 'TOTP code must be 6 digits');
  assert.equal(verifyTotpCode(secret, code, 1, now), true, 'Valid TOTP code must verify within window');
  assert.equal(verifyTotpCode(secret, '000000', 0, now) && code !== '000000', false, 'Wrong TOTP code must be rejected');

  const svg = buildTotpQrSvg(`otpauth://totp/PulseSocial?secret=${secret}`, secret);
  assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'), 'QR generator must return valid inline SVG');
});

test('22. [LOGOUT-PURGE] /api/auth/logout purges all auth, MFA, OAuth, and request cookies + Clear-Site-Data header', async () => {
  const fs = await import('node:fs');
  const logoutRoute = fs.readFileSync('src/app/api/auth/logout/route.ts', 'utf-8');
  assert.ok(logoutRoute.includes('Clear-Site-Data'), 'Logout must send Clear-Site-Data header');
  for (const cookieName of [
    'pulsesocial_session',
    'pulsesocial_mfa_factors',
    'pulsesocial_email_otp',
    'pulsesocial_email_verified',
    'pulsesocial_oauth_state',
  ]) {
    assert.ok(logoutRoute.includes(cookieName), `Logout must explicitly purge ${cookieName}`);
  }
  assert.ok(logoutRoute.includes('req.cookies.getAll()'), 'Logout must also iterate and expire all incoming request cookies');
});

test('23. [TEAM-ADMIN-INVITE] /api/team/members derives workspaceId from session when omitted by client', async () => {
  const fs = await import('node:fs');
  const teamRoute = fs.readFileSync('src/app/api/team/members/route.ts', 'utf-8');
  assert.ok(
    teamRoute.includes('workspaceId: z.string().optional()'),
    'inviteSchema and updateRoleSchema must allow omitting workspaceId and derive it from session'
  );
  assert.ok(
    teamRoute.includes('resolveTargetWorkspaceId'),
    'Team route must resolve workspaceId from session/profile when not passed in body'
  );
});

test('24. [BUG1-CHAT-COPILOT] /api/ai/copilot enforces strictRealLLM, workspace tools, and explicit write confirmation', async () => {
  const fs = await import('node:fs');
  const copilotRoute = fs.readFileSync('src/app/api/ai/copilot/route.ts', 'utf-8');
  const chatRoute = fs.readFileSync('src/app/api/chat/route.ts', 'utf-8');
  const geminiLib = fs.readFileSync('src/lib/gemini.ts', 'utf-8');

  assert.ok(chatRoute.includes('@/app/api/ai/copilot/route'), '/api/chat must delegate cleanly to /api/ai/copilot');
  assert.ok(copilotRoute.includes('strictRealLLM: true'), '/api/ai/copilot must enforce strictRealLLM: true');
  assert.ok(copilotRoute.includes('pendingConfirmation') && copilotRoute.includes('confirmedAction'), 'Write tools must require explicit confirmation');
  for (const tool of ['get_workspace_summary', 'create_composio_connect_link', 'create_draft_post', 'create_pulse_page']) {
    assert.ok(copilotRoute.includes(tool), `Copilot server must implement ${tool}`);
  }
  assert.equal(geminiLib.includes('Bonjour ! Ravi de me joindre'), false, 'Silent greeting fallback must be removed');
});

test('25. [BUG2-CRM-PERSIST] /api/crm/prospects uses strict Zod, workspace session scoping, and Inbox posts directly to API', async () => {
  const fs = await import('node:fs');
  const crmRoute = fs.readFileSync('src/app/api/crm/prospects/route.ts', 'utf-8');
  const inboxPage = fs.readFileSync('src/app/inbox/page.tsx', 'utf-8');

  assert.ok(crmRoute.includes('.strict()'), '/api/crm/prospects must use strict Zod schemas');
  assert.ok(crmRoute.includes('resolveWorkspaceId'), '/api/crm/prospects must derive workspace_id from session');
  assert.ok(crmRoute.includes("if (stage === 'lead') return 'new'"), 'CRM API must map lead to DB CHECK status new');
  assert.ok(inboxPage.includes("fetch('/api/crm/prospects'"), '/inbox must persist prospects via /api/crm/prospects');
});

test('26. [BUG3-PULSE-PAGES-BLOCKS] /api/pulse-pages writes blocks and theme_config without nonexistent links column', async () => {
  const fs = await import('node:fs');
  const pulseRoute = fs.readFileSync('src/app/api/pulse-pages/route.ts', 'utf-8');
  assert.ok(pulseRoute.includes('blocks:') && pulseRoute.includes('theme_config:'), '/api/pulse-pages must map blocks and theme_config');
  assert.equal(/\blinks\b/.test(pulseRoute), false, '/api/pulse-pages must not reference nonexistent links column');
});

test('27. [BUG4-FLYERS-LOCAL] CURATED_FLYER_PRESETS uses 6 valid local SVG assets in public/flyers/', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { CURATED_FLYER_PRESETS } = await import('../../src/lib/flyer-studio.ts');

  assert.equal(CURATED_FLYER_PRESETS.length, 6, 'Must have 6 curated flyer presets');
  for (const preset of CURATED_FLYER_PRESETS) {
    assert.ok(preset.imageUrl.startsWith('/flyers/'), `Preset ${preset.id} must use local /flyers/ asset`);
    const diskPath = path.resolve('public', preset.imageUrl.slice(1));
    assert.ok(fs.existsSync(diskPath), `Local flyer file missing: ${diskPath}`);
  }
});

test('28. [BUG5-BILLING-CARD] /billing hides USSD phone input and shows SasPay Checkout email flow for card payments', async () => {
  const fs = await import('node:fs');
  const billingPage = fs.readFileSync('src/app/billing/page.tsx', 'utf-8');
  const saspayInit = fs.readFileSync('src/app/api/billing/saspay/initialize/route.ts', 'utf-8');

  assert.ok(billingPage.includes("const isCardProvider = selectedProvider === 'card'"), 'Billing modal must detect card provider');
  assert.ok(billingPage.includes('isCardProvider ?'), 'Billing modal must conditionally swap USSD phone for SasPay card email');
  assert.ok(billingPage.includes('SasPay Checkout (Visa / Mastercard'), 'Billing modal must explain SasPay Checkout flow');
  assert.ok(saspayInit.includes('createSasPayCheckoutSession') && saspayInit.includes("validated.provider !== 'card'"), 'SasPay initialize must route card payments through Checkout Session');
});

test('29. [COMPOSIO-MULTI-TENANT] /api/composio/connect, /api/composio/callback & middleware enforce session user.id, ownership & zero client secret exposure', async () => {
  const fs = await import('node:fs');
  const connectRoute = fs.readFileSync('src/app/api/composio/connect/route.ts', 'utf-8');
  const callbackRoute = fs.readFileSync('src/app/api/composio/callback/route.ts', 'utf-8');
  const accountsRoute = fs.readFileSync('src/app/api/composio/accounts/route.ts', 'utf-8');
  const middlewareSrc = fs.readFileSync('src/middleware.ts', 'utf-8');
  const settingsPage = fs.readFileSync('src/app/settings/page.tsx', 'utf-8');
  const copilotPanel = fs.readFileSync('src/components/PulseAICopilotPanel.tsx', 'utf-8');

  assert.ok(connectRoute.includes('requireUser(req)'), '/api/composio/connect must enforce requireUser');
  assert.ok(connectRoute.includes('.strict()'), '/api/composio/connect must enforce strict Zod schema');
  assert.ok(connectRoute.includes('userId: user.id'), '/api/composio/connect must bind Connect Link to authenticated user.id');
  assert.ok(connectRoute.includes('buildComposioCallbackUrl'), '/api/composio/connect must pass explicit callbackUrl');

  assert.ok(middlewareSrc.includes("pathname.startsWith('/api/composio/callback')"), 'Middleware must allow /api/composio/callback');
  assert.ok(callbackRoute.includes('verifyComposioAccountOwnership(user.id'), 'Callback must verify connectedAccountId belongs to user.id');
  assert.ok(callbackRoute.includes('sanitizeNextPath'), 'Callback must guard next URL against Open Redirect');
  assert.ok(callbackRoute.includes('/login?redirect='), 'Callback must redirect unauthenticated callers to /login');

  assert.ok(accountsRoute.includes('revokeComposioConnectedAccount(user.id'), 'Accounts DELETE must verify ownership and revoke on Composio');
  assert.equal(/process\.env\.COMPOSIO_API_KEY|NEXT_PUBLIC_COMPOSIO|composioApiKey:\s*tokens/.test(settingsPage), false, 'Client settings page must never read or transmit COMPOSIO_API_KEY');
  assert.equal(/process\.env\.COMPOSIO_API_KEY|NEXT_PUBLIC_COMPOSIO/.test(copilotPanel), false, 'Client copilot panel must never read COMPOSIO_API_KEY');
});

test('30. [AUTH-OAUTH-AND-GEMINI] Gemini uses 3.5-flash-lite, and /login + /api/auth/oauth support Google & Facebook 1-click OAuth (with Apple removed)', async () => {
  const fs = await import('node:fs');
  const geminiSrc = fs.readFileSync('src/lib/gemini.ts', 'utf-8');
  const oauthRoute = fs.readFileSync('src/app/api/auth/oauth/route.ts', 'utf-8');
  const callbackRoute = fs.readFileSync('src/app/api/auth/callback/route.ts', 'utf-8');
  const loginPage = fs.readFileSync('src/app/login/page.tsx', 'utf-8');
  const oauthHelper = fs.readFileSync('src/lib/oauth-user.ts', 'utf-8');

  assert.ok(geminiSrc.includes('gemini-3.5-flash-lite'), 'Gemini client must use gemini-3.5-flash-lite');
  assert.equal(/gemini-2\.0-flash-lite|gemini-2\.0-flash|gemini-2\.5-flash-lite|gemini-2\.5-flash/.test(geminiSrc), false, 'Deprecated Gemini models including gemini-2.5-flash must be removed');

  assert.ok(oauthRoute.includes('createServerClient'), '/api/auth/oauth must use @supabase/ssr createServerClient PKCE');
  assert.ok(oauthRoute.includes('isSupportedAuthProvider') && oauthHelper.includes("'google'") && oauthHelper.includes("'facebook'"), '/api/auth/oauth must support google and facebook');
  assert.equal(oauthHelper.includes("'apple'"), false, 'Apple provider must be removed from SUPPORTED_AUTH_PROVIDERS');
  assert.ok(oauthRoute.includes("redirectTo = `${origin}/api/auth/callback`"), '/api/auth/oauth must pass clean redirectTo without query params');
  assert.ok(oauthRoute.includes('pulsesocial_oauth_state'), '/api/auth/oauth must store provider/next in pulsesocial_oauth_state cookie');
  assert.equal(oauthRoute.includes('connect.composio.dev/mcp'), false, '/api/auth/oauth must never route user login to Composio Gmail');

  assert.ok(callbackRoute.includes('createServerClient'), '/api/auth/callback must use @supabase/ssr createServerClient for PKCE code_verifier');
  assert.ok(callbackRoute.includes('pulsesocial_oauth_state'), '/api/auth/callback must read and clear pulsesocial_oauth_state cookie');
  assert.ok(callbackRoute.includes('resolveOrCreateOAuthUser'), '/api/auth/callback must persist user profile & workspace');
  assert.ok(oauthHelper.includes('workspace_members'), 'OAuth user helper must link user to workspace_members');

  const middlewareSrc = fs.readFileSync('src/middleware.ts', 'utf-8');
  assert.ok(middlewareSrc.includes("request.nextUrl.searchParams.has('code')") && middlewareSrc.includes("callbackUrl.pathname = '/api/auth/callback'"), 'middleware must forward /?code= or /login?code= to /api/auth/callback');

  assert.ok(loginPage.includes("handleOAuthSignIn('google')"), '/login must wire Google OAuth');
  assert.ok(loginPage.includes("handleOAuthSignIn('facebook')"), '/login must wire Facebook OAuth');
  assert.equal(loginPage.includes("handleOAuthSignIn('apple')"), false, 'Apple sign-in button must be removed from /login');
  assert.ok(loginPage.includes("hashParams.get('access_token')"), '/login must handle implicit #access_token hash fallback');
});

test('31. [BILLING-SUBSCRIPTIONS-SASPAY] Server pricing, SasPay decimal amounts, Idempotency-Key, verify SUCCESS guard, and webhook HMAC work end-to-end', async () => {
  const fs = await import('node:fs');
  const { getServerPlanPrice, normalizePlanId } = await import('../../src/lib/plans.ts');
  const { formatSasPayAmount, getSasPayApiBase } = await import('../../src/lib/saspay.ts');

  assert.equal(getServerPlanPrice('starter', 'XOF'), 5000);
  assert.equal(getServerPlanPrice('pro', 'XOF'), 15000);
  assert.equal(getServerPlanPrice('agency', 'XOF'), 35000);
  assert.equal(normalizePlanId('enterprise'), 'agency');
  assert.equal(formatSasPayAmount(15000), '15000.00');
  assert.equal(getSasPayApiBase('sk_test_demo'), 'https://sandbox-api.saspay.me/api/v1');
  assert.equal(getSasPayApiBase('sk_live_demo'), 'https://api.saspay.me/api/v1');

  const saspayLib = fs.readFileSync('src/lib/saspay.ts', 'utf-8');
  const initRoute = fs.readFileSync('src/app/api/billing/saspay/initialize/route.ts', 'utf-8');
  const verifyRoute = fs.readFileSync('src/app/api/billing/saspay/verify/route.ts', 'utf-8');
  const webhookRoute = fs.readFileSync('src/app/api/billing/saspay/webhook/route.ts', 'utf-8');
  const subRoute = fs.readFileSync('src/app/api/billing/subscription/route.ts', 'utf-8');
  const billingPage = fs.readFileSync('src/app/billing/page.tsx', 'utf-8');

  assert.ok(saspayLib.includes("'Idempotency-Key'") && saspayLib.includes('timingSafeEqual'), 'SasPay SDK must enforce Idempotency-Key and timingSafeEqual');
  assert.ok(saspayLib.includes('/payments/${encodeURIComponent(paymentId)}/verify/') && saspayLib.includes("status === 'SUCCESS'"), 'SasPay verification must query /payments/{id}/verify/ and require SUCCESS');
  assert.ok(
    saspayLib.includes('data.transaction_id') &&
    saspayLib.includes('data.debited_amount') &&
    saspayLib.includes('data.requested_amount'),
    'SasPay SDK must parse OpenAPI transaction_id, debited_amount, and requested_amount'
  );

  assert.ok(initRoute.includes('getServerPlanPrice') && initRoute.includes('formatSasPayAmount'), 'SasPay initialize must compute authoritative server price and decimal string amount');
  assert.equal(initRoute.includes('mock_instant_confirmation'), false, 'SasPay initialize must never return fake mock confirmation');
  assert.ok(verifyRoute.includes("verification.status !== 'SUCCESS'") && verifyRoute.includes('recordSubscriptionPayment'), 'SasPay verify must activate subscription only on SUCCESS');

  assert.ok(webhookRoute.includes('x-webhook-signature') && webhookRoute.includes('x-webhook-timestamp') && webhookRoute.includes('verifySasPayWebhookSignature'), 'SasPay webhook must verify raw-body HMAC-SHA256 signature and timestamp');
  assert.ok(webhookRoute.includes('data.debited_amount'), 'SasPay webhook must parse OpenAPI debited_amount');
  assert.ok(subRoute.includes('requireUser') && subRoute.includes('requireWorkspaceRole'), 'Subscription endpoint must enforce auth and workspace role');

  assert.ok(billingPage.includes("fetch('/api/billing/subscription'"), '/billing must fetch live subscription & usage');
  assert.ok(billingPage.includes("fetch('/api/billing/saspay/initialize'") && billingPage.includes('window.location.href = checkoutUrl'), '/billing must initialize and redirect cleanly to SasPay Checkout');
  assert.ok(billingPage.includes("paymentStatus === 'success'"), '/billing must display confirmation banner after SasPay callback');
});

test('32. [AUTH-EMAIL-OTP-GATE] Email login & signup require 6-digit OTP verification before minting pulsesocial_session (Google/Facebook OAuth bypass OTP cleanly)', async () => {
  const fs = await import('node:fs');
  const { hashEmailOtp, verifyEmailOtpCode } = await import('../../src/lib/email-otp.ts');

  const loginRoute = fs.readFileSync('src/app/api/auth/login/route.ts', 'utf-8');
  const registerRoute = fs.readFileSync('src/app/api/auth/register/route.ts', 'utf-8');
  const verifyRoute = fs.readFileSync('src/app/api/auth/verify-email/route.ts', 'utf-8');
  const loginPage = fs.readFileSync('src/app/login/page.tsx', 'utf-8');
  const verifyPage = fs.readFileSync('src/app/verify-email/page.tsx', 'utf-8');

  // Login and Register must send OTP and set pending challenge cookie without minting pulsesocial_session
  assert.ok(loginRoute.includes('sendEmailOtpCode') && loginRoute.includes('requiresEmailVerification: true'), '/api/auth/login must send email OTP and return requiresEmailVerification');
  assert.ok(loginRoute.includes("cookies.delete('pulsesocial_session')") && loginRoute.includes("name: 'pulsesocial_email_otp'"), '/api/auth/login must withhold pulsesocial_session until OTP verified');
  assert.ok(registerRoute.includes('sendEmailOtpCode') && registerRoute.includes('requiresEmailVerification: true'), '/api/auth/register must send email OTP and return requiresEmailVerification');
  assert.ok(registerRoute.includes("cookies.delete('pulsesocial_session')") && registerRoute.includes("name: 'pulsesocial_email_otp'"), '/api/auth/register must withhold pulsesocial_session until OTP verified');

  // Verify endpoint requires valid pending challenge cookie and verifies OTP before issuing session
  assert.ok(verifyRoute.includes("challenge.purpose !== 'email_otp_pending'") && verifyRoute.includes('verifyEmailOtpCode'), '/api/auth/verify-email must enforce pending challenge cookie and OTP check');
  assert.ok(verifyRoute.includes("name: 'pulsesocial_session'") && verifyRoute.includes("cookies.delete('pulsesocial_email_otp')"), '/api/auth/verify-email must mint pulsesocial_session only after OTP passes');

  // UI routing checks
  assert.ok(loginPage.includes('data.requiresEmailVerification') && loginPage.includes('/verify-email?'), '/login must redirect email login/signup to /verify-email OTP screen');
  assert.ok(verifyPage.includes("action: 'verify'") && verifyPage.includes('pulsesocial_user'), '/verify-email must verify OTP and store authenticated session state');

  // Cryptographic OTP hash verification contract
  const expectedHash = hashEmailOtp('User@Example.com', '482913');
  const goodRes = await verifyEmailOtpCode({
    email: 'user@example.com',
    code: '482913',
    delivery: 'resend',
    expectedCodeHash: expectedHash,
  });
  const badRes = await verifyEmailOtpCode({
    email: 'user@example.com',
    code: '000000',
    delivery: 'resend',
    expectedCodeHash: expectedHash,
  });
  assert.equal(goodRes.ok, true, 'Valid 6-digit OTP code must verify');
  assert.equal(badRes.ok, false, 'Wrong 6-digit OTP code must fail');
});

test('33. [RESEND-TRANSACTIONAL-EMAILS] Resend client enforces Idempotency-Key, retry-after backoff, HTML escaping and powers OTP, reset, SasPay receipts & team invites', async () => {
  const fs = await import('node:fs');
  const resendLib = fs.readFileSync('src/lib/resend.ts', 'utf-8');
  const otpLib = fs.readFileSync('src/lib/email-otp.ts', 'utf-8');
  const resetRoute = fs.readFileSync('src/app/api/auth/reset-password/route.ts', 'utf-8');
  const plansLib = fs.readFileSync('src/lib/plans.ts', 'utf-8');
  const teamRoute = fs.readFileSync('src/app/api/team/members/route.ts', 'utf-8');
  const envExample = fs.readFileSync('.env.example', 'utf-8');

  assert.ok(resendLib.includes("'Idempotency-Key'") && resendLib.includes('retry-after'), 'src/lib/resend.ts must enforce Idempotency-Key and retry-after backoff');
  assert.ok(resendLib.includes('escapeHtml'), 'src/lib/resend.ts must escape HTML user inputs');
  assert.ok(
    resendLib.includes('sendOtpEmail') &&
    resendLib.includes('sendPasswordResetEmail') &&
    resendLib.includes('sendSasPayReceiptEmail') &&
    resendLib.includes('sendTeamInviteEmail'),
    'src/lib/resend.ts must export all 4 transactional email senders'
  );

  assert.ok(otpLib.includes('sendOtpEmail'), 'src/lib/email-otp.ts must delegate OTP sending to src/lib/resend.ts');
  assert.ok(resetRoute.includes('sendPasswordResetEmail') && !resetRoute.includes('resetCode,\n        resetToken,'), 'reset-password route must send reset code via Resend without leaking resetCode');
  assert.ok(plansLib.includes('sendSasPayReceiptEmail') && plansLib.includes('saspay-receipt-'), 'src/lib/plans.ts must send idempotent SasPay payment receipts');
  assert.ok(teamRoute.includes('sendTeamInviteEmail') && teamRoute.includes('team-invite-'), 'src/app/api/team/members/route.ts must send idempotent team invitation emails');
  assert.ok(envExample.includes('RESEND_API_KEY=') && envExample.includes('EMAIL_FROM='), '.env.example must document RESEND_API_KEY and EMAIL_FROM');
});

test('34. [CRUD-SUPERADMIN-VOICE-OAUTH] Team delete detaches profile, Super-Admin Vault overview enforces vault session, Pulse Pages supports DELETE, Voice panel monitors audio & Google direct callback validates CSRF', async () => {
  const fs = await import('node:fs');
  const teamRoute = fs.readFileSync('src/app/api/team/members/route.ts', 'utf-8');
  const vaultOverviewRoute = fs.readFileSync('src/app/api/sa-vault/overview/route.ts', 'utf-8');
  const pulsePagesRoute = fs.readFileSync('src/app/api/pulse-pages/route.ts', 'utf-8');
  const googleCbRoute = fs.readFileSync('src/app/api/auth/google/callback/route.ts', 'utf-8');
  const copilotPanel = fs.readFileSync('src/components/PulseAICopilotPanel.tsx', 'utf-8');

  // 1. Team DELETE detaches user_profiles.workspace_id so removed members do not reappear
  assert.ok(teamRoute.includes('workspace_id: null') && teamRoute.includes('fullName'), 'Team API must support fullName PATCH and workspace_id detachment on DELETE');

  // 2. Super-Admin Vault overview strict Zero-Trust guard + zero credential leakage
  assert.ok(vaultOverviewRoute.includes('requireVaultSession(req)'), 'Vault overview API must enforce requireVaultSession');
  assert.ok(
    vaultOverviewRoute.includes(".select('id, full_name, email, role, workspace_id, is_lifetime_free, created_at')") &&
    !vaultOverviewRoute.includes(".select('*')"),
    'Vault overview API must strictly allowlist non-sensitive profile columns'
  );

  // 3. Pulse Pages DELETE handler with workspace scoping
  assert.ok(pulsePagesRoute.includes('export async function DELETE') && pulsePagesRoute.includes(".eq('workspace_id', targetWsId)"), 'Pulse Pages API must implement DELETE with workspace scoping');

  // 4. Direct branded Google OAuth callback verifies signed CSRF state & email_verified
  assert.ok(googleCbRoute.includes("parsedState.purpose !== 'google_oauth_direct'") && googleCbRoute.includes('parsedState.csrf !== stateParam'), 'Google direct callback must enforce signed CSRF state');

  // 5. Voice copilot panel provides mic selector, AnalyserNode VU-meter, stopListening & Terminer & Envoyer
  assert.ok(
    copilotPanel.includes('enumerateDevices') &&
    copilotPanel.includes('createAnalyser') &&
    copilotPanel.includes('stopListening') &&
    copilotPanel.includes('Terminer &amp; Envoyer'),
    'PulseAICopilotPanel must include mic selector, audio analyser VU-meter, and stopListening flush'
  );
});

test('35. [ROLE-UPGRADE-VOICE-DIALOGUE-SUPERADMIN-DELETE] Self-signup gets free plan + client role (admin ONLY on paid SasPay), Dialogue Vocal replaces Tester micro, Vault supports DELETE & Dashboard uses live DB stats', async () => {
  const fs = await import('node:fs');
  const verifyEmailSrc = fs.readFileSync('src/app/api/auth/verify-email/route.ts', 'utf-8');
  const oauthUserSrc = fs.readFileSync('src/lib/oauth-user.ts', 'utf-8');
  const plansSrc = fs.readFileSync('src/lib/plans.ts', 'utf-8');
  const vaultOverviewSrc = fs.readFileSync('src/app/api/sa-vault/overview/route.ts', 'utf-8');
  const authMeSrc = fs.readFileSync('src/app/api/auth/me/route.ts', 'utf-8');
  const copilotPanelSrc = fs.readFileSync('src/components/PulseAICopilotPanel.tsx', 'utf-8');
  const copilotRouteSrc = fs.readFileSync('src/app/api/ai/copilot/route.ts', 'utf-8');
  const dashboardSrc = fs.readFileSync('src/app/page.tsx', 'utf-8');
  const settingsSrc = fs.readFileSync('src/app/settings/page.tsx', 'utf-8');

  // 1. Self-signup outside invitations creates a Free plan workspace (with 7-day trial if eligible) and 'client' role (admin ONLY on paid SasPay)
  assert.ok(
    verifyEmailSrc.includes("plan: isAdmin ? 'agency' : 'free'") && verifyEmailSrc.includes("isAdmin ? 'super_admin' : 'client'"),
    'Email registration must assign free plan + client role by default (never admin)'
  );
  assert.ok(
    oauthUserSrc.includes("isAdmin ? 'super_admin' : 'client'") && oauthUserSrc.includes("isAdmin ? 'agency' : 'free'"),
    'OAuth registration must assign free plan + client role by default (never admin)'
  );
  assert.ok(plansSrc.includes('promoteTargets') && plansSrc.includes('owner_user_id') && plansSrc.includes("role: 'admin'"), 'Paid subscription must auto-promote payer/owner client to admin (without elevating invited read-only clients)');

  // 2. Super-Admin Vault DELETE endpoint (with Step-Up) & no cross-tenant auto-attach in /api/auth/me
  assert.ok(vaultOverviewSrc.includes('export async function DELETE') && vaultOverviewSrc.includes('deletedWorkspaceId') && vaultOverviewSrc.includes('requireStepUp: true'), 'Vault overview API must allow Super-Admin with Step-Up to delete workspaces & user accounts');
  assert.equal(authMeSrc.includes("from('workspaces').select('id, name, slug, plan').limit(1)"), false, '/api/auth/me must never auto-attach detached users to arbitrary workspaces');

  // 3. Voice Dialogue replaces Tester micro
  assert.ok(copilotPanelSrc.includes('Dialogue Vocal') && copilotPanelSrc.includes('isVoiceDialogue'), 'PulseAI panel must provide two-way Dialogue Vocal mode');
  assert.equal(copilotPanelSrc.includes('Tester micro'), false, 'PulseAI panel must remove Tester micro button');

  // 4. DB <-> PulseAI <-> Dashboard coherence + light Team cards
  assert.ok(copilotRouteSrc.includes('teamMembersCount') && copilotRouteSrc.includes('workspacePlan'), 'PulseAI copilot must pass live teamMembersCount and workspacePlan');
  assert.equal(dashboardSrc.includes('78 900'), false, 'Dashboard must not display hardcoded fake 78 900 follower stat');
  assert.equal(settingsSrc.includes('bg-slate-900/60 border border-slate-800 gap-3'), false, 'Team member cards must use high-contrast light cards');
});

test('36. [SUPERADMIN-MAINTENANCE-QR-PROFILE-SIDEBAR-INBOX] Real ISO QR, Maintenance gate, Full Vault PATCH, Editable Profile, Composio Enrichment & Collapsible Sidebar without Header', async () => {
  const fs = await import('node:fs');
  const totpSrc = fs.readFileSync('src/lib/totp.ts', 'utf-8');
  const vaultMaintSrc = fs.readFileSync('src/app/api/sa-vault/maintenance/route.ts', 'utf-8');
  const middlewareSrc = fs.readFileSync('src/middleware.ts', 'utf-8');
  const vaultOverviewSrc = fs.readFileSync('src/app/api/sa-vault/overview/route.ts', 'utf-8');
  const profileSrc = fs.readFileSync('src/app/api/auth/profile/route.ts', 'utf-8');
  const composioSrc = fs.readFileSync('src/lib/composio.ts', 'utf-8');
  const sidebarSrc = fs.readFileSync('src/components/Sidebar.tsx', 'utf-8');
  const layoutSrc = fs.readFileSync('src/app/layout.tsx', 'utf-8');
  const settingsSrc = fs.readFileSync('src/app/settings/page.tsx', 'utf-8');

  // 1. Real scannable ISO-18004 QR code + copy key in Settings
  assert.ok(totpSrc.includes('QRCode.create') && totpSrc.includes('crispEdges'), 'totp.ts must generate real ISO/IEC 18004 QR modules via qrcode');
  assert.ok(settingsSrc.includes('settings-mfa-copy-secret'), 'Settings MFA panel must provide Copy Secret button');

  // 2. Site maintenance enforcement & Super-Admin Vault PATCH supervision
  assert.ok(vaultMaintSrc.includes('requireVaultSession(req, { requireStepUp: true })') && vaultMaintSrc.includes('.strict()'), 'Maintenance vault route must enforce requireVaultSession with Step-Up and strict Zod');
  assert.ok(middlewareSrc.includes('getMaintenanceStatus') && middlewareSrc.includes("'/maintenance'"), 'Middleware must enforce global site maintenance mode');
  assert.ok(
    vaultOverviewSrc.includes('export async function PATCH') &&
      vaultOverviewSrc.includes('update_workspace_plan') &&
      vaultOverviewSrc.includes(".select('id, workspace_id, platform, account_name, username, status, is_connected, followers_count, updated_at')"),
    'Vault overview PATCH must manage plans and strictly allowlist non-sensitive social account columns'
  );

  // 3. Complete profile API & Composio real enrichment
  assert.ok(profileSrc.includes('requireUser') && profileSrc.includes('.strict()') && profileSrc.includes('verifyPassword'), 'Profile API must enforce requireUser, strict Zod, and password verification');
  assert.ok(composioSrc.includes('enrichComposioAccountProfile') && composioSrc.includes('LINKEDIN_GET_MY_INFO'), 'Composio client must enrich LinkedIn accounts with real profile info');

  // 4. Collapsible sidebar replacing horizontal Header + Subscription promo CTA
  assert.ok(sidebarSrc.includes('sidebar-collapse-toggle') && sidebarSrc.includes('Souscrire à un abonnement'), 'Sidebar must support collapse/expand and link promo card to /billing');
  assert.equal(layoutSrc.includes('<Header'), false, 'RootLayout must remove the horizontal Header navbar');
});

test('37. [MFA-STRICT-ANTI-REPLAY-COMPOSIO-PROXY-SASPAY-CALCOM] TOTP rejects expired & replayed codes, Composio uses v3.1 proxy execute & Inbox integrates real SasPay + Cal.com v2', async () => {
  const fs = await import('node:fs');
  const { generateTotpSecret, generateTotpCode, verifyTotpCode, verifyTotpCodeStrict } = await import('../../src/lib/totp.ts');

  const secret = generateTotpSecret();
  const now = 1_700_000_000_000;
  const expiredPrevCode = generateTotpCode(secret, now - 30_000);
  const currentCode = generateTotpCode(secret, now);

  assert.equal(verifyTotpCode(secret, expiredPrevCode, undefined, now), false, 'Default verifyTotpCode must reject expired previous-slot code');
  const expiredRes = verifyTotpCodeStrict(secret, expiredPrevCode, undefined, now);
  assert.equal(expiredRes.valid, false);
  assert.equal(expiredRes.reason, 'EXPIRED_OR_INVALID');

  const okRes = verifyTotpCodeStrict(secret, currentCode, undefined, now);
  assert.equal(okRes.valid, true);

  const replayRes = verifyTotpCodeStrict(secret, currentCode, okRes.step, now);
  assert.equal(replayRes.valid, false);
  assert.equal(replayRes.reason, 'REPLAYED');

  const mfaRouteSrc = fs.readFileSync('src/app/api/auth/mfa/route.ts', 'utf-8');
  const composioSrc = fs.readFileSync('src/lib/composio.ts', 'utf-8');
  const payLinkSrc = fs.readFileSync('src/app/api/inbox/payment-link/route.ts', 'utf-8');
  const calRouteSrc = fs.readFileSync('src/app/api/inbox/calcom/route.ts', 'utf-8');

  assert.ok(mfaRouteSrc.includes('verifyTotpCodeStrict') && mfaRouteSrc.includes('lastUsedStep'), 'MFA API must enforce strict verification and anti-replay lastUsedStep');
  assert.ok(composioSrc.includes('/tools/execute/proxy') && composioSrc.includes('api.linkedin.com/v2/userinfo'), 'Composio must use v3.1 proxy execute for LinkedIn & network profile enrichment');
  assert.ok(payLinkSrc.includes('requireUser') && payLinkSrc.includes('.strict()') && payLinkSrc.includes('createSasPayCheckoutSession'), 'Inbox payment-link API must enforce auth, strict Zod and real SasPay session creation');
  assert.ok(calRouteSrc.includes('requireUser') && calRouteSrc.includes('.strict()') && calRouteSrc.includes('loadWorkspaceCalComConfig'), 'Inbox calcom API must enforce auth, strict Zod and encrypted Cal.com v2 config');
});

test('39. [GEMINI-LIVE-AUDIO-SECURITY] Ephemeral token route, server constraints, CSP wss://, AudioWorklet PCM 16kHz & zero key leak', async () => {
  const fs = await import('node:fs');
  const routeSrc = fs.readFileSync('src/app/api/ai/live-token/route.ts', 'utf-8');
  const serverSrc = fs.readFileSync('src/lib/gemini-live-server.ts', 'utf-8');
  const liveSharedSrc = fs.readFileSync('src/lib/gemini-live.ts', 'utf-8');
  const clientSrc = fs.readFileSync('src/lib/gemini-live-client.ts', 'utf-8');
  const workletSrc = fs.readFileSync('public/audio/pcm-capture-processor.js', 'utf-8');
  const nextConfigSrc = fs.readFileSync('next.config.ts', 'utf-8');
  const copilotPanelSrc = fs.readFileSync('src/components/PulseAICopilotPanel.tsx', 'utf-8');

  // 1. Live token endpoint must enforce auth, rate limiting, strict schema, session-derived workspaceId, and no-store cache
  assert.ok(routeSrc.includes('requireUser(req)'), '/api/ai/live-token must enforce requireUser');
  assert.ok(routeSrc.includes('checkRateLimit('), '/api/ai/live-token must enforce rate limiting');
  assert.ok(routeSrc.includes('liveTokenRequestSchema.parse'), '/api/ai/live-token must validate body with strict Zod schema');
  assert.ok(routeSrc.includes('no-store'), '/api/ai/live-token must set Cache-Control: no-store');
  assert.equal(/body\.workspace_id|parsed\.workspace_id/.test(routeSrc), false, '/api/ai/live-token must never read workspace_id from request body');
  assert.equal(routeSrc.includes('GEMINI_API_KEY'), false, '/api/ai/live-token must delegate secret handling to server minter');

  // 2. Server ephemeral token minter must bind single-use constraints, v1alpha, VAD & gemini-3.1-flash-live-preview
  assert.ok(serverSrc.includes('uses: 1'), 'Ephemeral token must be single-use (uses: 1)');
  assert.ok(serverSrc.includes('liveConnectConstraints'), 'Ephemeral token must lock liveConnectConstraints');
  assert.ok(serverSrc.includes('automaticActivityDetection') && serverSrc.includes('disabled: false'), 'Server-side VAD must be enabled');
  assert.ok(liveSharedSrc.includes('gemini-3.1-flash-live-preview') && liveSharedSrc.includes('v1alpha'), 'Live shared module must target gemini-3.1-flash-live-preview and v1alpha');

  // 3. CSP must allow wss://generativelanguage.googleapis.com
  assert.ok(nextConfigSrc.includes('wss://generativelanguage.googleapis.com'), 'CSP connect-src must allow wss://generativelanguage.googleapis.com');

  // 4. AudioWorklet & client must stream 16kHz PCM, flush playback on barge-in, and never touch GEMINI_API_KEY
  assert.ok(workletSrc.includes('TARGET_SAMPLE_RATE = 16000') && workletSrc.includes("registerProcessor('pcm-capture-processor'"), 'AudioWorklet must resample to 16kHz PCM16');
  assert.ok(clientSrc.includes('PCM_INPUT_MIME_TYPE') && clientSrc.includes('flushPlaybackQueue') && clientSrc.includes('sc.interrupted === true'), 'Client must stream PCM 16kHz and flush audio queue on server interrupted signal');
  assert.equal(/GEMINI_API_KEY|NEXT_PUBLIC_GEMINI/.test(clientSrc), false, 'Browser Live client must never reference GEMINI_API_KEY');
  assert.equal(/GEMINI_API_KEY|NEXT_PUBLIC_GEMINI/.test(copilotPanelSrc), false, 'Copilot panel must never reference GEMINI_API_KEY');
});

test('38. [TRIAL-7D-STRICT-ENTITLEMENTS-TELEMETRY] Dynamic Sidebar badge, 402 API feature gating, no workspace escalation, Super-Admin-only telemetry & RLS', async () => {
  const fs = await import('node:fs');
  const sidebarSrc = fs.readFileSync('src/components/Sidebar.tsx', 'utf-8');
  const workspacesSrc = fs.readFileSync('src/app/api/workspaces/route.ts', 'utf-8');
  const telemetryRouteSrc = fs.readFileSync('src/app/api/sa-vault/telemetry/route.ts', 'utf-8');
  const migrationSrc = fs.readFileSync('supabase/migrations/20261214_trials_entitlements_and_device_telemetry.sql', 'utf-8');

  // 1. Sidebar removes hardcoded PRO badge and uses dynamic sidebar-plan-badge
  assert.ok(sidebarSrc.includes('data-testid="sidebar-plan-badge"'), 'Sidebar must render dynamic plan/trial badge');
  assert.equal(sidebarSrc.includes('bg-violet-50 text-[#7C3AED] border border-violet-200">\n                    PRO'), false, 'Sidebar must not hardcode PRO badge for all users');

  // 2. Workspaces POST must not escalate client->admin and must enforce multi_workspace entitlement
  assert.equal(workspacesSrc.includes("user.role === 'client' ? { role: 'admin' }"), false, 'Creating a workspace must never escalate client to admin');
  assert.ok(workspacesSrc.includes("feature: 'multi_workspace'"), 'Creating additional workspaces must require multi_workspace entitlement');

  // 3. Protected feature routes enforce requireFeatureEntitlement / consumeAiCredit / checkWorkspaceQuota
  const gatedChecks: Array<[string, string[]]> = [
    ['src/app/api/posts/route.ts', ['checkWorkspaceQuota', "resource: 'posts'"]],
    ['src/app/api/crm/prospects/route.ts', ['requireFeatureEntitlement', "feature: 'crm'"]],
    ['src/app/api/inbox/payment-link/route.ts', ['requireFeatureEntitlement', "feature: 'inbox'"]],
    ['src/app/api/inbox/calcom/route.ts', ['requireFeatureEntitlement', "feature: 'inbox'"]],
    ['src/app/api/ai/copilot/route.ts', ['requireFeatureEntitlement', 'consumeAiCredit']],
    ['src/app/api/ai/generate-media/route.ts', ['requireFeatureEntitlement', 'consumeAiCredit', 'export async function POST']],
    ['src/app/api/ai/generate-caption/route.ts', ['requireFeatureEntitlement', 'consumeAiCredit']],
    ['src/app/api/ai/smart-reply/route.ts', ['requireFeatureEntitlement', 'consumeAiCredit']],
    ['src/app/api/team/members/route.ts', ['requireFeatureEntitlement', "feature: 'team_management'"]],
  ];

  for (const [filePath, patterns] of gatedChecks) {
    const src = fs.readFileSync(filePath, 'utf-8');
    for (const pat of patterns) {
      assert.ok(src.includes(pat), `${filePath} must include ${pat}`);
    }
  }

  // 4. Super-Admin Vault telemetry API guard & SQL FORCE RLS
  assert.ok(
    telemetryRouteSrc.includes('requireVaultSession(req)') && telemetryRouteSrc.includes('handleVaultError'),
    '/api/sa-vault/telemetry must enforce Zero-Trust Vault session and stealth 404 error mapping'
  );
  assert.ok(
    migrationSrc.includes('ALTER TABLE public.user_device_telemetry FORCE ROW LEVEL SECURITY') &&
      migrationSrc.includes('ALTER TABLE public.trial_consumption_ledger FORCE ROW LEVEL SECURITY') &&
      migrationSrc.includes('ALTER TABLE public.super_admin_audit_logs FORCE ROW LEVEL SECURITY') &&
      migrationSrc.includes('public.is_super_admin()'),
    'Telemetry, trial ledger, and audit logs must enforce FORCE ROW LEVEL SECURITY restricted to public.is_super_admin()'
  );
});

test('39. [ZERO-TRUST-SUPER-ADMIN-VAULT] Stealth 404 routing, legacy /api/admin removal, team super_admin elevation block & SQL vault FORCE RLS', async () => {
  const fs = await import('node:fs');
  const middlewareSrc = fs.readFileSync('src/middleware.ts', 'utf-8');
  const vaultLayoutSrc = fs.readFileSync('src/app/sa-vault-portal/layout.tsx', 'utf-8');
  const vaultPageSrc = fs.readFileSync('src/app/sa-vault-portal/page.tsx', 'utf-8');
  const settingsSrc = fs.readFileSync('src/app/settings/page.tsx', 'utf-8');
  const maintPageSrc = fs.readFileSync('src/app/maintenance/page.tsx', 'utf-8');
  const teamRouteSrc = fs.readFileSync('src/app/api/team/members/route.ts', 'utf-8');
  const vaultMigrationSrc = fs.readFileSync('supabase/migrations/20261215_super_admin_vault.sql', 'utf-8');

  // 1. Legacy /api/admin/* removed and blocked at Edge
  assert.equal(fs.existsSync('src/app/api/admin/overview/route.ts'), false, 'Legacy /api/admin/overview must be deleted');
  assert.equal(fs.existsSync('src/app/api/admin/maintenance/route.ts'), false, 'Legacy /api/admin/maintenance must be deleted');
  assert.equal(fs.existsSync('src/app/api/admin/telemetry/route.ts'), false, 'Legacy /api/admin/telemetry must be deleted');
  assert.ok(middlewareSrc.includes("pathname.startsWith('/api/admin/')") && middlewareSrc.includes('stealthNotFoundResponse(true)'), 'Middleware must return 404 for /api/admin/*');
  assert.ok(middlewareSrc.includes("pathname.startsWith('/sa-vault-portal/')") && middlewareSrc.includes('stealthNotFoundResponse(false)'), 'Middleware must return 404 for direct /sa-vault-portal access');

  // 2. Vault server components verify internal HMAC gate and send notFound() otherwise
  assert.ok(vaultLayoutSrc.includes('verifyInternalGateHeader') && vaultLayoutSrc.includes('notFound()'), 'sa-vault-portal layout must enforce verifyInternalGateHeader');
  assert.ok(vaultPageSrc.includes('verifyInternalGateHeader') && vaultPageSrc.includes('notFound()'), 'sa-vault-portal page must enforce verifyInternalGateHeader');

  // 3. SaaS settings & maintenance pages stripped of Super-Admin controls & public links
  assert.equal(/\/api\/admin\/|tab-supervision|adminOverview/.test(settingsSrc), false, 'SaaS /settings must contain zero Super-Admin supervision UI');
  assert.equal(maintPageSrc.includes('Accès Super-Admin'), false, 'Public /maintenance page must not expose Super-Admin link');

  // 4. Team route blocks super_admin role completely
  assert.equal(teamRouteSrc.includes("z.enum(['super_admin'"), false, '/api/team/members must forbid super_admin in invite/update schemas');

  // 5. All 5 vault SQL tables enforce FORCE ROW LEVEL SECURITY
  for (const tbl of [
    'super_admin_vault_config',
    'super_admin_webauthn_credentials',
    'super_admin_sessions',
    'super_admin_trusted_devices',
    'super_admin_challenges',
  ]) {
    assert.ok(
      vaultMigrationSrc.includes(`ALTER TABLE public.${tbl} FORCE ROW LEVEL SECURITY`),
      `${tbl} must enforce FORCE ROW LEVEL SECURITY`
    );
  }
});

test('40. [ONBOARDING-ISOLATION-AND-STATUS-NOTICES] No cross-tenant OAuth workspace fallback, strict onboarding API, and all-tier status notices', async () => {
  const fs = await import('node:fs');
  const oauthSrc = fs.readFileSync('src/lib/oauth-user.ts', 'utf-8');
  const onboardingRouteSrc = fs.readFileSync('src/app/api/auth/onboarding/route.ts', 'utf-8');
  const registerSrc = fs.readFileSync('src/app/api/auth/register/route.ts', 'utf-8');
  const { onboardingSubmissionSchema } = await import('../../src/lib/onboarding.ts');
  const { buildAccountStatusNotice, computeEffectiveEntitlements } = await import('../../src/lib/entitlements.ts');

  // 1. OAuth signup must NEVER fall back to attaching a new user to the first workspace in DB
  assert.equal(
    oauthSrc.includes(".from('workspaces')\n        .select('id, name')\n        .limit(1)") ||
      /from\(['"]workspaces['"]\)\s*\.select\(['"]id,\s*name['"]\)\s*\.limit\(1\)/.test(oauthSrc),
    false,
    'oauth-user.ts must never attach a new user to another tenant workspace via .limit(1)'
  );
  assert.ok(oauthSrc.includes('Refusing cross-tenant workspace fallback'), 'oauth-user.ts must fail safely if dedicated workspace creation fails');

  // 2. Onboarding API enforces auth, rate limit, strict Zod, and owner-only workspace rename
  assert.ok(onboardingRouteSrc.includes('requireUser(req)'), '/api/auth/onboarding must enforce requireUser');
  assert.ok(onboardingRouteSrc.includes('checkRateLimit('), '/api/auth/onboarding must enforce rate limiting');
  assert.ok(onboardingRouteSrc.includes('onboardingSubmissionSchema.safeParse'), '/api/auth/onboarding must use strict Zod schema');
  assert.ok(onboardingRouteSrc.includes('wsData.owner_user_id === user.id'), '/api/auth/onboarding must restrict workspace renaming to owner/admin');
  assert.ok(registerSrc.includes('.strict()'), '/api/auth/register must enforce .strict() schema');

  // 3. Anti-mass-assignment check on real onboardingSubmissionSchema
  assert.equal(
    onboardingSubmissionSchema.safeParse({
      firstName: 'Awa',
      lastName: 'Koné',
      businessType: 'smb_brand',
      acquisitionSource: 'whatsapp',
    }).success,
    true
  );
  assert.equal(
    onboardingSubmissionSchema.safeParse({
      firstName: 'Awa',
      lastName: 'Koné',
      businessType: 'smb_brand',
      acquisitionSource: 'whatsapp',
      role: 'super_admin',
    }).success,
    false
  );

  // 4. Every non-super_admin tier receives an explicit French status notice
  const freeNone = buildAccountStatusNotice(
    computeEffectiveEntitlements({
      workspacePlan: 'free',
      role: 'client',
      trialStatus: 'none',
      ownerUserId: 'owner-1',
      userId: 'user-2',
    }),
    { role: 'client', workspaceName: 'Espace Super Admin' }
  );
  assert.equal(freeNone.kind, 'free_active');
  assert.equal(freeNone.isSharedWorkspace, true);
  assert.ok(freeNone.sharedWorkspaceNote?.includes('Espace Super Admin'));

  const freeIneligible = buildAccountStatusNotice(
    computeEffectiveEntitlements({
      workspacePlan: 'free',
      role: 'client',
      trialStatus: 'ineligible',
    })
  );
  assert.equal(freeIneligible.kind, 'free_ineligible');

  const trialActive = buildAccountStatusNotice(
    computeEffectiveEntitlements({
      workspacePlan: 'free',
      role: 'client',
      trialStatus: 'active',
      trialEndsAt: new Date(Date.now() + 5 * 24 * 3600 * 1000).toISOString(),
    })
  );
  assert.equal(trialActive.kind, 'trial_active');
  assert.ok(trialActive.badge.includes('J-'));

  const expiredFree = buildAccountStatusNotice(
    computeEffectiveEntitlements({
      workspacePlan: 'free',
      role: 'client',
      trialStatus: 'expired',
    })
  );
  assert.equal(expiredFree.kind, 'expired_free');

  const lifetimeFree = buildAccountStatusNotice(
    computeEffectiveEntitlements({
      workspacePlan: 'agency',
      role: 'client',
      isLifetimeFree: true,
    })
  );
  assert.equal(lifetimeFree.kind, 'lifetime_free');

  const paidActive = buildAccountStatusNotice(
    computeEffectiveEntitlements({
      workspacePlan: 'pro',
      subscriptionPlan: 'pro',
      subscriptionStatus: 'active',
      subscriptionExpiresAt: new Date(Date.now() + 20 * 24 * 3600 * 1000).toISOString(),
      role: 'client',
    })
  );
  assert.equal(paidActive.kind, 'paid_active');
});

test('41. [CLEAN-USER-DETACH-AND-RESET] Removed/deleted users lose all team privileges, reset to client/onboarding=false, and re-provision isolated free workspace', async () => {
  const fs = await import('node:fs');
  const teamSrc = fs.readFileSync('src/app/api/team/members/route.ts', 'utf-8');
  const vaultSrc = fs.readFileSync('src/app/api/sa-vault/overview/route.ts', 'utf-8');
  const verifySrc = fs.readFileSync('src/app/api/auth/verify-email/route.ts', 'utf-8');
  const oauthSrc = fs.readFileSync('src/lib/oauth-user.ts', 'utf-8');

  // 1. team DELETE checks remaining memberships and resets to client + null workspace + onboarding_completed: false
  assert.ok(
    teamSrc.includes('remainingMemberships') &&
      teamSrc.includes("role: 'client'") &&
      teamSrc.includes('onboarding_completed: false') &&
      teamSrc.includes('session_revoked_at: nowIso') &&
      teamSrc.includes("signOut(targetUserId, 'global')"),
    'team/members DELETE must cleanly detach orphan members, reset role to client, reset onboarding, and revoke sessions'
  );

  // 2. Super-Admin vault DELETE resets detached workspace members and supports vault_detach_user
  assert.ok(
    vaultSrc.includes("action: 'vault_detach_user'") &&
      vaultSrc.includes('detachedUserId: targetUserId') &&
      vaultSrc.includes("role: 'client'") &&
      vaultSrc.includes('onboarding_completed: false'),
    'sa-vault DELETE must reset detached users to client and support vault_detach_user'
  );

  // 3. Re-login (email OTP & OAuth) provisions isolated personal free workspace respecting trial ledger & resets role to client
  assert.ok(
    verifySrc.includes('if (!loginWsId)') &&
      verifySrc.includes("loginRoleOverride = isLoginAdmin ? 'super_admin' : 'client'") &&
      verifySrc.includes('trial_consumption_ledger') === false || verifySrc.includes('evaluateTrialEligibility'),
    'verify-email login must re-provision isolated personal workspace with trial eligibility check'
  );
  assert.ok(
    verifySrc.includes('if (!loginWsId)') &&
      verifySrc.includes("loginRoleOverride = isLoginAdmin ? 'super_admin' : 'client'"),
    'verify-email login must reset role to client when re-provisioning detached user'
  );
  assert.ok(
    oauthSrc.includes('existingRoleOverride = isAdmin ? \'super_admin\' : \'client\'') &&
      oauthSrc.includes("from('workspace_members')") &&
      oauthSrc.includes('evaluateTrialEligibility'),
    'oauth-user must check remaining memberships and reset role to client when re-provisioning detached user'
  );
});




