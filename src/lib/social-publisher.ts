import {
  executeComposioProxy,
  executeComposioTool,
  getComposioConnectedAccountToken,
} from './composio';
import { normalizeImageBufferForSocial } from './media-normalize';
import {
  buildPublishPayloadText,
  partitionTargetAccounts,
  buildPublishExecutionReport,
  getLinkedInApiVersions,
  type PublishAccountResult,
  type PublishExecutionReport,
} from './social-publish-helpers';

export { buildPublishPayloadText, type PublishAccountResult, type PublishExecutionReport };

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

function isVideoMediaUrl(url: string): boolean {
  const lower = url.toLowerCase().trim();
  return lower.startsWith('data:video/') || /\.(mp4|webm|mov)(\?.*)?$/i.test(lower);
}

async function resolveImageBinary(
  mediaUrl: string
): Promise<{ buffer: Buffer; mimeType: 'image/jpeg' | 'image/png' | 'image/gif' } | null> {
  try {
    const trimmed = mediaUrl.trim();
    let rawBuffer: Buffer | null = null;
    let declaredMime = 'image/jpeg';

    const dataMatch = trimmed.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif|avif));base64,([A-Za-z0-9+/=]+)$/i);
    if (dataMatch) {
      declaredMime = dataMatch[1].toLowerCase();
      rawBuffer = Buffer.from(dataMatch[2], 'base64');
    } else if (isRemoteHttpUrl(trimmed)) {
      const res = await fetch(trimmed, { signal: AbortSignal.timeout(12000) });
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || 'image/jpeg').split(';')[0].trim().toLowerCase();
      if (!ct.startsWith('image/')) return null;
      declaredMime = ct;
      rawBuffer = Buffer.from(await res.arrayBuffer());
    }

    if (!rawBuffer || rawBuffer.length === 0) return null;
    const normalized = await normalizeImageBufferForSocial(rawBuffer, declaredMime);
    return { buffer: normalized.buffer, mimeType: normalized.mimeType };
  } catch {
    return null;
  }
}

async function uploadBinaryToLinkedIn(params: {
  uploadUrl: string;
  binary: { buffer: Buffer; mimeType: string };
  extraHeaders?: Record<string, string>;
  connectedAccountId: string;
}): Promise<{ ok: boolean; status: number; error?: string }> {
  const cleanExtra: Record<string, string> = {};
  if (params.extraHeaders && typeof params.extraHeaders === 'object') {
    for (const [k, v] of Object.entries(params.extraHeaders)) {
      if (typeof v === 'string' && k.toLowerCase() !== 'authorization' && k.toLowerCase() !== 'content-length') {
        cleanExtra[k] = v;
      }
    }
  }

  const body = new Uint8Array(params.binary.buffer);
  const firstRes = await fetch(params.uploadUrl, {
    method: 'PUT',
    headers: {
      ...cleanExtra,
      'Content-Type': params.binary.mimeType,
    },
    body,
    signal: AbortSignal.timeout(20000),
  });

  if (firstRes.ok) {
    return { ok: true, status: firstRes.status };
  }

  // Some LinkedIn upload URLs require Authorization: Bearer <token>
  if (firstRes.status === 401 || firstRes.status === 403) {
    const token = await getComposioConnectedAccountToken(params.connectedAccountId);
    if (token) {
      const retryRes = await fetch(params.uploadUrl, {
        method: 'PUT',
        headers: {
          ...cleanExtra,
          Authorization: `Bearer ${token}`,
          'Content-Type': params.binary.mimeType,
        },
        body,
        signal: AbortSignal.timeout(20000),
      });
      if (retryRes.ok) {
        return { ok: true, status: retryRes.status };
      }
      const errTxt = await retryRes.text().catch(() => '');
      return {
        ok: false,
        status: retryRes.status,
        error: `Upload binaire LinkedIn refusé (HTTP ${retryRes.status})${errTxt ? `: ${errTxt.slice(0, 120)}` : ''}`,
      };
    }
  }

  const firstErr = await firstRes.text().catch(() => '');
  return {
    ok: false,
    status: firstRes.status,
    error: `Upload binaire LinkedIn échoué (HTTP ${firstRes.status})${firstErr ? `: ${firstErr.slice(0, 120)}` : ''}`,
  };
}

