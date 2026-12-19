import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { getMaintenanceStatus } from '@/lib/maintenance';
import { isSuccessfulPaymentStatus, resolvePaymentPayer } from '@/lib/payment-payer';
import { computeEffectiveEntitlements, TRIAL_DURATION_DAYS } from '@/lib/entitlements';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import { handleVaultError, requireVaultSession } from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface OverviewMember {
  id: string;
  full_name: string;
  first_name?: string;
  last_name?: string;
  acquisition_source?: string;
  business_type?: string;
  primary_goal?: string;
  onboarding_completed?: boolean;
  email: string;
  role: string;
  is_lifetime_free: boolean;
  workspace_id: string | null;
  created_at?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req);
    const rl = checkRateLimit(`sa_vault_overview:${ctx.sessionId}:${ctx.ipAddress}`, {
      maxTokens: 30,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = ctx.supabase;
    const [wsFullRes, membersRes, profilesRes, txRes, subsRes, socialRes, postsRes, maintenance] =
      await Promise.all([
        supabase
          .from('workspaces')
          .select(
            'id, name, slug, plan, owner_user_id, trial_plan, trial_status, trial_started_at, trial_ends_at, downgraded_at, is_suspended, suspended_at, suspended_reason, created_at'
          )
          .order('created_at', { ascending: false }),
        supabase
          .from('workspace_members')
          .select('id, workspace_id, user_id, role, created_at')
          .order('created_at', { ascending: true }),
        supabase
          .from('user_profiles')
          .select(
            'id, full_name, first_name, last_name, acquisition_source, business_type, primary_goal, onboarding_completed, email, role, workspace_id, is_lifetime_free, created_at'
          )
          .order('created_at', { ascending: false }),
        supabase
          .from('mobile_money_transactions')
          .select(
            'id, workspace_id, user_id, phone_number, provider, currency, amount, plan, status, transaction_ref, metadata, created_at, verified_at'
          )
          .order('created_at', { ascending: false })
          .limit(80),
        supabase
          .from('subscriptions')
          .select('id, workspace_id, plan, status, currency, amount, billing_cycle, expires_at, created_at')
          .order('created_at', { ascending: false }),
        supabase
          .from('social_accounts')
          .select('id, workspace_id, platform, account_name, username, status, is_connected, followers_count, updated_at')
          .order('updated_at', { ascending: false })
          .limit(80),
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
      throw new ApiError(500, 'VAULT_OVERVIEW_ERROR', wsRes.error.message);
    }

    let profilesData = (profilesRes.data || []) as Array<Record<string, any>>;
    if (profilesRes.error) {
      const fallbackProfilesRes = await supabase
        .from('user_profiles')
        .select('id, full_name, email, role, workspace_id, is_lifetime_free, created_at')
        .order('created_at', { ascending: false });
      profilesData = (fallbackProfilesRes.data || []) as Array<Record<string, any>>;
    }

    const workspacesRaw = wsRes.data || [];
    const membershipsRaw = membersRes.data || [];
    const profilesRaw = profilesData;
    const transactionsRaw = (txRes.data || []) as Array<Record<string, any>>;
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
    const nowSubMs = Date.now();
    for (const sub of subscriptionsRaw) {
      if (!sub.workspace_id) continue;
      const isSubCurrentlyActive =
        sub.status === 'active' &&
        (!sub.expires_at || new Date(sub.expires_at).getTime() > nowSubMs);
      const existing = subscriptionByWs.get(sub.workspace_id);
      if (!existing) {
        subscriptionByWs.set(sub.workspace_id, sub);
      } else {
        const existingActive =
          existing.status === 'active' &&
          (!existing.expires_at || new Date(existing.expires_at).getTime() > nowSubMs);
        if (isSubCurrentlyActive && !existingActive) {
          subscriptionByWs.set(sub.workspace_id, sub);
        }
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
          first_name: p?.first_name || '',
          last_name: p?.last_name || '',
          acquisition_source: p?.acquisition_source || '',
          business_type: p?.business_type || '',
          primary_goal: p?.primary_goal || '',
          onboarding_completed: Boolean(p?.onboarding_completed),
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
            first_name: p.first_name || '',
            last_name: p.last_name || '',
            acquisition_source: p.acquisition_source || '',
            business_type: p.business_type || '',
            primary_goal: p.primary_goal || '',
            onboarding_completed: Boolean(p.onboarding_completed),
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
        is_suspended: Boolean(ws.is_suspended),
        suspended_at: ws.suspended_at || null,
        suspended_reason: ws.suspended_reason || '',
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
        first_name: p.first_name || '',
        last_name: p.last_name || '',
        acquisition_source: p.acquisition_source || '',
        business_type: p.business_type || '',
        primary_goal: p.primary_goal || '',
        onboarding_completed: Boolean(p.onboarding_completed),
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
      (ws) => !ws.is_suspended && (ws.accessTier === 'paid' || ws.accessTier === 'lifetime_free')
    ).length;
    const activeTrialWorkspaces = workspaces.filter(
      (ws) => !ws.is_suspended && ws.accessTier === 'trial'
    ).length;
    const expiredWorkspaces = workspaces.filter((ws) => ws.isExpired).length;
    const suspendedWorkspaces = workspaces.filter((ws) => ws.is_suspended).length;

    return NextResponse.json(
      {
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
          suspendedWorkspaces,
          totalRevenueXof,
          successfulPaymentsCount: successfulPayments.length,
          pendingPaymentsCount: pendingPayments.length,
        },
        workspaces,
        unassignedUsers,
        payments,
        socialAccounts,
        maintenance,
      },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (err) {
    return handleVaultError(err);
  }
}

const createWorkspaceSchema = z
  .object({
    action: z.literal('create_workspace'),
    name: z.string().trim().min(2, 'Le nom doit contenir au moins 2 caractères.').max(100),
    plan: z.enum(['free', 'starter', 'pro', 'agency', 'enterprise']).optional().default('free'),
  })
  .strict();

function slugifyWorkspaceName(name: string): string {
  const base = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const suffix = crypto.randomBytes(3).toString('hex');
  return `${base || 'espace'}-${suffix}`;
}

const PLAN_LABELS_FR: Record<string, string> = {
  free: 'Gratuit',
  starter: 'Démarrage',
  pro: 'Pro',
  agency: 'Agence',
  enterprise: 'Entreprise',
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = createWorkspaceSchema.safeParse(body);
    if (!parsed.success) {
      await requireVaultSession(req);
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Données de création invalides.' },
        { status: 422 }
      );
    }

    const ctx = await requireVaultSession(req, { requireStepUp: false });
    const rl = checkRateLimit(`sa_vault_post:${ctx.sessionId}:${ctx.ipAddress}`, {
      maxTokens: 15,
      refillRate: 1,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const { name, plan } = parsed.data;
    const supabase = ctx.supabase;
    const slug = slugifyWorkspaceName(name);
    const expiresIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

    const { data: createdWs, error: wsErr } = await supabase
      .from('workspaces')
      .insert({
        name,
        slug,
        plan,
        trial_status: plan === 'free' ? 'none' : 'converted',
        is_suspended: false,
      })
      .select('id, name, slug, plan, trial_status, is_suspended, created_at')
      .single();

    if (wsErr || !createdWs) {
      throw new ApiError(500, 'WORKSPACE_CREATE_FAILED', wsErr?.message || 'Création de l’espace impossible.');
    }

    if (plan !== 'free') {
      const { error: subErr } = await supabase.from('subscriptions').insert({
        workspace_id: createdWs.id,
        plan,
        status: 'active',
        currency: 'XOF',
        amount: 0,
        billing_cycle: 'monthly',
        expires_at: expiresIso,
      });
      if (subErr) {
        throw new ApiError(500, 'SUBSCRIPTION_CREATE_FAILED', subErr.message);
      }
    }

    await recordSuperAdminAudit({
      supabase,
      adminUserId: ctx.ownerUserId || ctx.sessionId,
      adminEmail: ctx.ownerEmail,
      adminIp: ctx.ipAddress,
      action: 'vault_create_workspace',
      targetId: createdWs.id,
      details: { name, slug, plan },
    });

    return NextResponse.json(
      {
        success: true,
        workspace: createdWs,
        message: `Espace de travail « ${createdWs.name} » créé avec succès.`,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleVaultError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req, { requireStepUp: true });
    const rl = checkRateLimit(`sa_vault_delete:${ctx.sessionId}:${ctx.ipAddress}`, {
      maxTokens: 15,
      refillRate: 1,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = ctx.supabase;
    const { searchParams } = new URL(req.url);
    const targetWorkspaceId = (searchParams.get('workspaceId') || '').trim();
    const targetUserId = (searchParams.get('userId') || '').trim();
    const deleteAccount = searchParams.get('deleteAccount') === '1';

    if (targetWorkspaceId) {
      if (!UUID_REGEX.test(targetWorkspaceId)) {
        throw new ApiError(422, 'INVALID_WORKSPACE_ID', 'Identifiant workspace UUID invalide.');
      }

      const nowIso = new Date().toISOString();
      const affectedUserIds = new Set<string>();
      const [{ data: wsProfiles }, { data: wsMembers }] = await Promise.all([
        supabase
          .from('user_profiles')
          .select('id, role')
          .eq('workspace_id', targetWorkspaceId),
        supabase
          .from('workspace_members')
          .select('user_id')
          .eq('workspace_id', targetWorkspaceId),
      ]);
      for (const p of wsProfiles || []) {
        if (p.id && p.role !== 'super_admin') affectedUserIds.add(p.id);
      }
      for (const m of wsMembers || []) {
        if (m.user_id && m.user_id !== ctx.ownerUserId) affectedUserIds.add(m.user_id);
      }

      await supabase
        .from('user_profiles')
        .update({ workspace_id: null })
        .eq('workspace_id', targetWorkspaceId);

      if (affectedUserIds.size > 0) {
        const ids = Array.from(affectedUserIds);
        try {
          const { error: revErr } = await supabase
            .from('user_profiles')
            .update({ session_revoked_at: nowIso })
            .in('id', ids)
            .neq('role', 'super_admin');
          if (revErr && revErr.code !== '42703' && !/session_revoked_at/i.test(revErr.message || '')) {
            console.warn('[sa-vault] workspace delete session revocation warning:', revErr.message);
          }
        } catch {
          // non-blocking if column not yet migrated
        }
      }

      await supabase
        .from('trial_consumption_ledger')
        .update({ first_workspace_id: null })
        .eq('first_workspace_id', targetWorkspaceId);

      await supabase
        .from('user_device_telemetry')
        .update({ workspace_id: null })
        .eq('workspace_id', targetWorkspaceId);

      for (const tbl of [
        'interactions',
        'ai_usage_logs',
        'subscription_events',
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
          // continue cleanup
        }
      }

      const { data: deletedWs, error: wsErr } = await supabase
        .from('workspaces')
        .delete()
        .eq('id', targetWorkspaceId)
        .select('id, name')
        .maybeSingle();

      if (wsErr) {
        throw new ApiError(500, 'WORKSPACE_DELETE_FAILED', wsErr.message);
      }
      if (!deletedWs) {
        throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Espace de travail introuvable.');
      }

      // Reset any affected non-super_admin user with zero remaining memberships to clean fresh-user state
      for (const uid of affectedUserIds) {
        try {
          const { data: remMem } = await supabase
            .from('workspace_members')
            .select('workspace_id, role')
            .eq('user_id', uid)
            .order('created_at', { ascending: true })
            .limit(1);
          const nextMem = Array.isArray(remMem) && remMem.length > 0 ? remMem[0] : null;
          if (nextMem?.workspace_id) {
            await supabase
              .from('user_profiles')
              .update({
                workspace_id: nextMem.workspace_id,
                role: nextMem.role === 'super_admin' ? 'client' : nextMem.role || 'client',
              })
              .eq('id', uid)
              .neq('role', 'super_admin');
          } else {
            const { error: resetErr } = await supabase
              .from('user_profiles')
              .update({
                workspace_id: null,
                role: 'client',
                onboarding_completed: false,
                session_revoked_at: nowIso,
              })
              .eq('id', uid)
              .neq('role', 'super_admin');
            if (resetErr) {
              await supabase
                .from('user_profiles')
                .update({ workspace_id: null, role: 'client' })
                .eq('id', uid)
                .neq('role', 'super_admin');
            }
          }
        } catch {
          // non-blocking cleanup per user
        }
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_delete_workspace',
        targetId: deletedWs.id,
        details: { name: deletedWs.name },
      });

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
      if (ctx.ownerUserId && targetUserId === ctx.ownerUserId) {
        throw new ApiError(400, 'SELF_LOCKOUT', 'Impossible de supprimer le profil propriétaire.');
      }

      const { data: targetProfile } = await supabase
        .from('user_profiles')
        .select('id, role, email')
        .eq('id', targetUserId)
        .maybeSingle();

      if (targetProfile?.role === 'super_admin' || targetProfile?.email?.toLowerCase() === ctx.ownerEmail) {
        throw new ApiError(403, 'FORBIDDEN', 'Impossible de supprimer le compte Super-Admin.');
      }

      for (const ref of [
        { table: 'workspaces', column: 'owner_user_id' },
        { table: 'crm_contacts', column: 'owner_id' },
        { table: 'mobile_money_transactions', column: 'user_id' },
        { table: 'user_device_telemetry', column: 'user_id' },
        { table: 'subscription_events', column: 'user_id' },
        { table: 'ai_usage_logs', column: 'user_id' },
        { table: 'super_admin_audit_logs', column: 'admin_user_id' },
      ]) {
        try {
          await supabase
            .from(ref.table)
            .update({ [ref.column]: null })
            .eq(ref.column, targetUserId);
        } catch {
          // continue cleanup if optional table/column differs
        }
      }

      const { error: memDelErr } = await supabase
        .from('workspace_members')
        .delete()
        .eq('user_id', targetUserId);
      if (memDelErr) {
        throw new ApiError(500, 'USER_MEMBERSHIP_DELETE_FAILED', memDelErr.message);
      }

      const { data: deletedProfile, error: profDelErr } = await supabase
        .from('user_profiles')
        .delete()
        .eq('id', targetUserId)
        .select('id')
        .maybeSingle();
      if (profDelErr) {
        throw new ApiError(500, 'USER_DELETE_FAILED', profDelErr.message);
      }
      if (!deletedProfile) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'Compte utilisateur introuvable.');
      }

      try {
        // Immediately revoke active Supabase refresh tokens before deleting auth user
        if (typeof (supabase.auth.admin as any).signOut === 'function') {
          await (supabase.auth.admin as any).signOut(targetUserId, 'global');
        }
      } catch {
        // continue deletion
      }

      const { error: authDelErr } = await supabase.auth.admin.deleteUser(targetUserId);
      if (authDelErr && !/not\s*found/i.test(authDelErr.message || '')) {
        console.warn('[sa-vault] auth.admin.deleteUser warning:', authDelErr.message);
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_delete_user',
        targetId: targetUserId,
        details: { email: targetProfile?.email || '' },
      });

      return NextResponse.json({
        success: true,
        deletedUserId: targetUserId,
        message: 'Compte utilisateur supprimé définitivement.',
      });
    }

    if (targetUserId && !deleteAccount) {
      if (!UUID_REGEX.test(targetUserId)) {
        throw new ApiError(422, 'INVALID_USER_ID', 'Identifiant utilisateur UUID invalide.');
      }
      if (ctx.ownerUserId && targetUserId === ctx.ownerUserId) {
        throw new ApiError(400, 'SELF_LOCKOUT', 'Impossible de détacher le profil propriétaire.');
      }

      const { data: targetProfile } = await supabase
        .from('user_profiles')
        .select('id, role, email')
        .eq('id', targetUserId)
        .maybeSingle();

      if (!targetProfile) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'Compte utilisateur introuvable.');
      }
      if (targetProfile.role === 'super_admin' || targetProfile.email?.toLowerCase() === ctx.ownerEmail) {
        throw new ApiError(403, 'FORBIDDEN', 'Impossible de détacher le compte Super-Admin.');
      }

      const nowIso = new Date().toISOString();
      await supabase.from('workspace_members').delete().eq('user_id', targetUserId);
      await supabase
        .from('workspaces')
        .update({ owner_user_id: null })
        .eq('owner_user_id', targetUserId);

      const { error: resetErr } = await supabase
        .from('user_profiles')
        .update({
          workspace_id: null,
          role: 'client',
          onboarding_completed: false,
          session_revoked_at: nowIso,
        })
        .eq('id', targetUserId);

      if (resetErr) {
        const midReset = await supabase
          .from('user_profiles')
          .update({
            workspace_id: null,
            role: 'client',
            onboarding_completed: false,
          })
          .eq('id', targetUserId);
        if (midReset.error) {
          await supabase
            .from('user_profiles')
            .update({ workspace_id: null, role: 'client' })
            .eq('id', targetUserId);
        }
      }

      try {
        if (typeof (supabase.auth.admin as any).signOut === 'function') {
          await (supabase.auth.admin as any).signOut(targetUserId, 'global');
        }
      } catch {
        // non-blocking
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_detach_user',
        targetId: targetUserId,
        details: { email: targetProfile.email || '' },
      });

      return NextResponse.json({
        success: true,
        detachedUserId: targetUserId,
        message: 'Utilisateur détaché de toutes les équipes et réinitialisé comme nouveau compte.',
      });
    }

    throw new ApiError(400, 'BAD_REQUEST', 'Paramètre workspaceId ou userId requis.');
  } catch (err) {
    return handleVaultError(err);
  }
}

