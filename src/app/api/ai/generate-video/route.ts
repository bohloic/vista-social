import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, handleApiError, sanitizePromptForLLM } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { requireFeatureEntitlement } from '@/lib/entitlements';
import { validateCloudflareAccountId } from '@/lib/motion-studio';
import {
  FlowAspectRatio,
  validateAllowedVideoProxyUrl,
  validateProviderStatusUrl,
} from '@/lib/flow-video-studio';
import { getConfiguredVideoProviders } from '@/lib/flow-video-config';

export const dynamic = 'force-dynamic';

const generateVideoSchema = z
  .object({
    prompt: z.string().min(2, 'Prompt trop court').max(1500, 'Prompt trop long'),
    characterBible: z.string().max(800).optional(),
    aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
    durationSec: z.number().int().min(4).max(8).default(5),
    provider: z
      .enum(['auto', 'veo', 'fal', 'replicate', 'hf_wan', 'cloudflare_cinema'])
      .default('auto'),
    startImageUrl: z.string().max(6_000_000).nullable().optional(),
  })
  .strict();

function isSafeStartImage(raw?: string | null): boolean {
  if (!raw) return true;
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[a-zA-Z0-9+/=]+$/i.test(raw)) {
    return true;
  }
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'https:') return false;
    const h = parsed.hostname.toLowerCase();
    if (h === 'localhost' || h === '127.0.0.1' || h.endsWith('.local') || h.endsWith('.internal')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function toVideoProxyUrl(upstreamUrl: string): string {
  return `/api/ai/generate-video?action=proxy&url=${encodeURIComponent(upstreamUrl)}`;
}

async function callFalVideo(params: {
  prompt: string;
  aspectRatio: FlowAspectRatio;
  startImageUrl?: string | null;
}) {
  const falKey = (process.env.FAL_KEY || '').trim();
  if (!falKey) {
    return { error: 'FAL_KEY non configurée' };
  }

  const endpoint = params.startImageUrl
    ? 'https://queue.fal.run/fal-ai/wan/v2.2-a14b/image-to-video'
    : 'https://queue.fal.run/fal-ai/wan/v2.2-5b/text-to-video';

  try {
    const body: Record<string, unknown> = {
      prompt: params.prompt.slice(0, 1500),
      aspect_ratio: params.aspectRatio,
    };
    if (params.startImageUrl) {
      body.image_url = params.startImageUrl;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Key ${falKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) {
      return { error: `fal.ai HTTP ${res.status}` };
    }

    const data = (await res.json()) as {
      request_id?: string;
      status_url?: string;
      response_url?: string;
      video?: { url?: string };
    };

    if (data.video?.url) {
      return {
        status: 'completed' as const,
        mode: 'real_ai_video' as const,
        providerUsed: 'fal',
        videoUrl: toVideoProxyUrl(data.video.url),
      };
    }

    if (data.status_url && data.response_url) {
      return {
        status: 'queued' as const,
        mode: 'real_ai_video' as const,
        providerUsed: 'fal',
        jobId: data.request_id || '',
        statusUrl: data.status_url,
        responseUrl: data.response_url,
      };
    }

    return { error: 'Réponse fal.ai sans job de file d’attente' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec appel fal.ai' };
  }
}

async function callReplicateVideo(params: {
  prompt: string;
  aspectRatio: FlowAspectRatio;
  startImageUrl?: string | null;
}) {
  const token = (process.env.REPLICATE_API_TOKEN || '').trim();
  if (!token) {
    return { error: 'REPLICATE_API_TOKEN non configurée' };
  }

  const endpoint = params.startImageUrl
    ? 'https://api.replicate.com/v1/models/wavespeedai/wan-2.1-i2v-480p/predictions'
    : 'https://api.replicate.com/v1/models/wavespeedai/wan-2.1-t2v-480p/predictions';

  try {
    const input: Record<string, unknown> = {
      prompt: params.prompt.slice(0, 1500),
      aspect_ratio: params.aspectRatio,
    };
    if (params.startImageUrl) {
      input.image = params.startImageUrl;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ input }),
      signal: AbortSignal.timeout(20000),
    });

    if (!res.ok) {
      return { error: `Replicate HTTP ${res.status}` };
    }

    const data = (await res.json()) as {
      id?: string;
      urls?: { get?: string };
      output?: string | string[];
    };

    const immediate = Array.isArray(data.output) ? data.output[0] : data.output;
    if (typeof immediate === 'string' && immediate.startsWith('https://')) {
      return {
        status: 'completed' as const,
        mode: 'real_ai_video' as const,
        providerUsed: 'replicate',
        videoUrl: toVideoProxyUrl(immediate),
      };
    }

    if (data.id && data.urls?.get) {
      return {
        status: 'queued' as const,
        mode: 'real_ai_video' as const,
        providerUsed: 'replicate',
        jobId: data.id,
        statusUrl: data.urls.get,
      };
    }

    return { error: 'Réponse Replicate sans URL de suivi' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec appel Replicate' };
  }
}

async function callVeoVideo(params: {
  prompt: string;
  aspectRatio: FlowAspectRatio;
  durationSec: number;
  startImageUrl?: string | null;
}) {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { error: 'GEMINI_API_KEY non configurée' };
  }

  const veoModel = (process.env.VEO_MODEL || 'veo-2.0-generate-001').trim();
  const instance: Record<string, unknown> = {
    prompt: params.prompt.slice(0, 1500),
  };

  if (params.startImageUrl) {
    const match = params.startImageUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp));base64,(.+)$/i);
    if (match) {
      instance.image = {
        mimeType: match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase(),
        bytesBase64Encoded: match[2],
      };
    }
  }

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(veoModel)}:predictLongRunning`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          instances: [instance],
          parameters: {
            aspectRatio: params.aspectRatio,
            durationSeconds: Math.max(5, Math.min(8, params.durationSec)),
            sampleCount: 1,
          },
        }),
        signal: AbortSignal.timeout(20000),
      }
    );

    if (!res.ok) {
      const errBody = await res.json().catch(() => null) as { error?: { message?: string } } | null;
      const msg = errBody?.error?.message || `Google Veo HTTP ${res.status}`;
      return { error: `Google Veo (${res.status}): ${msg}` };
    }

    const data = (await res.json()) as { name?: string };
    if (data.name) {
      return {
        status: 'queued' as const,
        mode: 'real_ai_video' as const,
        providerUsed: 'veo',
        jobId: data.name,
      };
    }

    return { error: 'Réponse Google Veo sans operation name' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec appel Google Veo' };
  }
}

async function callHfWanVideo(params: {
  prompt: string;
  aspectRatio: FlowAspectRatio;
  startImageUrl?: string | null;
}) {
  const hfToken = (process.env.HUGGINGFACE_API_KEY || '').trim();
  if (!hfToken) {
    return { error: 'HUGGINGFACE_API_KEY non configurée' };
  }

  const endpoint = params.startImageUrl
    ? 'https://router.huggingface.co/fal-ai/fal-ai/wan/v2.2-a14b/image-to-video'
    : 'https://router.huggingface.co/fal-ai/fal-ai/wan/v2.2-5b/text-to-video';

  try {
    const body: Record<string, unknown> = {
      prompt: params.prompt.slice(0, 1500),
      aspect_ratio: params.aspectRatio,
    };
    if (params.startImageUrl) {
      body.image_url = params.startImageUrl;
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${hfToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(28000),
    });

    if (res.status === 402) {
      return {
        error:
          'Crédits Hugging Face Inference épuisés (HTTP 402) — utilisez Cloudflare Cinéma (gratuit) ou fal.ai/Replicate',
      };
    }
    if (!res.ok) {
      return { error: `HF Wan Video HTTP ${res.status}` };
    }

    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.startsWith('video/')) {
      const buf = Buffer.from(await res.arrayBuffer());
      return {
        status: 'completed' as const,
        mode: 'real_ai_video' as const,
        providerUsed: 'hf_wan',
        videoUrl: `data:${ct.split(';')[0]};base64,${buf.toString('base64')}`,
      };
    }

    const data = (await res.json()) as {
      video?: { url?: string };
      request_id?: string;
      status_url?: string;
      response_url?: string;
    };

    if (data.video?.url) {
      return {
        status: 'completed' as const,
        mode: 'real_ai_video' as const,
        providerUsed: 'hf_wan',
        videoUrl: toVideoProxyUrl(data.video.url),
      };
    }

    return { error: 'Réponse HF Wan sans flux vidéo' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec appel HF Wan' };
  }
}

async function callCloudflareCinemaKeyframe(params: { prompt: string }) {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!accountId || !apiToken) {
    return { error: 'CLOUDFLARE_ACCOUNT_ID ou CLOUDFLARE_API_TOKEN non configurée' };
  }
  const check = validateCloudflareAccountId(accountId);
  if (!check.valid) {
    return { error: check.reason || 'CLOUDFLARE_ACCOUNT_ID invalide' };
  }

  try {
    const res = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/@cf/black-forest-labs/flux-1-schnell`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          prompt: `${params.prompt.slice(0, 1900)}, cinematic movie still, 8k, sharp focus`,
          steps: 4,
        }),
        signal: AbortSignal.timeout(25000),
      }
    );

    if (!res.ok) {
      return { error: `Cloudflare Workers AI HTTP ${res.status}` };
    }

    const data = (await res.json()) as {
      success?: boolean;
      result?: { image?: string };
    };
    const raw = data?.result?.image?.trim();
    if (data?.success !== false && raw) {
      const dataUrl = raw.startsWith('data:image/')
        ? raw
        : `data:${raw.startsWith('iVBOR') ? 'image/png' : 'image/jpeg'};base64,${raw}`;
      return {
        status: 'completed' as const,
        mode: 'cloudflare_keyframe' as const,
        providerUsed: 'cloudflare_cinema',
        keyframeImageUrl: dataUrl,
      };
    }

    return { error: 'Réponse Cloudflare Workers AI vide' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec Cloudflare Cinéma' };
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);
    const rl = checkRateLimit(`ai-video:${user.id}`, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Limite de requêtes vidéo IA atteinte. Patientez un instant.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const wsId = user.workspaceId || user.workspace_id;
    await requireFeatureEntitlement({
      supabase,
      user,
      workspaceId: wsId,
      feature: 'studio',
    });

    const body = await req.json();
    const validated = generateVideoSchema.parse(body);
    if (!isSafeStartImage(validated.startImageUrl)) {
      return NextResponse.json({ error: 'Image de départ invalide ou non sécurisée' }, { status: 422 });
    }

    const cleanPrompt = sanitizePromptForLLM(validated.prompt);
    const cleanBible = validated.characterBible ? sanitizePromptForLLM(validated.characterBible) : '';
    const fullPrompt = cleanBible ? `${cleanBible}. ${cleanPrompt}` : cleanPrompt;

    const enableVeoInAuto = process.env.ENABLE_GOOGLE_VEO === 'true';
    const order: Array<'fal' | 'replicate' | 'veo' | 'hf_wan' | 'cloudflare_cinema'> =
      validated.provider === 'auto'
        ? [
            'fal',
            'replicate',
            ...(enableVeoInAuto ? (['veo'] as const) : []),
            'hf_wan',
            'cloudflare_cinema',
          ]
        : [validated.provider];

    const notices: string[] = [];

    for (const p of order) {
      if (p === 'fal') {
        const res = await callFalVideo({
          prompt: fullPrompt,
          aspectRatio: validated.aspectRatio,
          startImageUrl: validated.startImageUrl,
        });
        if (!('error' in res)) {
          return NextResponse.json({ success: true, ...res, notice: notices.join(' • ') || undefined });
        }
        if (res.error) notices.push(res.error);
      } else if (p === 'replicate') {
        const res = await callReplicateVideo({
          prompt: fullPrompt,
          aspectRatio: validated.aspectRatio,
          startImageUrl: validated.startImageUrl,
        });
        if (!('error' in res)) {
          return NextResponse.json({ success: true, ...res, notice: notices.join(' • ') || undefined });
        }
        if (res.error) notices.push(res.error);
      } else if (p === 'veo') {
        const res = await callVeoVideo({
          prompt: fullPrompt,
          aspectRatio: validated.aspectRatio,
          durationSec: validated.durationSec,
          startImageUrl: validated.startImageUrl,
        });
        if (!('error' in res)) {
          return NextResponse.json({ success: true, ...res, notice: notices.join(' • ') || undefined });
        }
        if (res.error) notices.push(res.error);
      } else if (p === 'hf_wan') {
        const res = await callHfWanVideo({
          prompt: fullPrompt,
          aspectRatio: validated.aspectRatio,
          startImageUrl: validated.startImageUrl,
        });
        if (!('error' in res)) {
          return NextResponse.json({ success: true, ...res, notice: notices.join(' • ') || undefined });
        }
        if (res.error) notices.push(res.error);
      } else if (p === 'cloudflare_cinema') {
        const res = await callCloudflareCinemaKeyframe({ prompt: fullPrompt });
        if (!('error' in res)) {
          return NextResponse.json({
            success: true,
            ...res,
            notice:
              notices.length > 0
                ? `Moteurs vidéo temps-réel indisponibles (${notices.join(' • ')}). Plan généré avec Cloudflare FLUX.1 Cinéma gratuit.`
                : 'Plan généré avec Cloudflare Workers AI (FLUX.1 gratuit).',
          });
        }
        if (res.error) notices.push(res.error);
      }
    }

    return NextResponse.json(
      {
        success: false,
        error: notices.join(' • ') || 'Aucun moteur vidéo IA disponible',
        configuredVideoProviders: getConfiguredVideoProviders(),
      },
      { status: 502 }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

export async function GET(req: NextRequest) {
  try {
    await requireUser(req);
    const sp = req.nextUrl.searchParams;
    const action = sp.get('action') || 'status';

    if (action === 'status') {
      return NextResponse.json({
        success: true,
        configuredVideoProviders: getConfiguredVideoProviders(),
      });
    }

    if (action === 'proxy') {
      const targetUrl = sp.get('url');
      const check = validateAllowedVideoProxyUrl(targetUrl);
      if (!check.valid || !targetUrl) {
        return NextResponse.json({ error: check.reason || 'URL proxy refusée' }, { status: 400 });
      }

      const parsed = new URL(targetUrl);
      const headers: Record<string, string> = {};
      if (parsed.hostname.toLowerCase() === 'generativelanguage.googleapis.com') {
        const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
        if (geminiKey) headers['x-goog-api-key'] = geminiKey;
      }

      const upstream = await fetch(parsed.toString(), {
        headers,
        signal: AbortSignal.timeout(30000),
      });
      if (!upstream.ok || !upstream.body) {
        return NextResponse.json(
          { error: `Proxy vidéo HTTP ${upstream.status}` },
          { status: upstream.status || 502 }
        );
      }

      const ct = upstream.headers.get('content-type') || 'video/mp4';
      return new NextResponse(upstream.body, {
        status: 200,
        headers: {
          'Content-Type': ct.startsWith('video/') ? ct : 'video/mp4',
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    if (action === 'poll') {
      const provider = sp.get('provider');
      const statusUrl = sp.get('statusUrl');
      const responseUrl = sp.get('responseUrl');
      const jobId = sp.get('jobId');

      if (provider === 'fal') {
        const check = validateProviderStatusUrl('fal', statusUrl);
        if (!check.valid || !statusUrl) {
          return NextResponse.json({ error: check.reason }, { status: 400 });
        }
        const falKey = (process.env.FAL_KEY || '').trim();
        if (!falKey) return NextResponse.json({ error: 'FAL_KEY manquante' }, { status: 503 });

        const stRes = await fetch(statusUrl, {
          headers: { Authorization: `Key ${falKey}` },
          signal: AbortSignal.timeout(10000),
        });
        if (!stRes.ok) {
          return NextResponse.json({ status: 'queued' });
        }
        const stData = (await stRes.json()) as { status?: string };
        if (stData.status === 'FAILED') {
          return NextResponse.json({ status: 'error', error: 'Échec du rendu fal.ai' });
        }
        if (stData.status !== 'COMPLETED') {
          return NextResponse.json({ status: 'queued', upstreamStatus: stData.status });
        }

        const respCheck = validateProviderStatusUrl('fal', responseUrl);
        if (!respCheck.valid || !responseUrl) {
          return NextResponse.json({ error: 'responseUrl fal.ai invalide' }, { status: 400 });
        }
        const outRes = await fetch(responseUrl, {
          headers: { Authorization: `Key ${falKey}` },
          signal: AbortSignal.timeout(15000),
        });
        const outData = (await outRes.json()) as {
          video?: { url?: string };
          data?: { video?: { url?: string } };
        };
        const rawVideoUrl = outData?.video?.url || outData?.data?.video?.url;
        if (rawVideoUrl && validateAllowedVideoProxyUrl(rawVideoUrl).valid) {
          return NextResponse.json({
            status: 'completed',
            mode: 'real_ai_video',
            videoUrl: toVideoProxyUrl(rawVideoUrl),
          });
        }
        return NextResponse.json({ status: 'error', error: 'URL vidéo fal.ai absente' });
      }

      if (provider === 'replicate') {
        const check = validateProviderStatusUrl('replicate', statusUrl);
        if (!check.valid || !statusUrl) {
          return NextResponse.json({ error: check.reason }, { status: 400 });
        }
        const token = (process.env.REPLICATE_API_TOKEN || '').trim();
        if (!token) return NextResponse.json({ error: 'REPLICATE_API_TOKEN manquante' }, { status: 503 });

        const rRes = await fetch(statusUrl, {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10000),
        });
        const rData = (await rRes.json()) as {
          status?: string;
          output?: string | string[];
          error?: string;
        };
        if (rData.status === 'failed' || rData.status === 'canceled') {
          return NextResponse.json({ status: 'error', error: rData.error || 'Échec Replicate' });
        }
        if (rData.status !== 'succeeded') {
          return NextResponse.json({ status: 'queued', upstreamStatus: rData.status });
        }
        const rawOut = Array.isArray(rData.output) ? rData.output[0] : rData.output;
        if (typeof rawOut === 'string' && validateAllowedVideoProxyUrl(rawOut).valid) {
          return NextResponse.json({
            status: 'completed',
            mode: 'real_ai_video',
            videoUrl: toVideoProxyUrl(rawOut),
          });
        }
        return NextResponse.json({ status: 'error', error: 'Sortie Replicate invalide' });
      }

      if (provider === 'veo') {
        const check = validateProviderStatusUrl('veo', jobId);
        if (!check.valid || !jobId) {
          return NextResponse.json({ error: check.reason }, { status: 400 });
        }
        const apiKey = (process.env.GEMINI_API_KEY || '').trim();
        if (!apiKey) return NextResponse.json({ error: 'GEMINI_API_KEY manquante' }, { status: 503 });

        const vRes = await fetch(`https://generativelanguage.googleapis.com/v1beta/${jobId}`, {
          headers: { 'x-goog-api-key': apiKey },
          signal: AbortSignal.timeout(10000),
        });
        const vData = (await vRes.json()) as {
          done?: boolean;
          error?: { message?: string };
          response?: {
            generatedVideos?: Array<{ video?: { uri?: string } }>;
          };
        };
        if (vData.error) {
          return NextResponse.json({ status: 'error', error: vData.error.message || 'Erreur Google Veo' });
        }
        if (!vData.done) {
          return NextResponse.json({ status: 'queued' });
        }
        const uri = vData.response?.generatedVideos?.[0]?.video?.uri;
        if (uri && validateAllowedVideoProxyUrl(uri).valid) {
          return NextResponse.json({
            status: 'completed',
            mode: 'real_ai_video',
            videoUrl: toVideoProxyUrl(uri),
          });
        }
        return NextResponse.json({ status: 'error', error: 'URI vidéo Google Veo introuvable' });
      }

      return NextResponse.json({ error: 'Provider de polling non supporté' }, { status: 400 });
    }

    return NextResponse.json({ error: 'Action invalide' }, { status: 400 });
  } catch (err) {
    return handleApiError(err);
  }
}
