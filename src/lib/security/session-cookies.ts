import type { NextRequest, NextResponse } from 'next/server';
import {
  KNOWN_AUTH_COOKIES,
  SA_VAULT_COOKIE_NAME,
  SESSION_COOKIE_NAME,
  getUserSessionCookieOptions,
} from '@/lib/session-policy';

export function purgeAuthCookies(
  res: NextResponse,
  req?: NextRequest,
  opts?: { clearSiteData?: boolean }
): NextResponse {
  const cookieNames = new Set<string>(KNOWN_AUTH_COOKIES);

  if (req) {
    for (const c of req.cookies.getAll()) {
      const name = c.name;
      if (!name || name === SA_VAULT_COOKIE_NAME) continue;
      if (name.startsWith('pulsesocial_') || name.startsWith('sb-')) {
        cookieNames.add(name);
      }
    }
  }

  const isProd = process.env.NODE_ENV === 'production';

  for (const name of cookieNames) {
    if (name === SA_VAULT_COOKIE_NAME) continue;
    res.cookies.set({
      name,
      value: '',
      httpOnly: true,
      secure: isProd,
      sameSite: 'lax',
      path: '/',
      maxAge: 0,
      expires: new Date(0),
    });
  }

  res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  if (opts?.clearSiteData) {
    res.headers.set('Clear-Site-Data', '"cookies", "storage"');
  }

  return res;
}

export function setUserSessionCookie(
  res: NextResponse,
  token: string,
  maxAgeSec: number
): NextResponse {
  res.cookies.set(SESSION_COOKIE_NAME, token, getUserSessionCookieOptions(maxAgeSec));
  return res;
}
