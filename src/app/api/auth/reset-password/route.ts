import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { hashPassword, createSignedSession, verifySignedSession } from '@/lib/auth-crypto';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { resolveAppOrigin } from '@/lib/composio';
import { isResendConfigured, sendPasswordResetEmail } from '@/lib/resend';
import crypto from 'crypto';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const requestResetSchema = z
  .object({
    action: z.enum(['request', 'verify', 'confirm']),
    email: z.string().email('Format email invalide').max(255),
    token: z.string().trim().min(4).max(32).optional(),
    challengeToken: z.string().min(10).max(2048).optional(),
    newPassword: z.string().min(8, 'Le mot de passe doit comporter au moins 8 caractères').max(128).optional(),
  })
  .strict();

function verifyResetChallenge(
  req: NextRequest,
  cleanEmail: string,
  token?: string,
  fallbackChallengeToken?: string
):
  | { ok: true; challenge: Record<string, any>; rawToken: string }
  | { ok: false; status: number; error: string } {
  const cleanToken = (token || '').trim();
  if (!cleanToken) {
    return {
      ok: false,
      status: 401,
      error: 'Code de vérification à 6 chiffres requis.',
    };
  }

  const cookieToken = req.cookies.get('pulsesocial_reset_challenge')?.value;
  const rawToken = cookieToken || fallbackChallengeToken || '';
  const challenge = rawToken ? verifySignedSession(rawToken) : null;

  if (
    !challenge ||
    challenge.purpose !== 'password_reset' ||
    challenge.email !== cleanEmail ||
    typeof challenge.codeHash !== 'string'
  ) {
    return {
      ok: false,
      status: 401,
      error: 'Session de réinitialisation invalide ou expirée. Veuillez demander un nouveau code.',
    };
  }

  const providedHash = crypto.createHash('sha256').update(`${cleanEmail}:${cleanToken}`).digest('hex');
  const expectedBuf = Buffer.from(challenge.codeHash, 'hex');
  const actualBuf = Buffer.from(providedHash, 'hex');

  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return {
      ok: false,
      status: 401,
      error: 'Code de vérification invalide. Vérifiez les 6 chiffres reçus par e-mail.',
    };
  }

  return { ok: true, challenge, rawToken };
}

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`auth_reset:${ip}`, { maxTokens: 10, refillRate: 1 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes. Veuillez patienter.', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = requestResetSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides' },
        { status: 422 }
      );
    }

    const { action, email, token, challengeToken, newPassword } = parsed.data;
    const cleanEmail = email.toLowerCase().trim();
    const supabase = getAdminSupabase();

    if (!supabase) {
      return NextResponse.json(
        { success: false, error: 'Base de données non disponible' },
        { status: 503 }
      );
    }

    // Step 1: Request Password Reset (sends 6-digit OTP code + link to Step 2)
    if (action === 'request') {
      const { data: user } = await supabase
        .from('user_profiles')
        .select('id, email, full_name')
        .eq('email', cleanEmail)
        .maybeSingle();

      if (!user) {
        return NextResponse.json({
          success: true,
          message: `Si un compte correspond à ${cleanEmail}, un code de vérification à 6 chiffres a été envoyé par e-mail.`,
        });
      }

      const resetCode = crypto.randomInt(100000, 999999).toString();
      const codeHash = crypto.createHash('sha256').update(`${cleanEmail}:${resetCode}`).digest('hex');

      // [STRIX-02 Fix]: Store signed HMAC challenge in HttpOnly cookie & signed link param (never expose resetCode in JSON!)
      const challengeCookie = createSignedSession({
        purpose: 'password_reset',
        userId: user.id,
        email: cleanEmail,
        codeHash,
        exp: Date.now() + 10 * 60 * 1000,
      });

      const origin = resolveAppOrigin(req);
      const resetUrl = `${origin}/login?reset=1&email=${encodeURIComponent(cleanEmail)}&rt=${encodeURIComponent(challengeCookie)}`;

      if (isResendConfigured()) {
        await sendPasswordResetEmail({
          to: cleanEmail,
          fullName: user.full_name || undefined,
          resetCode,
          origin,
          resetUrl,
          idempotencyKey: `pwd-reset-${codeHash.slice(0, 24)}`,
        });
      } else {
        try {
          await supabase.auth.resetPasswordForEmail(cleanEmail, {
            redirectTo: resetUrl,
          });
        } catch {
          // Continue with challenge cookie
        }
      }

      const res = NextResponse.json({
        success: true,
        message: `Si un compte correspond à ${cleanEmail}, un code de réinitialisation à 6 chiffres a été envoyé à votre adresse e-mail.`,
      });

      res.cookies.set('pulsesocial_reset_challenge', challengeCookie, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/api/auth/reset-password',
        maxAge: 10 * 60,
      });

      return res;
    }

    // Step 2: Verify 6-digit OTP code BEFORE allowing user to enter a new password
    if (action === 'verify') {
      const check = verifyResetChallenge(req, cleanEmail, token, challengeToken);
      if (!check.ok) {
        return NextResponse.json({ success: false, error: check.error }, { status: check.status });
      }

      const res = NextResponse.json({
        success: true,
        verified: true,
        message: 'Code vérifié avec succès. Définissez maintenant votre nouveau mot de passe.',
      });

      // Ensure cookie is set for step 3 when verified from email link (?rt=...)
      res.cookies.set('pulsesocial_reset_challenge', check.rawToken, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/api/auth/reset-password',
        maxAge: 10 * 60,
      });

      return res;
    }

    // Step 3: Confirm Password Reset (re-verifies code cryptographically + revokes active sessions)
    if (action === 'confirm') {
      if (!newPassword || newPassword.length < 8) {
        return NextResponse.json(
          { success: false, error: 'Le nouveau mot de passe doit comporter au moins 8 caractères.' },
          { status: 422 }
        );
      }

      const check = verifyResetChallenge(req, cleanEmail, token, challengeToken);
      if (!check.ok) {
        return NextResponse.json({ success: false, error: check.error }, { status: check.status });
      }

      const { data: user, error: findError } = await supabase
        .from('user_profiles')
        .select('id, email')
        .eq('id', check.challenge.userId)
        .eq('email', cleanEmail)
        .maybeSingle();

      if (findError || !user) {
        return NextResponse.json(
          { success: false, error: 'Compte introuvable.' },
          { status: 404 }
        );
      }

      const { hash, salt } = hashPassword(newPassword);
      const nowIso = new Date().toISOString();

      let { error: updateError } = await supabase
        .from('user_profiles')
        .update({
          password_hash: hash,
          salt,
          updated_at: nowIso,
          session_revoked_at: nowIso,
        })
        .eq('id', user.id);

      if (
        updateError &&
        (updateError.code === '42703' || /session_revoked_at/i.test(updateError.message || ''))
      ) {
        ({ error: updateError } = await supabase
          .from('user_profiles')
          .update({
            password_hash: hash,
            salt,
            updated_at: nowIso,
          })
          .eq('id', user.id));
      }

      if (updateError) {
        return NextResponse.json(
          { success: false, error: 'Impossible de mettre à jour le mot de passe.' },
          { status: 500 }
        );
      }

      try {
        await supabase.auth.admin.updateUserById(user.id, { password: newPassword });
      } catch {
        // non-blocking if user exists only in user_profiles
      }

      const res = NextResponse.json({
        success: true,
        message: 'Votre mot de passe a été réinitialisé avec succès. Vous pouvez maintenant vous connecter.',
      });
      res.cookies.delete('pulsesocial_reset_challenge');
      return res;
    }

    return NextResponse.json({ success: false, error: 'Action non reconnue' }, { status: 400 });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur réinitialisation mot de passe';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
