import { executeComposioProxy, executeComposioTool } from './composio';
import {
  buildPublishPayloadText,
  partitionTargetAccounts,
  buildPublishExecutionReport,
  type PublishAccountResult,
  type PublishExecutionReport,
} from './social-publish-helpers';

export { buildPublishPayloadText, type PublishAccountResult, type PublishExecutionReport };

function unwrapProxyData(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const dataObj = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : undefined;
  const nested =
    (dataObj?.response_data as Record<string, unknown> | undefined) ||
    (dataObj?.body as Record<string, unknown> | undefined) ||
    dataObj ||
    (obj.response_data as Record<string, unknown> | undefined) ||
    (obj.body as Record<string, unknown> | undefined) ||
    obj;
  return nested && typeof nested === 'object' ? nested : null;
}

function isRemoteHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

async function resolveImageBinary(mediaUrl: string): Promise<{ buffer: Buffer; mimeType: string } | null> {
  try {
    const trimmed = mediaUrl.trim();
    const dataMatch = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/i);
    if (dataMatch) {
      return {
        mimeType: dataMatch[1],
        buffer: Buffer.from(dataMatch[2], 'base64'),
      };
    }
    if (isRemoteHttpUrl(trimmed)) {
      const res = await fetch(trimmed, { signal: AbortSignal.timeout(10000) });
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') || 'image/jpeg';
      if (!ct.startsWith('image/')) return null;
      const arr = await res.arrayBuffer();
      return { mimeType: ct, buffer: Buffer.from(arr) };
    }
  } catch {
    // ignore media fetch failures
  }
  return null;
}

