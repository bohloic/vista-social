import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { createSignedSession, verifySignedSession } from '@/lib/auth-crypto';
import {
  buildAccountStatusNotice,
  computeEffectiveEntitlements,
  syncWorkspaceSubscriptionLifecycle,
} from '@/lib/entitlements';
import { splitFullName } from '@/lib/onboarding';
import {
  buildUserSessionPayload,
  getSessionAbsoluteMaxAgeSec,
  getSessionIdleTimeoutSec,
  isSessionRevokedByTimestamp,
  validateUserSessionLifecycle,
} from '@/lib/session-policy';
import { purgeAuthCookies, setUserSessionCookie } from '@/lib/security/session-cookies';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

function isMissingRevokedColumnError(error: any): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    /session_revoked_at/i.test(String(error.message || ''))
  );
}

export async function GET(req: NextRequest) {
  try {
    const supabase = getAdminSupabase();
    let userId: string | null = null;
    let userEmail = '';
    let userRole = 'client';
    let userFullName = '';
    let userWorkspaceId: string | undefined;
    let isLifetimeFree = false;

    // 1. Try cryptographic session cookie
    const sessionCookie = req.cookies.get('pulsesocial_session')?.value;
    let decodedSession: Record<string, any> | null = null;
    if (sessionCookie) {
      const decoded = verifySignedSession(sessionCookie);
      if (!decoded || !(decoded.id || decoded.userId)) {
        const res = NextResponse.json(
          { authenticated: false, reason: 'session_expired', user: null },
          { status: 401 }
        );
        return purgeAuthCookies(res, req);
      }

      const lifecycle = validateUserSessionLifecycle(decoded);
      if (!lifecycle.valid) {
        const res = NextResponse.json(
          { authenticated: false, reason: lifecycle.reason || 'session_expired', user: null },
          { status: 401 }
        );
        return purgeAuthCookies(res, req);
      }

      decodedSession = decoded;
      userId = String(decoded.id || decoded.userId);
      userEmail = String(decoded.email || '');
      userRole = String(decoded.role || 'client');
      userFullName = String(decoded.fullName || '');
      userWorkspaceId = decoded.workspaceId || decoded.workspace_id;
      isLifetimeFree = Boolean(decoded.isLifetimeFree ?? decoded.is_lifetime_free);
    }

    // 2. Try Authorization: Bearer
    if (!userId) {
      const authHeader = req.headers.get('authorization');
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        const decoded = verifySignedSession(token);
        if (decoded && (decoded.id || decoded.userId)) {
          const lifecycle = validateUserSessionLifecycle(decoded);
          if (!lifecycle.valid) {
            return NextResponse.json(
              { authenticated: false, reason: lifecycle.reason || 'session_expired', user: null },
              { status: 401 }
            );
          }
          decodedSession = decoded;
          userId = String(decoded.id || decoded.userId);
          userEmail = String(decoded.email || '');
          userRole = String(decoded.role || 'client');
          userFullName = String(decoded.fullName || '');
          userWorkspaceId = decoded.workspaceId || decoded.workspace_id;
          isLifetimeFree = Boolean(decoded.isLifetimeFree ?? decoded.is_lifetime_free);
        } else if (supabase) {
          const { data: authData } = await supabase.auth.getUser(token);
          if (authData?.user) {
            userId = authData.user.id;
            userEmail = authData.user.email || '';
          }
        }
      }
    }

    // 3. Try Supabase session cookies (sb-*-auth-token)
    if (!userId && supabase) {
      for (const cookie of req.cookies.getAll()) {
        if (cookie.name.startsWith('sb-') && cookie.name.endsWith('-auth-token')) {
          try {
            let val = cookie.value;
            if (val.startsWith('base64-')) {
              val = Buffer.from(val.slice(7), 'base64').toString('utf-8');
            }
            const parsed = JSON.parse(val);
            const accessToken = typeof parsed === 'string'
              ? parsed
              : Array.isArray(parsed)
              ? parsed[0]
              : parsed?.access_token;
            if (accessToken) {
              const { data: authData } = await supabase.auth.getUser(accessToken);
              if (authData?.user) {
                userId = authData.user.id;
                userEmail = authData.user.email || '';
                break;
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }

    if (!userId) {
      const res = NextResponse.json({ authenticated: false, user: null });
      if (sessionCookie) {
        purgeAuthCookies(res, req);
      }
      return res;
    }

    // 4. Fetch freshest user profile from database (strict authority, zero cookie fallback)
    // Explicitly disambiguate user_profiles_workspace_id_fkey to avoid PostgREST PGRST201
    if (supabase) {
      let profileRes = await supabase
        .from('user_profiles')
        .select(
          'id, email, full_name, first_name, last_name, acquisition_source, business_type, primary_goal, onboarding_completed, role, is_lifetime_free, workspace_id, session_revoked_at, avatar_url, password_hash, salt, workspaces:workspaces!user_profiles_workspace_id_fkey(id, name, slug, plan)'
        )
        .eq('id', userId)
        .maybeSingle();

      if (profileRes.error && isMissingRevokedColumnError(profileRes.error)) {
        profileRes = (await supabase
          .from('user_profiles')
          .select(
            'id, email, full_name, first_name, last_name, acquisition_source, business_type, primary_goal, onboarding_completed, role, is_lifetime_free, workspace_id, avatar_url, password_hash, salt, workspaces:workspaces!user_profiles_workspace_id_fkey(id, name, slug, plan)'
          )
          .eq('id', userId)
          .maybeSingle()) as typeof profileRes;
      }

      if (profileRes.error) {
        profileRes = (await supabase
          .from('user_profiles')
          .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url, password_hash, salt')
          .eq('id', userId)
          .maybeSingle()) as typeof profileRes;
      }

      if (profileRes.error) {
        return NextResponse.json(
          { authenticated: false, reason: 'auth_service_unavailable', error: 'Service indisponible', user: null },
          { status: 503 }
        );
      }

      const profile = profileRes.data as Record<string, any> | null;

      if (!profile) {
        const res = NextResponse.json(
          { authenticated: false, reason: 'account_deleted', user: null },
          { status: 401 }
        );
        return purgeAuthCookies(res, req);
      }

      if (
        decodedSession &&
        profile.session_revoked_at &&
        isSessionRevokedByTimestamp(decodedSession, String(profile.session_revoked_at))
      ) {
        const res = NextResponse.json(
          { authenticated: false, reason: 'session_revoked', user: null },
          { status: 401 }
        );
        return purgeAuthCookies(res, req);
      }

      let workspace: any = profile.workspaces;
      let wsId: string | undefined = profile.workspace_id || undefined;
      let liveRole = String(profile.role || 'client');

      // Verify assigned workspace still exists and user still belongs to it (non-super_admin)
      if (wsId && !workspace) {
        const { data: wsDirect } = await supabase
          .from('workspaces')
          .select('id, name, slug, plan')
          .eq('id', wsId)
          .maybeSingle();
        if (wsDirect) workspace = wsDirect;
      }
      if (wsId && liveRole !== 'super_admin') {
        const [wsCheckRes, memberCheckRes] = await Promise.all([
          supabase
            .from('workspaces')
            .select('id, name, slug, plan, owner_user_id')
            .eq('id', wsId)
            .maybeSingle(),
          supabase
            .from('workspace_members')
            .select('role')
            .eq('workspace_id', wsId)
            .eq('user_id', profile.id)
            .maybeSingle(),
        ]);

        const wsRow = wsCheckRes.data as { id?: string; name?: string; slug?: string; plan?: string; owner_user_id?: string | null } | null;
        const memberRow = memberCheckRes.data as { role?: string } | null;

        let validMembership = false;
        if (wsRow?.id) {
          workspace = wsRow;
          if (wsRow.owner_user_id === profile.id || memberRow?.role) {
            validMembership = true;
          } else if (wsRow.owner_user_id === null) {
            const { data: anyMembers } = await supabase
              .from('workspace_members')
              .select('user_id')
              .eq('workspace_id', wsId)
              .limit(1);
            if (!anyMembers || anyMembers.length === 0) {
              validMembership = true;
            }
          }
        }

        if (!validMembership) {
          wsId = undefined;
          workspace = null;
        }
      }

      // Resolve workspace from own active workspace_memberships only (never fall back to stale cookie workspaceId)
      if (!wsId) {
        const { data: memberLink } = await supabase
          .from('workspace_members')
          .select('workspace_id, role, workspaces!inner(id, name, slug, plan)')
          .eq('user_id', profile.id)
          .limit(1)
          .maybeSingle();
        if (memberLink?.workspace_id) {
          wsId = memberLink.workspace_id;
          workspace = memberLink.workspaces;
          if (liveRole !== 'super_admin' && memberLink.role) {
            liveRole = String(memberLink.role);
          }
        }
      }

      const entitlements = await syncWorkspaceSubscriptionLifecycle({
        supabase,
        workspaceId: wsId || null,
        userId: profile.id,
        role: liveRole,
        isLifetimeFree: Boolean(profile.is_lifetime_free),
      });

      const { data: refreshedProfile } = await supabase
        .from('user_profiles')
        .select('role, is_lifetime_free')
        .eq('id', profile.id)
        .maybeSingle();

      liveRole = refreshedProfile?.role || liveRole;
      const liveLifetimeFree = Boolean(
        refreshedProfile?.is_lifetime_free ?? profile.is_lifetime_free
      );

      const wsObj = Array.isArray(workspace) ? workspace[0] : workspace;
      const workspacePlan = entitlements.effectivePlan;
      const workspaceNameResolved =
        wsObj && typeof wsObj.name === 'string' ? wsObj.name : 'Pulse Social Studio';
      let workspaceSuspended = false;
      let suspendedReason = '';
      if (wsId && liveRole !== 'super_admin') {
        try {
          const { data: wsSusp } = await supabase
            .from('workspaces')
            .select('is_suspended, suspended_reason')
            .eq('id', wsId)
            .maybeSingle();
          workspaceSuspended = Boolean(wsSusp?.is_suspended);
          suspendedReason = wsSusp?.suspended_reason || '';
        } catch {
          // column not yet migrated
        }
      }

      const derivedParts = splitFullName(profile.full_name || userFullName || '');
      const firstName = String(profile.first_name || derivedParts.firstName || '').trim();
      const lastName = String(profile.last_name || derivedParts.lastName || '').trim();
      const onboardingCompleted =
        liveRole === 'super_admin'
          ? true
          : Boolean(profile.onboarding_completed);
      const statusNotice = buildAccountStatusNotice(entitlements, {
        role: liveRole,
        workspaceName: workspaceNameResolved,
      });

      const now = Date.now();
      const cookieWsId = decodedSession?.workspaceId || decodedSession?.workspace_id || null;
      const liveWsIdNorm = wsId || null;
      const needsRefresh = Boolean(
        decodedSession &&
          (decodedSession.role !== liveRole ||
            cookieWsId !== liveWsIdNorm ||
            Boolean(decodedSession.isLifetimeFree) !== liveLifetimeFree ||
            now - Number(decodedSession.lastActivity || 0) >= 5 * 60 * 1000)
      );

      let activeSessionExp = Number(decodedSession?.exp || 0);
      let activeSessionAbsExp = Number(decodedSession?.absExp || 0);
      let refreshedToken: string | null = null;
      let refreshedMaxAgeSec = 0;

      if (needsRefresh && decodedSession) {
        const built = buildUserSessionPayload(
          {
            id: profile.id,
            userId: profile.id,
            email: profile.email,
            role: liveRole,
            workspaceId: wsId || null,
            isLifetimeFree: liveLifetimeFree,
            ...(decodedSession.authProvider ? { authProvider: decodedSession.authProvider } : {}),
            ...(decodedSession.aal ? { aal: decodedSession.aal } : {}),
            ...(decodedSession.mfaVerified ? { mfaVerified: decodedSession.mfaVerified } : {}),
          },
          decodedSession,
          now
        );
        refreshedToken = createSignedSession(built.payload);
        refreshedMaxAgeSec = built.cookieMaxAgeSec;
        activeSessionExp = Number(built.payload.exp || 0);
        activeSessionAbsExp = Number(built.payload.absExp || 0);
      }

      const hasPassword = Boolean(profile.password_hash && profile.salt);

      const res = NextResponse.json({
        authenticated: true,
        session: {
          expiresAt: activeSessionExp || null,
          absoluteExpiresAt: activeSessionAbsExp || null,
          idleTimeoutSeconds: getSessionIdleTimeoutSec(),
          maxAgeSeconds: getSessionAbsoluteMaxAgeSec(),
        },
        user: {
          id: profile.id,
          email: profile.email,
          fullName: profile.full_name || userFullName || 'Utilisateur',
          firstName,
          lastName,
          acquisitionSource: String(profile.acquisition_source || ''),
          businessType: String(profile.business_type || ''),
          primaryGoal: String(profile.primary_goal || ''),
          onboardingCompleted,
          hasPassword,
          avatarUrl: profile.avatar_url || '',
          role: liveRole,
          isLifetimeFree: liveLifetimeFree,
          workspaceSuspended,
          suspendedReason,
          workspace: wsId
            ? wsObj
              ? { ...wsObj, plan: workspacePlan }
              : { id: wsId, name: workspaceNameResolved, plan: workspacePlan }
            : null,
          workspaceId: wsId || null,
          workspacePlan,
          basePlan: entitlements.basePlan,
          accessTier: entitlements.accessTier,
          badgeLabel: entitlements.badgeLabel,
          isTrialActive: entitlements.isTrialActive,
          trialStatus: entitlements.trialStatus,
          trialEndsAt: entitlements.trialEndsAt,
          trialDaysRemaining: entitlements.trialDaysRemaining,
          subscriptionStatus: entitlements.subscriptionStatus,
          subscriptionExpiresAt: entitlements.subscriptionExpiresAt,
          subscriptionDaysRemaining: entitlements.subscriptionDaysRemaining,
          isExpired: entitlements.isExpired,
          features: entitlements.features,
          limits: entitlements.limits,
          isWorkspaceOwner: entitlements.isWorkspaceOwner,
          isSharedWorkspace: statusNotice.isSharedWorkspace,
          canMutateOwnWorkspace: entitlements.canMutateOwnWorkspace,
          statusNotice,
          entitlements,
        },
      });

      if (refreshedToken) {
        setUserSessionCookie(res, refreshedToken, refreshedMaxAgeSec);
      }

      return res;
    }

    // Only reachable if Supabase admin client itself is not configured (local mock/offline dev)
    const fallbackEnts = computeEffectiveEntitlements({
      workspacePlan: 'free',
      userId,
      role: userRole,
      isLifetimeFree,
    });
    return NextResponse.json({
      authenticated: true,
      session: {
        expiresAt: Number(decodedSession?.exp || 0) || null,
        absoluteExpiresAt: Number(decodedSession?.absExp || 0) || null,
        idleTimeoutSeconds: getSessionIdleTimeoutSec(),
        maxAgeSeconds: getSessionAbsoluteMaxAgeSec(),
      },
      user: {
        id: userId,
        email: userEmail,
        fullName: userFullName || userEmail.split('@')[0] || 'Utilisateur Pulse',
        role: userRole,
        isLifetimeFree,
        workspaceId: userWorkspaceId,
        workspace: { id: userWorkspaceId, name: 'Pulse Social Studio', plan: fallbackEnts.effectivePlan },
        workspacePlan: fallbackEnts.effectivePlan,
        basePlan: fallbackEnts.basePlan,
        accessTier: fallbackEnts.accessTier,
        badgeLabel: fallbackEnts.badgeLabel,
        isTrialActive: fallbackEnts.isTrialActive,
        trialStatus: fallbackEnts.trialStatus,
        trialEndsAt: fallbackEnts.trialEndsAt,
        trialDaysRemaining: fallbackEnts.trialDaysRemaining,
        subscriptionStatus: fallbackEnts.subscriptionStatus,
        subscriptionExpiresAt: fallbackEnts.subscriptionExpiresAt,
        subscriptionDaysRemaining: fallbackEnts.subscriptionDaysRemaining,
        isExpired: fallbackEnts.isExpired,
        features: fallbackEnts.features,
        limits: fallbackEnts.limits,
        isWorkspaceOwner: fallbackEnts.isWorkspaceOwner,
        canMutateOwnWorkspace: fallbackEnts.canMutateOwnWorkspace,
        entitlements: fallbackEnts,
      },
    });
  } catch {
    return NextResponse.json({ authenticated: false, user: null }, { status: 500 });
  }
}
