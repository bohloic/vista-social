import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, requireWorkspaceRole, requireWorkspaceRoleOrOwner, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { checkWorkspaceQuota, normalizePlanId, PLAN_CATALOG } from '@/lib/plans';
import { requireFeatureEntitlement, syncWorkspaceSubscriptionLifecycle } from '@/lib/entitlements';
import { resolveAppOrigin } from '@/lib/composio';
import { isResendConfigured, sendTeamInviteEmail } from '@/lib/resend';
import { z } from 'zod';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (val?: string | null): val is string => Boolean(val && UUID_REGEX.test(val));

const inviteSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Nom requis (min. 2 caractères)').max(100),
    email: z.string().email('Email valide requis').max(255),
    role: z.enum(['admin', 'manager', 'editor', 'client']).default('editor'),
    workspaceId: z.string().optional(),
    workspace_id: z.string().optional(),
  })
  .strict();

const updateRoleSchema = z
  .object({
    userId: z.string().uuid('User ID UUID valide requis'),
    role: z.enum(['admin', 'manager', 'editor', 'client']).optional(),
    fullName: z.string().trim().min(2, 'Nom requis (min. 2 caractères)').max(100).optional(),
    workspaceId: z.string().optional(),
    workspace_id: z.string().optional(),
  })
  .strict()
  .refine((data) => Boolean(data.role || data.fullName), {
    message: 'Un rôle ou un nom complet à mettre à jour est requis.',
  });

