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
import { buildUserSessionPayload, getUserSessionCookieOptions } from '@/lib/session-policy';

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
        let existingRes = await supabase
          .from('user_profiles')
          .select('id, email, full_name, role, is_lifetime_free, workspace_id, workspaces:workspaces!user_profiles_workspace_id_fkey(name)')
          .eq('email', cleanEmail)
          .maybeSingle();
        if (existingRes.error) {
          existingRes = (await supabase
            .from('user_profiles')
            .select('id, email, full_name, role, is_lifetime_free, workspace_id')
            .eq('email', cleanEmail)
            .maybeSingle()) as typeof existingRes;
        }
        const existing = existingRes.data as Record<string, any> | null;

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
          const challengeFirstName = String(challenge.firstName || '').trim();
          const challengeLastName = String(challenge.lastName || '').trim();
          const challengeWorkspaceName = String(challenge.workspaceName || '').trim();
          const challengeBusinessType = String(challenge.businessType || '').trim();
          const challengeAcquisitionSource = String(challenge.acquisitionSource || '').trim();
          const challengePrimaryGoal = String(challenge.primaryGoal || '').trim();
          const desiredWorkspaceName = challengeWorkspaceName || `Espace ${userDisplayName}`;
          const hasOnboardingFields = Boolean(
            challengeFirstName &&
              challengeLastName &&
              challengeWorkspaceName &&
              challengeBusinessType &&
              challengeAcquisitionSource
          );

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
            name: desiredWorkspaceName,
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
          const workspaceName = workspace?.name || desiredWorkspaceName;

          const profileBasePayload: Record<string, unknown> = {
            email: cleanEmail,
            full_name: userDisplayName,
            role: assignedRole,
            is_lifetime_free: isLifetimeFree,
            password_hash: String(challenge.passwordHash || ''),
            salt: String(challenge.salt || ''),
          };
          if (workspaceId) {
            profileBasePayload.workspace_id = workspaceId;
          }

          const profileFullPayload: Record<string, unknown> = {
            ...profileBasePayload,
            first_name: challengeFirstName,
            last_name: challengeLastName,
            business_type: challengeBusinessType,
            acquisition_source: challengeAcquisitionSource,
            primary_goal: challengePrimaryGoal,
            onboarding_completed: isAdmin ? true : hasOnboardingFields,
            onboarding_completed_at: isAdmin || hasOnboardingFields ? nowIso : null,
          };

          let insertRes = await supabase
            .from('user_profiles')
            .insert(profileFullPayload)
            .select('id, email, full_name, role, is_lifetime_free, workspace_id')
            .single();

          if (insertRes.error) {
            insertRes = await supabase
              .from('user_profiles')
              .insert(profileBasePayload)
              .select('id, email, full_name, role, is_lifetime_free, workspace_id')
              .single();
          }

          const { data: createdUser, error: insertError } = insertRes;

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
        let loginUserRes = await supabase
          .from('user_profiles')
          .select('id, email, full_name, role, is_lifetime_free, workspace_id, workspaces:workspaces!user_profiles_workspace_id_fkey(name)')
          .eq('email', cleanEmail)
          .maybeSingle();
        if (loginUserRes.error) {
          loginUserRes = (await supabase
            .from('user_profiles')
            .select('id, email, full_name, role, is_lifetime_free, workspace_id')
            .eq('email', cleanEmail)
            .maybeSingle()) as typeof loginUserRes;
        }
        const existingLoginUser = loginUserRes.data as Record<string, any> | null;

        if (!existingLoginUser) {
          return NextResponse.json(
            { success: false, error: 'Compte introuvable.' },
            { status: 404 }
          );
        }

        const clientSignals = (challenge.deviceSignals || undefined) as
          | ClientDeviceSignalsInput
          | undefined;
        const telemetry = extractServerRequestTelemetry(req, clientSignals);

        let loginWsId: string | null = existingLoginUser.workspace_id || null;
        const wsObjRaw = Array.isArray(existingLoginUser.workspaces)
          ? existingLoginUser.workspaces[0]
          : existingLoginUser.workspaces;
        let loginWsName =
          wsObjRaw && typeof wsObjRaw.name === 'string'
            ? wsObjRaw.name
            : `Espace ${existingLoginUser.full_name || cleanEmail.split('@')[0]}`;
        let loginRoleOverride: string | null = null;
        const isLoginAdmin = isAdminEmail(cleanEmail) || existingLoginUser.role === 'super_admin';

        // If user was detached from all teams/workspaces, adopt remaining membership or provision fresh isolated workspace
        if (!loginWsId) {
          const { data: remMem } = await supabase
            .from('workspace_members')
            .select('workspace_id, role, workspaces(name)')
            .eq('user_id', existingLoginUser.id)
            .order('created_at', { ascending: true })
            .limit(1);
          const nextMem = Array.isArray(remMem) && remMem.length > 0 ? remMem[0] : null;
          if (nextMem?.workspace_id) {
            loginWsId = nextMem.workspace_id;
            const mWsObj = Array.isArray(nextMem.workspaces)
              ? nextMem.workspaces[0]
              : nextMem.workspaces;
            if (mWsObj && typeof mWsObj.name === 'string') {
              loginWsName = mWsObj.name;
            }
            loginRoleOverride = isLoginAdmin
              ? 'super_admin'
              : nextMem.role && nextMem.role !== 'super_admin'
                ? nextMem.role
                : 'client';
            await supabase
              .from('user_profiles')
              .update({ workspace_id: loginWsId, role: loginRoleOverride })
              .eq('id', existingLoginUser.id);
          } else {
            const trialCheck = await evaluateTrialEligibility({
              supabase,
              email: cleanEmail,
              deviceFingerprintHash: telemetry.deviceFingerprintHash,
              ipHash: telemetry.ipHash,
              isAdminEmail: isLoginAdmin,
            });
            const nowMs = Date.now();
            const nowIso = new Date(nowMs).toISOString();
            const trialEndsIso = new Date(
              nowMs + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000
            ).toISOString();
            const desiredName = `Espace ${existingLoginUser.full_name || cleanEmail.split('@')[0]}`;
            const wsBase = {
              name: desiredName,
              slug: `ws-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
              plan: isLoginAdmin ? 'agency' : 'free',
            };
            const wsFull = isLoginAdmin
              ? wsBase
              : trialCheck.eligible
                ? {
                    ...wsBase,
                    trial_plan: 'pro',
                    trial_status: 'active',
                    trial_started_at: nowIso,
                    trial_ends_at: trialEndsIso,
                  }
                : {
                    ...wsBase,
                    trial_plan: 'pro',
                    trial_status: 'ineligible',
                  };
            let newWsRes = await supabase
              .from('workspaces')
              .insert(wsFull)
              .select('id, name')
              .maybeSingle();
            if (newWsRes.error) {
              newWsRes = await supabase
                .from('workspaces')
                .insert(wsBase)
                .select('id, name')
                .maybeSingle();
            }
            if (newWsRes.data?.id) {
              loginWsId = newWsRes.data.id;
              loginWsName = newWsRes.data.name || desiredName;
              loginRoleOverride = isLoginAdmin ? 'super_admin' : 'client';
              const { error: profUpdErr } = await supabase
                .from('user_profiles')
                .update({
                  workspace_id: loginWsId,
                  role: loginRoleOverride,
                  onboarding_completed: isLoginAdmin,
                })
                .eq('id', existingLoginUser.id);
              if (profUpdErr) {
                await supabase
                  .from('user_profiles')
                  .update({ workspace_id: loginWsId, role: loginRoleOverride })
                  .eq('id', existingLoginUser.id);
              }
              try {
                await supabase
                  .from('workspaces')
                  .update({ owner_user_id: existingLoginUser.id })
                  .eq('id', loginWsId);
              } catch {
                // ignore
              }
              try {
                await supabase.from('workspace_members').upsert(
                  {
                    workspace_id: loginWsId,
                    user_id: existingLoginUser.id,
                    role: loginRoleOverride,
                  },
                  { onConflict: 'workspace_id,user_id' }
                );
              } catch {
                // non-blocking
              }
              if (!isLoginAdmin && trialCheck.eligible) {
                await recordTrialConsumption({
                  supabase,
                  email: cleanEmail,
                  deviceFingerprintHash: telemetry.deviceFingerprintHash,
                  ipHash: telemetry.ipHash,
                  userId: existingLoginUser.id,
                  workspaceId: loginWsId,
                  trialStartedAt: nowIso,
                  trialEndsAt: trialEndsIso,
                });
              }
            }
          }
        }

        await syncWorkspaceSubscriptionLifecycle({
          supabase,
          workspaceId: loginWsId,
          userId: existingLoginUser.id,
          role: loginRoleOverride || existingLoginUser.role || 'client',
          isLifetimeFree: Boolean(existingLoginUser.is_lifetime_free),
        });

        const { data: freshProfile } = await supabase
          .from('user_profiles')
          .select('role, is_lifetime_free')
          .eq('id', existingLoginUser.id)
          .maybeSingle();

        await recordDeviceTelemetryEvent({
          supabase,
          userId: existingLoginUser.id,
          userEmail: existingLoginUser.email,
          workspaceId: loginWsId,
          eventType: 'login',
          telemetry,
          riskScore: 0,
          riskFlags: [],
        });

        userRecord = {
          id: existingLoginUser.id,
          email: existingLoginUser.email,
          fullName: existingLoginUser.full_name || cleanEmail.split('@')[0],
          role: loginRoleOverride || freshProfile?.role || existingLoginUser.role || 'client',
          isLifetimeFree: Boolean(freshProfile?.is_lifetime_free ?? existingLoginUser.is_lifetime_free),
          workspaceId: loginWsId,
          workspaceName: loginWsName,
        };
      }

      const { payload: sessionPayload, cookieMaxAgeSec } = buildUserSessionPayload({
        id: userRecord.id,
        userId: userRecord.id,
        email: userRecord.email,
        role: userRecord.role,
        workspaceId: userRecord.workspaceId,
        isLifetimeFree: userRecord.isLifetimeFree,
        authProvider: 'email_otp',
      });
      const sessionToken = createSignedSession(sessionPayload);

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
        ...getUserSessionCookieOptions(cookieMaxAgeSec),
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
