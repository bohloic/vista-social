import {
  executeComposioProxy,
  executeComposioTool,
  getComposioConnectedAccountToken,
} from '../composio';
import {
  ensurePublicHttpsMediaUrl,
  extractPostIdFromResponse,
  isVideoMediaUrl,
  resolveImageBinary,
  resolveVideoBinary,
  sleep,
  unwrapProxyData,
} from '../media-staging';
import {
  buildYouTubeMetadata,
  getLinkedInApiVersions,
  selectTikTokPrivacyLevel,
  validatePlatformMediaCompatibility,
  type PublishAccountResult,
} from '../social-publish-helpers';
import type { PublisherCommonContext } from './meta-publishers';

export async function uploadBinaryToLinkedIn(params: {
  uploadUrl: string;
  binary: { buffer: Buffer; mimeType: string };
  extraHeaders?: Record<string, string>;
  connectedAccountId: string;
}): Promise<{ ok: boolean; status: number; etag?: string; error?: string }> {
  const cleanExtra: Record<string, string> = {};
  if (params.extraHeaders && typeof params.extraHeaders === 'object') {
    for (const [k, v] of Object.entries(params.extraHeaders)) {
      if (
        typeof v === 'string' &&
        k.toLowerCase() !== 'authorization' &&
        k.toLowerCase() !== 'content-length'
      ) {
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
    signal: AbortSignal.timeout(30000),
  });

  if (firstRes.ok) {
    return {
      ok: true,
      status: firstRes.status,
      etag: firstRes.headers.get('etag') || undefined,
    };
  }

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
        signal: AbortSignal.timeout(30000),
      });
      if (retryRes.ok) {
        return {
          ok: true,
          status: retryRes.status,
          etag: retryRes.headers.get('etag') || undefined,
        };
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

/**
 * LinkedIn REST Videos API (`/rest/videos` chunked ETag upload + finalize + `/rest/posts`).
 */
export async function uploadLinkedInVideoAndPublish(params: {
  userId: string;
  connectedAccountId: string;
  accountId: string;
  accountName: string;
  authorUrn: string;
  text: string;
  videoUrl: string;
}): Promise<PublishAccountResult> {
  const video = await resolveVideoBinary(params.videoUrl);
  if (!video) {
    return {
      accountId: params.accountId,
      platform: 'linkedin',
      accountName: params.accountName,
      ok: false,
      error: "Impossible de lire le fichier vidéo pour LinkedIn.",
    };
  }

  const versions = getLinkedInApiVersions();
  let lastError = '';

  for (const version of versions) {
    const restHeaders = {
      'X-Restli-Protocol-Version': '2.0.0',
      'Linkedin-Version': version,
    };

    const initRes = await executeComposioProxy({
      userId: params.userId,
      connectedAccountId: params.connectedAccountId,
      endpoint: 'https://api.linkedin.com/rest/videos?action=initializeUpload',
      method: 'POST',
      headers: restHeaders,
      body: {
        initializeUploadRequest: {
          owner: params.authorUrn,
          fileSizeBytes: video.sizeBytes,
          uploadCaptions: false,
          uploadThumbnail: false,
        },
      },
    });

    if (!initRes.ok) {
      lastError = initRes.error || `videos initializeUpload HTTP ${initRes.status}`;
      if (/INVALID_VERSION|NONEXISTENT_VERSION/i.test(lastError)) continue;
      break;
    }

    const initData = unwrapProxyData(initRes.data);
    const val = (initData?.value as Record<string, unknown> | undefined) || initData;
    const videoUrn = typeof val?.video === 'string' ? val.video : '';
    const uploadToken = typeof val?.uploadToken === 'string' ? val.uploadToken : '';
    const instructions = Array.isArray(val?.uploadInstructions)
      ? (val.uploadInstructions as Array<{ firstByte: number; lastByte: number; uploadUrl: string }>)
      : [];

    if (!videoUrn || instructions.length === 0) {
      lastError = 'Réponse LinkedIn videos initializeUpload incomplète.';
      break;
    }

    const etags: string[] = [];
    let partFailed = false;
    for (const part of instructions) {
      const slice = video.buffer.subarray(part.firstByte, part.lastByte + 1);
      const putRes = await uploadBinaryToLinkedIn({
        uploadUrl: part.uploadUrl,
        binary: { buffer: slice, mimeType: 'application/octet-stream' },
        connectedAccountId: params.connectedAccountId,
      });
      if (!putRes.ok || !putRes.etag) {
        lastError = putRes.error || 'ETag manquant après upload chunk vidéo LinkedIn.';
        partFailed = true;
        break;
      }
      etags.push(putRes.etag);
    }

    if (partFailed) break;

    const finRes = await executeComposioProxy({
      userId: params.userId,
      connectedAccountId: params.connectedAccountId,
      endpoint: 'https://api.linkedin.com/rest/videos?action=finalizeUpload',
      method: 'POST',
      headers: restHeaders,
      body: {
        finalizeUploadRequest: {
          video: videoUrn,
          uploadToken,
          uploadedPartIds: etags,
        },
      },
    });
    if (!finRes.ok) {
      lastError = finRes.error || 'finalizeUpload vidéo LinkedIn échoué.';
      break;
    }

    // Bounded poll until AVAILABLE (~20s max)
    for (let i = 0; i < 10; i++) {
      const stRes = await executeComposioProxy({
        userId: params.userId,
        connectedAccountId: params.connectedAccountId,
        endpoint: `https://api.linkedin.com/rest/videos/${encodeURIComponent(videoUrn)}`,
        method: 'GET',
        headers: restHeaders,
      });
      const sp = stRes.ok ? unwrapProxyData(stRes.data) : null;
      const st = String(sp?.status || '').toUpperCase();
      if (st === 'AVAILABLE') break;
      if (st === 'PROCESSING_FAILED') {
        return {
          accountId: params.accountId,
          platform: 'linkedin',
          accountName: params.accountName,
          ok: false,
          error: 'LinkedIn a rejeté le traitement de cette vidéo.',
        };
      }
      await sleep(2000);
    }

    const postRes = await executeComposioProxy({
      userId: params.userId,
      connectedAccountId: params.connectedAccountId,
      endpoint: 'https://api.linkedin.com/rest/posts',
      method: 'POST',
      headers: restHeaders,
      body: {
        author: params.authorUrn,
        commentary: params.text,
        visibility: 'PUBLIC',
        distribution: {
          feedDistribution: 'MAIN_FEED',
          targetEntities: [],
          thirdPartyDistributionChannels: [],
        },
        content: {
          media: {
            id: videoUrn,
            title: params.text.split(/\r?\n/)[0]?.slice(0, 120) || 'Vidéo PulseSocial',
          },
        },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
      },
    });

    if (postRes.ok) {
      const p = unwrapProxyData(postRes.data);
      const postId = extractPostIdFromResponse(postRes.headers, p);
      return {
        accountId: params.accountId,
        platform: 'linkedin',
        accountName: params.accountName,
        ok: true,
        platformPostId: postId || undefined,
        platformPostUrl: postId
          ? `https://www.linkedin.com/feed/update/${encodeURIComponent(postId)}`
          : undefined,
      };
    }

    lastError = postRes.error || `rest/posts vidéo HTTP ${postRes.status}`;
    if (!/INVALID_VERSION|NONEXISTENT_VERSION/i.test(lastError)) break;
  }

  return {
    accountId: params.accountId,
    platform: 'linkedin',
    accountName: params.accountName,
    ok: false,
    error: `Échec publication vidéo LinkedIn (${lastError || 'erreur API'}).`,
  };
}

/**
 * X (Twitter) API v2 Publisher (Text + 1-4 Images OR 1 Video via chunked v2 media upload).
 */
export async function publishToTwitter(ctx: PublisherCommonContext): Promise<PublishAccountResult> {
  const tweetText = ctx.text.slice(0, 280);
  const videoUrl = ctx.mediaUrls.find((u) => isVideoMediaUrl(u));
  const imageUrls = ctx.mediaUrls.filter((u) => !isVideoMediaUrl(u)).slice(0, 4);
  const hasMedia = Boolean(videoUrl) || imageUrls.length > 0;
  const mediaIds: string[] = [];

  if (hasMedia) {
    const token = await getComposioConnectedAccountToken(ctx.connectedAccountId);
    if (!token) {
      return {
        accountId: ctx.accountId,
        platform: 'twitter',
        accountName: ctx.accountName,
        ok: false,
        error:
          "Jeton OAuth X indisponible pour l'upload média. Reconnectez X dans Paramètres (scope media.write requis).",
      };
    }

    const targets: Array<{ buffer: Buffer; mimeType: string; category: string; isVideo: boolean }> = [];
    if (videoUrl) {
      const vid = await resolveVideoBinary(videoUrl);
      if (vid) {
        targets.push({
          buffer: vid.buffer,
          mimeType: vid.mimeType,
          category: 'tweet_video',
          isVideo: true,
        });
      }
    } else {
      for (const imgUrl of imageUrls) {
        const img = await resolveImageBinary(imgUrl);
        if (img) {
          targets.push({
            buffer: img.buffer,
            mimeType: img.mimeType,
            category: img.mimeType === 'image/gif' ? 'tweet_gif' : 'tweet_image',
            isVideo: img.mimeType === 'image/gif',
          });
        }
      }
    }

    if (targets.length === 0) {
      return {
        accountId: ctx.accountId,
        platform: 'twitter',
        accountName: ctx.accountName,
        ok: false,
        error: 'Impossible de lire le média joint pour X (Twitter).',
      };
    }

    const CHUNK_SIZE = 4 * 1024 * 1024;
    for (const item of targets) {
      const initRes = await fetch('https://api.x.com/2/media/upload/initialize', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          command: 'INIT',
          total_bytes: item.buffer.length,
          media_type: item.mimeType,
          media_category: item.category,
        }),
        signal: AbortSignal.timeout(15000),
      });
      const initJson = (await initRes.json().catch(() => null)) as Record<string, unknown> | null;
      const initData = (initJson?.data as Record<string, unknown> | undefined) || initJson;
      const mediaId =
        (typeof initData?.id === 'string' && initData.id) ||
        (typeof initData?.media_id_string === 'string' && initData.media_id_string) ||
        '';
      if (!initRes.ok || !mediaId) {
        return {
          accountId: ctx.accountId,
          platform: 'twitter',
          accountName: ctx.accountName,
          ok: false,
          error: `Initialisation upload média X échouée (HTTP ${initRes.status}).`,
        };
      }

      let segIndex = 0;
      for (let offset = 0; offset < item.buffer.length; offset += CHUNK_SIZE) {
        const chunk = item.buffer.subarray(offset, Math.min(offset + CHUNK_SIZE, item.buffer.length));
        const fd = new FormData();
        fd.append('segment_index', String(segIndex));
        fd.append('media', new Blob([new Uint8Array(chunk)], { type: item.mimeType }), 'chunk');
        const appRes = await fetch(`https://api.x.com/2/media/upload/${encodeURIComponent(mediaId)}/append`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
          body: fd,
          signal: AbortSignal.timeout(25000),
        });
        if (!appRes.ok) {
          return {
            accountId: ctx.accountId,
            platform: 'twitter',
            accountName: ctx.accountName,
            ok: false,
            error: `Envoi segment média X échoué (HTTP ${appRes.status}).`,
          };
        }
        segIndex += 1;
      }

      const finRes = await fetch(`https://api.x.com/2/media/upload/${encodeURIComponent(mediaId)}/finalize`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        signal: AbortSignal.timeout(15000),
      });
      const finJson = (await finRes.json().catch(() => null)) as Record<string, unknown> | null;
      if (!finRes.ok) {
        return {
          accountId: ctx.accountId,
          platform: 'twitter',
          accountName: ctx.accountName,
          ok: false,
          error: `Finalisation média X échouée (HTTP ${finRes.status}).`,
        };
      }

      const finData = (finJson?.data as Record<string, unknown> | undefined) || finJson;
      let procInfo = finData?.processing_info as { state?: string; check_after_secs?: number } | undefined;
      for (let i = 0; i < 10 && procInfo && (procInfo.state === 'pending' || procInfo.state === 'in_progress'); i++) {
        await sleep(Math.min(Math.max(procInfo.check_after_secs || 2, 1), 4) * 1000);
        const stRes = await fetch(
          `https://api.x.com/2/media/upload?command=STATUS&media_id=${encodeURIComponent(mediaId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            signal: AbortSignal.timeout(10000),
          }
        );
        const stJson = (await stRes.json().catch(() => null)) as Record<string, unknown> | null;
        const stData = (stJson?.data as Record<string, unknown> | undefined) || stJson;
        procInfo = stData?.processing_info as { state?: string; check_after_secs?: number } | undefined;
      }

      if (procInfo?.state === 'failed') {
        return {
          accountId: ctx.accountId,
          platform: 'twitter',
          accountName: ctx.accountName,
          ok: false,
          error: 'X (Twitter) a rejeté le traitement du média.',
        };
      }

      mediaIds.push(mediaId);
    }
  }

  const res = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint: 'https://api.x.com/2/tweets',
    method: 'POST',
    body: {
      text: tweetText,
      ...(mediaIds.length > 0 ? { media: { media_ids: mediaIds } } : {}),
    },
  });

  if (res.ok) {
    const p = unwrapProxyData(res.data);
    const tweetId = extractPostIdFromResponse(res.headers, p);
    return {
      accountId: ctx.accountId,
      platform: 'twitter',
      accountName: ctx.accountName,
      ok: true,
      platformPostId: tweetId || undefined,
      platformPostUrl: tweetId ? `https://x.com/i/web/status/${tweetId}` : undefined,
    };
  }

  if (!hasMedia) {
    const toolRes = await executeComposioTool({
      userId: ctx.userId,
      toolSlug: 'TWITTER_CREATION_OF_A_POST',
      connectedAccountId: ctx.connectedAccountId,
      arguments: { text: tweetText },
    });
    if (toolRes.ok) {
      return {
        accountId: ctx.accountId,
        platform: 'twitter',
        accountName: ctx.accountName,
        ok: true,
      };
    }
  }

  return {
    accountId: ctx.accountId,
    platform: 'twitter',
    accountName: ctx.accountName,
    ok: false,
    error: res.error || 'Échec de publication sur X.',
  };
}

