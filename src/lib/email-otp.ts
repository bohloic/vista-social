import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';

export type EmailOtpDelivery = 'resend' | 'supabase';
export type EmailOtpFlow = 'login' | 'register';

export interface SendEmailOtpResult {
  ok: boolean;
  delivery?: EmailOtpDelivery;
  codeHash?: string;
  status?: number;
  error?: string;
}

export function hashEmailOtp(email: string, code: string): string {
  return crypto
    .createHash('sha256')
    .update(`${email.toLowerCase().trim()}:${code.trim()}`)
    .digest('hex');
}

function createStatelessSupabaseAuthClient() {
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supabaseAnonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (!supabaseUrl || !supabaseAnonKey) return null;

  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

export async function sendEmailOtpCode(
  email: string,
  flow: EmailOtpFlow
): Promise<SendEmailOtpResult> {
  const cleanEmail = email.toLowerCase().trim();
  const { isResendConfigured, sendOtpEmail } = await import('@/lib/resend');

  if (isResendConfigured()) {
    const otpCode = crypto.randomInt(100000, 1000000).toString();
    const codeHash = hashEmailOtp(cleanEmail, otpCode);
    const result = await sendOtpEmail({
      to: cleanEmail,
      otpCode,
      flow,
      idempotencyKey: `otp-${flow}-${codeHash.slice(0, 24)}`,
    });

    if (!result.ok) {
      return {
        ok: false,
        status: result.status || 502,
        error: result.error || "Impossible d'envoyer l'e-mail de confirmation via Resend.",
      };
    }

    return { ok: true, delivery: 'resend', codeHash };
  }

  const authClient = createStatelessSupabaseAuthClient();
  if (!authClient) {
    return {
      ok: false,
      status: 503,
      error: "Service d'envoi de code e-mail (Supabase Auth / Resend) non configuré côté serveur.",
    };
  }

  try {
    const { error } = await authClient.auth.signInWithOtp({
      email: cleanEmail,
      options: { shouldCreateUser: true },
    });
    if (error) {
      return {
        ok: false,
        status: typeof error.status === 'number' && error.status >= 400 ? error.status : 502,
        error:
          error.message ||
          "Impossible d'envoyer le code de confirmation par e-mail via Supabase Auth.",
      };
    }
    return { ok: true, delivery: 'supabase' };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error:
        err instanceof Error
          ? err.message
          : "Erreur réseau lors de l'envoi du code par e-mail.",
    };
  }
}

export async function verifyEmailOtpCode(params: {
  email: string;
  code: string;
  delivery: EmailOtpDelivery;
  expectedCodeHash?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const cleanEmail = params.email.toLowerCase().trim();
  const cleanCode = params.code.trim();

  if (!/^\d{6}$/.test(cleanCode)) {
    return { ok: false, error: 'Le code de confirmation doit contenir exactement 6 chiffres.' };
  }

  if (params.delivery === 'resend') {
    if (!params.expectedCodeHash) {
      return { ok: false, error: 'Défi OTP manquant ou expiré.' };
    }
    const expectedBuf = Buffer.from(String(params.expectedCodeHash), 'hex');
    const actualBuf = Buffer.from(hashEmailOtp(cleanEmail, cleanCode), 'hex');
    if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
      return { ok: false, error: 'Code de confirmation incorrect ou expiré.' };
    }
    return { ok: true };
  }

  const authClient = createStatelessSupabaseAuthClient();
  if (!authClient) {
    return { ok: false, error: 'Service de vérification Supabase Auth indisponible.' };
  }

  try {
    const emailTry = await authClient.auth.verifyOtp({
      email: cleanEmail,
      token: cleanCode,
      type: 'email',
    });
    if (!emailTry.error && emailTry.data?.user) {
      return { ok: true };
    }

    const signupTry = await authClient.auth.verifyOtp({
      email: cleanEmail,
      token: cleanCode,
      type: 'signup',
    });
    if (!signupTry.error && signupTry.data?.user) {
      return { ok: true };
    }

    return {
      ok: false,
      error:
        emailTry.error?.message ||
        signupTry.error?.message ||
        'Code de confirmation invalide ou expiré.',
    };
  } catch {
    return { ok: false, error: 'Impossible de vérifier le code de confirmation.' };
  }
}
