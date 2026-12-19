import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { hashPassword, createSignedSession } from '@/lib/auth-crypto';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { sendEmailOtpCode } from '@/lib/email-otp';
import { clientDeviceSignalsSchema, isDisposableEmailDomain } from '@/lib/device-telemetry';
import {
  ACQUISITION_SOURCE_VALUES,
  BUSINESS_TYPE_VALUES,
  PRIMARY_GOAL_VALUES,
  splitFullName,
} from '@/lib/onboarding';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const registerSchema = z
  .object({
    email: z.string().email('Format email invalide').max(255),
    password: z.string().min(6, 'Le mot de passe doit comporter au moins 6 caractères').max(128),
    fullName: z.string().min(2, 'Le nom doit comporter au moins 2 caractères').max(120).optional(),
    firstName: z.string().trim().min(2, 'Le prénom doit comporter au moins 2 caractères').max(60).optional(),
    lastName: z.string().trim().min(2, 'Le nom doit comporter au moins 2 caractères').max(60).optional(),
    workspaceName: z
      .string()
      .trim()
      .min(2, "Le nom de l'espace doit comporter au moins 2 caractères")
      .max(80, "Le nom de l'espace est trop long")
      .optional(),
    businessType: z.enum(BUSINESS_TYPE_VALUES).optional(),
    acquisitionSource: z.enum(ACQUISITION_SOURCE_VALUES).optional(),
    primaryGoal: z.enum(PRIMARY_GOAL_VALUES).optional(),
    deviceSignals: clientDeviceSignalsSchema.optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`auth_register:${ip}`, { maxTokens: 5, refillRate: 1 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Trop de tentatives d’inscription. Veuillez patienter.', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = registerSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides' },
        { status: 400 }
      );
    }

    const {
      email,
      password,
      fullName,
      firstName,
      lastName,
      workspaceName,
      businessType,
      acquisitionSource,
      primaryGoal,
      deviceSignals,
    } = parsed.data;
    const cleanEmail = email.toLowerCase().trim();

    if (isDisposableEmailDomain(cleanEmail)) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Les adresses e-mail jetables ou temporaires ne sont pas autorisées. Utilisez votre adresse professionnelle ou personnelle.',
        },
        { status: 400 }
      );
    }

    const supabase = getAdminSupabase();

    if (!supabase) {
      return NextResponse.json(
        { success: false, error: 'Base de données non disponible' },
        { status: 503 }
      );
    }

    // 1. Check if user already exists
    const { data: existingUser } = await supabase
      .from('user_profiles')
      .select('id, email')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (existingUser) {
      return NextResponse.json(
        { success: false, error: 'Un compte existe déjà avec cette adresse e-mail. Veuillez vous connecter.' },
        { status: 409 }
      );
    }

    // 2. Hash password with scrypt + salt, but DO NOT persist or grant session until OTP verified
    const { hash, salt } = hashPassword(password);
    const derivedParts = splitFullName(fullName);
    const resolvedFirstName = (firstName?.trim() || derivedParts.firstName || '').slice(0, 60);
    const resolvedLastName = (lastName?.trim() || derivedParts.lastName || '').slice(0, 60);
    const combinedName = [resolvedFirstName, resolvedLastName].filter(Boolean).join(' ').trim();
    const userDisplayName = combinedName || fullName?.trim() || cleanEmail.split('@')[0];
    const resolvedWorkspaceName = workspaceName?.trim().slice(0, 80) || '';

    // 3. Send mandatory 6-digit confirmation code by email
    const otpRes = await sendEmailOtpCode(cleanEmail, 'register');
    if (!otpRes.ok || !otpRes.delivery) {
      const failRes = NextResponse.json(
        {
          success: false,
          error:
            otpRes.error ||
            "Impossible d'envoyer le code de confirmation par e-mail. Inscription en attente.",
        },
        { status: otpRes.status || 502 }
      );
      failRes.cookies.delete('pulsesocial_session');
      return failRes;
    }

    const challengeToken = createSignedSession({
      purpose: 'email_otp_pending',
      flow: 'register',
      email: cleanEmail,
      fullName: userDisplayName,
      firstName: resolvedFirstName,
      lastName: resolvedLastName,
      workspaceName: resolvedWorkspaceName,
      businessType: businessType || '',
      acquisitionSource: acquisitionSource || '',
      primaryGoal: primaryGoal || '',
      passwordHash: hash,
      salt,
      ...(deviceSignals ? { deviceSignals } : {}),
      delivery: otpRes.delivery,
      codeHash: otpRes.codeHash,
      exp: Date.now() + 10 * 60 * 1000,
    });

    const response = NextResponse.json({
      success: true,
      requiresEmailVerification: true,
      flow: 'register',
      email: cleanEmail,
      delivery: otpRes.delivery,
      message: `Un code de confirmation à 6 chiffres vient d’être envoyé à ${cleanEmail}.`,
    });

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
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erreur inscription';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