/**
 * TikTok Content Posting API v2 Publisher (Video FILE_UPLOAD/PULL_FROM_URL + Photo Carousel JPEG).
 */
export async function publishToTikTok(ctx: PublisherCommonContext): Promise<PublishAccountResult> {
  const videoUrl = ctx.mediaUrls.find((u) => isVideoMediaUrl(u));
  const imageUrls = ctx.mediaUrls.filter((u) => !isVideoMediaUrl(u)).slice(0, 35);

  const compat = validatePlatformMediaCompatibility('tiktok', {
    images: imageUrls.length,
    videos: videoUrl ? 1 : 0,
  });
  if (!compat.ok) {
    return {
      accountId: ctx.accountId,
      platform: 'tiktok',
      accountName: ctx.accountName,
      ok: false,
      error: compat.error,
    };
  }

  // Mandatory TikTok creator_info/query for allowed privacy_level
  const creatorRes = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint: 'https://open.tiktokapis.com/v2/post/publish/creator_info/query/',
    method: 'POST',
    body: {},
  });
  const cp = creatorRes.ok ? unwrapProxyData(creatorRes.data) : null;
  const creatorData = (cp?.data as Record<string, unknown> | undefined) || cp;
  const privacyOptions = Array.isArray(creatorData?.privacy_level_options)
    ? (creatorData.privacy_level_options as string[])
    : [];
  const privacyLevel = selectTikTokPrivacyLevel(privacyOptions);

  if (videoUrl) {
    const vid = await resolveVideoBinary(videoUrl);
    if (vid) {
      const CHUNK_SIZE = Math.min(10 * 1024 * 1024, vid.sizeBytes);
      const totalChunks = Math.ceil(vid.sizeBytes / CHUNK_SIZE);
      const initRes = await executeComposioProxy({
        userId: ctx.userId,
        connectedAccountId: ctx.connectedAccountId,
        endpoint: 'https://open.tiktokapis.com/v2/post/publish/video/init/',
        method: 'POST',
        body: {
          post_info: {
            title: ctx.text.slice(0, 2200),
            privacy_level: privacyLevel,
            disable_comment: false,
            disable_duet: false,
            disable_stitch: false,
          },
          source_info: {
            source: 'FILE_UPLOAD',
            video_size: vid.sizeBytes,
            chunk_size: CHUNK_SIZE,
            total_chunk_count: totalChunks,
          },
        },
      });

      const initPayload = initRes.ok ? unwrapProxyData(initRes.data) : null;
      const initData = (initPayload?.data as Record<string, unknown> | undefined) || initPayload;
      const uploadUrl = typeof initData?.upload_url === 'string' ? initData.upload_url : '';
      const publishId = typeof initData?.publish_id === 'string' ? initData.publish_id : '';

      if (uploadUrl) {
        let allOk = true;
        for (let i = 0; i < totalChunks; i++) {
          const start = i * CHUNK_SIZE;
          const end = Math.min(start + CHUNK_SIZE, vid.sizeBytes) - 1;
          const slice = vid.buffer.subarray(start, end + 1);
          const putRes = await fetch(uploadUrl, {
            method: 'PUT',
            headers: {
              'Content-Type': vid.mimeType,
              'Content-Range': `bytes ${start}-${end}/${vid.sizeBytes}`,
              'Content-Length': String(slice.length),
            },
            body: new Uint8Array(slice),
            signal: AbortSignal.timeout(30000),
          });
          if (!putRes.ok) {
            allOk = false;
            break;
          }
        }
        if (allOk) {
          return {
            accountId: ctx.accountId,
            platform: 'tiktok',
            accountName: ctx.accountName,
            ok: true,
            platformPostId: publishId || undefined,
            warning:
              privacyLevel === 'SELF_ONLY'
                ? 'Vidéo envoyée en brouillon/privé (mode Sandbox ou app TikTok non auditée).'
                : undefined,
          };
        }
      }
    }

    // Fallback: PULL_FROM_URL if public HTTPS video URL available
    const publicVideoUrl = await ensurePublicHttpsMediaUrl({
      supabase: ctx.supabase,
      workspaceId: ctx.workspaceId,
      mediaUrl: videoUrl,
      kind: 'video',
    });
    if (!publicVideoUrl) {
      return {
        accountId: ctx.accountId,
        platform: 'tiktok',
        accountName: ctx.accountName,
        ok: false,
        error: "Échec d'envoi vidéo vers TikTok (vérifiez le scope video.publish).",
      };
    }

    const pullRes = await executeComposioProxy({
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      endpoint: 'https://open.tiktokapis.com/v2/post/publish/video/init/',
      method: 'POST',
      body: {
        post_info: {
          title: ctx.text.slice(0, 2200),
          privacy_level: privacyLevel,
          disable_comment: false,
          disable_duet: false,
          disable_stitch: false,
        },
        source_info: {
          source: 'PULL_FROM_URL',
          video_url: publicVideoUrl,
        },
      },
    });
    if (pullRes.ok) {
      const p = unwrapProxyData(pullRes.data);
      const id = extractPostIdFromResponse(pullRes.headers, p);
      return {
        accountId: ctx.accountId,
        platform: 'tiktok',
        accountName: ctx.accountName,
        ok: true,
        platformPostId: id || undefined,
      };
    }
    return {
      accountId: ctx.accountId,
      platform: 'tiktok',
      accountName: ctx.accountName,
      ok: false,
      error: pullRes.error || 'Échec de publication vidéo TikTok.',
    };
  }

  // Photo / Carousel (strictly JPEG — TikTok rejects PNG!)
  const publicJpegs: string[] = [];
  for (const imgUrl of imageUrls) {
    const url = await ensurePublicHttpsMediaUrl({
      supabase: ctx.supabase,
      workspaceId: ctx.workspaceId,
      mediaUrl: imgUrl,
      kind: 'image',
      forceJpeg: true,
    });
    if (url) publicJpegs.push(url);
  }
  if (publicJpegs.length === 0) {
    return {
      accountId: ctx.accountId,
      platform: 'tiktok',
      accountName: ctx.accountName,
      ok: false,
      error: "Impossible de convertir/héberger les photos JPEG pour TikTok.",
    };
  }

  const photoRes = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint: 'https://open.tiktokapis.com/v2/post/publish/content/init/',
    method: 'POST',
    body: {
      media_type: 'PHOTO',
      post_mode: 'DIRECT_POST',
      post_info: {
        title: ctx.text.split(/\r?\n/)[0]?.slice(0, 90) || 'PulseSocial',
        description: ctx.text.slice(0, 4000),
        privacy_level: privacyLevel,
        disable_comment: false,
        auto_add_music: true,
      },
      source_info: {
        source: 'PULL_FROM_URL',
        photo_cover_index: 0,
        photo_images: publicJpegs,
      },
    },
  });

  if (photoRes.ok) {
    const p = unwrapProxyData(photoRes.data);
    const id = extractPostIdFromResponse(photoRes.headers, p);
    return {
      accountId: ctx.accountId,
      platform: 'tiktok',
      accountName: ctx.accountName,
      ok: true,
      platformPostId: id || undefined,
      warning:
        privacyLevel === 'SELF_ONLY'
          ? 'Carrousel photo envoyé en privé (mode Sandbox ou app TikTok non auditée).'
          : undefined,
    };
  }

  return {
    accountId: ctx.accountId,
    platform: 'tiktok',
    accountName: ctx.accountName,
    ok: false,
    error: photoRes.error || 'Échec de publication photo TikTok.',
  };
}