async function resolveTargetWorkspaceId(
  explicitWsId: string | undefined | null,
  user: { id: string; role?: string; workspace_id?: string; workspaceId?: string },
  supabase: ReturnType<typeof getAdminSupabase>
): Promise<string | null> {
  if (isUuid(explicitWsId)) return explicitWsId;
  if (isUuid(user.workspace_id)) return user.workspace_id;
  if (isUuid(user.workspaceId)) return user.workspaceId;

  if (supabase) {
    const { data: profile } = await supabase
      .from('user_profiles')
      .select('workspace_id')
      .eq('id', user.id)
      .maybeSingle();
    if (isUuid(profile?.workspace_id)) {
      return profile.workspace_id;
    }

    const { data: memberRow } = await supabase
      .from('workspace_members')
      .select('workspace_id')
      .eq('user_id', user.id)
      .limit(1)
      .maybeSingle();
    if (isUuid(memberRow?.workspace_id)) {
      return memberRow.workspace_id;
    }

    if (user.role === 'super_admin') {
      const { data: firstWs } = await supabase.from('workspaces').select('id').limit(1).maybeSingle();
      if (isUuid(firstWs?.id)) {
        return firstWs.id;
      }
    }
  }

  return null;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`team_get:${user.id}:${ip}`, { maxTokens: 60, refillRate: 5 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const supabase = getAdminSupabase();
    const { searchParams } = new URL(req.url);
    const queryWsId = searchParams.get('workspaceId') || searchParams.get('workspace_id');
    const targetWsId = await resolveTargetWorkspaceId(queryWsId, user, supabase);

    if (!targetWsId || !supabase) {
      return NextResponse.json({ members: [] });
    }

    await requireWorkspaceRole(user.id, targetWsId, ['super_admin', 'admin', 'manager', 'editor', 'client'], user.role);

    // 1. Query workspace_members
    const { data: members, error } = await supabase
      .from('workspace_members')
      .select('id, role, created_at, user:user_profiles(id, full_name, email, role, avatar_url, is_lifetime_free)')
      .eq('workspace_id', targetWsId)
      .order('created_at', { ascending: true });

    if (error) {
      throw new ApiError('INTERNAL_ERROR', error.message, 500);
    }

    const byUserId = new Map<string, any>();

    for (const m of members || []) {
      const u: any = Array.isArray(m.user) ? m.user[0] : m.user;
      const uid = u?.id || m.id;
      byUserId.set(uid, {
        id: uid,
        full_name: u?.full_name || 'Collaborateur',
        email: u?.email || '',
        role: m.role || u?.role || 'editor',
        avatar_url: u?.avatar_url,
        is_lifetime_free: u?.is_lifetime_free,
        workspace_id: targetWsId,
        created_at: m.created_at,
      });
    }

    // 2. Also include user_profiles directly attached to this workspace
    const { data: directProfiles } = await supabase
      .from('user_profiles')
      .select('id, full_name, email, role, avatar_url, is_lifetime_free, created_at')
      .eq('workspace_id', targetWsId)
      .order('created_at', { ascending: true });

    for (const p of directProfiles || []) {
      if (!byUserId.has(p.id)) {
        byUserId.set(p.id, {
          id: p.id,
          full_name: p.full_name || 'Collaborateur',
          email: p.email || '',
          role: p.role || 'admin',
          avatar_url: p.avatar_url,
          is_lifetime_free: p.is_lifetime_free,
          workspace_id: targetWsId,
          created_at: p.created_at,
        });
      }
    }

    const membersList = Array.from(byUserId.values());
    const entitlements = await syncWorkspaceSubscriptionLifecycle({
      supabase,
      workspaceId: targetWsId,
      userId: user.id,
      role: user.role,
      isLifetimeFree: user.isLifetimeFree,
    });
    const planId = normalizePlanId(entitlements.effectivePlan);
    const limit = entitlements.limits.teamMembers;
    const current = membersList.length;
    const remaining = limit === null ? null : Math.max(0, limit - current);

    return NextResponse.json({
      members: membersList,
      quota: {
        current,
        limit,
        remaining,
        plan: planId,
        planName: PLAN_CATALOG[planId].name,
        badgeLabel: entitlements.badgeLabel,
        isTrialActive: entitlements.isTrialActive,
        canInvite: entitlements.features.team_management && (limit === null || current < limit),
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`team_invite:${user.id}:${ip}`, { maxTokens: 20, refillRate: 2 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = inviteSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides', issues: parsed.error.issues },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError('DATABASE_UNAVAILABLE', 'Database unreachable', 503);
    }

    const { fullName, email, role, workspaceId, workspace_id } = parsed.data;
    const targetWsId = await resolveTargetWorkspaceId(workspaceId || workspace_id, user, supabase);

    if (!targetWsId) {
      throw new ApiError(422, 'MISSING_WORKSPACE', 'Aucun espace de travail actif trouvé pour votre compte.');
    }

    // RBAC & Entitlement: requires active trial or paid team_management entitlement
    await requireFeatureEntitlement({
      supabase,
      user,
      workspaceId: targetWsId,
      feature: 'team_management',
    });

    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId: targetWsId,
      allowedRoles: ['super_admin', 'admin'],
      currentUserRole: user.role,
    });

    // Never allow assigning super_admin through workspace team endpoints
    if (role === 'admin' && user.role !== 'super_admin' && user.role !== 'admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Le rôle Admin PME nécessite un abonnement actif.');
    }

    // Check if user already exists in user_profiles
    const cleanEmail = email.toLowerCase().trim();
    const { data: existingUser } = await supabase
      .from('user_profiles')
      .select('id, full_name, email, role, workspace_id')
      .eq('email', cleanEmail)
      .maybeSingle();

    let alreadyInWorkspace = false;
    if (existingUser?.id) {
      if (existingUser.workspace_id === targetWsId) {
        alreadyInWorkspace = true;
      } else {
        const { data: existingMember } = await supabase
          .from('workspace_members')
          .select('id')
          .eq('workspace_id', targetWsId)
          .eq('user_id', existingUser.id)
          .maybeSingle();
        alreadyInWorkspace = Boolean(existingMember?.id);
      }
    }

    if (!alreadyInWorkspace) {
      const quota = await checkWorkspaceQuota({
        supabase,
        workspaceId: targetWsId,
        resource: 'team_members',
        isLifetimeFree: user.isLifetimeFree,
        role: user.role,
        userId: user.id,
      });
      if (!quota.allowed) {
        return NextResponse.json(
          {
            success: false,
            code: 'PLAN_LIMIT_REACHED',
            error: quota.message,
            current: quota.current,
            limit: quota.limit,
            upgradeUrl: quota.upgradeUrl,
          },
          { status: 402 }
        );
      }
    }

    let targetUserId = existingUser?.id;

    if (!targetUserId) {
      // 1. Create or locate in Supabase Auth so user_profiles foreign key to auth.users(id) succeeds
      try {
        const tempPassword = `Pulse!${crypto.randomBytes(12).toString('hex')}9A`;
        const { data: createdAuth, error: authErr } = await supabase.auth.admin.createUser({
          email: cleanEmail,
          password: tempPassword,
          email_confirm: true,
          user_metadata: {
            full_name: fullName,
            role,
            workspace_id: targetWsId,
          },
        });

        if (!authErr && createdAuth?.user?.id) {
          targetUserId = createdAuth.user.id;
        } else {
          const { data: listData } = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 });
          const foundAuth = listData?.users?.find((u) => u.email?.toLowerCase() === cleanEmail);
          if (foundAuth?.id) {
            targetUserId = foundAuth.id;
          }
        }
      } catch {
        // Fallback if auth.admin is unavailable
      }

      if (!targetUserId) {
        targetUserId = crypto.randomUUID();
      }

      const { data: newUser, error: insertError } = await supabase
        .from('user_profiles')
        .upsert(
          {
            id: targetUserId,
            full_name: fullName,
            email: cleanEmail,
            role,
            workspace_id: targetWsId,
            is_lifetime_free: false,
          },
          { onConflict: 'id' }
        )
        .select('id, full_name, email, role, workspace_id')
        .single();

      if (insertError) {
        throw new ApiError('BAD_REQUEST', insertError.message, 400);
      }
      targetUserId = newUser.id;
    } else {
      if (existingUser?.role === 'super_admin') {
        throw new ApiError(403, 'FORBIDDEN', 'Impossible de modifier le compte propriétaire Super-Admin via la gestion d’équipe.');
      }
      // Update existing profile's role & attach workspace if unassigned so member inherits plan benefits immediately
      const existingUpdates: Record<string, unknown> = {
        role,
        full_name: fullName,
        session_revoked_at: new Date().toISOString(),
      };
      if (!existingUser?.workspace_id) {
        existingUpdates.workspace_id = targetWsId;
      }
      const { error: updProfErr } = await supabase
        .from('user_profiles')
        .update(existingUpdates)
        .eq('id', targetUserId);
      if (
        updProfErr &&
        (updProfErr.code === '42703' || /session_revoked_at/i.test(updProfErr.message || ''))
      ) {
        delete existingUpdates.session_revoked_at;
        await supabase.from('user_profiles').update(existingUpdates).eq('id', targetUserId);
      }
    }

    // Upsert into workspace_members
    await supabase.from('workspace_members').upsert(
      {
        workspace_id: targetWsId,
        user_id: targetUserId,
        role,
      },
      { onConflict: 'workspace_id,user_id' }
    );

    let emailSent = false;
    if (isResendConfigured()) {
      try {
        const [{ data: wsRow }, { data: inviterRow }] = await Promise.all([
          supabase.from('workspaces').select('name').eq('id', targetWsId).maybeSingle(),
          supabase.from('user_profiles').select('full_name').eq('id', user.id).maybeSingle(),
        ]);
        const minuteBucket = Math.floor(Date.now() / 60000);
        const inviteMail = await sendTeamInviteEmail({
          to: cleanEmail,
          inviteeName: fullName,
          inviterName: inviterRow?.full_name || user.email,
          workspaceName: wsRow?.name || 'PulseSocial',
          role,
          loginUrl: `${resolveAppOrigin(req)}/login`,
          idempotencyKey: `team-invite-${targetWsId}-${targetUserId}-${minuteBucket}`,
        });
        emailSent = inviteMail.ok;
      } catch {
        // Non-blocking: team member is persisted even if email send fails
      }
    }

    return NextResponse.json({
      success: true,
      emailSent,
      message: `Membre ${fullName} invité avec succès avec le rôle ${role}.`,
      member: { id: targetUserId, email: cleanEmail, full_name: fullName, role, workspace_id: targetWsId },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`team_patch:${user.id}:${ip}`, { maxTokens: 20, refillRate: 2 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = updateRoleSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides' },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) throw new ApiError('DATABASE_UNAVAILABLE', 'Database unreachable', 503);

    const { userId, role, fullName, workspaceId, workspace_id } = parsed.data;
    const targetWsId = await resolveTargetWorkspaceId(workspaceId || workspace_id, user, supabase);

    if (!targetWsId) {
      throw new ApiError(422, 'MISSING_WORKSPACE', 'Aucun espace de travail actif trouvé');
    }

    // RBAC & Entitlement: super_admin, admin, or active Trial owner
    await requireFeatureEntitlement({
      supabase,
      user,
      workspaceId: targetWsId,
      feature: 'team_management',
    });
    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId: targetWsId,
      allowedRoles: ['super_admin', 'admin'],
      currentUserRole: user.role,
    });

    if (role === 'admin' && user.role !== 'super_admin' && user.role !== 'admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Le rôle Admin PME nécessite un abonnement actif.');
    }

    const { data: targetProfile } = await supabase
      .from('user_profiles')
      .select('role')
      .eq('id', userId)
      .maybeSingle();

    if (targetProfile?.role === 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Impossible de modifier le rôle du Super-Admin depuis l’outil SaaS.');
    }

    let updatedMember: Record<string, unknown> | null = null;
    if (role) {
      const { data: updated, error } = await supabase
        .from('workspace_members')
        .upsert(
          {
            workspace_id: targetWsId,
            user_id: userId,
            role,
          },
          { onConflict: 'workspace_id,user_id' }
        )
        .select('id, workspace_id, user_id, role, created_at')
        .single();

      if (error) {
        throw new ApiError('INTERNAL_ERROR', error.message, 500);
      }
      updatedMember = updated;
    }

    const profileUpdates: Record<string, unknown> = {};
    if (role) {
      profileUpdates.role = role;
      profileUpdates.session_revoked_at = new Date().toISOString();
    }
    if (fullName) profileUpdates.full_name = fullName;
    if (Object.keys(profileUpdates).length > 0) {
      const { error: profErr } = await supabase
        .from('user_profiles')
        .update(profileUpdates)
        .eq('id', userId);
      if (
        profErr &&
        'session_revoked_at' in profileUpdates &&
        (profErr.code === '42703' || /session_revoked_at/i.test(profErr.message || ''))
      ) {
        const fallbackUpdates = { ...profileUpdates };
        delete fallbackUpdates.session_revoked_at;
        await supabase.from('user_profiles').update(fallbackUpdates).eq('id', userId);
      }
    }

    return NextResponse.json({
      success: true,
      message: 'Membre mis à jour avec succès.',
      member: updatedMember || { user_id: userId, workspace_id: targetWsId, ...profileUpdates },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`team_delete:${user.id}:${ip}`, { maxTokens: 10, refillRate: 1 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) throw new ApiError('DATABASE_UNAVAILABLE', 'Database unreachable', 503);

    const { searchParams } = new URL(req.url);
    const targetUserId = searchParams.get('userId');
    const explicitWsId = searchParams.get('workspaceId') || searchParams.get('workspace_id');
    const targetWsId = await resolveTargetWorkspaceId(explicitWsId, user, supabase);

    if (!targetUserId || !targetWsId) {
      throw new ApiError('BAD_REQUEST', 'userId et workspaceId requis', 400);
    }

    // RBAC check (allow owner to remove collaborators even after downgrade)
    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId: targetWsId,
      allowedRoles: ['super_admin', 'admin'],
      currentUserRole: user.role,
    });

    // Prevent self-lockout
    if (targetUserId === user.id) {
      throw new ApiError('BAD_REQUEST', 'Vous ne pouvez pas vous retirer vous-même de votre propre espace', 400);
    }

    // Prevent non-super_admin from removing a super_admin
    const { data: targetProfile } = await supabase
      .from('user_profiles')
      .select('role, workspace_id')
      .eq('id', targetUserId)
      .maybeSingle();

    if (targetProfile?.role === 'super_admin') {
      throw new ApiError('FORBIDDEN', 'Impossible de retirer le compte propriétaire Super-Admin.', 403);
    }

    const { error } = await supabase
      .from('workspace_members')
      .delete()
      .eq('workspace_id', targetWsId)
      .eq('user_id', targetUserId);

    if (error) {
      throw new ApiError('INTERNAL_ERROR', error.message, 500);
    }

    // Check remaining memberships to decide whether user falls back to another workspace
    // or resets to a completely clean detached standalone user (fresh user state)
    const nowIso = new Date().toISOString();
    const { data: remainingMemberships } = await supabase
      .from('workspace_members')
      .select('workspace_id, role')
      .eq('user_id', targetUserId)
      .order('created_at', { ascending: true })
      .limit(1);

    const nextMembership =
      Array.isArray(remainingMemberships) && remainingMemberships.length > 0
        ? remainingMemberships[0]
        : null;

    if (nextMembership?.workspace_id) {
      const nextWsId = nextMembership.workspace_id;
      const nextRole = nextMembership.role || 'client';
      const { error: updErr } = await supabase
        .from('user_profiles')
        .update({
          workspace_id: nextWsId,
          role: nextRole === 'super_admin' ? 'client' : nextRole,
          session_revoked_at: nowIso,
        })
        .eq('id', targetUserId);
      if (updErr && (updErr.code === '42703' || /session_revoked_at/i.test(updErr.message || ''))) {
        await supabase
          .from('user_profiles')
          .update({
            workspace_id: nextWsId,
            role: nextRole === 'super_admin' ? 'client' : nextRole,
          })
          .eq('id', targetUserId);
      }
    } else {
      // Zero remaining memberships: detach cleanly and reset privileges to fresh standalone user
      const fullReset = {
        workspace_id: null,
        role: 'client',
        onboarding_completed: false,
        session_revoked_at: nowIso,
      };
      const { error: resetErr } = await supabase
        .from('user_profiles')
        .update(fullReset)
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
    }

    try {
      if (typeof (supabase.auth.admin as any).signOut === 'function') {
        await (supabase.auth.admin as any).signOut(targetUserId, 'global');
      }
    } catch {
      // non-blocking
    }

    return NextResponse.json({
      success: true,
      detached: !nextMembership?.workspace_id,
      message: nextMembership?.workspace_id
        ? 'Membre retiré de cet espace avec succès.'
        : "Membre retiré avec succès. Il n'appartient plus à aucune équipe ni aucun workspace.",
    });
  } catch (err) {
    return handleApiError(err);
  }
}