async function publishToLinkedIn(params: {
  userId: string;
  connectedAccountId: string;
  accountId: string;
  accountName: string;
  text: string;
  mediaUrls: string[];
}): Promise<PublishAccountResult> {
  const { userId, connectedAccountId, accountId, accountName, text, mediaUrls } = params;

  // 1. Resolve LinkedIn person URN (sub)
  let personId = '';
  const userInfoRes = await executeComposioProxy({
    userId,
    connectedAccountId,
    endpoint: 'https://api.linkedin.com/v2/userinfo',
    method: 'GET',
  });
  if (userInfoRes.ok && userInfoRes.data) {
    const p = unwrapProxyData(userInfoRes.data);
    if (typeof p?.sub === 'string' && p.sub.trim()) {
      personId = p.sub.trim();
    }
  }

  if (!personId) {
    const meRes = await executeComposioProxy({
      userId,
      connectedAccountId,
      endpoint: 'https://api.linkedin.com/v2/me',
      method: 'GET',
    });
    if (meRes.ok && meRes.data) {
      const p = unwrapProxyData(meRes.data);
      if (typeof p?.id === 'string' && p.id.trim()) {
        personId = p.id.trim();
      }
    }
  }

  if (!personId) {
    const toolMe = await executeComposioTool({
      userId,
      toolSlug: 'LINKEDIN_GET_MY_INFO',
      connectedAccountId,
      arguments: {},
    });
    if (toolMe.ok && toolMe.data) {
      const p = unwrapProxyData(toolMe.data);
      const candidate = (typeof p?.sub === 'string' && p.sub) || (typeof p?.id === 'string' && p.id) || '';
      if (candidate.trim()) personId = candidate.trim();
    }
  }

  if (!personId) {
    return {
      accountId,
      platform: 'linkedin',
      accountName,
      ok: false,
      error: 'Impossible de récupérer l’identifiant LinkedIn (sub/id). Reconnectez le compte LinkedIn dans Paramètres.',
    };
  }

  const authorUrn = personId.startsWith('urn:li:') ? personId : `urn:li:person:${personId}`;

  // 2. Optional Image Asset Upload for LinkedIn
  let uploadedAssetUrn: string | null = null;
  let mediaWarning: string | undefined;
  const firstImageUrl = mediaUrls.find((u) => !u.startsWith('data:video/') && !/\.(mp4|webm|mov)$/i.test(u));

  if (firstImageUrl) {
    try {
      const binary = await resolveImageBinary(firstImageUrl);
      if (binary) {
        const regRes = await executeComposioProxy({
          userId,
          connectedAccountId,
          endpoint: 'https://api.linkedin.com/v2/assets?action=registerUpload',
          method: 'POST',
          headers: { 'X-Restli-Protocol-Version': '2.0.0' },
          body: {
            registerUploadRequest: {
              recipes: ['urn:li:digitalmediaRecipe:feedshare-image'],
              owner: authorUrn,
              serviceRelationships: [
                {
                  relationshipType: 'OWNER',
                  identifier: 'urn:li:userGeneratedContent',
                },
              ],
            },
          },
        });

        const regData = regRes.ok ? unwrapProxyData(regRes.data) : null;
        const val = regData?.value as Record<string, unknown> | undefined;
        const assetUrn = typeof val?.asset === 'string' ? val.asset : '';
        const mech = val?.uploadMechanism as Record<string, Record<string, unknown>> | undefined;
        const uploadReq = mech?.['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'];
        const uploadUrl = typeof uploadReq?.uploadUrl === 'string' ? uploadReq.uploadUrl : '';

        if (assetUrn && uploadUrl) {
          const putRes = await fetch(uploadUrl, {
            method: 'PUT',
            headers: { 'Content-Type': binary.mimeType },
            body: new Uint8Array(binary.buffer),
            signal: AbortSignal.timeout(15000),
          });
          if (putRes.ok) {
            uploadedAssetUrn = assetUrn;
          } else {
            mediaWarning = `Image LinkedIn ignorée (HTTP ${putRes.status}), texte publié.`;
          }
        }
      }
    } catch {
      mediaWarning = 'Upload image LinkedIn indisponible, publication texte effectuée.';
    }
  }

  // 3. Publish via LinkedIn ugcPosts API
  const shareContent: Record<string, unknown> = uploadedAssetUrn
    ? {
        shareCommentary: { text },
        shareMediaCategory: 'IMAGE',
        media: [{ status: 'READY', media: uploadedAssetUrn }],
      }
    : {
        shareCommentary: { text },
        shareMediaCategory: 'NONE',
      };

  const ugcRes = await executeComposioProxy({
    userId,
    connectedAccountId,
    endpoint: 'https://api.linkedin.com/v2/ugcPosts',
    method: 'POST',
    headers: { 'X-Restli-Protocol-Version': '2.0.0' },
    body: {
      author: authorUrn,
      lifecycleState: 'PUBLISHED',
      specificContent: {
        'com.linkedin.ugc.ShareContent': shareContent,
      },
      visibility: {
        'com.linkedin.ugc.MemberNetworkVisibility': 'PUBLIC',
      },
    },
  });

  if (ugcRes.ok) {
    const p = unwrapProxyData(ugcRes.data);
    const postId = typeof p?.id === 'string' ? p.id : '';
    return {
      accountId,
      platform: 'linkedin',
      accountName,
      ok: true,
      platformPostId: postId || undefined,
      platformPostUrl: postId ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}` : undefined,
      warning: mediaWarning,
    };
  }

  // 4. Fallback via native Composio LinkedIn Post tool
  const toolPost = await executeComposioTool({
    userId,
    toolSlug: 'LINKEDIN_CREATE_LINKED_IN_POST',
    connectedAccountId,
    arguments: {
      author: authorUrn,
      commentary: text,
      visibility: 'PUBLIC',
    },
  });

  if (toolPost.ok) {
    const p = unwrapProxyData(toolPost.data);
    const postId = typeof p?.id === 'string' ? p.id : '';
    return {
      accountId,
      platform: 'linkedin',
      accountName,
      ok: true,
      platformPostId: postId || undefined,
      platformPostUrl: postId ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}` : undefined,
      warning: mediaWarning,
    };
  }

  return {
    accountId,
    platform: 'linkedin',
    accountName,
    ok: false,
    error: ugcRes.error || toolPost.error || 'Échec de publication LinkedIn.',
  };
}

