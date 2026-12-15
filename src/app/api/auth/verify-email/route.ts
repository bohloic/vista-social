import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { createSignedSession, verifySignedSession } from '@/lib/auth-crypto';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { EmailOtpDelivery, sendEmailOtpCode, verifyEmailOtpCode } from '@/lib/email-otp';
import {
  ClientDeviceSignalsInput,
  evaluateTrialEligibility,
  extractServerRequestTelemetry,
  recordDeviceTelemetryEvent,
  recordTrialConsumption,
} from '@/lib/device-telemetry';
import { syncWorkspaceSubscriptionLifecycle, TRIAL_DURATION_DAYS } from '@/lib/entitlements';

export const dynamic = 'force-dynamic';

const ADMIN_EMAILS = process.env.ADMIN_EMAILS
  ? process.env.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
  : [];

const isAdminEmail = (email: string) => {
  const clean = email.toLowerCase().trim();
  return ADMIN_EMAILS.some((adm) => clean === adm);
};

const verifyEmailSchema = z
  .object({
    action: z.enum(['send', 'verify']),
    email: z.string().email('Email invalide').max(255),
    code: z.string().min(6).max(6).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = checkRateLimit(`verify_email:${ip}`, { maxTokens: 5, refillRate: 1 });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'Trop de tentatives. Veuillez patienter avant de réessayer.',
          retryAfter: rl.retryAfter,
        },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = verifyEmailSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides' },
        { status: 422 }
      );
    }

    const { action, email, code } = parsed.data;
    const cleanEmail = email.toLowerCase().trim();

    const challengeCookie = req.cookies.get('pulsesocial_email_otp')?.value;
    const challenge = challengeCookie ? verifySignedSession(challengeCookie) : null;

    if (
      !challenge ||
      challenge.purpose !== 'email_otp_pending' ||
      String(challenge.email || '').toLowerCase().trim() !== cleanEmail
    ) {
      return NextResponse.json(
        {
          success: false,
          error:
            'Session de vérification expirée ou absente. Veuillez vous reconnecter ou recommencer votre inscription.',
        },
        { status: 401 }
      );
    }

    const flow: 'login' | 'register' = challenge.flow === 'register' ? 'register' : 'login';

    if (action === 'send') {
      const otpRes = await sendEmailOtpCode(cleanEmail, flow);
      if (!otpRes.ok || !otpRes.delivery) {
        return NextResponse.json(
          {
            success: false,
            error: otpRes.error || "Impossible de renvoyer le code de confirmation par e-mail.",
          },
          { status: otpRes.status || 502 }
        );
      }

      const refreshedChallenge = createSignedSession({
        ...challenge,
        delivery: otpRes.delivery,
        codeHash: otpRes.codeHash,
        exp: Date.now() + 10 * 60 * 1000,
      });

      const res = NextResponse.json({
        success: true,
        message: `Un nouveau code de confirmation à 6 chiffres a été envoyé à ${cleanEmail}.`,
      });

      res.cookies.set('pulsesocial_email_otp', refreshedChallenge, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 10 * 60,
      });

      return res;
    }

    if (action === 'verify') {
      if (!code || !/^\d{6}$/.test(code.trim())) {
        return NextResponse.json({ success: false, error: 'Code à 6 chiffres requis.' }, { status: 422 });
      }

      const delivery: EmailOtpDelivery = challenge.delivery === 'resend' ? 'resend' : 'supabase';
      const verified = await verifyEmailOtpCode({
        email: cleanEmail,
        code: code.trim(),
        delivery,
        expectedCodeHash: typeof challenge.codeHash === 'string' ? challenge.codeHash : undefined,
      });

      if (!verified.ok) {
        return NextResponse.json(
          { success: false, error: verified.error || 'Code de vérification invalide ou expiré.' },
          { status: 401 }
        );
      }

      const supabase = getAdminSupabase();
      if (!supabase) {
        return NextResponse.json(
          { success: false, error: 'Base de données non disponible' },
          { status: 503 }
        );
      }

      let userRecord: {
        id: string;
        email: string;
        fullName: string;
        role: string;
        isLifetimeFree: boolean;
        workspaceId: string | null;
        workspaceName: string;
      } | null = null;

      if (flow === 'register') {
        // Check if already created concurrently or cleanly insert verified account + workspace
        const { data: existing } = await supabase
          .from('user_profiles')
          .select('id, email, full_name, role, is_lifetime_free, workspace_id, workspaces(name)')
          .eq('email', cleanEmail)
          .maybeSingle();

        if (existing) {
          const entitlements = await syncWorkspaceSubscriptionLifecycle({
            supabase,
            workspaceId: existing.workspace_id,
            userId: existing.id,
            role: existing.role || 'client',
            isLifetimeFree: Boolean(existing.is_lifetime_free),
          });
          const { data: freshProfile } = await supabase
            .from('user_profiles')
            .select('role, is_lifetime_free')
            .eq('id', existing.id)
            .maybeSingle();

          const wsObj = Array.isArray(existing.workspaces) ? existing.workspaces[0] : existing.workspaces;
          userRecord = {
            id: existing.id,
            email: existing.email,
            fullName: existing.full_name || String(challenge.fullName || cleanEmail.split('@')[0]),
            role: freshProfile?.role || existing.role || 'client',
            isLifetimeFree: Boolean(freshProfile?.is_lifetime_free ?? existing.is_lifetime_free),
            workspaceId: existing.workspace_id || null,
            workspaceName:
              wsObj && typeof wsObj.name === 'string' ? wsObj.name : 'PulseSocial Workspace',
          };
          void entitlements;
        } else {
          const isAdmin = isAdminEmail(cleanEmail);
          const assignedRole = isAdmin ? 'super_admin' : 'client';
          const isLifetimeFree = isAdmin;
          const userDisplayName = String(challenge.fullName || cleanEmail.split('@')[0]);
          const clientSignals = (challenge.deviceSignals || undefined) as
            | ClientDeviceSignalsInput
            | undefined;
          const telemetry = extractServerRequestTelemetry(req, clientSignals);

          const trialCheck = await evaluateTrialEligibility({
            supabase,
            email: cleanEmail,
            deviceFingerprintHash: telemetry.deviceFingerprintHash,
            ipHash: telemetry.ipHash,
            isAdminEmail: isAdmin,
          });

          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          const trialEndsIso = new Date(
            nowMs + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000
          ).toISOString();

          const wsBasePayload = {
            name: `Espace ${userDisplayName}`,
            slug: `ws-${nowMs}-${Math.random().toString(36).substring(2, 6)}`,
            plan: isAdmin ? 'agency' : 'free',
          };

          const wsFullPayload = isAdmin
            ? wsBasePayload
            : trialCheck.eligible
              ? {
                  ...wsBasePayload,
                  trial_plan: 'pro',
                  trial_status: 'active',
                  trial_started_at: nowIso,
                  trial_ends_at: trialEndsIso,
                }
              : {
                  ...wsBasePayload,
                  trial_plan: 'pro',
                  trial_status: 'ineligible',
                };

          let wsRes = await supabase
            .from('workspaces')
            .insert(wsFullPayload)
            .select('id, name')
            .maybeSingle();

          if (wsRes.error) {
            wsRes = await supabase
              .from('workspaces')
              .insert(wsBasePayload)
              .select('id, name')
              .maybeSingle();
          }

          const workspace = wsRes.data;
          const workspaceId = workspace?.id || null;
          const workspaceName = workspace?.name || `Espace ${userDisplayName}`;

          const profilePayload: Record<string, unknown> = {
            email: cleanEmail,
            full_name: userDisplayName,
            role: assignedRole,
            is_lifetime_free: isLifetimeFree,
            password_hash: String(challenge.passwordHash || ''),
            salt: String(challenge.salt || ''),
          };
          if (workspaceId) {
            profilePayload.workspace_id = workspaceId;
          }

          const { data: createdUser, error: insertError } = await supabase
            .from('user_profiles')
            .insert(profilePayload)
            .select('id, email, full_name, role, is_lifetime_free, workspace_id')
            .single();

          if (insertError || !createdUser) {
            return NextResponse.json(
              {
                success: false,
                error: insertError?.message || 'Impossible de finaliser la création du compte.',
              },
              { status: 500 }
            );
          }

          if (workspaceId) {
            try {
              await supabase
                .from('workspaces')
                .update({ owner_user_id: createdUser.id })
                .eq('id', workspaceId);
            } catch {
              // ignore if migration not yet applied
            }

            try {
              await supabase.from('workspace_members').insert({
                workspace_id: workspaceId,
                user_id: createdUser.id,
                role: assignedRole,
              });
            } catch {
              // ignore member link if table not present
            }

            if (!isAdmin) {
              if (trialCheck.eligible) {
                await recordTrialConsumption({
                  supabase,
                  email: cleanEmail,
                  deviceFingerprintHash: telemetry.deviceFingerprintHash,
                  ipHash: telemetry.ipHash,
                  userId: createdUser.id,
                  workspaceId,
                  trialStartedAt: nowIso,
                  trialEndsAt: trialEndsIso,
                });
                try {
                  await supabase.from('subscription_events').insert({
                    workspace_id: workspaceId,
                    user_id: createdUser.id,
                    event_type: 'trial_started',
                    from_plan: 'free',
                    to_plan: 'trial_pro',
                    metadata: { trialEndsAt: trialEndsIso, days: TRIAL_DURATION_DAYS },
                  });
                } catch {
                  // non-blocking
                }
              } else {
                try {
                  await supabase.from('subscription_events').insert({
                    workspace_id: workspaceId,
                    user_id: createdUser.id,
                    event_type: 'trial_blocked_reuse',
                    from_plan: 'free',
                    to_plan: 'free',
                    metadata: { reason: trialCheck.reason, riskFlags: trialCheck.riskFlags },
                  });
                } catch {
                  // non-blocking
                }
              }
            }
          }

          await recordDeviceTelemetryEvent({
            supabase,
            userId: createdUser.id,
            userEmail: createdUser.email,
            workspaceId,
            eventType: 'register',
            telemetry,
            riskScore: trialCheck.riskScore,
            riskFlags: trialCheck.riskFlags,
          });

          if (!isAdmin) {
            await recordDeviceTelemetryEvent({
              supabase,
              userId: createdUser.id,
              userEmail: createdUser.email,
              workspaceId,
              eventType: trialCheck.eligible ? 'trial_started' : 'trial_blocked',
              telemetry,
              riskScore: trialCheck.riskScore,
              riskFlags: trialCheck.riskFlags,
            });
          }

          userRecord = {
            id: createdUser.id,
            email: createdUser.email,
            fullName: createdUser.full_name,
            role: createdUser.role || assignedRole,
            isLifetimeFree,
            workspaceId: createdUser.workspace_id,
            workspaceName,
          };
        }
      } else {
        const { data: existingLoginUser } = await supabase
          .from('user_profiles')
          .select('id, email, full_name, role, is_lifetime_free, workspace_id, workspaces(name)')
          .eq('email', cleanEmail)
          .maybeSingle();

        if (!existingLoginUser) {
          return NextResponse.json(
            { success: false, error: 'Compte introuvable.' },
            { status: 404 }
          );
        }

        await syncWorkspaceSubscriptionLifecycle({
          supabase,
          workspaceId: existingLoginUser.workspace_id,
          userId: existingLoginUser.id,
          role: existingLoginUser.role || 'client',
          isLifetimeFree: Boolean(existingLoginUser.is_lifetime_free),
        });

        const { data: freshProfile } = await supabase
          .from('user_profiles')
          .select('role, is_lifetime_free')
          .eq('id', existingLoginUser.id)
          .maybeSingle();

        const clientSignals = (challenge.deviceSignals || undefined) as
          | ClientDeviceSignalsInput
          | undefined;
        const telemetry = extractServerRequestTelemetry(req, clientSignals);
        await recordDeviceTelemetryEvent({
          supabase,
          userId: existingLoginUser.id,
          userEmail: existingLoginUser.email,
          workspaceId: existingLoginUser.workspace_id || null,
          eventType: 'login',
          telemetry,
          riskScore: 0,
          riskFlags: [],
        });

        const wsObj = Array.isArray(existingLoginUser.workspaces)
          ? existingLoginUser.workspaces[0]
          : existingLoginUser.workspaces;
        userRecord = {
          id: existingLoginUser.id,
          email: existingLoginUser.email,
          fullName: existingLoginUser.full_name || cleanEmail.split('@')[0],
          role: freshProfile?.role || existingLoginUser.role || 'client',
          isLifetimeFree: Boolean(freshProfile?.is_lifetime_free ?? existingLoginUser.is_lifetime_free),
          workspaceId: existingLoginUser.workspace_id || null,
          workspaceName:
            wsObj && typeof wsObj.name === 'string' ? wsObj.name : 'PulseSocial Workspace',
        };
      }

      const sessionToken = createSignedSession({
        id: userRecord.id,
        email: userRecord.email,
        role: userRecord.role,
        workspaceId: userRecord.workspaceId,
        isLifetimeFree: userRecord.isLifetimeFree,
        authProvider: 'email_otp',
        exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
      });

      const res = NextResponse.json({
        success: true,
        verified: true,
        message: 'Code confirmé ! Connexion en cours...',
        user: {
          ...userRecord,
          ...(flow === 'register' ? { workspacePlan: 'free' } : {}),
        },
      });

      res.cookies.delete('pulsesocial_email_otp');
      res.cookies.set({
        name: 'pulsesocial_session',
        value: sessionToken,
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        path: '/',
        maxAge: 30 * 24 * 60 * 60,
      });

      return res;
    }

    return NextResponse.json({ success: false, error: 'Action invalide' }, { status: 400 });
  } catch {
    return NextResponse.json(
      { success: false, error: 'Erreur lors de la vérification du code e-mail' },
      { status: 500 }
    );
  }
}
