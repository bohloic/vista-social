import { getAdminSupabase } from '@/lib/supabase';
import {
  ExtractedTelemetry,
  evaluateTrialEligibility,
  recordDeviceTelemetryEvent,
  recordTrialConsumption,
} from '@/lib/device-telemetry';
import { syncWorkspaceSubscriptionLifecycle, TRIAL_DURATION_DAYS } from '@/lib/entitlements';

export const SUPPORTED_AUTH_PROVIDERS = ['google', 'facebook'] as const;
export type AuthOAuthProvider = (typeof SUPPORTED_AUTH_PROVIDERS)[number];

export function isSupportedAuthProvider(val: string): val is AuthOAuthProvider {
  return (SUPPORTED_AUTH_PROVIDERS as readonly string[]).includes(val);
}

const isUuid = (val?: string | null): val is string =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

const ADMIN_EMAILS = process.env.ADMIN_EMAILS
  ? process.env.ADMIN_EMAILS.split(',').map((e) => e.trim().toLowerCase()).filter(Boolean)
  : [];

const isAdminEmail = (email: string) => {
  const clean = email.toLowerCase().trim();
  return ADMIN_EMAILS.some((adm) => clean === adm);
};

export async function checkSupabaseProviderEnabled(
  provider: AuthOAuthProvider
): Promise<boolean | null> {
  const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const supabaseAnonKey = (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  if (!supabaseUrl || !supabaseAnonKey) return null;

  try {
    const res = await fetch(`${supabaseUrl}/auth/v1/settings`, {
      headers: { apikey: supabaseAnonKey },
      signal: AbortSignal.timeout(4000),
      cache: 'no-store',
    });
    if (!res.ok) return null;
    const settings = (await res.json()) as { external?: Record<string, boolean> };
    if (!settings?.external || typeof settings.external[provider] !== 'boolean') {
      return null;
    }
    return Boolean(settings.external[provider]);
  } catch {
    return null;
  }
}

export interface PersistedOAuthUser {
  id: string;
  email: string;
  fullName: string;
  role: string;
  isLifetimeFree: boolean;
  workspaceId: string;
  workspaceName: string;
  avatarUrl: string;
  authProvider: AuthOAuthProvider;
  persisted: boolean;
}

export async function resolveOrCreateOAuthUser(params: {
  email?: string | null;
  fullName?: string | null;
  avatarUrl?: string | null;
  provider: AuthOAuthProvider;
  authUserId?: string | null;
  telemetry?: ExtractedTelemetry;
}): Promise<PersistedOAuthUser> {
  const provider = params.provider;
  const rawEmail = (params.email || '').toLowerCase().trim();
  // Apple/Facebook privacy relay fallback using verified Supabase authUserId
  const cleanEmail =
    rawEmail ||
    (params.authUserId
      ? `${provider}-${params.authUserId}@oauth.pulsesocial.local`
      : `${provider}-${Date.now()}@oauth.pulsesocial.local`);
  const displayName =
    (params.fullName || '').trim() ||
    cleanEmail.split('@')[0] ||
    `Utilisateur ${provider}`;
  const avatar = (params.avatarUrl || '').trim();

  const isAdmin = isAdminEmail(cleanEmail);
  // Self-registered users start as 'client' (workspace owner via owner_user_id), promoted to 'admin' ONLY on paid SasPay subscription
  const defaultRole = isAdmin ? 'super_admin' : 'client';
  const isLifetimeFree = isAdmin;
  const initialPlan = isAdmin ? 'agency' : 'free';

  const fallbackUser: PersistedOAuthUser = {
    id: isUuid(params.authUserId) ? params.authUserId : `${provider}-${Date.now()}`,
    email: cleanEmail,
    fullName: displayName,
    role: defaultRole,
    isLifetimeFree,
    workspaceId: 'ws-default',
    workspaceName: `Espace ${displayName}`,
    avatarUrl: avatar,
    authProvider: provider,
    persisted: false,
  };

  const supabase = getAdminSupabase();
  if (!supabase) return fallbackUser;

  try {
    // 1. Check if user profile already exists by email (or authUserId)
    let profileByEmailRes = await supabase
      .from('user_profiles')
      .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url, workspaces:workspaces!user_profiles_workspace_id_fkey(name)')
      .eq('email', cleanEmail)
      .maybeSingle();
    if (profileByEmailRes.error) {
      profileByEmailRes = (await supabase
        .from('user_profiles')
        .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url')
        .eq('email', cleanEmail)
        .maybeSingle()) as typeof profileByEmailRes;
    }
    let existingProfile = profileByEmailRes.data as Record<string, any> | null;

    if (!existingProfile && isUuid(params.authUserId)) {
      let byIdRes = await supabase
        .from('user_profiles')
        .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url, workspaces:workspaces!user_profiles_workspace_id_fkey(name)')
        .eq('id', params.authUserId)
        .maybeSingle();
      if (byIdRes.error) {
        byIdRes = (await supabase
          .from('user_profiles')
          .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url')
          .eq('id', params.authUserId)
          .maybeSingle()) as typeof byIdRes;
      }
      existingProfile = byIdRes.data as Record<string, any> | null;
    }

    if (existingProfile) {
      let wsId = existingProfile.workspace_id as string | null;
      const wsObj = existingProfile.workspaces as
        | { name?: string }
        | Array<{ name?: string }>
        | null;
      let wsName =
        (Array.isArray(wsObj) ? wsObj[0]?.name : wsObj?.name) || `Espace ${displayName}`;

      let existingRoleOverride: string | null = null;
      if (!wsId) {
        const { data: remMem } = await supabase
          .from('workspace_members')
          .select('workspace_id, role, workspaces(name)')
          .eq('user_id', existingProfile.id)
          .order('created_at', { ascending: true })
          .limit(1);
        const nextMem = Array.isArray(remMem) && remMem.length > 0 ? remMem[0] : null;
        if (nextMem?.workspace_id) {
          wsId = nextMem.workspace_id;
          const mWsObj = Array.isArray(nextMem.workspaces)
            ? nextMem.workspaces[0]
            : nextMem.workspaces;
          if (mWsObj && typeof mWsObj.name === 'string') {
            wsName = mWsObj.name;
          }
          existingRoleOverride = isAdmin
            ? 'super_admin'
            : nextMem.role && nextMem.role !== 'super_admin'
              ? nextMem.role
              : 'client';
          await supabase
            .from('user_profiles')
            .update({ workspace_id: wsId, role: existingRoleOverride })
            .eq('id', existingProfile.id);
        } else {
          const trialCheck = params.telemetry
            ? await evaluateTrialEligibility({
                supabase,
                email: cleanEmail,
                deviceFingerprintHash: params.telemetry.deviceFingerprintHash,
                ipHash: params.telemetry.ipHash,
                isAdminEmail: isAdmin,
              })
            : { eligible: false, riskScore: 0, riskFlags: [] as string[], emailHash: '', reason: undefined };
          const nowMs = Date.now();
          const nowIso = new Date(nowMs).toISOString();
          const trialEndsIso = new Date(
            nowMs + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000
          ).toISOString();
          const wsBase = {
            name: `Espace ${existingProfile.full_name || displayName}`,
            slug: `ws-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
            plan: isAdmin ? 'agency' : 'free',
          };
          const wsFull = isAdmin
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
          let wsRes = await supabase
            .from('workspaces')
            .insert(wsFull)
            .select('id, name')
            .maybeSingle();
          if (wsRes.error) {
            wsRes = await supabase
              .from('workspaces')
              .insert(wsBase)
              .select('id, name')
              .maybeSingle();
          }
          const createdWs = wsRes.data;
          if (createdWs?.id) {
            wsId = createdWs.id;
            wsName = createdWs.name;
            existingRoleOverride = isAdmin ? 'super_admin' : 'client';
            const { error: profResetErr } = await supabase
              .from('user_profiles')
              .update({
                workspace_id: wsId,
                role: existingRoleOverride,
                onboarding_completed: isAdmin,
                updated_at: nowIso,
              })
              .eq('id', existingProfile.id);
            if (profResetErr) {
              await supabase
                .from('user_profiles')
                .update({ workspace_id: wsId, role: existingRoleOverride, updated_at: nowIso })
                .eq('id', existingProfile.id);
            }
            try {
              await supabase
                .from('workspaces')
                .update({ owner_user_id: existingProfile.id })
                .eq('id', wsId);
            } catch {
              // ignore
            }
            if (!isAdmin && params.telemetry && trialCheck.eligible) {
              await recordTrialConsumption({
                supabase,
                email: cleanEmail,
                deviceFingerprintHash: params.telemetry.deviceFingerprintHash,
                ipHash: params.telemetry.ipHash,
                userId: existingProfile.id,
                workspaceId: wsId,
                trialStartedAt: nowIso,
                trialEndsAt: trialEndsIso,
              });
            }
          }
        }
      }

      if (wsId) {
        await syncWorkspaceSubscriptionLifecycle({
          supabase,
          workspaceId: wsId,
          userId: existingProfile.id,
          role: existingRoleOverride || existingProfile.role || defaultRole,
          isLifetimeFree: existingProfile.is_lifetime_free ?? isLifetimeFree,
        });
      }

      const { data: freshProfile } = await supabase
        .from('user_profiles')
        .select('role, is_lifetime_free')
        .eq('id', existingProfile.id)
        .maybeSingle();

      const freshRole =
        existingRoleOverride || freshProfile?.role || existingProfile.role || defaultRole;
      const freshLifetimeFree = Boolean(
        freshProfile?.is_lifetime_free ?? existingProfile.is_lifetime_free ?? isLifetimeFree
      );

      if (wsId) {
        try {
          await supabase.from('workspace_members').upsert(
            {
              workspace_id: wsId,
              user_id: existingProfile.id,
              role: freshRole,
            },
            { onConflict: 'workspace_id,user_id' }
          );
        } catch {
          // non-blocking
        }
      }

      if (params.telemetry) {
        await recordDeviceTelemetryEvent({
          supabase,
          userId: existingProfile.id,
          userEmail: existingProfile.email,
          workspaceId: wsId,
          eventType: 'oauth_login',
          telemetry: params.telemetry,
          riskScore: 0,
          riskFlags: [],
        });
      }

      return {
        id: existingProfile.id,
        email: existingProfile.email,
        fullName: existingProfile.full_name || displayName,
        role: freshRole,
        isLifetimeFree: freshLifetimeFree,
        workspaceId: wsId || 'ws-default',
        workspaceName: wsName,
        avatarUrl: existingProfile.avatar_url || avatar,
        authProvider: provider,
        persisted: true,
      };
    }

    // 2. Evaluate 7-day trial eligibility & create dedicated workspace for new OAuth user
    const trialCheck = params.telemetry
      ? await evaluateTrialEligibility({
          supabase,
          email: cleanEmail,
          deviceFingerprintHash: params.telemetry.deviceFingerprintHash,
          ipHash: params.telemetry.ipHash,
          isAdminEmail: isAdmin,
        })
      : { eligible: true, riskScore: 0, riskFlags: [] as string[], emailHash: '', reason: undefined };

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const trialEndsIso = new Date(
      nowMs + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000
    ).toISOString();

    let wsId: string | null = null;
    let wsName = `Espace ${displayName}`;
    const wsBase = {
      name: wsName,
      slug: `ws-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
      plan: initialPlan,
    };
    const wsFull = isAdmin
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

    let wsRes = await supabase
      .from('workspaces')
      .insert(wsFull)
      .select('id, name')
      .maybeSingle();

    if (wsRes.error) {
      wsRes = await supabase
        .from('workspaces')
        .insert(wsBase)
        .select('id, name')
        .maybeSingle();
    }

    const createdWs = wsRes.data;
    if (createdWs?.id) {
      wsId = createdWs.id;
      wsName = createdWs.name;
    } else {
      console.error(
        '[oauth-user] Refusing cross-tenant workspace fallback: failed to create dedicated workspace for',
        cleanEmail,
        wsRes.error?.message
      );
      return fallbackUser;
    }

    const nameParts = displayName.trim().replace(/\s+/g, ' ').split(' ');
    const derivedFirstName = nameParts[0] || '';
    const derivedLastName = nameParts.length > 1 ? nameParts.slice(1).join(' ') : '';

    // 3. Insert user profile (prefer Supabase Auth UUID, retry without optional columns if schema differs)
    const baseInsert = {
      email: cleanEmail,
      full_name: displayName,
      role: defaultRole,
      is_lifetime_free: isLifetimeFree,
      workspace_id: wsId,
      avatar_url: avatar || null,
    };

    const enrichedInsert = {
      ...baseInsert,
      first_name: derivedFirstName,
      last_name: derivedLastName,
      onboarding_completed: isAdmin,
    };

    let createdUser = null;
    let lastInsertError: string | null = null;
    if (isUuid(params.authUserId)) {
      let withIdRes = await supabase
        .from('user_profiles')
        .insert({ id: params.authUserId, ...enrichedInsert })
        .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url')
        .maybeSingle();
      if (withIdRes.error) {
        withIdRes = await supabase
          .from('user_profiles')
          .insert({ id: params.authUserId, ...baseInsert })
          .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url')
          .maybeSingle();
      }
      createdUser = withIdRes.data;
      if (withIdRes.error) {
        lastInsertError = withIdRes.error.message;
      }
    }

    if (!createdUser) {
      let withoutIdRes = await supabase
        .from('user_profiles')
        .insert(enrichedInsert)
        .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url')
        .maybeSingle();
      if (withoutIdRes.error) {
        withoutIdRes = await supabase
          .from('user_profiles')
          .insert(baseInsert)
          .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url')
          .maybeSingle();
      }
      createdUser = withoutIdRes.data;
      if (withoutIdRes.error) {
        lastInsertError = withoutIdRes.error.message;
      }
    }

    if (!createdUser) {
      const { avatar_url: _omittedAvatar, ...minimalInsert } = baseInsert;
      const minimalRes = await supabase
        .from('user_profiles')
        .insert(minimalInsert)
        .select('id, email, full_name, role, is_lifetime_free, workspace_id')
        .maybeSingle();
      createdUser = minimalRes.data ? { ...minimalRes.data, avatar_url: avatar || null } : null;
      if (minimalRes.error) {
        lastInsertError = minimalRes.error.message;
      }
      if (!createdUser && lastInsertError) {
        console.error('[oauth-user] user_profiles insert failed:', lastInsertError);
      }
    }

    if (createdUser) {
      if (wsId) {
        try {
          await supabase
            .from('workspaces')
            .update({ owner_user_id: createdUser.id })
            .eq('id', wsId);
        } catch {
          // ignore
        }

        try {
          await supabase.from('workspace_members').upsert(
            {
              workspace_id: wsId,
              user_id: createdUser.id,
              role: createdUser.role || defaultRole,
            },
            { onConflict: 'workspace_id,user_id' }
          );
        } catch {
          // non-blocking
        }

        if (!isAdmin && params.telemetry) {
          if (trialCheck.eligible) {
            await recordTrialConsumption({
              supabase,
              email: cleanEmail,
              deviceFingerprintHash: params.telemetry.deviceFingerprintHash,
              ipHash: params.telemetry.ipHash,
              userId: createdUser.id,
              workspaceId: wsId,
              trialStartedAt: nowIso,
              trialEndsAt: trialEndsIso,
            });
            try {
              await supabase.from('subscription_events').insert({
                workspace_id: wsId,
                user_id: createdUser.id,
                event_type: 'trial_started',
                from_plan: 'free',
                to_plan: 'trial_pro',
                metadata: { trialEndsAt: trialEndsIso, days: TRIAL_DURATION_DAYS, provider },
              });
            } catch {
              // non-blocking
            }
          } else {
            try {
              await supabase.from('subscription_events').insert({
                workspace_id: wsId,
                user_id: createdUser.id,
                event_type: 'trial_blocked_reuse',
                from_plan: 'free',
                to_plan: 'free',
                metadata: { reason: trialCheck.reason, riskFlags: trialCheck.riskFlags, provider },
              });
            } catch {
              // non-blocking
            }
          }
        }
      }

      if (params.telemetry) {
        await recordDeviceTelemetryEvent({
          supabase,
          userId: createdUser.id,
          userEmail: createdUser.email,
          workspaceId: wsId,
          eventType: 'register',
          telemetry: params.telemetry,
          riskScore: trialCheck.riskScore,
          riskFlags: trialCheck.riskFlags,
        });
        if (!isAdmin) {
          await recordDeviceTelemetryEvent({
            supabase,
            userId: createdUser.id,
            userEmail: createdUser.email,
            workspaceId: wsId,
            eventType: trialCheck.eligible ? 'trial_started' : 'trial_blocked',
            telemetry: params.telemetry,
            riskScore: trialCheck.riskScore,
            riskFlags: trialCheck.riskFlags,
          });
        }
      }

      return {
        id: createdUser.id,
        email: createdUser.email,
        fullName: createdUser.full_name || displayName,
        role: createdUser.role || defaultRole,
        isLifetimeFree: createdUser.is_lifetime_free ?? isLifetimeFree,
        workspaceId: createdUser.workspace_id || wsId || 'ws-default',
        workspaceName: wsName,
        avatarUrl: createdUser.avatar_url || avatar,
        authProvider: provider,
        persisted: true,
      };
    }
  } catch (err) {
    console.warn('OAuth user persistence error:', err);
  }

  return fallbackUser;
}
