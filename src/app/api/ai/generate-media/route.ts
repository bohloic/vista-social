import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, handleApiError, sanitizePromptForLLM } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { consumeAiCredit, requireFeatureEntitlement } from '@/lib/entitlements';
import { optimizeVisualPromptForFlyer } from '@/lib/gemini';
import { CURATED_FLYER_PRESETS } from '@/lib/flyer-studio';
import {
  buildDeterministicMotionBlueprint,
  getMotionCanvasDimensions,
  ImageMotionId,
  MotionAspectRatio,
  MotionPresetId,
  validateCloudflareAccountId,
} from '@/lib/motion-studio';

export const dynamic = 'force-dynamic';

const generateMediaSchema = z
  .object({
    prompt: z.string().min(2, 'Le prompt doit comporter au moins 2 caractères').max(1000, 'Prompt trop long'),
    aspectRatio: z.enum(['1:1', '16:9', '9:16', '4:5', 'a4']).default('1:1'),
    style: z
      .enum(['photorealistic', 'cinematic', 'minimalist', 'vibrant', 'corporate', 'luxury', 'flyer_promo', '3d_clay'])
      .default('photorealistic'),
    platform: z.string().optional(),
    optimizeWithLLM: z.boolean().default(true),
    provider: z.enum(['motion_design', 'auto', 'cloudflare', 'flux']).default('auto'),
    motionPreset: z
      .enum(['kinetic_typography', 'glass_cards', 'orbit_particles', 'diagonal_reveal', 'split_showcase', 'pulse_spotlight'])
      .optional(),
    imageMotion: z
      .enum(['ken_burns_zoom', 'floating_3d_card', 'parallax_pan', 'pulse_beat', 'reveal_curtain'])
      .optional(),
    durationSec: z.number().int().min(3).max(12).default(5),
  })
  .strict();

async function callCloudflareWorkersAI(params: {
  optimizedPrompt: string;
}): Promise<{ imageUrl?: string; error?: string }> {
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!accountId || !apiToken) {
    return { error: 'CLOUDFLARE_ACCOUNT_ID ou CLOUDFLARE_API_TOKEN non configurée' };
  }

  const accountCheck = validateCloudflareAccountId(accountId);
  if (!accountCheck.valid) {
    return { error: accountCheck.reason || 'CLOUDFLARE_ACCOUNT_ID invalide' };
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
          prompt: params.optimizedPrompt.slice(0, 2000),
          steps: 4,
        }),
        signal: AbortSignal.timeout(25000),
      }
    );

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok) {
      return { error: `Cloudflare Workers AI HTTP ${res.status}` };
    }

    if (contentType.startsWith('image/')) {
      const arrayBuffer = await res.arrayBuffer();
      const base64 = Buffer.from(arrayBuffer).toString('base64');
      return { imageUrl: `data:${contentType};base64,${base64}` };
    }

    const data = (await res.json()) as {
      success?: boolean;
      result?: { image?: string };
      errors?: Array<{ message?: string }>;
    };

    const rawImage = data?.result?.image?.trim();
    if (data?.success !== false && rawImage) {
      if (rawImage.startsWith('data:image/')) {
        return { imageUrl: rawImage };
      }
      const mime = rawImage.startsWith('iVBOR') ? 'image/png' : 'image/jpeg';
      return { imageUrl: `data:${mime};base64,${rawImage}` };
    }

    const cfMsg = data?.errors?.[0]?.message;
    return { error: cfMsg ? `Cloudflare AI: ${cfMsg}` : 'Réponse Cloudflare Workers AI sans image' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec appel Cloudflare Workers AI' };
  }
}

