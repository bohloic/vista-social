import { NextRequest, NextResponse } from 'next/server';
import { createSignedSession, verifySignedSession } from '@/lib/auth-crypto';
import { resolveAppOrigin, sanitizeNextPath } from '@/lib/composio';
import { safeJsonForScript } from '@/lib/security/guards';
import { resolveOrCreateOAuthUser } from '@/lib/oauth-user';
import { extractServerRequestTelemetry } from '@/lib/device-telemetry';
import { buildUserSessionPayload, getUserSessionCookieOptions } from '@/lib/session-policy';

export const dynamic = 'force-dynamic';

function buildGooglePopupHtml(
  origin: string,
  payload: Record<string, unknown>,
  fallbackRedirectUrl: string
) {
  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><title>Connexion Google — PulseSocial</title></head>
<body style="background:#07090E;color:#fff;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;">
    <p style="font-size:15px;font-weight:700;color:#818cf8;">PulseSocial</p>
    <p style="font-size:13px;color:#cbd5e1;">Connexion Google en cours de finalisation...</p>
  </div>
  <script>
    try {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage(${safeJsonForScript(payload)}, ${safeJsonForScript(origin)});
        setTimeout(() => window.close(), 120);
      } else {
        window.location.replace(${safeJsonForScript(fallbackRedirectUrl)});
      }
    } catch (e) {
      window.location.replace(${safeJsonForScript(fallbackRedirectUrl)});
    }
  </script>
</body>
</html>`;
}

export async function GET(req: NextRequest) {
  const origin = resolveAppOrigin(req);
  const { searchParams } = new URL(req.url);
  const code = searchParams.get('code');
  const stateParam = searchParams.get('state');
  const oauthError = searchParams.get('error');

  const cookieVal = req.cookies.get('pulsesocial_google_oauth_state')?.value;
  const parsedState = cookieVal ? verifySignedSession(cookieVal) : null;
  const safeNext = sanitizeNextPath(
    typeof parsedState?.next === 'string' ? parsedState.next : '/',
    '/'
  );
  const usePopup = Boolean(parsedState?.popup);

  const failRedirect = (reason: string) => {
    const loginErr = `${origin}/login?error=${encodeURIComponent(reason)}&provider=google`;
    if (usePopup) {
      return new NextResponse(
        buildGooglePopupHtml(origin, { type: 'OAUTH_ERROR', provider: 'google', error: reason }, loginErr),
        { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
      );
    }
    const res = NextResponse.redirect(loginErr, { status: 302 });
    res.cookies.delete('pulsesocial_google_oauth_state');
    return res;
  };

  if (oauthError) {
    return failRedirect(oauthError);
  }

  if (
    !code ||
    !stateParam ||
    !parsedState ||
    parsedState.purpose !== 'google_oauth_direct' ||
    parsedState.csrf !== stateParam ||
    (parsedState.exp && parsedState.exp < Date.now())
  ) {
    return failRedirect('invalid_oauth_state');
  }

  const clientId = (process.env.GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = (process.env.GOOGLE_CLIENT_SECRET || '').trim();
  if (!clientId || !clientSecret) {
    return failRedirect('google_oauth_not_configured');
  }

  try {
    const redirectUri = `${origin}/api/auth/google/callback`;
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
      }).toString(),
      signal: AbortSignal.timeout(10000),
    });

    const tokenJson = (await tokenRes.json().catch(() => ({}))) as {
      access_token?: string;
      error?: string;
    };

    if (!tokenRes.ok || !tokenJson.access_token) {
      return failRedirect(tokenJson.error || 'google_token_exchange_failed');
    }

    const userRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      signal: AbortSignal.timeout(10000),
    });

    const googleUser = (await userRes.json().catch(() => ({}))) as {
      sub?: string;
      email?: string;
      email_verified?: boolean;
      name?: string;
      picture?: string;
    };

    if (!userRes.ok || !googleUser.email || googleUser.email_verified === false) {
      return failRedirect('google_unverified_email');
    }

    const telemetry = extractServerRequestTelemetry(req);
    const userRecord = await resolveOrCreateOAuthUser({
      email: googleUser.email,
      fullName: googleUser.name || googleUser.email.split('@')[0],
      avatarUrl: googleUser.picture || '',
      provider: 'google',
      authUserId: googleUser.sub || null,
      telemetry,
    });

    const { payload: sessionPayload, cookieMaxAgeSec } = buildUserSessionPayload({
      id: userRecord.id,
      userId: userRecord.id,
      email: userRecord.email,
      fullName: userRecord.fullName,
      role: userRecord.role,
      workspaceId: userRecord.workspaceId,
      isLifetimeFree: userRecord.isLifetimeFree,
      authProvider: 'google',
    });
    const signedSession = createSignedSession(sessionPayload);

    const targetUrl = `${origin}${safeNext}`;
    const res = usePopup
      ? new NextResponse(
          buildGooglePopupHtml(
            origin,
            { type: 'OAUTH_SUCCESS', provider: 'google', user: userRecord, redirectUrl: targetUrl },
            targetUrl
          ),
          { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
        )
      : NextResponse.redirect(targetUrl, { status: 302 });

    res.cookies.delete('pulsesocial_google_oauth_state');
    res.cookies.set({
      name: 'pulsesocial_session',
      value: signedSession,
      ...getUserSessionCookieOptions(cookieMaxAgeSec),
    });

    return res;
  } catch {
    return failRedirect('google_callback_error');
  }
}