/**
 * Pinterest API v5 Publisher (Single Image, Multi-Image Carousel 2-5, Video Pin).
 */
export async function publishToPinterest(ctx: PublisherCommonContext): Promise<PublishAccountResult> {
  const videoUrl = ctx.mediaUrls.find((u) => isVideoMediaUrl(u));
  const imageUrls = ctx.mediaUrls.filter((u) => !isVideoMediaUrl(u)).slice(0, 5);

  const compat = validatePlatformMediaCompatibility('pinterest', {
    images: imageUrls.length,
    videos: videoUrl ? 1 : 0,
  });
  if (!compat.ok) {
    return {
      accountId: ctx.accountId,
      platform: 'pinterest',
      accountName: ctx.accountName,
      ok: false,
      error: compat.error,
    };
  }

  const boardsRes = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint: 'https://api.pinterest.com/v5/boards?page_size=10',
    method: 'GET',
  });
  const bp = boardsRes.ok ? unwrapProxyData(boardsRes.data) : null;
  const boards = Array.isArray(bp?.items) ? (bp.items as Array<{ id?: string }>) : [];
  const metaBoardId =
    typeof ctx.metadata?.pinterest_board_id === 'string'
      ? ctx.metadata.pinterest_board_id.trim()
      : '';
  const boardId = metaBoardId || boards[0]?.id || '';

  if (!boardId) {
    return {
      accountId: ctx.accountId,
      platform: 'pinterest',
      accountName: ctx.accountName,
      ok: false,
      error:
        boardsRes.error ||
        'Aucun tableau (Board) Pinterest trouvé. Créez au moins un tableau sur votre compte Pinterest.',
    };
  }

  const title = ctx.text.split(/\r?\n/)[0]?.slice(0, 100) || 'PulseSocial Pin';
  const description = ctx.text.slice(0, 500);

  if (videoUrl) {
    const vid = await resolveVideoBinary(videoUrl);
    if (!vid) {
      return {
        accountId: ctx.accountId,
        platform: 'pinterest',
        accountName: ctx.accountName,
        ok: false,
        error: 'Impossible de lire la vidéo pour Pinterest.',
      };
    }

    const regRes = await executeComposioProxy({
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      endpoint: 'https://api.pinterest.com/v5/media',
      method: 'POST',
      body: { media_type: 'video' },
    });
    const rp = regRes.ok ? unwrapProxyData(regRes.data) : null;
    const mediaId = typeof rp?.media_id === 'string' ? rp.media_id : '';
    const uploadUrl = typeof rp?.upload_url === 'string' ? rp.upload_url : '';
    const uploadParams = (rp?.upload_parameters as Record<string, string> | undefined) || {};

    if (!mediaId || !uploadUrl) {
      return {
        accountId: ctx.accountId,
        platform: 'pinterest',
        accountName: ctx.accountName,
        ok: false,
        error: regRes.error || 'Enregistrement vidéo Pinterest échoué.',
      };
    }

    const fd = new FormData();
    for (const [k, v] of Object.entries(uploadParams)) {
      fd.append(k, String(v));
    }
    fd.append('file', new Blob([new Uint8Array(vid.buffer)], { type: vid.mimeType }), `pin${vid.ext}`);

    const upRes = await fetch(uploadUrl, {
      method: 'POST',
      body: fd,
      signal: AbortSignal.timeout(30000),
    });
    if (!upRes.ok) {
      return {
        accountId: ctx.accountId,
        platform: 'pinterest',
        accountName: ctx.accountName,
        ok: false,
        error: `Upload vidéo Pinterest S3 échoué (HTTP ${upRes.status}).`,
      };
    }

    for (let i = 0; i < 10; i++) {
      await sleep(2000);
      const stRes = await executeComposioProxy({
        userId: ctx.userId,
        connectedAccountId: ctx.connectedAccountId,
        endpoint: `https://api.pinterest.com/v5/media/${encodeURIComponent(mediaId)}`,
        method: 'GET',
      });
      const sp = stRes.ok ? unwrapProxyData(stRes.data) : null;
      const st = String(sp?.status || '').toLowerCase();
      if (st === 'succeeded') break;
      if (st === 'failed') {
        return {
          accountId: ctx.accountId,
          platform: 'pinterest',
          accountName: ctx.accountName,
          ok: false,
          error: 'Pinterest a rejeté le traitement de la vidéo.',
        };
      }
    }

    const coverUrl = imageUrls[0]
      ? await ensurePublicHttpsMediaUrl({
          supabase: ctx.supabase,
          workspaceId: ctx.workspaceId,
          mediaUrl: imageUrls[0],
          kind: 'image',
        })
      : null;

    const pinRes = await executeComposioProxy({
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      endpoint: 'https://api.pinterest.com/v5/pins',
      method: 'POST',
      body: {
        board_id: boardId,
        title,
        description,
        media_source: {
          source_type: 'video_id',
          media_id: mediaId,
          ...(coverUrl ? { cover_image_url: coverUrl } : { cover_image_key_frame_time: 1 }),
        },
      },
    });
    if (pinRes.ok) {
      const p = unwrapProxyData(pinRes.data);
      const pinId = typeof p?.id === 'string' ? p.id : '';
      return {
        accountId: ctx.accountId,
        platform: 'pinterest',
        accountName: ctx.accountName,
        ok: true,
        platformPostId: pinId || undefined,
        platformPostUrl: pinId ? `https://www.pinterest.com/pin/${encodeURIComponent(pinId)}/` : undefined,
      };
    }
    return {
      accountId: ctx.accountId,
      platform: 'pinterest',
      accountName: ctx.accountName,
      ok: false,
      error: pinRes.error || 'Échec création du Pin vidéo Pinterest.',
    };
  }

  // Image Pin (single or carousel 2-5)
  const publicImages: string[] = [];
  for (const imgUrl of imageUrls) {
    const url = await ensurePublicHttpsMediaUrl({
      supabase: ctx.supabase,
      workspaceId: ctx.workspaceId,
      mediaUrl: imgUrl,
      kind: 'image',
    });
    if (url) publicImages.push(url);
  }
  if (publicImages.length === 0) {
    return {
      accountId: ctx.accountId,
      platform: 'pinterest',
      accountName: ctx.accountName,
      ok: false,
      error: "Impossible d'héberger l'image en HTTPS public pour Pinterest.",
    };
  }

  const mediaSource =
    publicImages.length >= 2
      ? {
          source_type: 'multiple_image_urls',
          items: publicImages.map((url) => ({ url, title })),
        }
      : {
          source_type: 'image_url',
          url: publicImages[0],
        };

  const pinRes = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint: 'https://api.pinterest.com/v5/pins',
    method: 'POST',
    body: {
      board_id: boardId,
      title,
      description,
      media_source: mediaSource,
    },
  });

  if (pinRes.ok) {
    const p = unwrapProxyData(pinRes.data);
    const pinId = typeof p?.id === 'string' ? p.id : '';
    return {
      accountId: ctx.accountId,
      platform: 'pinterest',
      accountName: ctx.accountName,
      ok: true,
      platformPostId: pinId || undefined,
      platformPostUrl: pinId ? `https://www.pinterest.com/pin/${encodeURIComponent(pinId)}/` : undefined,
    };
  }

  return {
    accountId: ctx.accountId,
    platform: 'pinterest',
    accountName: ctx.accountName,
    ok: false,
    error: pinRes.error || 'Échec création du Pin Pinterest.',
  };
}