async function publishToTwitter(params: {
  userId: string;
  connectedAccountId: string;
  accountId: string;
  accountName: string;
  text: string;
}): Promise<PublishAccountResult> {
  const tweetText = params.text.slice(0, 280);
  const res = await executeComposioProxy({
    userId: params.userId,
    connectedAccountId: params.connectedAccountId,
    endpoint: 'https://api.x.com/2/tweets',
    method: 'POST',
    body: { text: tweetText },
  });

  if (res.ok) {
    const p = unwrapProxyData(res.data);
    const dataObj = p?.data as Record<string, unknown> | undefined;
    const tweetId = typeof dataObj?.id === 'string' ? dataObj.id : typeof p?.id === 'string' ? p.id : '';
    return {
      accountId: params.accountId,
      platform: 'twitter',
      accountName: params.accountName,
      ok: true,
      platformPostId: tweetId || undefined,
      platformPostUrl: tweetId ? `https://x.com/i/web/status/${tweetId}` : undefined,
    };
  }

  const toolRes = await executeComposioTool({
    userId: params.userId,
    toolSlug: 'TWITTER_CREATION_OF_A_POST',
    connectedAccountId: params.connectedAccountId,
    arguments: { text: tweetText },
  });

  if (toolRes.ok) {
    return {
      accountId: params.accountId,
      platform: 'twitter',
      accountName: params.accountName,
      ok: true,
    };
  }

  return {
    accountId: params.accountId,
    platform: 'twitter',
    accountName: params.accountName,
    ok: false,
    error: res.error || toolRes.error || 'Échec de publication sur X.',
  };
}

async function publishToFacebook(params: {
  userId: string;
  connectedAccountId: string;
  accountId: string;
  accountName: string;
  text: string;
  mediaUrls: string[];
}): Promise<PublishAccountResult> {
  const pagesRes = await executeComposioProxy({
    userId: params.userId,
    connectedAccountId: params.connectedAccountId,
    endpoint: 'https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token',
    method: 'GET',
  });

  const pagesPayload = pagesRes.ok ? unwrapProxyData(pagesRes.data) : null;
  const pages = Array.isArray(pagesPayload?.data) ? (pagesPayload.data as Array<Record<string, unknown>>) : [];
  const firstPage = pages[0];
  const pageId = typeof firstPage?.id === 'string' ? firstPage.id : '';

  if (pageId) {
    const remoteImage = params.mediaUrls.find((u) => isRemoteHttpUrl(u));
    const endpoint = remoteImage
      ? `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/photos`
      : `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`;
    const body = remoteImage
      ? { url: remoteImage, caption: params.text }
      : { message: params.text };

    const pubRes = await executeComposioProxy({
      userId: params.userId,
      connectedAccountId: params.connectedAccountId,
      endpoint,
      method: 'POST',
      body,
    });

    if (pubRes.ok) {
      const p = unwrapProxyData(pubRes.data);
      const postId = typeof p?.id === 'string' ? p.id : '';
      return {
        accountId: params.accountId,
        platform: 'facebook',
        accountName: params.accountName,
        ok: true,
        platformPostId: postId || undefined,
      };
    }
  }

  const toolRes = await executeComposioTool({
    userId: params.userId,
    toolSlug: 'FACEBOOK_CREATE_POST',
    connectedAccountId: params.connectedAccountId,
    arguments: { message: params.text },
  });

  if (toolRes.ok) {
    return {
      accountId: params.accountId,
      platform: 'facebook',
      accountName: params.accountName,
      ok: true,
    };
  }

  return {
    accountId: params.accountId,
    platform: 'facebook',
    accountName: params.accountName,
    ok: false,
    error: pagesRes.error || toolRes.error || 'Aucune Page Facebook gérée ou permission pages_manage_posts manquante.',
  };
}

