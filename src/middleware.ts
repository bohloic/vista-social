import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { getMaintenanceStatus } from '@/lib/maintenance';

const AUTH_SECRET = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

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

/**
 * Validate session token cryptographically at the Edge and return decoded payload.
 */
async function getVerifiedSessionPayload(
  cookieValue: string | undefined
): Promise<Record<string, unknown> | null> {
  if (!cookieValue || !AUTH_SECRET) return null;

  try {
    const decodedRaw = decodeBase64Utf8(cookieValue);

    const { data, signature } = JSON.parse(decodedRaw);
    if (!data || !signature) return null;

    // 1. Verify HMAC-SHA256 signature
    const isValidSignature = await verifyHmacSha256(data, signature, AUTH_SECRET);
    if (!isValidSignature) return null;

    // 2. Verify expiration
    const parsed = typeof data === 'string' ? JSON.parse(data) : data;
    if (parsed && parsed.exp && parsed.exp < Date.now()) {
      return null;
    }

    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return null;
  }
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const origin = request.headers.get('origin');

  // [CVE-2025-29927 Defense-in-Depth]: Block external requests attempting to spoof x-middleware-subrequest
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
          'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Requested-With',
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

  // 2. Cryptographic session verification
  const sessionCookie = request.cookies.get('pulsesocial_session');
  const sessionPayload = await getVerifiedSessionPayload(sessionCookie?.value);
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

  // 3. Authenticated user visiting /login -> redirect to dashboard / (except /login/mfa)
  if (pathname === '/login') {
    if (isAuthenticated) {
      return NextResponse.redirect(new URL('/', request.url));
    }
    return NextResponse.next();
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
    if (pathname.startsWith('/api/')) {
      const errRes = NextResponse.json(
        { error: 'Authentification requise', code: 'UNAUTHENTICATED' },
        { status: 401 }
      );
      return applyCorsHeaders(errRes, origin);
    }

    const loginUrl = new URL('/login', request.url);
    if (pathname !== '/') {
      loginUrl.searchParams.set('redirect', pathname);
    }

    const response = NextResponse.redirect(loginUrl);
    for (const cName of [
      'pulsesocial_session',
      'pulsesocial_mfa_factors',
      'pulsesocial_email_otp',
      'pulsesocial_email_verified',
      'pulsesocial_oauth_state',
    ]) {
      if (request.cookies.has(cName)) {
        response.cookies.delete(cName);
      }
    }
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

  const res = NextResponse.next();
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