/**
 * YouTube Data API v3 Publisher (Video & Shorts via Resumable Upload).
 */
export async function publishToYouTube(ctx: PublisherCommonContext): Promise<PublishAccountResult> {
  const videoUrl = ctx.mediaUrls.find((u) => isVideoMediaUrl(u));
  const compat = validatePlatformMediaCompatibility('youtube', {
    images: 0,
    videos: videoUrl ? 1 : 0,
  });
  if (!compat.ok || !videoUrl) {
    return {
      accountId: ctx.accountId,
      platform: 'youtube',
      accountName: ctx.accountName,
      ok: false,
      error: compat.error,
    };
  }

  const [vid, token] = await Promise.all([
    resolveVideoBinary(videoUrl),
    getComposioConnectedAccountToken(ctx.connectedAccountId),
  ]);
  if (!vid) {
    return {
      accountId: ctx.accountId,
      platform: 'youtube',
      accountName: ctx.accountName,
      ok: false,
      error: 'Impossible de lire le fichier vidéo pour YouTube.',
    };
  }
  if (!token) {
    return {
      accountId: ctx.accountId,
      platform: 'youtube',
      accountName: ctx.accountName,
      ok: false,
      error: 'Jeton OAuth YouTube indisponible. Reconnectez YouTube dans Paramètres.',
    };
  }

  const { title, description } = buildYouTubeMetadata(ctx.text, ctx.postType);
  const initRes = await fetch(
    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Length': String(vid.sizeBytes),
        'X-Upload-Content-Type': vid.mimeType,
      },
      body: JSON.stringify({
        snippet: {
          title,
          description,
          categoryId: '22',
        },
        status: {
          privacyStatus: 'public',
          selfDeclaredMadeForKids: false,
        },
      }),
      signal: AbortSignal.timeout(15000),
    }
  );

  const uploadUrl = initRes.headers.get('location') || '';
  if (!initRes.ok || !uploadUrl) {
    const errTxt = await initRes.text().catch(() => '');
    return {
      accountId: ctx.accountId,
      platform: 'youtube',
      accountName: ctx.accountName,
      ok: false,
      error: `Initialisation upload YouTube échouée (HTTP ${initRes.status})${errTxt ? `: ${errTxt.slice(0, 120)}` : ''}`,
    };
  }

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': vid.mimeType,
      'Content-Length': String(vid.sizeBytes),
    },
    body: new Uint8Array(vid.buffer),
    signal: AbortSignal.timeout(45000),
  });
  const data = (await putRes.json().catch(() => null)) as Record<string, unknown> | null;

  if (putRes.ok) {
    const videoId = typeof data?.id === 'string' ? data.id : '';
    return {
      accountId: ctx.accountId,
      platform: 'youtube',
      accountName: ctx.accountName,
      ok: true,
      platformPostId: videoId || undefined,
      platformPostUrl: videoId ? `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}` : undefined,
    };
  }

  return {
    accountId: ctx.accountId,
    platform: 'youtube',
    accountName: ctx.accountName,
    ok: false,
    error: `Upload vidéo YouTube échoué (HTTP ${putRes.status}).`,
  };
}
