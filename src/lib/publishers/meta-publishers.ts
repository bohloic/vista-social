import { executeComposioProxy, executeComposioTool } from '../composio';
import {
  ensurePublicHttpsMediaUrl,
  isVideoMediaUrl,
  sleep,
  unwrapProxyData,
} from '../media-staging';
import {
  validatePlatformMediaCompatibility,
  type PublishAccountResult,
} from '../social-publish-helpers';

export interface PublisherCommonContext {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId: string;
  userId: string;
  connectedAccountId: string;
  accountId: string;
  accountName: string;
  text: string;
  mediaUrls: string[];
  postType?: string;
  metadata?: Record<string, unknown>;
}

async function metaGraphRequest(params: {
  url: string;
  method: 'GET' | 'POST';
  body?: Record<string, unknown>;
  token?: string;
  userId: string;
  connectedAccountId: string;
}): Promise<{ ok: boolean; data?: unknown; error?: string; status: number }> {
  if (params.token) {
    try {
      const res = await fetch(params.url, {
        method: params.method,
        headers: {
          Authorization: `Bearer ${params.token}`,
          ...(params.body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(params.body ? { body: JSON.stringify(params.body) } : {}),
        signal: AbortSignal.timeout(20000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok) {
        const errMsg =
          (data && typeof data === 'object' && (data as { error?: { message?: string } }).error?.message) ||
          `HTTP ${res.status}`;
        return { ok: false, data, error: errMsg, status: res.status };
      }
      return { ok: true, data, status: res.status };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Erreur réseau Meta Graph',
        status: 500,
      };
    }
  }

  return executeComposioProxy({
    userId: params.userId,
    connectedAccountId: params.connectedAccountId,
    endpoint: params.url,
    method: params.method,
    body: params.body,
  });
}

async function pollMetaContainerStatus(params: {
  baseUrl: string;
  containerId: string;
  statusField: 'status_code' | 'status';
  token?: string;
  userId: string;
  connectedAccountId: string;
  maxAttempts?: number;
}): Promise<{ ready: boolean; error?: string }> {
  const maxAttempts = params.maxAttempts ?? 10;
  for (let i = 0; i < maxAttempts; i++) {
    const url = `${params.baseUrl}/${encodeURIComponent(params.containerId)}?fields=${params.statusField}`;
    const res = await metaGraphRequest({
      url,
      method: 'GET',
      token: params.token,
      userId: params.userId,
      connectedAccountId: params.connectedAccountId,
    });
    if (res.ok && res.data) {
      const p = unwrapProxyData(res.data);
      const status = String(p?.[params.statusField] || '').toUpperCase();
      if (status === 'FINISHED' || status === 'PUBLISHED') {
        return { ready: true };
      }
      if (status === 'ERROR' || status === 'EXPIRED') {
        return { ready: false, error: `Traitement média Meta échoué (${status}).` };
      }
    }
    if (i < maxAttempts - 1) {
      await sleep(2000);
    }
  }
  return { ready: true }; // Optimistically attempt publish if still processing after bounded poll
}

/**
 * Facebook Pages Publisher (Text, Single Image, Multi-Image 2-10, Video) using Page Access Token.
 */
export async function publishToFacebook(ctx: PublisherCommonContext): Promise<PublishAccountResult> {
  const imageUrls = ctx.mediaUrls.filter((u) => !isVideoMediaUrl(u)).slice(0, 10);
  const videoUrl = ctx.mediaUrls.find((u) => isVideoMediaUrl(u));

  const pagesRes = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint: 'https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token',
    method: 'GET',
  });

  const pagesPayload = pagesRes.ok ? unwrapProxyData(pagesRes.data) : null;
  const pages = Array.isArray(pagesPayload?.data)
    ? (pagesPayload.data as Array<Record<string, unknown>>)
    : [];
  const firstPage = pages[0];
  const pageId = typeof firstPage?.id === 'string' ? firstPage.id : '';
  const pageToken = typeof firstPage?.access_token === 'string' ? firstPage.access_token : undefined;

  if (!pageId) {
    if (imageUrls.length === 0 && !videoUrl) {
      const toolRes = await executeComposioTool({
        userId: ctx.userId,
        toolSlug: 'FACEBOOK_CREATE_POST',
        connectedAccountId: ctx.connectedAccountId,
        arguments: { message: ctx.text },
      });
      if (toolRes.ok) {
        return {
          accountId: ctx.accountId,
          platform: 'facebook',
          accountName: ctx.accountName,
          ok: true,
        };
      }
      return {
        accountId: ctx.accountId,
        platform: 'facebook',
        accountName: ctx.accountName,
        ok: false,
        error:
          pagesRes.error ||
          toolRes.error ||
          'Aucune Page Facebook gérée ou permission pages_manage_posts manquante.',
      };
    }

    return {
      accountId: ctx.accountId,
      platform: 'facebook',
      accountName: ctx.accountName,
      ok: false,
      error:
        pagesRes.error ||
        'Aucune Page Facebook trouvée pour publier votre média (vérifiez la permission pages_manage_posts).',
    };
  }

  // Video post
  if (videoUrl) {
    const publicVideoUrl = await ensurePublicHttpsMediaUrl({
      supabase: ctx.supabase,
      workspaceId: ctx.workspaceId,
      mediaUrl: videoUrl,
      kind: 'video',
    });
    if (!publicVideoUrl) {
      return {
        accountId: ctx.accountId,
        platform: 'facebook',
        accountName: ctx.accountName,
        ok: false,
        error: "Impossible d'héberger la vidéo en HTTPS public pour Facebook.",
      };
    }

    const vidRes = await metaGraphRequest({
      url: `https://graph-video.facebook.com/v21.0/${encodeURIComponent(pageId)}/videos`,
      method: 'POST',
      body: { file_url: publicVideoUrl, description: ctx.text },
      token: pageToken,
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
    });
    if (vidRes.ok) {
      const p = unwrapProxyData(vidRes.data);
      const id = typeof p?.id === 'string' ? p.id : '';
      return {
        accountId: ctx.accountId,
        platform: 'facebook',
        accountName: ctx.accountName,
        ok: true,
        platformPostId: id || undefined,
        platformPostUrl: id ? `https://www.facebook.com/${encodeURIComponent(id)}` : undefined,
      };
    }
    return {
      accountId: ctx.accountId,
      platform: 'facebook',
      accountName: ctx.accountName,
      ok: false,
      error: vidRes.error || 'Échec de publication vidéo Facebook.',
    };
  }

  // Stage images to public HTTPS URLs
  const publicImages: string[] = [];
  for (const img of imageUrls) {
    const url = await ensurePublicHttpsMediaUrl({
      supabase: ctx.supabase,
      workspaceId: ctx.workspaceId,
      mediaUrl: img,
      kind: 'image',
    });
    if (url) publicImages.push(url);
  }

  if (imageUrls.length > 0 && publicImages.length === 0) {
    return {
      accountId: ctx.accountId,
      platform: 'facebook',
      accountName: ctx.accountName,
      ok: false,
      error: "Impossible d'héberger les images en HTTPS public pour Facebook.",
    };
  }

  // Multi-image post (2-10 unpublished photos attached to feed post)
  if (publicImages.length >= 2) {
    const photoIds: string[] = [];
    for (const imgUrl of publicImages) {
      const upRes = await metaGraphRequest({
        url: `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/photos`,
        method: 'POST',
        body: { url: imgUrl, published: false },
        token: pageToken,
        userId: ctx.userId,
        connectedAccountId: ctx.connectedAccountId,
      });
      if (upRes.ok && upRes.data) {
        const p = unwrapProxyData(upRes.data);
        if (typeof p?.id === 'string' && p.id) {
          photoIds.push(p.id);
        }
      }
    }

    if (photoIds.length === 0) {
      return {
        accountId: ctx.accountId,
        platform: 'facebook',
        accountName: ctx.accountName,
        ok: false,
        error: "Échec d'upload multi-images sur la Page Facebook.",
      };
    }

    const feedRes = await metaGraphRequest({
      url: `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`,
      method: 'POST',
      body: {
        message: ctx.text,
        attached_media: photoIds.map((id) => ({ media_fbid: id })),
      },
      token: pageToken,
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
    });
    if (feedRes.ok) {
      const p = unwrapProxyData(feedRes.data);
      const id = typeof p?.id === 'string' ? p.id : '';
      return {
        accountId: ctx.accountId,
        platform: 'facebook',
        accountName: ctx.accountName,
        ok: true,
        platformPostId: id || undefined,
        platformPostUrl: id ? `https://www.facebook.com/${encodeURIComponent(id)}` : undefined,
        warning:
          photoIds.length < publicImages.length
            ? `${publicImages.length - photoIds.length} image(s) ignorée(s) sur Facebook.`
            : undefined,
      };
    }
    return {
      accountId: ctx.accountId,
      platform: 'facebook',
      accountName: ctx.accountName,
      ok: false,
      error: feedRes.error || 'Échec de publication multi-images Facebook.',
    };
  }

  // Single image or text-only
  const endpoint =
    publicImages.length === 1
      ? `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/photos`
      : `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/feed`;
  const body =
    publicImages.length === 1
      ? { url: publicImages[0], caption: ctx.text }
      : { message: ctx.text };

  const pubRes = await metaGraphRequest({
    url: endpoint,
    method: 'POST',
    body,
    token: pageToken,
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
  });

  if (pubRes.ok) {
    const p = unwrapProxyData(pubRes.data);
    const id = typeof p?.post_id === 'string' ? p.post_id : typeof p?.id === 'string' ? p.id : '';
    return {
      accountId: ctx.accountId,
      platform: 'facebook',
      accountName: ctx.accountName,
      ok: true,
      platformPostId: id || undefined,
      platformPostUrl: id ? `https://www.facebook.com/${encodeURIComponent(id)}` : undefined,
    };
  }

  return {
    accountId: ctx.accountId,
    platform: 'facebook',
    accountName: ctx.accountName,
    ok: false,
    error: pubRes.error || 'Échec de publication Facebook.',
  };
}

/**
 * Instagram Business Publisher (Single JPEG, Carousel 2-10 mixed/images, Reels Video).
 */
export async function publishToInstagram(ctx: PublisherCommonContext): Promise<PublishAccountResult> {
  const imageUrls = ctx.mediaUrls.filter((u) => !isVideoMediaUrl(u)).slice(0, 10);
  const videoUrls = ctx.mediaUrls.filter((u) => isVideoMediaUrl(u)).slice(0, 10);

  const compat = validatePlatformMediaCompatibility('instagram', {
    images: imageUrls.length,
    videos: videoUrls.length,
  });
  if (!compat.ok) {
    return {
      accountId: ctx.accountId,
      platform: 'instagram',
      accountName: ctx.accountName,
      ok: false,
      error: compat.error,
    };
  }

  const accountsRes = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint:
      'https://graph.facebook.com/v21.0/me/accounts?fields=id,access_token,instagram_business_account{id,username}',
    method: 'GET',
  });

  const payload = accountsRes.ok ? unwrapProxyData(accountsRes.data) : null;
  const pages = Array.isArray(payload?.data) ? (payload.data as Array<Record<string, unknown>>) : [];
  const matchedPage = pages.find((pg) => pg?.instagram_business_account);
  const igBiz = matchedPage?.instagram_business_account as Record<string, unknown> | undefined;
  const igUserId = typeof igBiz?.id === 'string' ? igBiz.id : '';
  const pageToken =
    typeof matchedPage?.access_token === 'string' ? matchedPage.access_token : undefined;

  if (!igUserId) {
    return {
      accountId: ctx.accountId,
      platform: 'instagram',
      accountName: ctx.accountName,
      ok: false,
      error:
        'Compte Instagram Business introuvable (liez votre compte Instagram Pro à une Page Facebook dans Meta).',
    };
  }

  const baseUrl = 'https://graph.facebook.com/v21.0';
  const totalItems = ctx.mediaUrls.slice(0, 10);
  const stagedItems: Array<{ kind: 'image' | 'video'; url: string }> = [];

  for (const raw of totalItems) {
    const kind = isVideoMediaUrl(raw) ? 'video' : 'image';
    const url = await ensurePublicHttpsMediaUrl({
      supabase: ctx.supabase,
      workspaceId: ctx.workspaceId,
      mediaUrl: raw,
      kind,
      forceJpeg: kind === 'image',
    });
    if (url) stagedItems.push({ kind, url });
  }

  if (stagedItems.length === 0) {
    return {
      accountId: ctx.accountId,
      platform: 'instagram',
      accountName: ctx.accountName,
      ok: false,
      error: "Impossible d'héberger les médias en HTTPS JPEG/MP4 pour Instagram.",
    };
  }

  let creationId = '';

  if (stagedItems.length === 1) {
    const item = stagedItems[0];
    const body =
      item.kind === 'video'
        ? { media_type: 'REELS', video_url: item.url, caption: ctx.text }
        : { image_url: item.url, caption: ctx.text };

    const containerRes = await metaGraphRequest({
      url: `${baseUrl}/${encodeURIComponent(igUserId)}/media`,
      method: 'POST',
      body,
      token: pageToken,
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
    });
    const cp = containerRes.ok ? unwrapProxyData(containerRes.data) : null;
    creationId = typeof cp?.id === 'string' ? cp.id : '';
    if (!creationId) {
      return {
        accountId: ctx.accountId,
        platform: 'instagram',
        accountName: ctx.accountName,
        ok: false,
        error: containerRes.error || 'Échec création du conteneur média Instagram.',
      };
    }

    const polled = await pollMetaContainerStatus({
      baseUrl,
      containerId: creationId,
      statusField: 'status_code',
      token: pageToken,
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      maxAttempts: item.kind === 'video' ? 12 : 4,
    });
    if (!polled.ready) {
      return {
        accountId: ctx.accountId,
        platform: 'instagram',
        accountName: ctx.accountName,
        ok: false,
        error: polled.error,
      };
    }
  } else {
    // Carousel (2-10 items)
    const childIds: string[] = [];
    for (const item of stagedItems) {
      const childBody =
        item.kind === 'video'
          ? { media_type: 'VIDEO', video_url: item.url, is_carousel_item: true }
          : { image_url: item.url, is_carousel_item: true };

      const cRes = await metaGraphRequest({
        url: `${baseUrl}/${encodeURIComponent(igUserId)}/media`,
        method: 'POST',
        body: childBody,
        token: pageToken,
        userId: ctx.userId,
        connectedAccountId: ctx.connectedAccountId,
      });
      const cp = cRes.ok ? unwrapProxyData(cRes.data) : null;
      const cid = typeof cp?.id === 'string' ? cp.id : '';
      if (cid) {
        if (item.kind === 'video') {
          await pollMetaContainerStatus({
            baseUrl,
            containerId: cid,
            statusField: 'status_code',
            token: pageToken,
            userId: ctx.userId,
            connectedAccountId: ctx.connectedAccountId,
            maxAttempts: 10,
          });
        }
        childIds.push(cid);
      }
    }

    if (childIds.length < 2) {
      return {
        accountId: ctx.accountId,
        platform: 'instagram',
        accountName: ctx.accountName,
        ok: false,
        error: 'Échec de préparation du carrousel Instagram (moins de 2 médias valides).',
      };
    }

    const parentRes = await metaGraphRequest({
      url: `${baseUrl}/${encodeURIComponent(igUserId)}/media`,
      method: 'POST',
      body: {
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        caption: ctx.text,
      },
      token: pageToken,
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
    });
    const pp = parentRes.ok ? unwrapProxyData(parentRes.data) : null;
    creationId = typeof pp?.id === 'string' ? pp.id : '';
    if (!creationId) {
      return {
        accountId: ctx.accountId,
        platform: 'instagram',
        accountName: ctx.accountName,
        ok: false,
        error: parentRes.error || 'Échec création du carrousel Instagram.',
      };
    }

    await pollMetaContainerStatus({
      baseUrl,
      containerId: creationId,
      statusField: 'status_code',
      token: pageToken,
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      maxAttempts: 5,
    });
  }

  const publishRes = await metaGraphRequest({
    url: `${baseUrl}/${encodeURIComponent(igUserId)}/media_publish`,
    method: 'POST',
    body: { creation_id: creationId },
    token: pageToken,
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
  });

  if (publishRes.ok) {
    const p = unwrapProxyData(publishRes.data);
    return {
      accountId: ctx.accountId,
      platform: 'instagram',
      accountName: ctx.accountName,
      ok: true,
      platformPostId: typeof p?.id === 'string' ? p.id : undefined,
    };
  }

  return {
    accountId: ctx.accountId,
    platform: 'instagram',
    accountName: ctx.accountName,
    ok: false,
    error: publishRes.error || 'Échec de publication Instagram.',
  };
}

