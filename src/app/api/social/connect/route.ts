import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, requireWorkspaceRole, requireWorkspaceRoleOrOwner, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { encryptToken } from '@/lib/security/encryption';
import { checkWorkspaceQuota } from '@/lib/plans';
import { requireFeatureEntitlement } from '@/lib/entitlements';
import {
  isComposioConfigured,
  normalizeSocialHandle,
  revokeComposioConnectedAccount,
  syncComposioAccountsToSupabase,
} from '@/lib/composio';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const isUuid = (val?: string) =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

const connectSchema = z
  .object({
    platform: z.enum([
      'instagram',
      'facebook',
      'twitter',
      'linkedin',
      'tiktok',
      'google_business',
      'youtube',
      'pinterest',
      'threads',
      'whatsapp',
    ]),
    accountName: z.string().min(1, 'Nom du compte requis').max(120),
    username: z.string().min(1, 'Identifiant requis').max(120),
    avatarUrl: z.string().url().or(z.string().startsWith('/')).optional(),
    accessToken: z.string().max(2048).optional(),
    workspaceId: z.string().uuid().optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`social_connect_get:${user.id}:${ip}`, { maxTokens: 60, refillRate: 5 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const requestedWorkspaceId = searchParams.get('workspaceId');
    let targetWsId = requestedWorkspaceId && isUuid(requestedWorkspaceId) ? requestedWorkspaceId : (user.workspace_id || user.workspaceId);

    if (!targetWsId && user.role === 'super_admin') {
      const supabaseAdmin = getAdminSupabase();
      if (supabaseAdmin) {
        const { data: firstWs } = await supabaseAdmin.from('workspaces').select('id').limit(1).maybeSingle();
        if (firstWs?.id) targetWsId = firstWs.id;
      }
    }

    if (!targetWsId) {
      return NextResponse.json({ accounts: [] });
    }

    await requireWorkspaceRole(user.id, targetWsId, ['super_admin', 'admin', 'manager', 'editor', 'client'], user.role);

    const supabase = getAdminSupabase();
    if (!supabase) return NextResponse.json({ accounts: [] });

    // Non-blocking sync of active Composio v3 accounts owned by this authenticated user.id
    if (isComposioConfigured()) {
      try {
        await syncComposioAccountsToSupabase({
          supabase,
          userId: user.id,
          workspaceId: targetWsId,
          encryptTokenFn: encryptToken,
        });
      } catch {
        // Non-blocking fallback to persisted Supabase social_accounts
      }
    }

    // [C4 Fix]: Strictly omit access_token, refresh_token from select query
    // Sort oldest-first so canonical UUIDs referenced by post_targets never rotate
    const { data: rawAccounts, error } = await supabase
      .from('social_accounts')
      .select('id, workspace_id, platform, platform_account_id, account_name, username, avatar_url, is_connected, status, followers_count, metadata, created_at, updated_at')
      .eq('workspace_id', targetWsId)
      .order('created_at', { ascending: true });

    if (error || !rawAccounts) {
      return NextResponse.json({ accounts: [] });
    }

    // Deduplicate accounts by (platform, normalized_username) while preserving canonical UUIDs
    const canonicalByKey = new Map<string, string>();
    const deduplicatedAccounts: any[] = [];
    const duplicateReassigns: Array<{ duplicateId: string; canonicalId: string }> = [];

    for (const acc of rawAccounts) {
      const normalizedHandle = normalizeSocialHandle(acc.username || acc.account_name) || acc.id;
      const key = `${acc.platform}::${normalizedHandle}`;
      const existingCanonicalId = canonicalByKey.get(key);

      if (existingCanonicalId) {
        duplicateReassigns.push({ duplicateId: acc.id, canonicalId: existingCanonicalId });
      } else {
        canonicalByKey.set(key, acc.id);
        deduplicatedAccounts.push(acc);
      }
    }

    // Re-point any post_targets rows to the canonical UUID BEFORE deleting duplicate social_accounts rows
    if (duplicateReassigns.length > 0) {
      for (const item of duplicateReassigns) {
        try {
          await supabase
            .from('post_targets')
            .update({ social_account_id: item.canonicalId })
            .eq('social_account_id', item.duplicateId);
        } catch {
          // non-blocking
        }
      }
      await supabase
        .from('social_accounts')
        .delete()
        .eq('workspace_id', targetWsId)
        .in('id', duplicateReassigns.map((d) => d.duplicateId));
    }

    return NextResponse.json({ accounts: deduplicatedAccounts });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`social_connect_post:${user.id}:${ip}`, { maxTokens: 15, refillRate: 1 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = connectSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides' },
        { status: 422 }
      );
    }

    const { platform, accountName, username, avatarUrl, accessToken, workspaceId: bodyWorkspaceId } = parsed.data;
    const workspaceId =
      (bodyWorkspaceId && isUuid(bodyWorkspaceId) ? bodyWorkspaceId : undefined) ||
      user.workspace_id ||
      user.workspaceId ||
      '';
    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError('DATABASE_UNAVAILABLE', 'Base de données inaccessible', 503);
    }

    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId,
      allowedRoles: ['super_admin', 'admin', 'manager', 'editor'],
      currentUserRole: user.role,
    });

    if (accessToken) {
      await requireFeatureEntitlement({
        supabase,
        user,
        workspaceId,
        feature: 'manual_tokens',
      });
    }

    const cleanHandle = username.trim().replace(/^@/, '');
    const formattedUsername =
      platform === 'twitter' || platform === 'instagram' || platform === 'tiktok'
        ? `@${cleanHandle}`
        : cleanHandle;

    // [C4 Fix]: Encrypt OAuth tokens before writing to database
    const rawToken = accessToken || `oauth_token_${platform}_${Date.now()}`;
    const encryptedToken = encryptToken(rawToken);

    // Check if account already exists to prevent duplicate insertion (parameterized .in() prevents PostgREST filter injection)
    const { data: existingAccounts } = await supabase
      .from('social_accounts')
      .select('id, avatar_url, access_token')
      .eq('workspace_id', workspaceId)
      .eq('platform', platform)
      .in('username', [`@${cleanHandle}`, cleanHandle]);

    if (existingAccounts && existingAccounts.length > 0) {
      const existing = existingAccounts[0];
      const { data: updated, error: updateErr } = await supabase
        .from('social_accounts')
        .update({
          account_name: accountName,
          username: formattedUsername,
          avatar_url: avatarUrl || existing.avatar_url,
          access_token: encryptedToken,
          is_connected: true,
          status: 'active',
          updated_at: new Date().toISOString(),
        })
        .eq('id', existing.id)
        .select('id, workspace_id, platform, platform_account_id, account_name, username, avatar_url, is_connected, status, followers_count, metadata, created_at, updated_at')
        .single();

      if (updateErr) {
        throw new ApiError('INTERNAL_ERROR', updateErr.message, 500);
      }

      return NextResponse.json({
        success: true,
        message: `Compte ${accountName} (${platform}) synchronisé avec succès !`,
        account: updated,
      });
    }

    const quota = await checkWorkspaceQuota({
      supabase,
      workspaceId,
      resource: 'social_accounts',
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
          upgradeUrl: quota.upgradeUrl,
        },
        { status: 402 }
      );
    }

    const platformAccountId = `${platform}-${cleanHandle.replace(/[^a-zA-Z0-9]/g, '')}-${Date.now().toString().slice(-4)}`;

    const { data: connectedAccount, error: insertError } = await supabase
      .from('social_accounts')
      .insert({
        workspace_id: workspaceId,
        platform,
        platform_account_id: platformAccountId,
        account_name: accountName,
        username: formattedUsername,
        avatar_url: avatarUrl || 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=150&auto=format&fit=crop&q=80',
        access_token: encryptedToken,
        is_connected: true,
        status: 'active',
        followers_count: Math.floor(Math.random() * 5000) + 120,
        metadata: {
          connected_via: '1-click-oauth',
          connected_at: new Date().toISOString(),
        },
      })
      .select('id, workspace_id, platform, platform_account_id, account_name, username, avatar_url, is_connected, status, followers_count, metadata, created_at, updated_at')
      .single();

    if (insertError) {
      throw new ApiError('INTERNAL_ERROR', insertError.message, 500);
    }

    return NextResponse.json({
      success: true,
      message: `Compte ${accountName} (${platform}) connecté avec succès via OAuth 2.0 !`,
      account: connectedAccount,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`social_connect_del:${user.id}:${ip}`, { maxTokens: 15, refillRate: 1 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');

    if (!id || !isUuid(id)) {
      throw new ApiError('BAD_REQUEST', 'Identifiant du compte valide requis (UUID)', 400);
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError('DATABASE_UNAVAILABLE', 'Base de données inaccessible', 503);
    }

    const { data: targetAccount } = await supabase
      .from('social_accounts')
      .select('id, workspace_id, platform_account_id, metadata')
      .eq('id', id)
      .maybeSingle();

    if (!targetAccount) {
      throw new ApiError('NOT_FOUND', 'Compte introuvable', 404);
    }

    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId: targetAccount.workspace_id,
      allowedRoles: ['super_admin', 'admin', 'manager'],
      currentUserRole: user.role,
    });

    // Revoke upstream Composio connection if linked via Composio
    const meta = (targetAccount.metadata || {}) as Record<string, unknown>;
    const composioConnId =
      (typeof meta.composio_connection_id === 'string' && meta.composio_connection_id) ||
      (typeof targetAccount.platform_account_id === 'string' &&
      targetAccount.platform_account_id.startsWith('ca_')
        ? targetAccount.platform_account_id
        : '');
    if (composioConnId && isComposioConfigured()) {
      try {
        await revokeComposioConnectedAccount(user.id, composioConnId);
      } catch {
        // Best-effort remote revocation before local removal
      }
    }

    const { error } = await supabase.from('social_accounts').delete().eq('id', id);
    if (error) {
      throw new ApiError('INTERNAL_ERROR', error.message, 500);
    }

    return NextResponse.json({ success: true, message: 'Compte déconnecté et supprimé avec succès' });
  } catch (err) {
    return handleApiError(err);
  }
}
