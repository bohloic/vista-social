import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, requireWorkspaceRole, requireWorkspaceRoleOrOwner, handleApiError, ApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { postCreateSchema, postUpdateSchema } from '@/lib/post-validation';
import { reconcilePostTargets, type WorkspaceAccountSummary } from '@/lib/social-publish-helpers';
import { publishPostToSocialAccounts, PublishExecutionReport } from '@/lib/social-publisher';
import { checkWorkspaceQuota } from '@/lib/plans';
import { Post } from '@/lib/types';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function resolvePostExecutionOutcome(
  requestedStatus: string,
  publishReport: PublishExecutionReport | null
): {
  finalStatus: Post['status'];
  errorMessage: string | null;
  warningMessage: string | null;
  publishedAt: string | null;
} {
  if (requestedStatus !== 'published' || !publishReport) {
    return {
      finalStatus: requestedStatus as Post['status'],
      errorMessage: null,
      warningMessage: null,
      publishedAt: null,
    };
  }

  if (publishReport.attempted === 0) {
    return {
      finalStatus: 'scheduled',
      errorMessage: null,
      warningMessage:
        'Aucun compte OAuth connecté pour ce réseau. Publication enregistrée en file d’attente : connectez votre compte dans Paramètres → OAuth 1-Clic pour publier en direct.',
      publishedAt: null,
    };
  }

  const failures = publishReport.results
    .filter((r) => !r.ok)
    .map((r) => `${r.platform.toUpperCase()} (${r.accountName}) : ${r.error || 'Échec'}`);

  if (publishReport.publishedCount === 0) {
    return {
      finalStatus: 'failed',
      errorMessage: failures.join(' | ') || 'Échec de publication sur le réseau cible.',
      warningMessage: null,
      publishedAt: null,
    };
  }

  const warnings = publishReport.results
    .filter((r) => Boolean(r.warning))
    .map((r) => `${r.platform.toUpperCase()} (${r.accountName}) : ${r.warning}`);

  const warningParts = [
    ...(failures.length > 0 ? [`Certains réseaux ont échoué : ${failures.join(' | ')}`] : []),
    ...warnings,
  ];

  return {
    finalStatus: 'published',
    errorMessage: failures.length > 0 ? `Partiellement publié : ${failures.join(' | ')}` : null,
    warningMessage: warningParts.length > 0 ? warningParts.join(' | ') : null,
    publishedAt: new Date().toISOString(),
  };
}