/**
 * Threads API v1.0 Publisher (Text, Single Image, Single Video, Carousel 2-20).
 */
export async function publishToThreads(ctx: PublisherCommonContext): Promise<PublishAccountResult> {
  const baseUrl = 'https://graph.threads.net/v1.0';
  const meRes = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint: `${baseUrl}/me?fields=id,username`,
    method: 'GET',
  });

  const mePayload = meRes.ok ? unwrapProxyData(meRes.data) : null;
  const threadsUserId = typeof mePayload?.id === 'string' ? mePayload.id : '';
  if (!threadsUserId) {
    return {
      accountId: ctx.accountId,
      platform: 'threads',
      accountName: ctx.accountName,
      ok: false,
      error: meRes.error || 'Impossible de récupérer le profil Threads via Composio.',
    };
  }

  const rawItems = ctx.mediaUrls.slice(0, 20);
  const stagedItems: Array<{ kind: 'image' | 'video'; url: string }> = [];
  for (const raw of rawItems) {
    const kind = isVideoMediaUrl(raw) ? 'video' : 'image';
    const url = await ensurePublicHttpsMediaUrl({
      supabase: ctx.supabase,
      workspaceId: ctx.workspaceId,
      mediaUrl: raw,
      kind,
    });
    if (url) stagedItems.push({ kind, url });
  }

  if (rawItems.length > 0 && stagedItems.length === 0) {
    return {
      accountId: ctx.accountId,
      platform: 'threads',
      accountName: ctx.accountName,
      ok: false,
      error: "Impossible d'héberger les médias en HTTPS public pour Threads.",
    };
  }

  let creationId = '';

  if (stagedItems.length === 0) {
    const cRes = await executeComposioProxy({
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      endpoint: `${baseUrl}/${encodeURIComponent(threadsUserId)}/threads`,
      method: 'POST',
      body: { media_type: 'TEXT', text: ctx.text.slice(0, 500) },
    });
    const cp = cRes.ok ? unwrapProxyData(cRes.data) : null;
    creationId = typeof cp?.id === 'string' ? cp.id : '';
    if (!creationId) {
      return {
        accountId: ctx.accountId,
        platform: 'threads',
        accountName: ctx.accountName,
        ok: false,
        error: cRes.error || 'Échec création du post texte Threads.',
      };
    }
  } else if (stagedItems.length === 1) {
    const item = stagedItems[0];
    const body =
      item.kind === 'video'
        ? { media_type: 'VIDEO', video_url: item.url, text: ctx.text.slice(0, 500) }
        : { media_type: 'IMAGE', image_url: item.url, text: ctx.text.slice(0, 500) };

    const cRes = await executeComposioProxy({
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      endpoint: `${baseUrl}/${encodeURIComponent(threadsUserId)}/threads`,
      method: 'POST',
      body,
    });
    const cp = cRes.ok ? unwrapProxyData(cRes.data) : null;
    creationId = typeof cp?.id === 'string' ? cp.id : '';
    if (!creationId) {
      return {
        accountId: ctx.accountId,
        platform: 'threads',
        accountName: ctx.accountName,
        ok: false,
        error: cRes.error || 'Échec création du conteneur média Threads.',
      };
    }
    await pollMetaContainerStatus({
      baseUrl,
      containerId: creationId,
      statusField: 'status',
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      maxAttempts: item.kind === 'video' ? 12 : 4,
    });
  } else {
    const childIds: string[] = [];
    for (const item of stagedItems) {
      const childBody =
        item.kind === 'video'
          ? { media_type: 'VIDEO', video_url: item.url, is_carousel_item: true }
          : { media_type: 'IMAGE', image_url: item.url, is_carousel_item: true };
      const cRes = await executeComposioProxy({
        userId: ctx.userId,
        connectedAccountId: ctx.connectedAccountId,
        endpoint: `${baseUrl}/${encodeURIComponent(threadsUserId)}/threads`,
        method: 'POST',
        body: childBody,
      });
      const cp = cRes.ok ? unwrapProxyData(cRes.data) : null;
      const cid = typeof cp?.id === 'string' ? cp.id : '';
      if (cid) {
        await pollMetaContainerStatus({
          baseUrl,
          containerId: cid,
          statusField: 'status',
          userId: ctx.userId,
          connectedAccountId: ctx.connectedAccountId,
          maxAttempts: item.kind === 'video' ? 8 : 3,
        });
        childIds.push(cid);
      }
    }

    if (childIds.length < 2) {
      return {
        accountId: ctx.accountId,
        platform: 'threads',
        accountName: ctx.accountName,
        ok: false,
        error: 'Échec création du carrousel Threads (moins de 2 médias valides).',
      };
    }

    const parentRes = await executeComposioProxy({
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      endpoint: `${baseUrl}/${encodeURIComponent(threadsUserId)}/threads`,
      method: 'POST',
      body: {
        media_type: 'CAROUSEL',
        children: childIds.join(','),
        text: ctx.text.slice(0, 500),
      },
    });
    const pp = parentRes.ok ? unwrapProxyData(parentRes.data) : null;
    creationId = typeof pp?.id === 'string' ? pp.id : '';
    if (!creationId) {
      return {
        accountId: ctx.accountId,
        platform: 'threads',
        accountName: ctx.accountName,
        ok: false,
        error: parentRes.error || 'Échec création du conteneur parent carrousel Threads.',
      };
    }
  }

  const pubRes = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint: `${baseUrl}/${encodeURIComponent(threadsUserId)}/threads_publish`,
    method: 'POST',
    body: { creation_id: creationId },
  });

  if (pubRes.ok) {
    const p = unwrapProxyData(pubRes.data);
    const id = typeof p?.id === 'string' ? p.id : '';
    return {
      accountId: ctx.accountId,
      platform: 'threads',
      accountName: ctx.accountName,
      ok: true,
      platformPostId: id || undefined,
    };
  }

  return {
    accountId: ctx.accountId,
    platform: 'threads',
    accountName: ctx.accountName,
    ok: false,
    error: pubRes.error || 'Échec de publication Threads.',
  };
}

