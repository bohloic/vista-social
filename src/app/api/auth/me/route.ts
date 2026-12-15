import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { createSignedSession, verifySignedSession } from '@/lib/auth-crypto';
import {
  computeEffectiveEntitlements,
  syncWorkspaceSubscriptionLifecycle,
} from '@/lib/entitlements';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const supabase = getAdminSupabase();
    let userId: string | null = null;
    let userEmail: string = '';
    let userRole: string = 'client';
    let userFullName: string = '';
    let userWorkspaceId: string | undefined;
    let isLifetimeFree: boolean = false;

    // 1. Try cryptographic session cookie
    const sessionCookie = req.cookies.get('pulsesocial_session')?.value;
    let decodedSession: Record<string, any> | null = null;
    if (sessionCookie) {
      const decoded = verifySignedSession(sessionCookie);
      if (decoded && (decoded.id || decoded.userId)) {
        decodedSession = decoded;
        userId = decoded.id || decoded.userId;
        userEmail = decoded.email || '';
        userRole = decoded.role || 'client';
        userFullName = decoded.fullName || '';
        userWorkspaceId = decoded.workspaceId || decoded.workspace_id;
        isLifetimeFree = !!(decoded.isLifetimeFree ?? decoded.is_lifetime_free);
      }
    }

    // 2. Try Authorization: Bearer
    if (!userId) {
      const authHeader = req.headers.get('authorization');
      if (authHeader && authHeader.startsWith('Bearer ')) {
        const token = authHeader.slice(7).trim();
        const decoded = verifySignedSession(token);
        if (decoded && (decoded.id || decoded.userId)) {
          userId = decoded.id || decoded.userId;
          userEmail = decoded.email || '';
          userRole = decoded.role || 'client';
          userFullName = decoded.fullName || '';
          userWorkspaceId = decoded.workspaceId || decoded.workspace_id;
          isLifetimeFree = !!(decoded.isLifetimeFree ?? decoded.is_lifetime_free);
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
      return NextResponse.json({ authenticated: false, user: null });
    }

    // 4. Fetch or sync freshest user profile from database
    if (supabase) {
      const { data: profile } = await supabase
        .from('user_profiles')
        .select('id, email, full_name, role, is_lifetime_free, workspace_id, avatar_url, workspaces(id, name, slug, plan)')
        .eq('id', userId)
        .maybeSingle();

      if (profile) {
        let workspace: any = profile.workspaces;
        let wsId = profile.workspace_id;

        // Resolve workspace from own workspace_memberships only (never attach to another tenant's workspace!)
        if (!wsId) {
          const { data: memberLink } = await supabase
            .from('workspace_members')
            .select('workspace_id, workspaces(id, name, slug, plan)')
            .eq('user_id', profile.id)
            .limit(1)
            .maybeSingle();
          if (memberLink?.workspace_id) {
            wsId = memberLink.workspace_id;
            workspace = memberLink.workspaces;
          }
        }

        const entitlements = await syncWorkspaceSubscriptionLifecycle({
          supabase,
          workspaceId: wsId || null,
          userId: profile.id,
          role: profile.role || userRole,
          isLifetimeFree: Boolean(profile.is_lifetime_free),
        });

        const { data: refreshedProfile } = await supabase
          .from('user_profiles')
          .select('role, is_lifetime_free')
          .eq('id', profile.id)
          .maybeSingle();

        const liveRole = refreshedProfile?.role || profile.role || userRole;
        const liveLifetimeFree = Boolean(
          refreshedProfile?.is_lifetime_free ?? profile.is_lifetime_free ?? isLifetimeFree
        );

        const wsObj = Array.isArray(workspace) ? workspace[0] : workspace;
        const workspacePlan = entitlements.effectivePlan;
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

        const res = NextResponse.json({
          authenticated: true,
          user: {
            id: profile.id,
            email: profile.email,
            fullName: profile.full_name || userFullName || 'Utilisateur',
            avatarUrl: profile.avatar_url || '',
            role: liveRole,
            isLifetimeFree: liveLifetimeFree,
            workspaceSuspended,
            suspendedReason,
            workspace: wsObj
              ? { ...wsObj, plan: workspacePlan }
              : { id: wsId, name: 'Pulse Social Studio', plan: workspacePlan },
            workspaceId: wsId,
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
            canMutateOwnWorkspace: entitlements.canMutateOwnWorkspace,
            entitlements,
          },
        });

        // Re-sign session cookie automatically if role or workspace drifted (e.g. after expiration downgrade)
        if (
          decodedSession &&
          (decodedSession.role !== liveRole ||
            (wsId && (decodedSession.workspaceId || decodedSession.workspace_id) !== wsId) ||
            Boolean(decodedSession.isLifetimeFree) !== liveLifetimeFree)
        ) {
          const refreshedToken = createSignedSession({
            id: profile.id,
            userId: profile.id,
            email: profile.email,
            role: liveRole,
            workspaceId: wsId,
            isLifetimeFree: liveLifetimeFree,
            ...(decodedSession.authProvider ? { authProvider: decodedSession.authProvider } : {}),
            ...(decodedSession.aal ? { aal: decodedSession.aal } : {}),
            ...(decodedSession.mfaVerified ? { mfaVerified: decodedSession.mfaVerified } : {}),
            exp: Date.now() + 30 * 24 * 60 * 60 * 1000,
          });
          res.cookies.set('pulsesocial_session', refreshedToken, {
            httpOnly: true,
            secure: process.env.NODE_ENV === 'production',
            sameSite: 'lax',
            path: '/',
            maxAge: 30 * 24 * 60 * 60,
          });
        }

        return res;
      }
    }

    // Fallback if DB profile lookup is empty or offline
    const fallbackEnts = computeEffectiveEntitlements({
      workspacePlan: 'free',
      userId,
      role: userRole,
      isLifetimeFree,
    });
    return NextResponse.json({
      authenticated: true,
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
  } catch (err) {
    return NextResponse.json({ authenticated: false, user: null });
  }
}