export async function GET(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);
    const { searchParams } = new URL(req.url);
    let rawWorkspaceId = searchParams.get('workspace_id') || user.workspaceId || user.workspace_id;

    if (!rawWorkspaceId && user.role === 'super_admin' && supabase) {
      const { data: firstWs } = await supabase.from('workspaces').select('id').limit(1).maybeSingle();
      if (firstWs?.id) {
        rawWorkspaceId = firstWs.id;
      }
    }

    if (!rawWorkspaceId) {
      throw new ApiError(400, 'MISSING_WORKSPACE_ID', 'Le paramètre workspace_id est obligatoire');
    }

    const parsedWs = z.string().uuid('workspace_id invalide (format UUID attendu)').safeParse(rawWorkspaceId);
    if (!parsedWs.success) {
      throw new ApiError(422, 'INVALID_WORKSPACE_ID', 'workspace_id invalide');
    }
    const workspaceId = parsedWs.data;

    await requireWorkspaceRole(
      supabase,
      user.id,
      workspaceId,
      ['super_admin', 'admin', 'manager', 'editor', 'client'],
      user.role
    );

    if (!supabase) {
      return NextResponse.json({ posts: [], pagination: { total: 0, limit: 50, offset: 0 } });
    }

    const limit = Math.min(Number(searchParams.get('limit') || 50), 100);
    const offset = Math.max(Number(searchParams.get('offset') || 0), 0);

    const { data: posts, error, count } = await supabase
      .from('posts')
      .select('*', { count: 'exact' })
      .eq('workspace_id', workspaceId)
      .order('created_at', { ascending: false })
      .range(offset, offset + limit - 1);

    if (error) {
      throw new ApiError(500, 'DATABASE_ERROR', 'Impossible de récupérer les posts');
    }

    // Load relational post_targets and current workspace social_accounts to resolve/reconcile targets reliably
    const postIds = (posts || []).map((p: any) => p.id).filter(Boolean);
    const relationalTargetsByPost = new Map<string, string[]>();
    const [ptRes, wsAccRes] = await Promise.all([
      postIds.length > 0
        ? supabase.from('post_targets').select('post_id, social_account_id').in('post_id', postIds)
        : Promise.resolve({ data: [] as any[] }),
      supabase
        .from('social_accounts')
        .select('id, platform, account_name, is_connected')
        .eq('workspace_id', workspaceId),
    ]);

    for (const row of ptRes.data || []) {
      if (row?.post_id && row?.social_account_id) {
        const list = relationalTargetsByPost.get(row.post_id) || [];
        if (!list.includes(row.social_account_id)) {
          list.push(row.social_account_id);
        }
        relationalTargetsByPost.set(row.post_id, list);
      }
    }

    const workspaceAccounts = (wsAccRes.data || []) as WorkspaceAccountSummary[];

    const formattedPosts: Post[] = (posts || []).map((p: any) => {
      const ccTargets = Array.isArray(p.channel_customizations?.target_accounts)
        ? p.channel_customizations.target_accounts
        : [];
      const ccPlatforms = Array.isArray(p.channel_customizations?.target_platforms)
        ? p.channel_customizations.target_platforms
        : [];
      const ccSnapshots = Array.isArray(p.channel_customizations?.target_snapshots)
        ? p.channel_customizations.target_snapshots
        : [];
      const relTargets = relationalTargetsByPost.get(p.id) || [];
      const rawTargets = Array.isArray(p.target_accounts) ? p.target_accounts : [];
      const mergedTargets = Array.from(new Set([...rawTargets, ...ccTargets, ...relTargets]));

      const reconciled = reconcilePostTargets({
        rawTargets: mergedTargets,
        targetPlatforms: ccPlatforms,
        workspaceAccounts,
      });

      return {
        id: p.id,
        workspace_id: p.workspace_id,
        author_name: p.author_name || 'Pulse CM',
        content: p.content,
        post_type: p.post_type,
        media_urls: p.media_urls || [],
        status: p.status,
        scheduled_for: p.scheduled_for || p.created_at,
        published_at: p.published_at || undefined,
        error_message: p.error_message || undefined,
        tags: p.tags || [],
        first_comment: p.first_comment || undefined,
        target_accounts: reconciled.targetAccounts,
        target_platforms: reconciled.targetPlatforms,
        target_snapshots:
          reconciled.resolvedSnapshots.length > 0 ? reconciled.resolvedSnapshots : ccSnapshots,
        created_at: p.created_at,
      };
    });

    return NextResponse.json({
      posts: formattedPosts,
      pagination: { total: count ?? formattedPosts.length, limit, offset },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);

    const rl = checkRateLimit(`post:${user.id}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Limite de requêtes atteinte. Veuillez patienter.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    if (
      (!body?.workspace_id || body.workspace_id === '00000000-0000-0000-0000-000000000000') &&
      (user.workspaceId || user.workspace_id)
    ) {
      body.workspace_id = user.workspaceId || user.workspace_id;
    }
    const validated = postCreateSchema.parse(body);

    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId: validated.workspace_id,
      allowedRoles: ['super_admin', 'admin', 'manager', 'editor'],
      currentUserRole: user.role,
    });

    if (supabase) {
      const quota = await checkWorkspaceQuota({
        supabase,
        workspaceId: validated.workspace_id,
        resource: 'posts',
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
    }

    if (!supabase) {
      const fallbackPost: Post = {
        id: `post-${Date.now()}`,
        workspace_id: validated.workspace_id,
        author_name: validated.author_name,
        content: validated.content,
        post_type: validated.post_type,
        media_urls: validated.media_urls,
        status: validated.status,
        scheduled_for: validated.scheduled_for,
        published_at: validated.published_at || undefined,
        first_comment: validated.first_comment || undefined,
        target_accounts: validated.target_accounts,
        tags: validated.tags,
        created_at: new Date().toISOString(),
      };
      return NextResponse.json({ post: fallbackPost }, { status: 201 });
    }

    // Load workspace accounts to reconcile & persist canonical target_accounts, target_platforms, and target_snapshots
    const { data: wsAccountsRaw } = await supabase
      .from('social_accounts')
      .select('id, platform, account_name, is_connected')
      .eq('workspace_id', validated.workspace_id);
    const workspaceAccounts = (wsAccountsRaw || []) as WorkspaceAccountSummary[];
    const reconciled = reconcilePostTargets({
      rawTargets: validated.target_accounts,
      workspaceAccounts,
    });
    const effectivePostTargets =
      reconciled.targetAccounts.length > 0 ? reconciled.targetAccounts : validated.target_accounts;

    // Execute real social publishing immediately when status === 'published'
    let publishReport: PublishExecutionReport | null = null;
    if (validated.status === 'published') {
      publishReport = await publishPostToSocialAccounts({
        supabase,
        userId: user.id,
        workspaceId: validated.workspace_id,
        content: validated.content,
        firstComment: validated.first_comment,
        mediaUrls: validated.media_urls,
        targetAccountIds: effectivePostTargets,
        targetPlatforms: reconciled.targetPlatforms,
        postType: validated.post_type,
      });
    }

    const outcome = resolvePostExecutionOutcome(validated.status, publishReport);

    const { data: inserted, error: insertError } = await supabase
      .from('posts')
      .insert({
        workspace_id: validated.workspace_id,
        author_name: validated.author_name,
        content: validated.content,
        post_type: validated.post_type,
        media_urls: validated.media_urls,
        status: outcome.finalStatus,
        scheduled_for: validated.scheduled_for,
        ...(outcome.publishedAt || validated.published_at
          ? { published_at: outcome.publishedAt || validated.published_at }
          : {}),
        ...(outcome.errorMessage ? { error_message: outcome.errorMessage } : {}),
        first_comment: validated.first_comment || null,
        tags: validated.tags || [],
        channel_customizations: {
          target_accounts: effectivePostTargets,
          target_platforms: reconciled.targetPlatforms,
          target_snapshots: reconciled.resolvedSnapshots,
        },
      })
      .select(
        'id, workspace_id, author_name, content, post_type, media_urls, status, scheduled_for, published_at, error_message, tags, first_comment, channel_customizations, created_at'
      )
      .single();

    if (insertError || !inserted) {
      throw new ApiError(500, 'POST_CREATION_FAILED', 'Échec de création du post en base de données');
    }

    const uuidTargets = effectivePostTargets.filter((id) => UUID_REGEX.test(id));
    if (uuidTargets.length > 0) {
      try {
        await supabase.from('post_targets').insert(
          uuidTargets.map((socialAccountId) => {
            const r = publishReport?.results.find((item) => item.accountId === socialAccountId);
            return {
              post_id: inserted.id,
              social_account_id: socialAccountId,
              status: r ? (r.ok ? 'published' : 'failed') : 'pending',
              platform_post_id: r?.platformPostId || null,
              platform_post_url: r?.platformPostUrl || null,
              published_at: r?.ok ? new Date().toISOString() : null,
              error_details: r?.error || null,
            };
          })
        );
      } catch {
        // non-blocking
      }
    }

    const post: Post = {
      id: inserted.id,
      workspace_id: inserted.workspace_id,
      author_name: inserted.author_name,
      content: inserted.content,
      post_type: inserted.post_type,
      media_urls: inserted.media_urls || [],
      status: inserted.status,
      scheduled_for: inserted.scheduled_for,
      published_at: inserted.published_at || undefined,
      error_message: inserted.error_message || undefined,
      tags: inserted.tags || [],
      first_comment: inserted.first_comment || undefined,
      target_accounts: effectivePostTargets,
      target_platforms: reconciled.targetPlatforms,
      target_snapshots: reconciled.resolvedSnapshots,
      created_at: inserted.created_at,
    };

    return NextResponse.json(
      {
        post,
        publishReport,
        publishFailed: outcome.finalStatus === 'failed',
        warning: outcome.warningMessage,
        error: outcome.finalStatus === 'failed' ? outcome.errorMessage : undefined,
      },
      { status: 201 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);
    const rl = checkRateLimit(`post:${user.id}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Limite de requêtes atteinte. Veuillez patienter.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const validated = postUpdateSchema.parse(body);

    if (!supabase) {
      return NextResponse.json({ post: validated, success: true });
    }

    const { data: existingPost } = await supabase
      .from('posts')
      .select('id, workspace_id, content, post_type, first_comment, media_urls, status, channel_customizations')
      .eq('id', validated.id)
      .maybeSingle();

    if (!existingPost) {
      throw new ApiError(404, 'POST_NOT_FOUND', 'Publication introuvable');
    }

    const { id, target_accounts: nextTargets, ...otherUpdates } = validated;
    const updateKeys = Object.keys({ ...otherUpdates, ...(nextTargets ? { target_accounts: nextTargets } : {}) });
    const isClientApprovalOnly =
      updateKeys.length === 1 &&
      updateKeys[0] === 'status' &&
      ['approved', 'draft', 'needs_approval'].includes(String(otherUpdates.status));

    const allowedUpdateRoles: ('super_admin' | 'admin' | 'manager' | 'editor' | 'client')[] = isClientApprovalOnly
      ? ['super_admin', 'admin', 'manager', 'editor', 'client']
      : ['super_admin', 'admin', 'manager', 'editor'];

    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId: existingPost.workspace_id,
      allowedRoles: allowedUpdateRoles,
      currentUserRole: user.role,
    });

    // Resolve complete target_accounts list (explicit > channel_customizations > post_targets)
    const existingCcTargets = Array.isArray((existingPost as any)?.channel_customizations?.target_accounts)
      ? ((existingPost as any).channel_customizations.target_accounts as string[])
      : [];
    const existingCcPlatforms = Array.isArray((existingPost as any)?.channel_customizations?.target_platforms)
      ? ((existingPost as any).channel_customizations.target_platforms as string[])
      : [];

    const [{ data: ptRows }, { data: wsAccountsRaw }] = await Promise.all([
      supabase.from('post_targets').select('social_account_id').eq('post_id', id),
      supabase
        .from('social_accounts')
        .select('id, platform, account_name, is_connected')
        .eq('workspace_id', existingPost.workspace_id),
    ]);

    const relIds = (ptRows || []).map((r: any) => r.social_account_id).filter(Boolean);
    const rawTargetsForReconcile = nextTargets
      ? nextTargets
      : Array.from(new Set([...existingCcTargets, ...relIds]));
    const reconciled = reconcilePostTargets({
      rawTargets: rawTargetsForReconcile,
      targetPlatforms: nextTargets ? [] : existingCcPlatforms,
      workspaceAccounts: (wsAccountsRaw || []) as WorkspaceAccountSummary[],
    });
    const effectiveTargets =
      reconciled.targetAccounts.length > 0 ? reconciled.targetAccounts : rawTargetsForReconcile;

    // Execute real social publishing if transitioning/publishing now
    let publishReport: PublishExecutionReport | null = null;
    if (otherUpdates.status === 'published') {
      publishReport = await publishPostToSocialAccounts({
        supabase,
        userId: user.id,
        workspaceId: existingPost.workspace_id,
        content: otherUpdates.content ?? existingPost.content,
        firstComment:
          otherUpdates.first_comment !== undefined ? otherUpdates.first_comment : existingPost.first_comment,
        mediaUrls: otherUpdates.media_urls ?? (existingPost.media_urls || []),
        targetAccountIds: effectiveTargets,
        targetPlatforms: reconciled.targetPlatforms,
        postType: otherUpdates.post_type ?? (existingPost as any).post_type,
      });
    }

    const outcome = otherUpdates.status
      ? resolvePostExecutionOutcome(otherUpdates.status, publishReport)
      : null;

    const shouldUpdateCustomizations =
      Boolean(nextTargets) ||
      effectiveTargets.join(',') !== existingCcTargets.join(',') ||
      reconciled.targetPlatforms.length > 0;

    const updatePayload: Record<string, unknown> = {
      ...otherUpdates,
      ...(outcome
        ? {
            status: outcome.finalStatus,
            ...(outcome.publishedAt ? { published_at: outcome.publishedAt } : {}),
            error_message: outcome.errorMessage,
          }
        : {}),
      ...(shouldUpdateCustomizations
        ? {
            channel_customizations: {
              target_accounts: effectiveTargets,
              target_platforms: reconciled.targetPlatforms,
              target_snapshots: reconciled.resolvedSnapshots,
            },
          }
        : {}),
      updated_at: new Date().toISOString(),
    };

    const { data: updated, error } = await supabase
      .from('posts')
      .update(updatePayload)
      .eq('id', id)
      .select(
        'id, workspace_id, author_name, content, post_type, media_urls, status, scheduled_for, published_at, error_message, tags, first_comment, channel_customizations, created_at, updated_at'
      )
      .single();

    if (error) {
      throw new ApiError(500, 'POST_UPDATE_FAILED', 'Impossible de mettre à jour la publication');
    }

    if (nextTargets || publishReport || shouldUpdateCustomizations) {
      const uuidTargets = effectiveTargets.filter((t) => UUID_REGEX.test(t));
      if (uuidTargets.length > 0) {
        try {
          await supabase.from('post_targets').delete().eq('post_id', id);
          await supabase.from('post_targets').insert(
            uuidTargets.map((socialAccountId) => {
              const r = publishReport?.results.find((item) => item.accountId === socialAccountId);
              return {
                post_id: id,
                social_account_id: socialAccountId,
                status: r ? (r.ok ? 'published' : 'failed') : 'pending',
                platform_post_id: r?.platformPostId || null,
                platform_post_url: r?.platformPostUrl || null,
                published_at: r?.ok ? new Date().toISOString() : null,
                error_details: r?.error || null,
              };
            })
          );
        } catch {
          // non-blocking
        }
      }
    }

    const updatedCcTargets = Array.isArray((updated as any)?.channel_customizations?.target_accounts)
      ? (updated as any).channel_customizations.target_accounts
      : [];
    const updatedCcPlatforms = Array.isArray((updated as any)?.channel_customizations?.target_platforms)
      ? (updated as any).channel_customizations.target_platforms
      : reconciled.targetPlatforms;
    const updatedCcSnapshots = Array.isArray((updated as any)?.channel_customizations?.target_snapshots)
      ? (updated as any).channel_customizations.target_snapshots
      : reconciled.resolvedSnapshots;

    return NextResponse.json({
      post: {
        ...updated,
        published_at: updated.published_at || undefined,
        error_message: updated.error_message || undefined,
        first_comment: updated.first_comment || undefined,
        target_accounts: effectiveTargets.length > 0 ? effectiveTargets : updatedCcTargets,
        target_platforms: updatedCcPlatforms,
        target_snapshots: updatedCcSnapshots,
      },
      publishReport,
      publishFailed: outcome?.finalStatus === 'failed',
      warning: outcome?.warningMessage || undefined,
      error: outcome?.finalStatus === 'failed' ? outcome.errorMessage : undefined,
      success: outcome?.finalStatus !== 'failed',
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);
    const rl = checkRateLimit(`post:${user.id}`, 30, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Limite de requêtes atteinte. Veuillez patienter.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const { searchParams } = new URL(req.url);
    let id = searchParams.get('id');

    if (!id) {
      try {
        const body = await req.json();
        id = body.id;
      } catch {
        // query param only
      }
    }

    const parsedId = z.string().uuid('ID de post invalide').safeParse(id);
    if (!parsedId.success) {
      throw new ApiError(422, 'INVALID_POST_ID', 'ID de publication invalide');
    }

    if (!supabase) {
      return NextResponse.json({ success: true, message: 'Publication supprimée avec succès' });
    }

    const { data: existingPost } = await supabase
      .from('posts')
      .select('id, workspace_id')
      .eq('id', parsedId.data)
      .maybeSingle();

    if (!existingPost) {
      throw new ApiError(404, 'POST_NOT_FOUND', 'Publication introuvable');
    }

    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId: existingPost.workspace_id,
      allowedRoles: ['super_admin', 'admin', 'manager', 'editor'],
      currentUserRole: user.role,
    });

    const { error } = await supabase.from('posts').delete().eq('id', parsedId.data);
    if (error) {
      throw new ApiError(500, 'POST_DELETION_FAILED', 'Échec de suppression de la publication');
    }

    return NextResponse.json({ success: true, message: 'Publication supprimée avec succès' });
  } catch (err) {
    return handleApiError(err);
  }
}