const patchVaultSchema = z.discriminatedUnion('action', [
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
  z
    .object({
      action: z.literal('suspend_workspace'),
      workspaceId: z.string().regex(UUID_REGEX, 'Identifiant workspace UUID invalide'),
      suspended: z.boolean(),
      reason: z.string().trim().max(300).optional().default(''),
    })
    .strict(),
  z
    .object({
      action: z.literal('update_member_role'),
      workspaceId: z.string().regex(UUID_REGEX, 'Identifiant workspace UUID invalide'),
      userId: z.string().regex(UUID_REGEX, 'Identifiant utilisateur UUID invalide'),
      role: z.enum(['admin', 'manager', 'editor', 'client']),
    })
    .strict(),
  z
    .object({
      action: z.literal('revoke_user_sessions'),
      userId: z.string().regex(UUID_REGEX, 'Identifiant utilisateur UUID invalide'),
    })
    .strict(),
]);

const STEP_UP_REQUIRED_ACTIONS = new Set([
  'toggle_lifetime_free',
  'expire_workspace',
  'suspend_workspace',
  'update_member_role',
  'revoke_user_sessions',
]);

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = patchVaultSchema.safeParse(body);
    if (!parsed.success) {
      // Still verify session before returning validation error
      await requireVaultSession(req);
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Requête Super-Admin invalide' },
        { status: 422 }
      );
    }

    const payload = parsed.data;
    const ctx = await requireVaultSession(req, {
      requireStepUp: STEP_UP_REQUIRED_ACTIONS.has(payload.action),
    });

    const rl = checkRateLimit(`sa_vault_patch:${ctx.sessionId}:${ctx.ipAddress}`, {
      maxTokens: 25,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = ctx.supabase;
    const adminId = ctx.ownerUserId || ctx.sessionId;

    if (payload.action === 'update_workspace_plan') {
      const { workspaceId, plan } = payload;
      const nowIso = new Date().toISOString();
      const expiresIso = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();

      const { error: wsErr } = await supabase
        .from('workspaces')
        .update({
          plan,
          ...(plan === 'free'
            ? { trial_status: 'expired', downgraded_at: nowIso }
            : { trial_status: 'converted' }),
        })
        .eq('id', workspaceId);
      if (wsErr) {
        throw new ApiError(500, 'UPDATE_PLAN_FAILED', wsErr.message);
      }

      // Deactivate ALL active subscriptions first so stale duplicate rows cannot override the new plan
      const { error: deactivateErr } = await supabase
        .from('subscriptions')
        .update({ status: 'inactive', expires_at: nowIso })
        .eq('workspace_id', workspaceId)
        .eq('status', 'active');
      if (deactivateErr) {
        throw new ApiError(500, 'SUBSCRIPTION_DEACTIVATE_FAILED', deactivateErr.message);
      }

      if (plan !== 'free') {
        const { data: latestSub } = await supabase
          .from('subscriptions')
          .select('id')
          .eq('workspace_id', workspaceId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (latestSub?.id) {
          const { error: updSubErr } = await supabase
            .from('subscriptions')
            .update({
              plan,
              status: 'active',
              expires_at: expiresIso,
            })
            .eq('id', latestSub.id);
          if (updSubErr) {
            throw new ApiError(500, 'SUBSCRIPTION_UPDATE_FAILED', updSubErr.message);
          }
        } else {
          const { error: insSubErr } = await supabase.from('subscriptions').insert({
            workspace_id: workspaceId,
            plan,
            status: 'active',
            currency: 'XOF',
            amount: 0,
            billing_cycle: 'monthly',
            expires_at: expiresIso,
          });
          if (insSubErr) {
            throw new ApiError(500, 'SUBSCRIPTION_CREATE_FAILED', insSubErr.message);
          }
        }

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

      await recordSuperAdminAudit({
        supabase,
        adminUserId: adminId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'update_workspace_plan',
        targetId: workspaceId,
        details: { plan },
      });

      const planLabel = PLAN_LABELS_FR[plan] || plan.toUpperCase();
      return NextResponse.json({
        success: true,
        workspaceId,
        plan,
        message: `Forfait de l’espace mis à jour vers « ${planLabel} ».`,
      });
    }

    if (payload.action === 'toggle_lifetime_free') {
      const { userId: targetUserId, isLifetimeFree } = payload;
      const { error: profErr } = await supabase
        .from('user_profiles')
        .update({ is_lifetime_free: isLifetimeFree })
        .eq('id', targetUserId);
      if (profErr) {
        throw new ApiError(500, 'TOGGLE_LIFETIME_FAILED', profErr.message);
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: adminId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'toggle_lifetime_free',
        targetId: targetUserId,
        details: { isLifetimeFree },
      });

      return NextResponse.json({
        success: true,
        userId: targetUserId,
        isLifetimeFree,
        message: isLifetimeFree
          ? 'Accès gratuit à vie activé.'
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

      await recordSuperAdminAudit({
        supabase,
        adminUserId: adminId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'update_workspace_name',
        targetId: workspaceId,
        details: { name },
      });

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

      // Deactivate active subscriptions so the 7-day trial is not shadowed by an active paid row
      const { error: subDeactErr } = await supabase
        .from('subscriptions')
        .update({ status: 'inactive', expires_at: nowIso })
        .eq('workspace_id', workspaceId)
        .eq('status', 'active');
      if (subDeactErr) {
        throw new ApiError(500, 'SUBSCRIPTION_DEACTIVATE_FAILED', subDeactErr.message);
      }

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
          user_id: ctx.ownerUserId,
          event_type: 'superadmin_trial_granted',
          from_plan: 'free',
          to_plan: 'trial_pro',
          metadata: { days, trialEndsAt: trialEndsIso, grantedBy: ctx.ownerEmail },
        });
      } catch {
        // non-blocking
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: adminId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'grant_trial',
        targetId: workspaceId,
        details: { days, trialEndsAt: trialEndsIso },
      });

      return NextResponse.json({
        success: true,
        workspaceId,
        message: `Essai Pro de ${days} jours activé sur cet espace de travail.`,
      });
    }

    if (payload.action === 'expire_workspace') {
      const { workspaceId } = payload;
      const nowIso = new Date().toISOString();
      const { error: subExpErr } = await supabase
        .from('subscriptions')
        .update({ status: 'expired', expires_at: nowIso })
        .eq('workspace_id', workspaceId)
        .eq('status', 'active');
      if (subExpErr) {
        throw new ApiError(500, 'SUBSCRIPTION_EXPIRE_FAILED', subExpErr.message);
      }

      const { error: wsErr } = await supabase
        .from('workspaces')
        .update({
          plan: 'free',
          trial_status: 'expired',
          downgraded_at: nowIso,
        })
        .eq('id', workspaceId);
      if (wsErr) {
        throw new ApiError(500, 'EXPIRE_WORKSPACE_FAILED', wsErr.message);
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
        const { error: dgErr } = await supabase
          .from('user_profiles')
          .update({ role: 'client', session_revoked_at: nowIso })
          .in('id', toDowngrade);
        if (dgErr && (dgErr.code === '42703' || /session_revoked_at/i.test(dgErr.message || ''))) {
          await supabase.from('user_profiles').update({ role: 'client' }).in('id', toDowngrade);
        }
        await supabase
          .from('workspace_members')
          .update({ role: 'client' })
          .eq('workspace_id', workspaceId)
          .in('user_id', toDowngrade);
      }

      try {
        await supabase.from('subscription_events').insert({
          workspace_id: workspaceId,
          user_id: ctx.ownerUserId,
          event_type: 'superadmin_forced_expiration',
          from_plan: 'paid_or_trial',
          to_plan: 'free',
          metadata: { forcedBy: ctx.ownerEmail },
        });
      } catch {
        // non-blocking
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: adminId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'expire_workspace',
        targetId: workspaceId,
        details: { downgradedUsers: toDowngrade.length },
      });

      return NextResponse.json({
        success: true,
        workspaceId,
        message: 'Espace rétrogradé immédiatement en Forfait Gratuit.',
      });
    }

    if (payload.action === 'suspend_workspace') {
      const { workspaceId, suspended, reason } = payload;
      const nowIso = new Date().toISOString();
      const { error: wsErr } = await supabase
        .from('workspaces')
        .update({
          is_suspended: suspended,
          suspended_at: suspended ? nowIso : null,
          suspended_reason: suspended ? reason || 'Suspendu par le Super-Admin' : '',
        })
        .eq('id', workspaceId);

      if (wsErr) {
        throw new ApiError(500, 'SUSPEND_WORKSPACE_FAILED', wsErr.message);
      }

      if (suspended) {
        try {
          const { data: wsMembers } = await supabase
            .from('workspace_members')
            .select('user_id')
            .eq('workspace_id', workspaceId);
          const { data: wsDirect } = await supabase
            .from('user_profiles')
            .select('id')
            .eq('workspace_id', workspaceId)
            .neq('role', 'super_admin');
          const idsToRevoke = new Set<string>();
          for (const m of wsMembers || []) {
            if (m.user_id && m.user_id !== ctx.ownerUserId) idsToRevoke.add(m.user_id);
          }
          for (const p of wsDirect || []) {
            if (p.id && p.id !== ctx.ownerUserId) idsToRevoke.add(p.id);
          }
          if (idsToRevoke.size > 0) {
            await supabase
              .from('user_profiles')
              .update({ session_revoked_at: nowIso })
              .in('id', Array.from(idsToRevoke))
              .neq('role', 'super_admin');
          }
        } catch {
          // non-blocking if column not yet migrated
        }
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: adminId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: suspended ? 'workspace_suspended' : 'workspace_reactivated',
        targetId: workspaceId,
        details: { suspended, reason },
      });

      return NextResponse.json({
        success: true,
        workspaceId,
        suspended,
        message: suspended
          ? 'Espace de travail gelé : tous les accès API/UI de ses membres sont bloqués.'
          : 'Espace de travail réactivé avec succès.',
      });
    }

    if (payload.action === 'update_member_role') {
      const { workspaceId, userId: targetUserId, role } = payload;
      if (ctx.ownerUserId && targetUserId === ctx.ownerUserId) {
        throw new ApiError(403, 'FORBIDDEN', 'Impossible de modifier le rôle du propriétaire.');
      }

      const { data: targetProfile } = await supabase
        .from('user_profiles')
        .select('id, role, email')
        .eq('id', targetUserId)
        .maybeSingle();

      if (!targetProfile) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'Utilisateur introuvable.');
      }
      if (
        targetProfile.role === 'super_admin' ||
        targetProfile.email?.toLowerCase() === ctx.ownerEmail
      ) {
        throw new ApiError(403, 'FORBIDDEN', 'Impossible de modifier le rôle du Super-Admin.');
      }

      const { error: wmErr } = await supabase
        .from('workspace_members')
        .update({ role })
        .eq('workspace_id', workspaceId)
        .eq('user_id', targetUserId);
      if (wmErr) {
        throw new ApiError(500, 'UPDATE_MEMBER_ROLE_FAILED', wmErr.message);
      }

      const nowIso = new Date().toISOString();
      let { error: profErr } = await supabase
        .from('user_profiles')
        .update({ role, session_revoked_at: nowIso })
        .eq('id', targetUserId);
      if (profErr && (profErr.code === '42703' || /session_revoked_at/i.test(profErr.message || ''))) {
        ({ error: profErr } = await supabase
          .from('user_profiles')
          .update({ role })
          .eq('id', targetUserId));
      }
      if (profErr) {
        throw new ApiError(500, 'UPDATE_PROFILE_ROLE_FAILED', profErr.message);
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: adminId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_update_member_role',
        targetId: targetUserId,
        details: { workspaceId, role },
      });

      const roleLabelsFr: Record<string, string> = {
        admin: 'Administrateur',
        manager: 'Gestionnaire',
        editor: 'Éditeur',
        client: 'Client',
      };
      return NextResponse.json({
        success: true,
        workspaceId,
        userId: targetUserId,
        role,
        message: `Rôle du membre mis à jour vers « ${roleLabelsFr[role] || role} ».`,
      });
    }

    if (payload.action === 'revoke_user_sessions') {
      const { userId: targetUserId } = payload;
      const nowIso = new Date().toISOString();

      const { data: targetProfile } = await supabase
        .from('user_profiles')
        .select('id, role, email')
        .eq('id', targetUserId)
        .maybeSingle();

      if (!targetProfile) {
        throw new ApiError(404, 'USER_NOT_FOUND', 'Utilisateur introuvable.');
      }

      const { error: revErr } = await supabase
        .from('user_profiles')
        .update({ session_revoked_at: nowIso })
        .eq('id', targetUserId);
      if (revErr && revErr.code !== '42703' && !/session_revoked_at/i.test(revErr.message || '')) {
        throw new ApiError(500, 'REVOKE_SESSION_FAILED', revErr.message);
      }

      try {
        if (typeof (supabase.auth.admin as any).signOut === 'function') {
          await (supabase.auth.admin as any).signOut(targetUserId, 'global');
        }
      } catch {
        // non-blocking
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: adminId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_revoke_user_sessions',
        targetId: targetUserId,
        details: { email: targetProfile.email || '', revokedAt: nowIso },
      });

      return NextResponse.json({
        success: true,
        userId: targetUserId,
        revokedAt: nowIso,
        message: 'Toutes les sessions actives de cet utilisateur ont été révoquées.',
      });
    }

    throw new ApiError(400, 'BAD_REQUEST', 'Action non supportée.');
  } catch (err) {
    return handleVaultError(err);
  }
}
