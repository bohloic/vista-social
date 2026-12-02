import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { createSignedSession } from '@/lib/auth-crypto';
import { resolveAppOrigin, sanitizeNextPath } from '@/lib/composio';
import {
  AuthOAuthProvider,
  checkSupabaseProviderEnabled,
  isSupportedAuthProvider,
} from '@/lib/oauth-user';

export const dynamic = 'force-dynamic';

interface CapturedCookie {
  name: string;
  value: string;
  options?: Record<string, unknown>;
}

const PROVIDER_SCOPES: Record<AuthOAuthProvider, string | undefined> = {
  google: 'openid email profile',
  facebook: 'email,public_profile',
};

const PROVIDER_LABELS: Record<AuthOAuthProvider, string> = {
  google: 'Google',
  facebook: 'Facebook',
};

function attachCookies(res: NextResponse, cookies: CapturedCookie[]) {
  for (const c of cookies) {
    res.cookies.set(c.name, c.value, {
      ...(c.options || {}),
      path: (c.options?.path as string | undefined) || '/',
      sameSite: (c.options?.sameSite as 'lax' | 'strict' | 'none' | undefined) || 'lax',
      httpOnly: c.options?.httpOnly !== undefined ? Boolean(c.options.httpOnly) : true,
      secure:
        c.options?.secure !== undefined
          ? Boolean(c.options.secure)
          : process.env.NODE_ENV === 'production',
    });
  }
  return res;
}

async function startOAuthFlow(
  req: NextRequest,
  provider: AuthOAuthProvider,
  safeNext: string,
  usePopup = false
): Promise<
  | {
      ok: true;
      url: string;
      pendingCookies: CapturedCookie[];
      oauthState: string;
      googleDirectState?: string;
    }
  | { ok: false; code: string; error: string; status: number }
> {
  const origin = resolveAppOrigin(req);

  // Use branded Direct Google OAuth when GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET are configured
  // so Google's consent screen displays PulseSocial / app domain instead of supabase.co
  const googleClientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const googleClientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (provider === 'google' && googleClientId && googleClientSecret) {
    const csrf = crypto.randomBytes(24).toString('hex');
    const signedGoogleState = createSignedSession({
      purpose: 'google_oauth_direct',
      csrf,
      next: safeNext,
      popup: usePopup,
      exp: Date.now() + 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: googleClientId,
      redirect_uri: `${origin}/api/auth/google/callback`,
      response_type: 'code',
      scope: 'openid email profile',
      access_type: 'online',
      prompt: 'select_account',
      state: csrf,
    });

    const oauthState = Buffer.from(
      JSON.stringify({ provider: 'google', next: safeNext, popup: usePopup }),
      'utf8'
    ).toString('base64url');

    return {
      ok: true,
      url: `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`,
      pendingCookies: [],
      oauthState,
      googleDirectState: signedGoogleState,
    };
  }

  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supabaseAnonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();

  if (!supabaseUrl || !supabaseAnonKey) {
    return {
      ok: false,
      code: 'SUPABASE_NOT_CONFIGURED',
      error: 'Configuration Supabase Auth manquante côté serveur.',
      status: 503,
    };
  }

  const providerEnabled = await checkSupabaseProviderEnabled(provider);
  if (providerEnabled === false) {
    return {
      ok: false,
      code: 'PROVIDER_NOT_CONFIGURED',
      error: `La connexion ${PROVIDER_LABELS[provider]} n'est pas encore activée dans Supabase → Authentication → Providers.`,
      status: 400,
    };
  }

  const redirectTo = `${origin}/api/auth/callback`;
  const oauthState = Buffer.from(
    JSON.stringify({ provider, next: safeNext, popup: usePopup }),
    'utf8'
  ).toString('base64url');

  const pendingCookies: CapturedCookie[] = [];
  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return req.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const item of cookiesToSet) {
          pendingCookies.push(item);
        }
      },
    },
  });

  const scopes = PROVIDER_SCOPES[provider];
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      skipBrowserRedirect: true,
      ...(scopes ? { scopes } : {}),
    },
  });

  if (error || !data?.url) {
    return {
      ok: false,
      code: 'OAUTH_INIT_FAILED',
      error: error?.message || `Impossible d'initialiser la connexion ${PROVIDER_LABELS[provider]}.`,
      status: 502,
    };
  }

  return { ok: true, url: data.url, pendingCookies, oauthState };
}

export async function GET(req: NextRequest) {
  const origin = resolveAppOrigin(req);
  const { searchParams } = new URL(req.url);
  const rawProvider = (searchParams.get('provider') || '').toLowerCase().trim();
  const safeNext = sanitizeNextPath(searchParams.get('next'), '/');

  if (!isSupportedAuthProvider(rawProvider)) {
    return NextResponse.redirect(`${origin}/login?error=unsupported_provider`, { status: 302 });
  }

  const result = await startOAuthFlow(req, rawProvider, safeNext, false);
  if (!result.ok) {
    const loginErrUrl = `${origin}/login?error=${encodeURIComponent(
      result.code === 'PROVIDER_NOT_CONFIGURED' ? 'provider_not_configured' : 'oauth_init_failed'
    )}&provider=${encodeURIComponent(rawProvider)}`;
    return NextResponse.redirect(loginErrUrl, { status: 302 });
  }

  const res = attachCookies(NextResponse.redirect(result.url, { status: 302 }), result.pendingCookies);
  res.cookies.set('pulsesocial_oauth_state', result.oauthState, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    sameSite: 'lax',
    maxAge: 600,
  });
  if (result.googleDirectState) {
    res.cookies.set('pulsesocial_google_oauth_state', result.googleDirectState, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      sameSite: 'lax',
      maxAge: 600,
    });
  }
  return res;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawProvider = String(body?.provider || '').toLowerCase().trim();
    const safeNext = sanitizeNextPath(body?.next, '/');
    const usePopup = body?.popup === true;

    if (!isSupportedAuthProvider(rawProvider)) {
      return NextResponse.json(
        { success: false, error: 'Fournisseur OAuth non supporté (google, facebook).' },
        { status: 400 }
      );
    }

    const result = await startOAuthFlow(req, rawProvider, safeNext, usePopup);
    if (!result.ok) {
      return NextResponse.json(
        { success: false, code: result.code, error: result.error },
        { status: result.status }
      );
    }

    const res = attachCookies(
      NextResponse.json({
        success: true,
        url: result.url,
        provider: rawProvider,
        mode: result.googleDirectState ? 'google_oauth_direct' : 'supabase_oauth_pkce',
      }),
      result.pendingCookies
    );
    res.cookies.set('pulsesocial_oauth_state', result.oauthState, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      path: '/',
      sameSite: 'lax',
      maxAge: 600,
    });
    if (result.googleDirectState) {
      res.cookies.set('pulsesocial_google_oauth_state', result.googleDirectState, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        path: '/',
        sameSite: 'lax',
        maxAge: 600,
      });
    }
    return res;
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur OAuth';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