function isInvalidLinkedInVersionError(error?: string): boolean {
  if (!error) return false;
  return /INVALID_VERSION|NONEXISTENT_VERSION|version.*(invalid|deprecated|sunset|supported)/i.test(error);
}

function extractPostIdFromResponse(headers?: Record<string, string>, payload?: Record<string, unknown> | null): string {
  const fromHeader = headers?.['x-restli-id'] || headers?.['x-linkedin-id'] || '';
  if (fromHeader.trim()) return fromHeader.trim();
  const fromBody = typeof payload?.id === 'string' ? payload.id.trim() : '';
  return fromBody;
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

  // 2. Resolve & normalize attached images (WebP/mislabeled -> genuine JPEG/PNG/GIF, up to 9 images)
  const imageUrls = mediaUrls.filter((u) => typeof u === 'string' && u.trim() && !isVideoMediaUrl(u)).slice(0, 9);
  const resolvedImages: Array<{ buffer: Buffer; mimeType: 'image/jpeg' | 'image/png' | 'image/gif' }> = [];
  let mediaFailureReason = '';

  for (const url of imageUrls) {
    const bin = await resolveImageBinary(url);
    if (bin) {
      resolvedImages.push(bin);
    }
  }

  if (imageUrls.length > 0 && resolvedImages.length === 0) {
    return {
      accountId,
      platform: 'linkedin',
      accountName,
      ok: false,
      error:
        "Impossible de lire ou convertir l'image jointe pour LinkedIn. Publication annulée pour éviter de publier sans votre image.",
    };
  }

  let mediaWarning: string | undefined;
  if (imageUrls.length > resolvedImages.length) {
    mediaWarning = `${imageUrls.length - resolvedImages.length} image(s) ignorée(s) car illisible(s).`;
  }

  // 3. Primary Path: Modern LinkedIn REST API (/rest/images + /rest/posts) with active version negotiation
  const apiVersions = getLinkedInApiVersions();
  let lastRestError = '';

  for (const version of apiVersions) {
    const restHeaders = {
      'X-Restli-Protocol-Version': '2.0.0',
      'Linkedin-Version': version,
    };

    const uploadedImageUrns: string[] = [];
    let versionInvalid = false;

    for (const binary of resolvedImages) {
      const initRes = await executeComposioProxy({
        userId,
        connectedAccountId,
        endpoint: 'https://api.linkedin.com/rest/images?action=initializeUpload',
        method: 'POST',
        headers: restHeaders,
        body: {
          initializeUploadRequest: { owner: authorUrn },
        },
      });

      if (!initRes.ok) {
        lastRestError = initRes.error || `initializeUpload HTTP ${initRes.status}`;
        if (isInvalidLinkedInVersionError(lastRestError)) {
          versionInvalid = true;
        }
        break;
      }

      const initData = unwrapProxyData(initRes.data);
      const val = (initData?.value as Record<string, unknown> | undefined) || initData;
      const uploadUrl = typeof val?.uploadUrl === 'string' ? val.uploadUrl : '';
      const imageUrn = typeof val?.image === 'string' ? val.image : '';

      if (!uploadUrl || !imageUrn) {
        lastRestError = 'Réponse LinkedIn initializeUpload incomplète (uploadUrl/image manquant).';
        break;
      }

      const putResult = await uploadBinaryToLinkedIn({
        uploadUrl,
        binary,
        connectedAccountId,
      });

      if (!putResult.ok) {
        lastRestError = putResult.error || 'Échec PUT image LinkedIn REST.';
        break;
      }

      uploadedImageUrns.push(imageUrn);
    }

    if (versionInvalid) continue;

    if (resolvedImages.length > 0 && uploadedImageUrns.length === 0) {
      // Stop trying REST versions if upload itself failed for a non-version reason; try v2 fallback below
      break;
    }

    // Wait briefly so LinkedIn finalizes media processing before post creation
    if (uploadedImageUrns.length > 0) {
      await sleep(1200);
      try {
        const statusRes = await executeComposioProxy({
          userId,
          connectedAccountId,
          endpoint: `https://api.linkedin.com/rest/images/${encodeURIComponent(uploadedImageUrns[0])}`,
          method: 'GET',
          headers: restHeaders,
        });
        const statusPayload = statusRes.ok ? unwrapProxyData(statusRes.data) : null;
        if (String(statusPayload?.status || '').toUpperCase() === 'PROCESSING') {
          await sleep(1000);
        }
      } catch {
        // Proceed cleanly to post creation
      }
    }

    const postBody: Record<string, unknown> = {
      author: authorUrn,
      commentary: text,
      visibility: 'PUBLIC',
      distribution: {
        feedDistribution: 'MAIN_FEED',
        targetEntities: [],
        thirdPartyDistributionChannels: [],
      },
      lifecycleState: 'PUBLISHED',
      isReshareDisabledByAuthor: false,
    };

    if (uploadedImageUrns.length === 1) {
      postBody.content = { media: { id: uploadedImageUrns[0] } };
    } else if (uploadedImageUrns.length > 1) {
      postBody.content = {
        multiImage: {
          images: uploadedImageUrns.map((id) => ({ id })),
        },
      };
    }

    const postRes = await executeComposioProxy({
      userId,
      connectedAccountId,
      endpoint: 'https://api.linkedin.com/rest/posts',
      method: 'POST',
      headers: restHeaders,
      body: postBody,
    });

    if (postRes.ok) {
      const p = unwrapProxyData(postRes.data);
      const postId = extractPostIdFromResponse(postRes.headers, p);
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

    lastRestError = postRes.error || `rest/posts HTTP ${postRes.status}`;
    if (!isInvalidLinkedInVersionError(lastRestError)) {
      break;
    }
  }

  if (lastRestError) {
    mediaFailureReason = lastRestError;
  }

  // 4. Secondary Fallback: LinkedIn Legacy Assets + ugcPosts v2
  const uploadedAssetUrns: string[] = [];
  for (const binary of resolvedImages) {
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

    if (!regRes.ok) {
      mediaFailureReason = regRes.error || mediaFailureReason || `registerUpload HTTP ${regRes.status}`;
      break;
    }

    const regData = unwrapProxyData(regRes.data);
    const val = (regData?.value as Record<string, unknown> | undefined) || regData;
    const assetUrn = typeof val?.asset === 'string' ? val.asset : '';
    const mech = val?.uploadMechanism as Record<string, Record<string, unknown>> | undefined;
    const uploadReq = mech?.['com.linkedin.digitalmedia.uploading.MediaUploadHttpRequest'];
    const uploadUrl = typeof uploadReq?.uploadUrl === 'string' ? uploadReq.uploadUrl : '';
    const extraHeaders = uploadReq?.headers as Record<string, string> | undefined;

    if (!assetUrn || !uploadUrl) {
      mediaFailureReason = 'Réponse LinkedIn registerUpload incomplète.';
      break;
    }

    const putResult = await uploadBinaryToLinkedIn({
      uploadUrl,
      binary,
      extraHeaders,
      connectedAccountId,
    });

    if (!putResult.ok) {
      mediaFailureReason = putResult.error || mediaFailureReason;
      break;
    }

    uploadedAssetUrns.push(assetUrn);
  }

  // Strict Media Integrity: if images were attached and NONE uploaded, abort instead of sending text-only
  if (resolvedImages.length > 0 && uploadedAssetUrns.length === 0) {
    return {
      accountId,
      platform: 'linkedin',
      accountName,
      ok: false,
      error: `Impossible d'envoyer l'image sur LinkedIn (${mediaFailureReason || 'erreur upload'}). Publication annulée pour éviter de publier sans votre image.`,
    };
  }

  if (uploadedAssetUrns.length > 0) {
    await sleep(1200);
  }

  const shareContent: Record<string, unknown> =
    uploadedAssetUrns.length > 0
      ? {
          shareCommentary: { text },
          shareMediaCategory: 'IMAGE',
          media: uploadedAssetUrns.map((m) => ({ status: 'READY', media: m })),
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
    const postId = extractPostIdFromResponse(ugcRes.headers, p);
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

  // 5. Fallback via native Composio LinkedIn Post tool ONLY when there are NO images to attach
  if (resolvedImages.length === 0) {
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
      const postId = extractPostIdFromResponse(undefined, p);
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
      error: ugcRes.error || toolPost.error || mediaFailureReason || 'Échec de publication LinkedIn.',
    };
  }

  return {
    accountId,
    platform: 'linkedin',
    accountName,
    ok: false,
    error: `Impossible de publier l'image sur LinkedIn (${ugcRes.error || mediaFailureReason || 'erreur API'}).`,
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