async function publishToInstagram(params: {
  userId: string;
  connectedAccountId: string;
  accountId: string;
  accountName: string;
  text: string;
  mediaUrls: string[];
}): Promise<PublishAccountResult> {
  const remoteImage = params.mediaUrls.find((u) => isRemoteHttpUrl(u));
  if (!remoteImage) {
    return {
      accountId: params.accountId,
      platform: 'instagram',
      accountName: params.accountName,
      ok: false,
      error: 'Instagram exige une image publique HTTPS (uploadez une image avant de publier).',
    };
  }

  const accountsRes = await executeComposioProxy({
    userId: params.userId,
    connectedAccountId: params.connectedAccountId,
    endpoint: 'https://graph.facebook.com/v21.0/me/accounts?fields=instagram_business_account{id,username}',
    method: 'GET',
  });

  const payload = accountsRes.ok ? unwrapProxyData(accountsRes.data) : null;
  const pages = Array.isArray(payload?.data) ? (payload.data as Array<Record<string, unknown>>) : [];
  const igBiz = pages.find((pg) => pg?.instagram_business_account)?.instagram_business_account as
    | Record<string, unknown>
    | undefined;
  const igUserId = typeof igBiz?.id === 'string' ? igBiz.id : '';

  if (!igUserId) {
    return {
      accountId: params.accountId,
      platform: 'instagram',
      accountName: params.accountName,
      ok: false,
      error: 'Compte Instagram Business introuvable via l’API Meta.',
    };
  }

  const containerRes = await executeComposioProxy({
    userId: params.userId,
    connectedAccountId: params.connectedAccountId,
    endpoint: `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media`,
    method: 'POST',
    body: { image_url: remoteImage, caption: params.text },
  });

  const containerPayload = containerRes.ok ? unwrapProxyData(containerRes.data) : null;
  const creationId = typeof containerPayload?.id === 'string' ? containerPayload.id : '';
  if (!creationId) {
    return {
      accountId: params.accountId,
      platform: 'instagram',
      accountName: params.accountName,
      ok: false,
      error: containerRes.error || 'Échec création du conteneur média Instagram.',
    };
  }

  const publishRes = await executeComposioProxy({
    userId: params.userId,
    connectedAccountId: params.connectedAccountId,
    endpoint: `https://graph.facebook.com/v21.0/${encodeURIComponent(igUserId)}/media_publish`,
    method: 'POST',
    body: { creation_id: creationId },
  });

  if (publishRes.ok) {
    const p = unwrapProxyData(publishRes.data);
    return {
      accountId: params.accountId,
      platform: 'instagram',
      accountName: params.accountName,
      ok: true,
      platformPostId: typeof p?.id === 'string' ? p.id : undefined,
    };
  }

  return {
    accountId: params.accountId,
    platform: 'instagram',
    accountName: params.accountName,
    ok: false,
    error: publishRes.error || 'Échec de publication Instagram.',
  };
}

/**
 * Publishes a post to all connected social_accounts referenced in targetAccountIds (strictly scoped by workspaceId).
 */
