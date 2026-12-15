import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { getMaintenanceStatus } from '@/lib/maintenance';
import { isSuccessfulPaymentStatus, resolvePaymentPayer } from '@/lib/payment-payer';
import { computeEffectiveEntitlements, TRIAL_DURATION_DAYS } from '@/lib/entitlements';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface OverviewMember {
  id: string;
  full_name: string;
  email: string;
  role: string;
  is_lifetime_free: boolean;
  workspace_id: string | null;
  created_at?: string;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    if (user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Accès réservé au Super-Admin.');
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin_overview:${user.id}:${ip}`, {
      maxTokens: 30,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const [wsFullRes, membersRes, profilesRes, txRes, subsRes, socialRes, postsRes, maintenance] =
      await Promise.all([
        supabase
          .from('workspaces')
          .select('id, name, slug, plan, owner_user_id, trial_plan, trial_status, trial_started_at, trial_ends_at, downgraded_at, created_at')
          .order('created_at', { ascending: false }),
        supabase
          .from('workspace_members')
          .select('id, workspace_id, user_id, role, created_at')
          .order('created_at', { ascending: true }),
        // Strictly exclude sensitive credential fields (password_hash, salt)
        supabase
          .from('user_profiles')
          .select('id, full_name, email, role, workspace_id, is_lifetime_free, created_at')
          .order('created_at', { ascending: false }),
        supabase
          .from('mobile_money_transactions')
          .select('id, workspace_id, user_id, phone_number, provider, currency, amount, plan, status, transaction_ref, metadata, created_at, verified_at')
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('subscriptions')
          .select('id, workspace_id, plan, status, currency, amount, billing_cycle, expires_at, created_at')
          .order('created_at', { ascending: false }),
        // Strictly exclude access_token / refresh_token / secret metadata
        supabase
          .from('social_accounts')
          .select('id, workspace_id, platform, account_name, username, status, is_connected, followers_count, updated_at')
          .order('updated_at', { ascending: false })
          .limit(50),
        supabase.from('posts').select('id, workspace_id'),
        getMaintenanceStatus(true),
      ]);

    let wsRes: { data: Array<Record<string, any>> | null; error: { message: string } | null } = wsFullRes;
    if (wsFullRes.error) {
      wsRes = await supabase
        .from('workspaces')
        .select('id, name, slug, plan, created_at')
        .order('created_at', { ascending: false });
    }

    if (wsRes.error) {
      throw new ApiError(500, 'ADMIN_OVERVIEW_ERROR', wsRes.error.message);
    }

    const workspacesRaw = wsRes.data || [];
    const membershipsRaw = membersRes.data || [];
    const profilesRaw = profilesRes.data || [];
    let transactionsRaw = (txRes.data || []) as Array<Record<string, any>>;
    if (txRes.error) {
      const fallbackTxRes = await supabase
        .from('mobile_money_transactions')
        .select('id, workspace_id, user_id, phone_number, provider, currency, amount, plan, status, transaction_ref, created_at, verified_at')
        .order('created_at', { ascending: false })
        .limit(50);
      transactionsRaw = (fallbackTxRes.data || []) as Array<Record<string, any>>;
    }
    const subscriptionsRaw = subsRes.data || [];
    const socialAccountsRaw = socialRes.data || [];
    const postsRaw = postsRes.data || [];

    const workspaceNameById = new Map<string, string>();
    for (const ws of workspacesRaw) {
      workspaceNameById.set(ws.id, ws.name);
    }

    const socialCountByWs = new Map<string, number>();
    for (const acc of socialAccountsRaw) {
      if (acc.workspace_id) {
        socialCountByWs.set(acc.workspace_id, (socialCountByWs.get(acc.workspace_id) || 0) + 1);
      }
    }

    const postsCountByWs = new Map<string, number>();
    for (const post of postsRaw) {
      if (post.workspace_id) {
        postsCountByWs.set(post.workspace_id, (postsCountByWs.get(post.workspace_id) || 0) + 1);
      }
    }

    const subscriptionByWs = new Map<string, (typeof subscriptionsRaw)[number]>();
    for (const sub of subscriptionsRaw) {
      if (sub.workspace_id && !subscriptionByWs.has(sub.workspace_id)) {
        subscriptionByWs.set(sub.workspace_id, sub);
      }
    }

    const profileById = new Map<string, (typeof profilesRaw)[number]>();
    for (const p of profilesRaw) {
      profileById.set(p.id, p);
    }

    const assignedUserIds = new Set<string>();
    const workspaces = workspacesRaw.map((ws) => {
      const byUser = new Map<string, OverviewMember>();

      for (const m of membershipsRaw) {
        if (m.workspace_id !== ws.id) continue;
        const p = profileById.get(m.user_id);
        assignedUserIds.add(m.user_id);
        byUser.set(m.user_id, {
          id: m.user_id,
          full_name: p?.full_name || 'Collaborateur',
          email: p?.email || '',
          role: m.role || p?.role || 'editor',
          is_lifetime_free: Boolean(p?.is_lifetime_free),
          workspace_id: ws.id,
          created_at: m.created_at || p?.created_at,
        });
      }

      for (const p of profilesRaw) {
        if (p.workspace_id !== ws.id) continue;
        assignedUserIds.add(p.id);
        if (!byUser.has(p.id)) {
          byUser.set(p.id, {
            id: p.id,
            full_name: p.full_name || 'Collaborateur',
            email: p.email || '',
            role: p.role || 'admin',
            is_lifetime_free: Boolean(p.is_lifetime_free),
            workspace_id: ws.id,
            created_at: p.created_at,
          });
        }
      }

      const members = Array.from(byUser.values());
      const adminsCount = members.filter(
        (mem) => mem.role === 'admin' || mem.role === 'super_admin'
      ).length;

      const sub = subscriptionByWs.get(ws.id);
      const ownerMem =
        members.find((m) => m.id === ws.owner_user_id) ||
        members.find((m) => m.role === 'super_admin' || m.role === 'admin') ||
        members[0];
      const ents = computeEffectiveEntitlements({
        workspacePlan: ws.plan,
        ownerUserId: ws.owner_user_id || ownerMem?.id || null,
        userId: ownerMem?.id || null,
        role: ownerMem?.role || 'client',
        isLifetimeFree: Boolean(ownerMem?.is_lifetime_free),
        trialStatus: ws.trial_status || 'none',
        trialEndsAt: ws.trial_ends_at || null,
        subscriptionStatus: sub?.status || null,
        subscriptionPlan: sub?.plan || null,
        subscriptionExpiresAt: sub?.expires_at || null,
      });

      const subIsExpired = Boolean(
        sub?.status === 'expired' ||
          (sub?.expires_at && new Date(sub.expires_at).getTime() <= Date.now())
      );

      return {
        id: ws.id,
        name: ws.name,
        slug: ws.slug,
        plan: ws.plan || 'free',
        effectivePlan: ents.effectivePlan,
        accessTier: ents.accessTier,
        badgeLabel: ents.badgeLabel,
        trial_status: ents.trialStatus,
        trial_ends_at: ws.trial_ends_at || null,
        trialDaysRemaining: ents.trialDaysRemaining,
        isExpired: ents.isExpired,
        created_at: ws.created_at,
        adminsCount,
        membersCount: members.length,
        socialAccountsCount: socialCountByWs.get(ws.id) || 0,
        postsCount: postsCountByWs.get(ws.id) || 0,
        subscription: sub
          ? {
              status: sub.status,
              plan: sub.plan,
              amount: sub.amount,
              currency: sub.currency,
              expires_at: sub.expires_at,
              isExpired: subIsExpired,
            }
          : null,
        members,
      };
    });

    const unassignedUsers: OverviewMember[] = profilesRaw
      .filter((p) => !assignedUserIds.has(p.id) && !p.workspace_id)
      .map((p) => ({
        id: p.id,
        full_name: p.full_name || 'Utilisateur',
        email: p.email || '',
        role: p.role || 'client',
        is_lifetime_free: Boolean(p.is_lifetime_free),
        workspace_id: null,
        created_at: p.created_at,
      }));

    const workspaceOwnerByWsId = new Map<string, OverviewMember>();
    for (const ws of workspaces) {
      const preferredOwner =
        ws.members.find((m) => m.role === 'admin' || m.role === 'super_admin') ||
        ws.members[0];
      if (preferredOwner) {
        workspaceOwnerByWsId.set(ws.id, preferredOwner);
      }
    }

    const payments = transactionsRaw.map((tx) => {
      const payer = resolvePaymentPayer({
        tx: {
          user_id: tx.user_id || null,
          phone_number: tx.phone_number || null,
          metadata: (tx.metadata as Record<string, unknown> | null) || null,
        },
        profileById,
        workspaceOwner: tx.workspace_id ? workspaceOwnerByWsId.get(tx.workspace_id) || null : null,
      });

      return {
        id: tx.id,
        workspace_id: tx.workspace_id,
        workspace_name: tx.workspace_id ? workspaceNameById.get(tx.workspace_id) || 'Workspace' : 'Inconnu',
        payer_user_id: payer.payer_user_id,
        payer_name: payer.payer_name,
        payer_email: payer.payer_email,
        payer_phone: payer.payer_phone,
        payer_source: payer.payer_source,
        provider: tx.provider,
        currency: tx.currency || 'XOF',
        amount: Number(tx.amount || 0),
        plan: tx.plan,
        status: tx.status,
        transaction_ref: tx.transaction_ref,
        created_at: tx.created_at,
        verified_at: tx.verified_at || null,
      };
    });

    const socialAccounts = socialAccountsRaw.map((acc) => ({
      id: acc.id,
      workspace_id: acc.workspace_id,
      workspace_name: acc.workspace_id ? workspaceNameById.get(acc.workspace_id) || 'Workspace' : 'Inconnu',
      platform: acc.platform,
      account_name: acc.account_name,
      username: acc.username,
      status: acc.status,
      is_connected: Boolean(acc.is_connected),
      followers_count: Number(acc.followers_count || 0),
      updated_at: acc.updated_at,
    }));

    const successfulPayments = payments.filter((p) => isSuccessfulPaymentStatus(p.status));
    const pendingPayments = payments.filter((p) => String(p.status).toUpperCase() === 'PENDING');
    const totalRevenueXof = successfulPayments.reduce((sum, p) => {
      if (p.currency === 'XOF' || p.currency === 'FCFA') return sum + p.amount;
      if (p.currency === 'EUR') return sum + Math.round(p.amount * 655.957);
      if (p.currency === 'USD') return sum + Math.round(p.amount * 600);
      return sum + p.amount;
    }, 0);

    const activePaidWorkspaces = workspaces.filter(
      (ws) => ws.accessTier === 'paid' || ws.accessTier === 'lifetime_free'
    ).length;
    const activeTrialWorkspaces = workspaces.filter(
      (ws) => ws.accessTier === 'trial'
    ).length;
    const expiredWorkspaces = workspaces.filter((ws) => ws.isExpired).length;

    return NextResponse.json({
      success: true,
      summary: {
        totalWorkspaces: workspaces.length,
        totalUsers: profilesRaw.length,
        totalAdmins: profilesRaw.filter((p) => p.role === 'admin').length,
        totalClients: profilesRaw.filter((p) => p.role === 'client').length,
        totalSuperAdmins: profilesRaw.filter((p) => p.role === 'super_admin').length,
        totalSocialAccounts: socialAccountsRaw.length,
        totalPosts: postsRaw.length,
        activePaidWorkspaces,
        activeTrialWorkspaces,
        expiredWorkspaces,
        totalRevenueXof,
        successfulPaymentsCount: successfulPayments.length,
        pendingPaymentsCount: pendingPayments.length,
      },
      workspaces,
      unassignedUsers,
      payments,
      socialAccounts,
      maintenance,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireUser(req);
    if (user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Accès réservé au Super-Admin.');
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin_delete:${user.id}:${ip}`, {
      maxTokens: 15,
      refillRate: 1,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const { searchParams } = new URL(req.url);
    const targetWorkspaceId = (searchParams.get('workspaceId') || '').trim();
    const targetUserId = (searchParams.get('userId') || '').trim();
    const deleteAccount = searchParams.get('deleteAccount') === '1';

    if (targetWorkspaceId) {
      if (!UUID_REGEX.test(targetWorkspaceId)) {
        throw new ApiError(422, 'INVALID_WORKSPACE_ID', 'Identifiant workspace UUID invalide.');
      }
      const ownWorkspaceId = user.workspaceId || user.workspace_id;
      if (ownWorkspaceId && targetWorkspaceId === ownWorkspaceId) {
        throw new ApiError(400, 'SELF_LOCKOUT', 'Impossible de supprimer votre propre espace de travail actif.');
      }

      // Detach users whose primary workspace_id pointed here
      await supabase
        .from('user_profiles')
        .update({ workspace_id: null })
        .eq('workspace_id', targetWorkspaceId);

      // Clean up workspace-scoped tables cleanly (ignore optional missing tables)
      for (const tbl of [
        'workspace_members',
        'posts',
        'social_accounts',
        'leads',
        'crm_contacts',
        'pulse_pages',
        'subscriptions',
        'mobile_money_transactions',
      ]) {
        try {
          await supabase.from(tbl).delete().eq('workspace_id', targetWorkspaceId);
        } catch {
          // continue cleanup across remaining tables
        }
      }

      const { data: deletedWs, error: wsErr } = await supabase
        .from('workspaces')
        .delete()
        .eq('id', targetWorkspaceId)
        .select('id')
        .maybeSingle();

      if (wsErr) {
        throw new ApiError(500, 'WORKSPACE_DELETE_FAILED', wsErr.message);
      }
      if (!deletedWs) {
        throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Espace de travail introuvable.');
      }

      return NextResponse.json({
        success: true,
        deletedWorkspaceId: deletedWs.id,
        message: 'Espace de travail supprimé avec succès.',
      });
    }

    if (targetUserId && deleteAccount) {
      if (!UUID_REGEX.test(targetUserId)) {
        throw new ApiError(422, 'INVALID_USER_ID', 'Identifiant utilisateur UUID invalide.');
      }
      if (targetUserId === user.id) {
        throw new ApiError(400, 'SELF_LOCKOUT', 'Impossible de supprimer votre propre compte Super-Admin.');
      }

      const { data: targetProfile } = await supabase
        .from('user_profiles')
        .select('id, role')
        .eq('id', targetUserId)
        .maybeSingle();

      if (targetProfile?.role === 'super_admin') {
        throw new ApiError(403, 'FORBIDDEN', 'Impossible de supprimer un compte Super-Admin.');
      }

      await supabase.from('workspace_members').delete().eq('user_id', targetUserId);
      await supabase.from('user_profiles').delete().eq('id', targetUserId);

      try {
        await supabase.auth.admin.deleteUser(targetUserId);
      } catch {
        // Non-fatal if user was created outside Supabase Auth
      }

      return NextResponse.json({
        success: true,
        deletedUserId: targetUserId,
        message: 'Compte utilisateur supprimé définitivement.',
      });
    }

    throw new ApiError(400, 'BAD_REQUEST', 'Paramètre workspaceId ou userId&deleteAccount=1 requis.');
  } catch (err) {
    return handleApiError(err);
  }
}

const patchAdminSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('update_workspace_plan'),
      workspaceId: z.string().regex(UUID_REGEX, 'Identifiant workspace UUID invalide'),
      plan: z.enum(['free', 'starter', 'pro', 'agency', 'enterprise']),
    })
    .strict(),
  z
    .object({
      action: z.literal('toggle_lifetime_free'),
      userId: z.string().regex(UUID_REGEX, 'Identifiant utilisateur UUID invalide'),
      isLifetimeFree: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal('update_workspace_name'),
      workspaceId: z.string().regex(UUID_REGEX, 'Identifiant workspace UUID invalide'),
      name: z.string().trim().min(2).max(100),
    })
    .strict(),
  z
    .object({
      action: z.literal('grant_trial'),
      workspaceId: z.string().regex(UUID_REGEX, 'Identifiant workspace UUID invalide'),
      days: z.number().int().min(1).max(30).optional().default(TRIAL_DURATION_DAYS),
    })
    .strict(),
  z
    .object({
      action: z.literal('expire_workspace'),
      workspaceId: z.string().regex(UUID_REGEX, 'Identifiant workspace UUID invalide'),
    })
    .strict(),
]);

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser(req);
    if (user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Accès réservé au Super-Admin.');
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin_patch:${user.id}:${ip}`, {
      maxTokens: 25,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const body = await req.json();
    const parsed = patchAdminSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Requête Super-Admin invalide' },
        { status: 422 }
      );
    }

    const payload = parsed.data;

    if (payload.action === 'update_workspace_plan') {
      const { workspaceId, plan } = payload;
      const { error: wsErr } = await supabase
        .from('workspaces')
        .update({ plan })
        .eq('id', workspaceId);
      if (wsErr) {
        throw new ApiError(500, 'UPDATE_PLAN_FAILED', wsErr.message);
      }

      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      const { data: existingSub } = await supabase
        .from('subscriptions')
        .select('id')
        .eq('workspace_id', workspaceId)
        .limit(1)
        .maybeSingle();

      if (existingSub?.id) {
        await supabase
          .from('subscriptions')
          .update({
            plan,
            status: plan === 'free' ? 'inactive' : 'active',
            expires_at: plan === 'free' ? nowIso : expiresIso,
          })
          .eq('id', existingSub.id);
      } else if (plan !== 'free') {
        await supabase.from('subscriptions').insert({
          workspace_id: workspaceId,
          plan,
          status: 'active',
          currency: 'XOF',
          amount: 0,
          billing_cycle: 'monthly',
          expires_at: expiresIso,
        });
      }

      // Upgrade 'client' members in this workspace to 'admin' when activating a paid plan
      if (plan !== 'free') {
        await supabase
          .from('workspace_members')
          .update({ role: 'admin' })
          .eq('workspace_id', workspaceId)
          .eq('role', 'client');

        await supabase
          .from('user_profiles')
          .update({ role: 'admin' })
          .eq('workspace_id', workspaceId)
          .eq('role', 'client');
      }

      return NextResponse.json({
        success: true,
        workspaceId,
        plan,
        message: `Plan du workspace mis à jour vers ${plan.toUpperCase()}.`,
      });
    }

    if (payload.action === 'toggle_lifetime_free') {
      const { userId: targetUserId, isLifetimeFree } = payload;
      if (targetUserId === user.id && !isLifetimeFree) {
        throw new ApiError(400, 'SELF_LOCKOUT', 'Impossible de retirer votre propre statut Lifetime Free.');
      }
      const { error: profErr } = await supabase
        .from('user_profiles')
        .update({ is_lifetime_free: isLifetimeFree })
        .eq('id', targetUserId);
      if (profErr) {
        throw new ApiError(500, 'TOGGLE_LIFETIME_FAILED', profErr.message);
      }

      return NextResponse.json({
        success: true,
        userId: targetUserId,
        isLifetimeFree,
        message: isLifetimeFree
          ? 'Accès gratuit à vie (Lifetime Free) activé.'
          : 'Accès gratuit à vie désactivé.',
      });
    }

    if (payload.action === 'update_workspace_name') {
      const { workspaceId, name } = payload;
      const { error: wsErr } = await supabase
        .from('workspaces')
        .update({ name })
        .eq('id', workspaceId);
      if (wsErr) {
        throw new ApiError(500, 'UPDATE_WORKSPACE_NAME_FAILED', wsErr.message);
      }

      return NextResponse.json({
        success: true,
        workspaceId,
        name,
        message: `Nom de l'espace mis à jour : « ${name} ».`,
      });
    }

    if (payload.action === 'grant_trial') {
      const { workspaceId, days } = payload;
      const nowIso = new Date().toISOString();
      const trialEndsIso = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      const { error: wsErr } = await supabase
        .from('workspaces')
        .update({
          plan: 'free',
          trial_plan: 'pro',
          trial_status: 'active',
          trial_started_at: nowIso,
          trial_ends_at: trialEndsIso,
        })
        .eq('id', workspaceId);
      if (wsErr) {
        throw new ApiError(500, 'GRANT_TRIAL_FAILED', wsErr.message);
      }

      try {
        await supabase.from('subscription_events').insert({
          workspace_id: workspaceId,
          user_id: user.id,
          event_type: 'superadmin_trial_granted',
          from_plan: 'free',
          to_plan: 'trial_pro',
          metadata: { days, trialEndsAt: trialEndsIso, grantedBy: user.email },
        });
      } catch {
        // non-blocking
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: user.id,
        adminEmail: user.email,
        adminIp: ip,
        action: 'grant_trial',
        targetId: workspaceId,
        details: { days, trialEndsAt: trialEndsIso },
      });

      return NextResponse.json({
        success: true,
        workspaceId,
        message: `Essai Pro de ${days} jours activé sur ce workspace.`,
      });
    }

    if (payload.action === 'expire_workspace') {
      const { workspaceId } = payload;
      const nowIso = new Date().toISOString();
      await supabase
        .from('subscriptions')
        .update({ status: 'expired', expires_at: nowIso })
        .eq('workspace_id', workspaceId)
        .eq('status', 'active');

      const { error: wsErr } = await supabase
        .from('workspaces')
        .update({
          plan: 'free',
          trial_status: 'expired',
          downgraded_at: nowIso,
        })
        .eq('id', workspaceId);
      if (wsErr) {
        await supabase.from('workspaces').update({ plan: 'free' }).eq('id', workspaceId);
      }

      const { data: wsAdmins } = await supabase
        .from('user_profiles')
        .select('id, role, is_lifetime_free')
        .eq('workspace_id', workspaceId)
        .eq('role', 'admin');

      const toDowngrade = (wsAdmins || [])
        .filter((p) => p.role === 'admin' && !p.is_lifetime_free)
        .map((p) => p.id);

      if (toDowngrade.length > 0) {
        await supabase.from('user_profiles').update({ role: 'client' }).in('id', toDowngrade);
        await supabase
          .from('workspace_members')
          .update({ role: 'client' })
          .eq('workspace_id', workspaceId)
          .in('user_id', toDowngrade);
      }

      try {
        await supabase.from('subscription_events').insert({
          workspace_id: workspaceId,
          user_id: user.id,
          event_type: 'superadmin_forced_expiration',
          from_plan: 'paid_or_trial',
          to_plan: 'free',
          metadata: { forcedBy: user.email },
        });
      } catch {
        // non-blocking
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: user.id,
        adminEmail: user.email,
        adminIp: ip,
        action: 'expire_workspace',
        targetId: workspaceId,
        details: { downgradedUsers: toDowngrade.length },
      });

      return NextResponse.json({
        success: true,
        workspaceId,
        message: 'Espace rétrogradé immédiatement en Plan Gratuit.',
      });
    }

    throw new ApiError(400, 'BAD_REQUEST', 'Action non supportée.');
  } catch (err) {
    return handleApiError(err);
  }
}