async function callFluxHuggingFace(params: {
  optimizedPrompt: string;
  width: number;
  height: number;
}): Promise<{ imageUrl?: string; error?: string }> {
  const hfToken = (process.env.HUGGINGFACE_API_KEY || '').trim();
  if (!hfToken) {
    return { error: 'HUGGINGFACE_API_KEY non configurée' };
  }

  try {
    const res = await fetch(
      'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${hfToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          inputs: params.optimizedPrompt,
          parameters: {
            width: Math.min(1024, params.width),
            height: Math.min(1024, params.height),
          },
        }),
        signal: AbortSignal.timeout(20000),
      }
    );

    if (!res.ok) {
      return { error: `FLUX HuggingFace HTTP ${res.status}` };
    }

    const contentType = res.headers.get('content-type') || 'image/png';
    if (!contentType.startsWith('image/')) {
      return { error: 'Réponse FLUX non-image' };
    }

    const arrayBuffer = await res.arrayBuffer();
    const base64 = Buffer.from(arrayBuffer).toString('base64');
    return { imageUrl: `data:${contentType};base64,${base64}` };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec génération FLUX' };
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);
    const rl = checkRateLimit(`ai:${user.id}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Limite de requêtes IA atteinte. Veuillez patienter.', retryAfter: rl.retryAfter },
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
    await consumeAiCredit({
      supabase,
      workspaceId: wsId,
      userId: user.id,
      role: user.role,
      isLifetimeFree: user.isLifetimeFree,
      feature: 'generate_media',
    });

    const body = await req.json();
    const validated = generateMediaSchema.parse(body);

    const sanitizedPrompt = sanitizePromptForLLM(validated.prompt);
    const { width, height } = getMotionCanvasDimensions(validated.aspectRatio);

    // 1. LLM-Powered Prompt Optimization & Dynamic Typography Analysis
    const designAnalysis = validated.optimizeWithLLM
      ? await optimizeVisualPromptForFlyer(sanitizedPrompt, validated.style, validated.aspectRatio)
      : {
          englishPrompt: `${sanitizedPrompt}, 8k commercial photography, clean composition`,
          headline: sanitizedPrompt.slice(0, 48),
          subtitle: 'Campagne sur mesure PulseSocial Studio',
          badge: 'NOUVEAU',
          cta: 'En savoir plus →',
          suggestedOverlayLayout: 'bottom' as const,
          accentColor: '#8B5CF6',
        };

    const finalVisualPrompt =
      designAnalysis.englishPrompt ||
      `${sanitizedPrompt}, 8k commercial photography, advertising key visual, clean composition with negative space for typography, no baked-in text`;

    // 2. Try configured free Studio API connectors (Cloudflare Workers AI -> Hugging Face FLUX)
    let resolvedImageUrl: string | null = null;
    let providerUsed: string = 'motion_design';
    const notices: string[] = [];

    const tryOrder: Array<'cloudflare' | 'flux'> =
      validated.provider === 'motion_design'
        ? []
        : validated.provider === 'auto'
          ? ['cloudflare', 'flux']
          : [validated.provider];

    for (const p of tryOrder) {
      if (resolvedImageUrl) break;
      if (p === 'cloudflare') {
        const res = await callCloudflareWorkersAI({
          optimizedPrompt: finalVisualPrompt,
        });
        if (res.imageUrl) {
          resolvedImageUrl = res.imageUrl;
          providerUsed = 'cloudflare';
        } else if (res.error) {
          notices.push(`Cloudflare AI: ${res.error}`);
        }
      } else if (p === 'flux') {
        const res = await callFluxHuggingFace({
          optimizedPrompt: finalVisualPrompt,
          width,
          height,
        });
        if (res.imageUrl) {
          resolvedImageUrl = res.imageUrl;
          providerUsed = 'flux';
        } else if (res.error) {
          notices.push(`FLUX HuggingFace: ${res.error}`);
        }
      }
    }

    const motionBlueprint = buildDeterministicMotionBlueprint(
      sanitizedPrompt,
      validated.style,
      validated.aspectRatio,
      {
        motionPreset: validated.motionPreset as MotionPresetId | undefined,
        imageMotion: validated.imageMotion as ImageMotionId | undefined,
        durationSec: validated.durationSec,
        headline: designAnalysis.headline,
        subtitle: designAnalysis.subtitle,
        badge: designAnalysis.badge,
        cta: designAnalysis.cta,
        accentColor: designAnalysis.accentColor,
        backgroundImageUrl: resolvedImageUrl,
        providerUsed,
      }
    );

    const providerNotice =
      resolvedImageUrl
        ? `Visuel généré via ${providerUsed === 'cloudflare' ? 'Cloudflare Workers AI (FLUX.1)' : 'FLUX.1 Hugging Face'} et animé en Motion Design 60fps.`
        : validated.provider === 'motion_design'
          ? 'Scène Motion Design 60fps générée sur mesure depuis votre prompt (export HD PNG & vidéo .webm).'
          : `Connecteur IA externe indisponible (${notices.join(' • ') || 'clé API non configurée'}). Scène Motion Design animée générée en direct — configurez CLOUDFLARE_ACCOUNT_ID + CLOUDFLARE_API_TOKEN ou HUGGINGFACE_API_KEY pour combiner un fond photoréaliste.`;

    return NextResponse.json({
      success: true,
      mode: resolvedImageUrl ? 'hybrid_api_motion' : 'motion_design',
      providerUsed,
      providerNotice,
      configuredConnectors: {
        cloudflare: Boolean(
          process.env.CLOUDFLARE_ACCOUNT_ID?.trim() && process.env.CLOUDFLARE_API_TOKEN?.trim()
        ),
        flux: Boolean(process.env.HUGGINGFACE_API_KEY?.trim()),
      },
      imageUrl: resolvedImageUrl,
      url: resolvedImageUrl,
      prompt: validated.prompt,
      aspectRatio: validated.aspectRatio,
      style: validated.style,
      dimensions: { width, height },
      optimizedPrompt: designAnalysis.englishPrompt,
      motionBlueprint,
      overlayData: {
        headline: motionBlueprint.headline,
        subtitle: motionBlueprint.subtitle,
        badge: motionBlueprint.badge,
        cta: motionBlueprint.cta,
        suggestedLayout: designAnalysis.suggestedOverlayLayout,
        accentColor: motionBlueprint.palette[2],
      },
      curatedPresets: CURATED_FLYER_PRESETS,
      architecture:
        'Studio Motion Design (Canvas 60fps + .webm/PNG) & API Générative Gratuite (Cloudflare Workers AI / Hugging Face FLUX)',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
