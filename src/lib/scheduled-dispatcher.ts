import {
  reconcilePostTargets,
  type WorkspaceAccountSummary,
} from './social-publish-helpers';
import {
  publishPostToSocialAccounts,
  type PublishExecutionReport,
} from './social-publisher';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const STALE_LOCK_MS = 10 * 60 * 1000;

export interface DispatchPostResult {
  postId: string;
  workspaceId: string;
  status: 'published' | 'failed' | 'skipped';
  error?: string;
  warning?: string;
  report?: PublishExecutionReport;
}

export interface DispatchSummary {
  scanned: number;
  claimed: number;
  published: number;
  failed: number;
  skipped: number;
  recoveredStale: number;
  results: DispatchPostResult[];
}

/**
 * Atomically claims and publishes all due `scheduled`/`approved` posts across workspaces
 * (or scoped to a single workspaceId when called manually by an authenticated member).
 */
export async function dispatchDueScheduledPosts(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId?: string;
  limit?: number;
  now?: Date;
}): Promise<DispatchSummary> {
  const { supabase, workspaceId } = params;
  const now = params.now || new Date();
  const nowIso = now.toISOString();
  const limit = Math.min(Math.max(Number(params.limit || 10), 1), 25);

  if (!supabase) {
    return {
      scanned: 0,
      claimed: 0,
      published: 0,
      failed: 0,
      skipped: 0,
      recoveredStale: 0,
      results: [],
    };
  }

  // 1. Recover posts stuck in `publishing` > 10 minutes (serverless crash / timeout safety)
  let recoveredStale = 0;
  try {
    const staleThreshold = new Date(now.getTime() - STALE_LOCK_MS).toISOString();
    let staleQuery = supabase
      .from('posts')
      .update({
        status: 'failed',
        error_message:
          'Délai de publication dépassé (verrou libéré). Cliquez sur Publier pour réessayer.',
        updated_at: nowIso,
      })
      .eq('status', 'publishing')
      .lt('updated_at', staleThreshold);

    if (workspaceId) {
      staleQuery = staleQuery.eq('workspace_id', workspaceId);
    }

    const { data: recoveredRows } = await staleQuery.select('id');
    recoveredStale = Array.isArray(recoveredRows) ? recoveredRows.length : 0;
  } catch {
    // Non-blocking lock recovery
  }

  // 2. Fetch due scheduled/approved posts
  let dueQuery = supabase
    .from('posts')
    .select(
      'id, workspace_id, content, post_type, first_comment, media_urls, status, scheduled_for, channel_customizations'
    )
    .in('status', ['scheduled', 'approved'])
    .lte('scheduled_for', nowIso)
    .order('scheduled_for', { ascending: true })
    .limit(limit);

  if (workspaceId) {
    dueQuery = dueQuery.eq('workspace_id', workspaceId);
  }

  const { data: duePosts, error: fetchError } = await dueQuery;
  if (fetchError || !Array.isArray(duePosts) || duePosts.length === 0) {
    return {
      scanned: 0,
      claimed: 0,
      published: 0,
      failed: 0,
      skipped: 0,
      recoveredStale,
      results: [],
    };
  }

  let claimed = 0;
  let published = 0;
  let failed = 0;
  let skipped = 0;
  const results: DispatchPostResult[] = [];

  for (const post of duePosts) {
    // 3. Atomic optimistic lock: prevent double-publish across overlapping cron runs
    const { data: lockedRow } = await supabase
      .from('posts')
      .update({ status: 'publishing', updated_at: nowIso })
      .eq('id', post.id)
      .in('status', ['scheduled', 'approved'])
      .select('id')
      .maybeSingle();

    if (!lockedRow?.id) {
      skipped += 1;
      results.push({ postId: post.id, workspaceId: post.workspace_id, status: 'skipped' });
      continue;
    }

    claimed += 1;

    try {
      const [{ data: ptRows }, { data: wsAccountsRaw }, { data: wsRow }] = await Promise.all([
        supabase.from('post_targets').select('social_account_id').eq('post_id', post.id),
        supabase
          .from('social_accounts')
          .select('id, platform, account_name, is_connected, metadata')
          .eq('workspace_id', post.workspace_id),
        supabase
          .from('workspaces')
          .select('owner_user_id')
          .eq('id', post.workspace_id)
          .maybeSingle(),
      ]);

      const wsAccounts = (wsAccountsRaw || []) as Array<
        WorkspaceAccountSummary & { metadata?: Record<string, unknown> }
      >;
      const ccTargets = Array.isArray(post.channel_customizations?.target_accounts)
        ? (post.channel_customizations.target_accounts as string[])
        : [];
      const ccPlatforms = Array.isArray(post.channel_customizations?.target_platforms)
        ? (post.channel_customizations.target_platforms as string[])
        : [];
      const relTargets = (ptRows || [])
        .map((r: { social_account_id?: string }) => r.social_account_id)
        .filter((v: unknown): v is string => typeof v === 'string' && v.length > 0);

      const reconciled = reconcilePostTargets({
        rawTargets: Array.from(new Set([...ccTargets, ...relTargets])),
        targetPlatforms: ccPlatforms,
        workspaceAccounts: wsAccounts,
      });

      // Resolve actorUserId: prefer matched account's composio_user_id > workspace owner > earliest admin
      let actorUserId = '';
      const matchedWithComposio = wsAccounts.find(
        (a) =>
          reconciled.targetAccounts.includes(a.id) &&
          typeof a.metadata?.composio_user_id === 'string' &&
          a.metadata.composio_user_id
      );
      if (matchedWithComposio?.metadata?.composio_user_id) {
        actorUserId = String(matchedWithComposio.metadata.composio_user_id);
      } else if (typeof wsRow?.owner_user_id === 'string' && wsRow.owner_user_id) {
        actorUserId = wsRow.owner_user_id;
      } else {
        const { data: adminMember } = await supabase
          .from('workspace_members')
          .select('user_id')
          .eq('workspace_id', post.workspace_id)
          .in('role', ['super_admin', 'admin', 'manager'])
          .order('created_at', { ascending: true })
          .limit(1)
          .maybeSingle();
        actorUserId = adminMember?.user_id || '';
      }

      const report = await publishPostToSocialAccounts({
        supabase,
        userId: actorUserId,
        workspaceId: post.workspace_id,
        content: post.content,
        firstComment: post.first_comment,
        mediaUrls: Array.isArray(post.media_urls) ? post.media_urls : [],
        targetAccountIds: reconciled.targetAccounts,
        targetPlatforms: reconciled.targetPlatforms,
        postType: post.post_type,
      });

      const finishedAt = new Date().toISOString();
      const failures = report.results
        .filter((r) => !r.ok)
        .map((r) => `${r.platform.toUpperCase()} (${r.accountName}) : ${r.error || 'Échec'}`);
      const warnings = report.results
        .filter((r) => Boolean(r.warning))
        .map((r) => `${r.platform.toUpperCase()} (${r.accountName}) : ${r.warning}`);

      let finalStatus: 'published' | 'failed';
      let errorMessage: string | null = null;
      let warningMessage: string | undefined;

      if (report.attempted === 0) {
        // Mark failed so unlinked posts stop spinning in cron every 5 minutes
        finalStatus = 'failed';
        errorMessage =
          'Aucun compte OAuth connecté pour ce réseau. Connectez votre compte dans Paramètres → OAuth 1-Clic puis republiez.';
      } else if (report.publishedCount === 0) {
        finalStatus = 'failed';
        errorMessage = failures.join(' | ') || 'Échec de publication automatique sur le réseau cible.';
      } else {
        finalStatus = 'published';
        if (failures.length > 0) {
          errorMessage = `Partiellement publié : ${failures.join(' | ')}`;
        }
        const warnParts = [
          ...(failures.length > 0 ? [`Certains réseaux ont échoué : ${failures.join(' | ')}`] : []),
          ...warnings,
        ];
        if (warnParts.length > 0) {
          warningMessage = warnParts.join(' | ');
        }
      }

      await supabase
        .from('posts')
        .update({
          status: finalStatus,
          ...(finalStatus === 'published' ? { published_at: finishedAt } : {}),
          error_message: errorMessage,
          channel_customizations: {
            target_accounts: reconciled.targetAccounts,
            target_platforms: reconciled.targetPlatforms,
            target_snapshots: reconciled.resolvedSnapshots,
          },
          updated_at: finishedAt,
        })
        .eq('id', post.id);

      const uuidTargets = reconciled.targetAccounts.filter((t) => UUID_REGEX.test(t));
      if (uuidTargets.length > 0) {
        try {
          await supabase.from('post_targets').delete().eq('post_id', post.id);
          await supabase.from('post_targets').insert(
            uuidTargets.map((socialAccountId) => {
              const r = report.results.find((item) => item.accountId === socialAccountId);
              return {
                post_id: post.id,
                social_account_id: socialAccountId,
                status: r ? (r.ok ? 'published' : 'failed') : 'failed',
                platform_post_id: r?.platformPostId || null,
                platform_post_url: r?.platformPostUrl || null,
                published_at: r?.ok ? finishedAt : null,
                error_details: r?.error || null,
              };
            })
          );
        } catch {
          // non-blocking post_targets update
        }
      }

      if (finalStatus === 'published') {
        published += 1;
      } else {
        failed += 1;
      }

      results.push({
        postId: post.id,
        workspaceId: post.workspace_id,
        status: finalStatus,
        ...(errorMessage ? { error: errorMessage } : {}),
        ...(warningMessage ? { warning: warningMessage } : {}),
        report,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erreur interne du planificateur.';
      failed += 1;
      try {
        await supabase
          .from('posts')
          .update({
            status: 'failed',
            error_message: msg,
            updated_at: new Date().toISOString(),
          })
          .eq('id', post.id);
      } catch {
        // ignore secondary update error
      }
      results.push({
        postId: post.id,
        workspaceId: post.workspace_id,
        status: 'failed',
        error: msg,
      });
    }
  }

  return {
    scanned: duePosts.length,
    claimed,
    published,
    failed,
    skipped,
    recoveredStale,
    results,
  };
}