/**
 * WhatsApp Cloud API Publisher (Text, Images, Video).
 * Requires whatsapp_phone_number_id + default_recipient in account metadata or env vars.
 */
export async function publishToWhatsApp(ctx: PublisherCommonContext): Promise<PublishAccountResult> {
  const meta = ctx.metadata || {};
  const phoneNumberId =
    (typeof meta.whatsapp_phone_number_id === 'string' && meta.whatsapp_phone_number_id.trim()) ||
    (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim();
  const recipient =
    (typeof meta.default_recipient === 'string' && meta.default_recipient.trim()) ||
    (process.env.WHATSAPP_DEFAULT_RECIPIENT || '').trim();

  if (!phoneNumberId || !recipient) {
    return {
      accountId: ctx.accountId,
      platform: 'whatsapp',
      accountName: ctx.accountName,
      ok: false,
      error:
        'WhatsApp Cloud requiert whatsapp_phone_number_id et default_recipient (dans les métadonnées du compte ou WHATSAPP_PHONE_NUMBER_ID / WHATSAPP_DEFAULT_RECIPIENT).',
    };
  }

  const toNumber = recipient.replace(/[^0-9]/g, '');
  const endpoint = `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`;

  const videoUrl = ctx.mediaUrls.find((u) => isVideoMediaUrl(u));
  const imageUrls = ctx.mediaUrls.filter((u) => !isVideoMediaUrl(u)).slice(0, 10);

  if (videoUrl) {
    const publicVideoUrl = await ensurePublicHttpsMediaUrl({
      supabase: ctx.supabase,
      workspaceId: ctx.workspaceId,
      mediaUrl: videoUrl,
      kind: 'video',
    });
    if (!publicVideoUrl) {
      return {
        accountId: ctx.accountId,
        platform: 'whatsapp',
        accountName: ctx.accountName,
        ok: false,
        error: "Impossible d'héberger la vidéo en HTTPS public pour WhatsApp.",
      };
    }

    const res = await executeComposioProxy({
      userId: ctx.userId,
      connectedAccountId: ctx.connectedAccountId,
      endpoint,
      method: 'POST',
      body: {
        messaging_product: 'whatsapp',
        to: toNumber,
        type: 'video',
        video: { link: publicVideoUrl, caption: ctx.text.slice(0, 1024) },
      },
    });
    if (res.ok) {
      const p = unwrapProxyData(res.data);
      const msgs = Array.isArray(p?.messages) ? (p.messages as Array<{ id?: string }>) : [];
      return {
        accountId: ctx.accountId,
        platform: 'whatsapp',
        accountName: ctx.accountName,
        ok: true,
        platformPostId: msgs[0]?.id,
      };
    }
    return {
      accountId: ctx.accountId,
      platform: 'whatsapp',
      accountName: ctx.accountName,
      ok: false,
      error: res.error || 'Échec envoi vidéo WhatsApp.',
    };
  }

  if (imageUrls.length > 0) {
    const publicImages: string[] = [];
    for (const img of imageUrls) {
      const url = await ensurePublicHttpsMediaUrl({
        supabase: ctx.supabase,
        workspaceId: ctx.workspaceId,
        mediaUrl: img,
        kind: 'image',
      });
      if (url) publicImages.push(url);
    }
    if (publicImages.length === 0) {
      return {
        accountId: ctx.accountId,
        platform: 'whatsapp',
        accountName: ctx.accountName,
        ok: false,
        error: "Impossible d'héberger l'image en HTTPS public pour WhatsApp.",
      };
    }

    let firstMsgId: string | undefined;
    let lastError: string | undefined;
    let sentCount = 0;

    for (let i = 0; i < publicImages.length; i++) {
      const res = await executeComposioProxy({
        userId: ctx.userId,
        connectedAccountId: ctx.connectedAccountId,
        endpoint,
        method: 'POST',
        body: {
          messaging_product: 'whatsapp',
          to: toNumber,
          type: 'image',
          image: {
            link: publicImages[i],
            ...(i === 0 ? { caption: ctx.text.slice(0, 1024) } : {}),
          },
        },
      });
      if (res.ok) {
        sentCount += 1;
        if (!firstMsgId) {
          const p = unwrapProxyData(res.data);
          const msgs = Array.isArray(p?.messages) ? (p.messages as Array<{ id?: string }>) : [];
          firstMsgId = msgs[0]?.id;
        }
      } else {
        lastError = res.error;
      }
    }

    if (sentCount > 0) {
      return {
        accountId: ctx.accountId,
        platform: 'whatsapp',
        accountName: ctx.accountName,
        ok: true,
        platformPostId: firstMsgId,
        warning:
          sentCount < publicImages.length
            ? `${publicImages.length - sentCount} image(s) non envoyée(s) sur WhatsApp.`
            : undefined,
      };
    }
    return {
      accountId: ctx.accountId,
      platform: 'whatsapp',
      accountName: ctx.accountName,
      ok: false,
      error: lastError || 'Échec envoi image WhatsApp.',
    };
  }

  // Text-only WhatsApp message
  const res = await executeComposioProxy({
    userId: ctx.userId,
    connectedAccountId: ctx.connectedAccountId,
    endpoint,
    method: 'POST',
    body: {
      messaging_product: 'whatsapp',
      to: toNumber,
      type: 'text',
      text: { body: ctx.text.slice(0, 4096) },
    },
  });

  if (res.ok) {
    const p = unwrapProxyData(res.data);
    const msgs = Array.isArray(p?.messages) ? (p.messages as Array<{ id?: string }>) : [];
    return {
      accountId: ctx.accountId,
      platform: 'whatsapp',
      accountName: ctx.accountName,
      ok: true,
      platformPostId: msgs[0]?.id,
    };
  }

  const toolRes = await executeComposioTool({
    userId: ctx.userId,
    toolSlug: 'WHATSAPP_SEND_MESSAGE',
    connectedAccountId: ctx.connectedAccountId,
    arguments: { to_number: recipient, text: ctx.text.slice(0, 4096) },
  });
  if (toolRes.ok) {
    return {
      accountId: ctx.accountId,
      platform: 'whatsapp',
      accountName: ctx.accountName,
      ok: true,
    };
  }

  return {
    accountId: ctx.accountId,
    platform: 'whatsapp',
    accountName: ctx.accountName,
    ok: false,
    error: res.error || toolRes.error || 'Échec envoi WhatsApp.',
  };
}
