import { executeComposioProxy, executeComposioTool } from './composio';
import {
  extractPostIdFromResponse,
  isVideoMediaUrl,
  resolveImageBinary,
  sleep,
  unwrapProxyData,
} from './media-staging';
import {
  publishToFacebook,
  publishToInstagram,
  publishToThreads,
  publishToWhatsApp,
  type PublisherCommonContext,
} from './publishers/meta-publishers';
import {
  publishToPinterest,
  publishToTikTok,
  publishToTwitter,
  publishToYouTube,
  uploadBinaryToLinkedIn,
  uploadLinkedInVideoAndPublish,
} from './publishers/video-social-publishers';
import {
  buildPublishExecutionReport,
  buildPublishPayloadText,
  getLinkedInApiVersions,
  partitionTargetAccounts,
  type PublishAccountResult,
  type PublishExecutionReport,
} from './social-publish-helpers';

export { buildPublishPayloadText, type PublishAccountResult, type PublishExecutionReport };

function isInvalidLinkedInVersionError(error?: string): boolean {
  if (!error) return false;
  return /INVALID_VERSION|NONEXISTENT_VERSION|version.*(invalid|deprecated|sunset|supported)/i.test(
    error
  );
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
      const candidate =
        (typeof p?.sub === 'string' && p.sub) || (typeof p?.id === 'string' && p.id) || '';
      if (candidate.trim()) personId = candidate.trim();
    }
  }

  if (!personId) {
    return {
      accountId,
      platform: 'linkedin',
      accountName,
      ok: false,
      error:
        'Impossible de récupérer l’identifiant LinkedIn (sub/id). Reconnectez le compte LinkedIn dans Paramètres.',
    };
  }

  const authorUrn = personId.startsWith('urn:li:') ? personId : `urn:li:person:${personId}`;

  // 1b. If a video is attached, publish via LinkedIn REST Videos API (/rest/videos)
  const firstVideoUrl = mediaUrls.find((u) => typeof u === 'string' && u.trim() && isVideoMediaUrl(u));
  if (firstVideoUrl) {
    return uploadLinkedInVideoAndPublish({
      userId,
      connectedAccountId,
      accountId,
      accountName,
      authorUrn,
      text,
      videoUrl: firstVideoUrl,
    });
  }

  // 2. Resolve & normalize attached images (WebP/mislabeled -> genuine JPEG/PNG/GIF, up to 9 images)
  const imageUrls = mediaUrls
    .filter((u) => typeof u === 'string' && u.trim() && !isVideoMediaUrl(u))
    .slice(0, 9);
  const resolvedImages: Array<{ buffer: Buffer; mimeType: 'image/jpeg' | 'image/png' | 'image/gif' }> =
    [];
  let mediaFailureReason = '';

  for (const url of imageUrls) {
    const bin = await resolveImageBinary(url);
    if (bin) {
      resolvedImages.push({ buffer: bin.buffer, mimeType: bin.mimeType });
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
        body: { initializeUploadRequest: { owner: authorUrn } },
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
      break;
    }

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
        platformPostUrl: postId
          ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}`
          : undefined,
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
      platformPostUrl: postId
        ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}`
        : undefined,
      warning: mediaWarning,
    };
  }

  // 5. Fallback via native Composio LinkedIn Post tool ONLY when there are NO images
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
        platformPostUrl: postId
          ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}`
          : undefined,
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

/**
 * Publishes a post to all 9 supported social platforms referenced in targetAccountIds
 * (strictly scoped by workspaceId).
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
  postType?: string;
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

  const matchedPlatforms = new Set<string>();
  for (const acc of selectedById.values()) {
    matchedPlatforms.add(String(acc.platform || '').toLowerCase().trim());
  }
  for (const plat of candidatePlatforms) {
    if (matchedPlatforms.has(plat)) continue;
    const matchingConnected = allWorkspaceAccounts.filter(
      (a) =>
        String(a.platform || '').toLowerCase().trim() === plat && a.is_connected !== false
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

    const commonCtx: PublisherCommonContext = {
      supabase: params.supabase,
      workspaceId: params.workspaceId,
      userId: composioUserId,
      connectedAccountId: composioConnId,
      accountId: acc.id,
      accountName: label,
      text: fullText,
      mediaUrls: params.mediaUrls,
      postType: params.postType,
      metadata: meta,
    };

    switch (acc.platform) {
      case 'linkedin':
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
        break;
      case 'facebook':
        results.push(await publishToFacebook(commonCtx));
        break;
      case 'instagram':
        results.push(await publishToInstagram(commonCtx));
        break;
      case 'twitter':
        results.push(await publishToTwitter(commonCtx));
        break;
      case 'tiktok':
        results.push(await publishToTikTok(commonCtx));
        break;
      case 'pinterest':
        results.push(await publishToPinterest(commonCtx));
        break;
      case 'youtube':
        results.push(await publishToYouTube(commonCtx));
        break;
      case 'threads':
        results.push(await publishToThreads(commonCtx));
        break;
      case 'whatsapp':
        results.push(await publishToWhatsApp(commonCtx));
        break;
      default:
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