export async function publishPostToSocialAccounts(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  userId: string;
  workspaceId: string;
  content: string;
  firstComment?: string | null;
  mediaUrls: string[];
  targetAccountIds: string[];
  targetPlatforms?: string[];
}): Promise<PublishExecutionReport> {
  const { uuidTargets, unlinkedPlatforms } = partitionTargetAccounts(params.targetAccountIds);
  const candidatePlatforms = Array.from(
    new Set([
      ...unlinkedPlatforms.map((p) => p.toLowerCase().trim()),
      ...(params.targetPlatforms || []).map((p) => p.toLowerCase().trim()),
    ])
  ).filter(Boolean);

  if (!params.supabase || (uuidTargets.length === 0 && candidatePlatforms.length === 0)) {
    return buildPublishExecutionReport([], unlinkedPlatforms);
  }

  const { data: accounts } = await params.supabase
    .from('social_accounts')
    .select('id, platform, platform_account_id, account_name, username, metadata, is_connected')
    .eq('workspace_id', params.workspaceId);

  const allWorkspaceAccounts = (accounts || []) as Array<{
    id: string;
    platform: string;
    platform_account_id?: string;
    account_name?: string;
    username?: string;
    metadata?: Record<string, unknown>;
    is_connected?: boolean;
  }>;

  const selectedById = new Map<string, (typeof allWorkspaceAccounts)[number]>();
  for (const acc of allWorkspaceAccounts) {
    if (uuidTargets.includes(acc.id)) {
      selectedById.set(acc.id, acc);
    }
  }

  // Fallback platform resolution: if targetAccountIds held `platform:linkedin` or orphaned UUIDs with targetPlatforms,
  // automatically bind to any active connected social_accounts row for that platform in this workspace.
  const matchedPlatforms = new Set<string>();
  for (const acc of selectedById.values()) {
    matchedPlatforms.add(String(acc.platform || '').toLowerCase().trim());
  }
  for (const plat of candidatePlatforms) {
    if (matchedPlatforms.has(plat)) continue;
    const matchingConnected = allWorkspaceAccounts.filter(
      (a) =>
        String(a.platform || '').toLowerCase().trim() === plat &&
        a.is_connected !== false
    );
    for (const acc of matchingConnected) {
      selectedById.set(acc.id, acc);
      matchedPlatforms.add(plat);
    }
  }

  const accountRows = Array.from(selectedById.values());
  const remainingUnlinkedPlatforms = unlinkedPlatforms.filter(
    (p) => !matchedPlatforms.has(p.toLowerCase().trim())
  );

  if (accountRows.length === 0) {
    return buildPublishExecutionReport([], remainingUnlinkedPlatforms);
  }

  const fullText = buildPublishPayloadText(params.content, params.firstComment);
  const results: PublishAccountResult[] = [];

  for (const acc of accountRows) {
    const meta = (acc.metadata || {}) as Record<string, unknown>;
    const composioConnId =
      (typeof meta.composio_connection_id === 'string' && meta.composio_connection_id) ||
      (typeof acc.platform_account_id === 'string' && acc.platform_account_id.startsWith('ca_')
        ? acc.platform_account_id
        : '');
    const composioUserId =
      (typeof meta.composio_user_id === 'string' && meta.composio_user_id) || params.userId;
    const label = acc.account_name || acc.username || acc.platform;

    if (!composioConnId) {
      results.push({
        accountId: acc.id,
        platform: acc.platform,
        accountName: label,
        ok: false,
        error: `Compte ${acc.platform} non relié via Composio OAuth. Reconnectez-le dans Paramètres → OAuth 1-Clic.`,
      });
      continue;
    }

    if (acc.platform === 'linkedin') {
      results.push(
        await publishToLinkedIn({
          userId: composioUserId,
          connectedAccountId: composioConnId,
          accountId: acc.id,
          accountName: label,
          text: fullText,
          mediaUrls: params.mediaUrls,
        })
      );
    } else if (acc.platform === 'twitter') {
      results.push(
        await publishToTwitter({
          userId: composioUserId,
          connectedAccountId: composioConnId,
          accountId: acc.id,
          accountName: label,
          text: fullText,
        })
      );
    } else if (acc.platform === 'facebook') {
      results.push(
        await publishToFacebook({
          userId: composioUserId,
          connectedAccountId: composioConnId,
          accountId: acc.id,
          accountName: label,
          text: fullText,
          mediaUrls: params.mediaUrls,
        })
      );
    } else if (acc.platform === 'instagram') {
      results.push(
        await publishToInstagram({
          userId: composioUserId,
          connectedAccountId: composioConnId,
          accountId: acc.id,
          accountName: label,
          text: fullText,
          mediaUrls: params.mediaUrls,
        })
      );
    } else {
      results.push({
        accountId: acc.id,
        platform: acc.platform,
        accountName: label,
        ok: false,
        error: `Publication directe non encore activée pour ${acc.platform}.`,
      });
    }
  }

  return buildPublishExecutionReport(results, remainingUnlinkedPlatforms);
}
