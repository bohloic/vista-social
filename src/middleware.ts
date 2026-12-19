import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getMaintenanceStatus } from '@/lib/maintenance';

const AUTH_SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const VAULT_COOKIE_NAME = 'pulsesocial_sa_vault';
const VAULT_INTERNAL_GATE_HEADER = 'x-sa-internal-gate';
const VAULT_CLIENT_GATE_HEADER = 'x-sa-gate';
const RESERVED_VAULT_SLUGS = new Set([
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

function getEdgeVaultSlug(): string | null {
  const raw = (process.env.SUPER_ADMIN_ROUTE_SLUG || '').trim().replace(/^\/+|\/+$/g, '');
  if (!/^[a-zA-Z0-9_-]{10,64}$/.test(raw)) return null;
  if (RESERVED_VAULT_SLUGS.has(raw.toLowerCase())) return null;
  return raw;
}

function getEdgeClientIp(request: NextRequest): string {
  const xff = request.headers.get('x-forwarded-for') || '';
  const xRealIp = request.headers.get('x-real-ip') || '';
  const cfIp = request.headers.get('cf-connecting-ip') || '';
  return (xff.split(',')[0]?.trim() || xRealIp || cfIp || '127.0.0.1').slice(0, 64);
}

function isEdgeIpAllowedForVault(clientIp: string): boolean {
  const raw = (process.env.SUPER_ADMIN_ALLOWED_IPS || '').trim();
  if (!raw) return true;
  const allowlist = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (allowlist.length === 0) return true;
  for (const allowed of allowlist) {
    if (allowed === '*') continue;
    if (allowed.endsWith('*') || allowed.endsWith('.')) {
      const prefix = allowed.replace(/\*+$/, '');
      if (prefix && clientIp.startsWith(prefix)) return true;
    } else if (clientIp === allowed) {
      return true;
    }
  }
  return false;
}

function constantTimeStringEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function getEdgeVaultSecret(): Promise<string> {
  const explicit = (process.env.SUPER_ADMIN_SESSION_SECRET || '').trim();
  if (explicit.length >= 32) return explicit;
  const baseSessionSecret = (process.env.SESSION_SECRET || '').trim();
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!baseSessionSecret && !serviceKey) return '';
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(`sa-vault-v1-isolated:${baseSessionSecret}:${serviceKey}`)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function signEdgeHmacHex(data: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(data));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function verifyEdgeVaultCookie(
  cookieValue: string | undefined,
  vaultSecret: string
): Promise<boolean> {
  if (!cookieValue || !vaultSecret) return false;
  try {
    const b64 = cookieValue.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (b64.length % 4)) % 4;
    const decodedRaw = decodeBase64Utf8(b64 + '='.repeat(padLen));
    const parsedOuter = JSON.parse(decodedRaw) as { data?: string; signature?: string };
    if (!parsedOuter?.data || !parsedOuter?.signature) return false;
    const sigValid = await verifyHmacSha256(parsedOuter.data, parsedOuter.signature, vaultSecret);
    if (!sigValid) return false;
    const payload = JSON.parse(parsedOuter.data) as { sid?: string; exp?: number };
    if (!payload?.sid || typeof payload.exp !== 'number' || payload.exp <= Date.now()) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function stealthNotFoundResponse(isApi = false): NextResponse {
  const res = isApi
    ? NextResponse.json({ error: 'Not Found' }, { status: 404 })
    : new NextResponse('Not Found', { status: 404 });
  res.headers.set('Cache-Control', 'no-store, private');
  res.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  return res;
}

/**
 * Origin validation for strict API CORS compliance [Action 6]
 * Strictly rejects wildcard '*' on authenticated endpoints.
 */
function isAllowedOrigin(origin: string | null): boolean {
  if (!origin) return false;
  try {
    const url = new URL(origin);
    const host = url.hostname;
    // Production domain
    if (host === 'vista-social-app.vercel.app') return true;
    // Vercel Preview domains
    if (host.endsWith('.vercel.app') && (host.startsWith('vista-social-') || host.includes('bohloic'))) return true;
    // Local development (port 3000 only)
    if (origin === 'http://localhost:3000' || origin === 'http://127.0.0.1:3000') return true;
    return false;
  } catch {
    return false;
  }
}

function applyCorsHeaders(response: NextResponse, origin: string | null): NextResponse {
  if (origin && isAllowedOrigin(origin)) {
    response.headers.set('Access-Control-Allow-Origin', origin);
    response.headers.set('Access-Control-Allow-Credentials', 'true');
    response.headers.set('Vary', 'Origin');
  }
  return response;
}

/**
 * Verify HMAC-SHA256 signature using native Web Crypto API (Edge Runtime compliant).
 */
async function verifyHmacSha256(data: string, signatureHex: string, secret: string): Promise<boolean> {
  try {
    if (!data || !signatureHex || !secret) return false;
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      'raw',
      encoder.encode(secret),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['verify']
    );

    const matches = signatureHex.match(/.{1,2}/g);
    if (!matches) return false;
    const sigBytes = new Uint8Array(matches.map((byte) => parseInt(byte, 16)));

    return await crypto.subtle.verify('HMAC', key, sigBytes, encoder.encode(data));
  } catch {
    return false;
  }
}

function decodeBase64Utf8(base64Str: string): string {
  if (typeof atob === 'function') {
    const bin = atob(base64Str);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(base64Str, 'base64').toString('utf-8');
}

import {
  KNOWN_AUTH_COOKIES,
  SA_VAULT_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  validateUserSessionLifecycle,
} from '@/lib/session-policy';

/**
 * Validate session token cryptographically at the Edge and enforce strict lifecycle rules.
 */
async function getVerifiedSessionResult(
  cookieValue: string | undefined
): Promise<{ payload: Record<string, unknown> | null; reason?: string }> {
  if (!cookieValue || !AUTH_SECRET) return { payload: null };

  try {
    const decodedRaw = decodeBase64Utf8(cookieValue);

    const { data, signature } = JSON.parse(decodedRaw);
    if (!data || !signature) return { payload: null, reason: 'session_expired' };

    // 1. Verify HMAC-SHA256 signature
    const isValidSignature = await verifyHmacSha256(data, signature, AUTH_SECRET);
    if (!isValidSignature) return { payload: null, reason: 'session_expired' };

    // 2. Verify strict lifecycle (sv === 2, iat, absExp, exp, idle timeout)
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    const lifecycle = validateUserSessionLifecycle(parsed);
    if (!lifecycle.valid) {
      return { payload: null, reason: lifecycle.reason || 'session_expired' };
    }

    return {
      payload: parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {},
    };
  } catch {
    return { payload: null, reason: 'session_expired' };
  }
}

function purgeEdgeAuthCookies(request: NextRequest, response: NextResponse): void {
  const names = new Set<string>(KNOWN_AUTH_COOKIES);
  for (const c of request.cookies.getAll()) {
    if (!c.name || c.name === SA_VAULT_COOKIE_NAME) continue;
    if (c.name.startsWith('pulsesocial_') || c.name.startsWith('sb-')) {
      names.add(c.name);
    }
  }
  for (const name of names) {
    if (name === SA_VAULT_COOKIE_NAME) continue;
    if (request.cookies.has(name)) {
      response.cookies.delete(name);
    }
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const origin = request.headers.get('origin');

  // [CVE-2025-29927 Defense-in-Depth]: Block external requests attempting to spoof x-middleware-subrequest or x-sa-internal-gate
  if (request.headers.has('x-middleware-subrequest')) {
    return NextResponse.json(
      { error: 'Requête interdite (en-tête interne réservé)', code: 'FORBIDDEN_SUBREQUEST_HEADER' },
      { status: 403 }
    );
  }

  // Handle CORS preflight for /api/*
  if (pathname.startsWith('/api/') && request.method === 'OPTIONS') {
    if (origin && isAllowedOrigin(origin)) {
      return new NextResponse(null, {
        status: 204,
        headers: {
          'Access-Control-Allow-Origin': origin,
          'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, PATCH, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With, X-SA-Gate',
          'Access-Control-Allow-Credentials': 'true',
          'Access-Control-Max-Age': '86400',
          'Vary': 'Origin',
        },
      });
    }
    return NextResponse.json({ error: 'Origin non autorisée', code: 'CORS_FORBIDDEN' }, { status: 403 });
  }

  // 1. Static and PWA assets are always public
  if (
    pathname.startsWith('/_next') ||
    pathname.startsWith('/images/') ||
    pathname === '/favicon.ico' ||
    pathname === '/robots.txt' ||
    /^\/tiktok[a-zA-Z0-9_-]*\.txt$/.test(pathname) ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/manifest.json' ||
    pathname === '/sw.js' ||
    pathname === '/offline.html' ||
    /\.(svg|png|jpg|jpeg|gif|webp|ico|css|js|woff|woff2|ttf)$/.test(pathname)
  ) {
    return NextResponse.next();
  }

  // 1b. Zero-Trust Super-Admin Vault Stealth Routing & Isolation
  if (pathname === '/sa-vault-portal' || pathname.startsWith('/sa-vault-portal/')) {
    return stealthNotFoundResponse(false);
  }
  if (pathname === '/api/admin' || pathname.startsWith('/api/admin/')) {
    return stealthNotFoundResponse(true);
  }

  const vaultSlug = getEdgeVaultSlug();
  const clientIp = getEdgeClientIp(request);

  if (pathname.startsWith('/api/sa-vault/')) {
    if (!vaultSlug || !isEdgeIpAllowedForVault(clientIp)) {
      return stealthNotFoundResponse(true);
    }
    const vaultSecret = await getEdgeVaultSecret();
    const headerGate = (request.headers.get(VAULT_CLIENT_GATE_HEADER) || '').trim();
    const hasValidGateHeader = Boolean(headerGate) && constantTimeStringEqual(headerGate, vaultSlug);
    const hasValidVaultCookie = await verifyEdgeVaultCookie(
      request.cookies.get(VAULT_COOKIE_NAME)?.value,
      vaultSecret
    );
    if (!hasValidGateHeader && !hasValidVaultCookie) {
      return stealthNotFoundResponse(true);
    }
    const apiHeaders = new Headers(request.headers);
    apiHeaders.delete(VAULT_INTERNAL_GATE_HEADER);
    const apiRes = NextResponse.next({ request: { headers: apiHeaders } });
    apiRes.headers.set('Cache-Control', 'no-store, private, max-age=0');
    apiRes.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    apiRes.headers.set('Referrer-Policy', 'no-referrer');
    apiRes.headers.set('X-Frame-Options', 'DENY');
    return applyCorsHeaders(apiRes, origin);
  }

  if (vaultSlug && (pathname === `/${vaultSlug}` || pathname.startsWith(`/${vaultSlug}/`))) {
    if (!isEdgeIpAllowedForVault(clientIp)) {
      return stealthNotFoundResponse(false);
    }
    const vaultSecret = await getEdgeVaultSecret();
    if (!vaultSecret) {
      return stealthNotFoundResponse(false);
    }
    const ts = String(Date.now());
    const sig = await signEdgeHmacHex(`internal-gate:${vaultSlug}:${ts}`, vaultSecret);
    const rewriteHeaders = new Headers(request.headers);
    rewriteHeaders.set(VAULT_INTERNAL_GATE_HEADER, `${ts}.${sig}`);

    const subPath = pathname.slice(vaultSlug.length + 1);
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = subPath ? `/sa-vault-portal${subPath}` : '/sa-vault-portal';

    const vaultRes = NextResponse.rewrite(rewriteUrl, { request: { headers: rewriteHeaders } });
    vaultRes.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    vaultRes.headers.set('Cache-Control', 'no-store, private, max-age=0');
    vaultRes.headers.set('Referrer-Policy', 'no-referrer');
    vaultRes.headers.set('X-Frame-Options', 'DENY');
    return vaultRes;
  }

  // 2. Cryptographic session verification
  const sessionCookie = request.cookies.get(SESSION_COOKIE_NAME);
  const { payload: sessionPayload, reason: sessionRejectReason } = await getVerifiedSessionResult(
    sessionCookie?.value
  );
  const isValidSession = Boolean(sessionPayload);
  const sessionRole = typeof sessionPayload?.role === 'string' ? sessionPayload.role.toLowerCase() : '';

  const authHeader = request.headers.get('authorization');
  const hasBearerToken = !!(authHeader && authHeader.startsWith('Bearer '));

  // Only consider authenticated if a verified cryptographic session or Bearer token is present
  const isAuthenticated = isValidSession || hasBearerToken;

  // 2b. Global Site Maintenance Mode enforcement (Super-Admin always retains access)
  const isMaintenanceExemptRoute =
    pathname === '/maintenance' ||
    pathname === '/api/maintenance' ||
    pathname === '/login' ||
    pathname === '/login/mfa' ||
    pathname === '/setup' ||
    pathname === '/api/health' ||
    pathname === '/api/setup' ||
    pathname.startsWith('/api/auth/') ||
    pathname === '/api/cron/publish-scheduled' ||
    pathname === '/api/billing/saspay/webhook' ||
    pathname === '/api/webhooks/mobile-money';

  const maintenance = await getMaintenanceStatus();
  if (maintenance.enabled && sessionRole !== 'super_admin' && !isMaintenanceExemptRoute) {
    if (pathname.startsWith('/api/')) {
      const maintRes = NextResponse.json(
        {
          error: 'Site en maintenance',
          code: 'MAINTENANCE_MODE',
          message: maintenance.message,
          estimatedReturn: maintenance.estimatedReturn,
        },
        { status: 503 }
      );
      return applyCorsHeaders(maintRes, origin);
    }
    return NextResponse.redirect(new URL('/maintenance', request.url));
  }

  // Forward OAuth authorization codes arriving on root / or /login directly to /api/auth/callback
  if ((pathname === '/' || pathname === '/login') && request.nextUrl.searchParams.has('code')) {
    const callbackUrl = request.nextUrl.clone();
    callbackUrl.pathname = '/api/auth/callback';
    return NextResponse.redirect(callbackUrl);
  }

  // 3. Authenticated user visiting /login -> redirect to dashboard / (except when explicitly forced to re-auth via ?reason=...)
  if (pathname === '/login') {
    const hasReason = request.nextUrl.searchParams.has('reason');
    if (hasReason) {
      const loginRes = NextResponse.next();
      if (sessionCookie) {
        purgeEdgeAuthCookies(request, loginRes);
      }
      return loginRes;
    }
    if (isAuthenticated) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    const loginRes = NextResponse.next();
    if (sessionCookie && !isValidSession) {
      purgeEdgeAuthCookies(request, loginRes);
    }
    return loginRes;
  }

  // 4. Strict Public Routes (NO dangerous wildcards like /api/billing/saspay/*)
  const isStrictPublicRoute =
    pathname === '/setup' ||
    pathname === '/maintenance' ||
    pathname === '/login/mfa' ||
    pathname === '/verify-email' ||
    pathname === '/mentions-legales' ||
    pathname === '/confidentialite' ||
    pathname === '/cgu' ||
    pathname.startsWith('/p/') ||
    pathname.startsWith('/oauth-popup') ||
    pathname === '/api/health' ||
    pathname === '/api/maintenance' ||
    pathname === '/api/setup' ||
    pathname.startsWith('/api/auth/') ||
    pathname === '/api/cron/publish-scheduled' ||
    pathname.startsWith('/api/composio/callback') ||
    pathname.startsWith('/api/social/oauth/callback') ||
    pathname === '/api/billing/saspay/webhook' ||
    pathname === '/api/webhooks/mobile-money';

  if (isStrictPublicRoute) {
    const res = NextResponse.next();
    if (pathname.startsWith('/api/')) {
      return applyCorsHeaders(res, origin);
    }
    return res;
  }

  // 5. Protected Routes: Rejection & Redirection
  if (!isAuthenticated) {
    const expiredCode = sessionCookie && sessionRejectReason ? sessionRejectReason : '';

    if (pathname.startsWith('/api/')) {
      const errRes = NextResponse.json(
        expiredCode
          ? { error: 'Session expirée. Veuillez vous reconnecter.', code: 'SESSION_EXPIRED', reason: expiredCode }
          : { error: 'Authentification requise', code: 'UNAUTHENTICATED' },
        { status: 401 }
      );
      if (sessionCookie) {
        purgeEdgeAuthCookies(request, errRes);
      }
      return applyCorsHeaders(errRes, origin);
    }

    const loginUrl = new URL('/login', request.url);
    if (expiredCode) {
      loginUrl.searchParams.set('reason', expiredCode);
    }
    if (pathname !== '/') {
      loginUrl.searchParams.set('redirect', pathname);
    }

    const response = NextResponse.redirect(loginUrl);
    purgeEdgeAuthCookies(request, response);
    return response;
  }

  // 6. Enforce AAL2 MFA step-up when the user has a verified MFA factor and session is still AAL1
  const mfaCookie = request.cookies.get('pulsesocial_mfa_factors')?.value;
  if (mfaCookie && sessionCookie?.value && !pathname.startsWith('/api/') && pathname !== '/login/mfa') {
    try {
      const decodedMfa = decodeBase64Utf8(mfaCookie);
      const parsedMfa = JSON.parse(JSON.parse(decodedMfa).data || '{}');
      const hasVerifiedFactor =
        Array.isArray(parsedMfa.factors) && parsedMfa.factors.some((f: any) => f.status === 'verified');

      if (hasVerifiedFactor) {
        const decodedSess = decodeBase64Utf8(sessionCookie.value);
        const parsedSess = JSON.parse(JSON.parse(decodedSess).data || '{}');
        if (parsedSess.aal !== 'aal2') {
          return NextResponse.redirect(new URL('/login/mfa', request.url));
        }
      }
    } catch {
      // ignore parse errors
    }
  }

  const cleanHeaders = new Headers(request.headers);
  cleanHeaders.delete(VAULT_INTERNAL_GATE_HEADER);
  const res = NextResponse.next({ request: { headers: cleanHeaders } });
  if (maintenance.enabled && sessionRole === 'super_admin') {
    res.headers.set('X-Pulse-Maintenance', 'active');
  }
  if (pathname.startsWith('/api/')) {
    return applyCorsHeaders(res, origin);
  }
  return res;
}

export const config = {
  matcher: [
    '/',
    '/((?!_next/static|_next/image|favicon.ico).*)',
  ],
};
