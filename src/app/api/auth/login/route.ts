import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { verifyPassword, createSignedSession } from '@/lib/auth-crypto';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { sendEmailOtpCode } from '@/lib/email-otp';
import { clientDeviceSignalsSchema } from '@/lib/device-telemetry';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const loginSchema = z
  .object({
    email: z.string().email('Format email invalide').max(255),
    password: z.string().min(1, 'Mot de passe requis').max(128),
    deviceSignals: clientDeviceSignalsSchema.optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    // Rate limit brute-force protection: 10 attempts / min per IP
    const rateLimit = checkRateLimit(`auth_login:${ip}`, { maxTokens: 10, refillRate: 1 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Trop de tentatives. Veuillez patienter.', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = loginSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides' },
        { status: 422 }
      );
    }

    const { email, password, deviceSignals } = parsed.data;
    const supabase = getAdminSupabase();

    if (!supabase) {
      return NextResponse.json(
        { success: false, error: 'Base de données non disponible' },
        { status: 503 }
      );
    }

    // 1. Verify user in user_profiles (disambiguate FK because workspaces.owner_user_id also references user_profiles)
    let { data: user, error } = await supabase
      .from('user_profiles')
      .select('*, workspaces:workspaces!user_profiles_workspace_id_fkey(*)')
      .eq('email', email.toLowerCase().trim())
      .maybeSingle();

    if (error) {
      console.error('[auth/login] user_profiles join error:', error.code, error.message);
      const fallbackRes = await supabase
        .from('user_profiles')
        .select('*')
        .eq('email', email.toLowerCase().trim())
        .maybeSingle();
      if (fallbackRes.error) {
        console.error('[auth/login] user_profiles fallback error:', fallbackRes.error.code, fallbackRes.error.message);
        return NextResponse.json(
          { success: false, error: 'Service d’authentification temporairement indisponible.' },
          { status: 503 }
        );
      }
      user = fallbackRes.data as typeof user;
      if (user?.workspace_id) {
        const { data: wsRow } = await supabase
          .from('workspaces')
          .select('id, name, slug, plan')
          .eq('id', user.workspace_id)
          .maybeSingle();
        if (wsRow) {
          (user as Record<string, unknown>).workspaces = wsRow;
        }
      }
    }

    if (!user) {
      return NextResponse.json(
        { success: false, error: 'Identifiant ou mot de passe incorrect.' },
        { status: 401 }
      );
    }

    // 2. Cryptographic Password Verification
    if (user.password_hash && user.salt) {
      const isValid = verifyPassword(password, user.password_hash, user.salt);
      if (!isValid) {
        return NextResponse.json(
          { success: false, error: 'Identifiant ou mot de passe incorrect.' },
          { status: 401 }
        );
      }
    } else {
      // Account created via 1-click OAuth (Google / Facebook) without a local password yet
      return NextResponse.json(
        {
          success: false,
          error:
            'Ce compte a été créé via une connexion en 1 clic (Google / Facebook) et n’a pas encore de mot de passe. Connectez-vous avec Google / Facebook puis ajoutez un mot de passe dans Paramètres → Mon Profil, ou utilisez « Mot de passe oublié ? ».',
        },
        { status: 401 }
      );
    }

    // 3. Enforce mandatory 6-digit email OTP before granting any session access
    const otpRes = await sendEmailOtpCode(user.email, 'login');
    if (!otpRes.ok || !otpRes.delivery) {
      const failRes = NextResponse.json(
        {
          success: false,
          error:
            otpRes.error ||
            "Impossible d'envoyer le code de confirmation par e-mail. Connexion bloquée.",
        },
        { status: otpRes.status || 502 }
      );
      failRes.cookies.delete('pulsesocial_session');
      return failRes;
    }

    const wsData = Array.isArray(user.workspaces) ? user.workspaces[0] : user.workspaces;
    const workspaceName =
      wsData && typeof wsData.name === 'string' ? wsData.name : 'PulseSocial Workspace';

    const challengeToken = createSignedSession({
      purpose: 'email_otp_pending',
      flow: 'login',
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      workspaceId: user.workspace_id,
      workspaceName,
      isLifetimeFree: Boolean(user.is_lifetime_free),
      delivery: otpRes.delivery,
      codeHash: otpRes.codeHash,
      ...(deviceSignals ? { deviceSignals } : {}),
      exp: Date.now() + 10 * 60 * 1000,
    });

    const response = NextResponse.json({
      success: true,
      requiresEmailVerification: true,
      flow: 'login',
      email: user.email,
      delivery: otpRes.delivery,
      message: `Un code de confirmation à 6 chiffres vient d’être envoyé à ${user.email}.`,
    });

    // Never mint pulsesocial_session here; user must confirm the email code first
    response.cookies.delete('pulsesocial_session');
    response.cookies.set({
      name: 'pulsesocial_email_otp',
      value: challengeToken,
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 10 * 60,
    });

    return response;
  } catch {
    return NextResponse.json(
      { success: false, error: 'Erreur interne du serveur' },
      { status: 500 }
    );
  }
}
