import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, handleApiError, sanitizePromptForLLM } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { optimizeVisualPromptForFlyer } from '@/lib/gemini';
import { CURATED_FLYER_PRESETS } from '@/lib/flyer-studio';
import {
  buildDeterministicMotionBlueprint,
  getMotionCanvasDimensions,
  MotionAspectRatio,
  MotionPresetId,
  validateExternalStudioUrl,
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
    provider: z.enum(['motion_design', 'auto', 'flux', 'leonardo', 'gemini_imagen', 'n8n']).default('motion_design'),
    motionPreset: z
      .enum(['kinetic_typography', 'glass_cards', 'orbit_particles', 'diagonal_reveal', 'split_showcase', 'pulse_spotlight'])
      .optional(),
    durationSec: z.number().int().min(3).max(12).default(5),
  })
  .strict();

async function callN8nStudioConnector(params: {
  prompt: string;
  optimizedPrompt: string;
  aspectRatio: MotionAspectRatio;
  style: string;
  platform?: string;
  workspaceId?: string;
}): Promise<{ imageUrl?: string; error?: string }> {
  const webhookUrl = (process.env.N8N_STUDIO_WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    return { error: 'N8N_STUDIO_WEBHOOK_URL non configurée' };
  }
  const ssrfCheck = validateExternalStudioUrl(webhookUrl);
  if (!ssrfCheck.valid) {
    return { error: ssrfCheck.reason || 'URL webhook n8n invalide' };
  }

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    const apiKey = (process.env.N8N_STUDIO_API_KEY || '').trim();
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        prompt: params.prompt,
        optimizedPrompt: params.optimizedPrompt,
        aspectRatio: params.aspectRatio,
        style: params.style,
        platform: params.platform || 'instagram',
        workspaceId: params.workspaceId || null,
      }),
      signal: AbortSignal.timeout(15000),
    });

    if (!res.ok) {
      return { error: `Webhook n8n HTTP ${res.status}` };
    }

    const data = (await res.json()) as Record<string, unknown>;
    const rawImage =
      (typeof data.imageUrl === 'string' && data.imageUrl) ||
      (typeof data.url === 'string' && data.url) ||
      (typeof data.base64Image === 'string' && data.base64Image) ||
      '';

    if (rawImage && (rawImage.startsWith('https://') || rawImage.startsWith('data:image/'))) {
      return { imageUrl: rawImage };
    }
    return { error: 'Réponse n8n sans imageUrl/base64Image valide' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec appel n8n' };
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

async function callLeonardoAI(params: {
  optimizedPrompt: string;
  width: number;
  height: number;
}): Promise<{ imageUrl?: string; error?: string }> {
  const leoKey = (process.env.LEONARDO_API_KEY || '').trim();
  if (!leoKey) {
    return { error: 'LEONARDO_API_KEY non configurée' };
  }

  try {
    const createRes = await fetch('https://cloud.leonardo.ai/api/rest/v1/generations', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${leoKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: params.optimizedPrompt,
        width: Math.min(1024, Math.max(512, Math.round(params.width / 8) * 8)),
        height: Math.min(1024, Math.max(512, Math.round(params.height / 8) * 8)),
        num_images: 1,
      }),
      signal: AbortSignal.timeout(10000),
    });

    if (!createRes.ok) {
      return { error: `Leonardo.AI HTTP ${createRes.status}` };
    }

    const createData = (await createRes.json()) as {
      sdGenerationJob?: { generationId?: string };
    };
    const generationId = createData?.sdGenerationJob?.generationId;
    if (!generationId) {
      return { error: 'Leonardo.AI generationId manquant' };
    }

    for (let attempt = 0; attempt < 6; attempt++) {
      await new Promise((r) => setTimeout(r, 2000));
      const pollRes = await fetch(
        `https://cloud.leonardo.ai/api/rest/v1/generations/${encodeURIComponent(generationId)}`,
        {
          headers: { Authorization: `Bearer ${leoKey}` },
          signal: AbortSignal.timeout(5000),
        }
      );
      if (!pollRes.ok) continue;
      const pollData = (await pollRes.json()) as {
        generations_by_pk?: { generated_images?: Array<{ url?: string }> };
      };
      const url = pollData?.generations_by_pk?.generated_images?.[0]?.url;
      if (url && url.startsWith('https://')) {
        return { imageUrl: url };
      }
    }

    return { error: 'Délai dépassé sur Leonardo.AI' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec appel Leonardo.AI' };
  }
}

async function callGeminiImagen(params: {
  optimizedPrompt: string;
  aspectRatio: MotionAspectRatio;
}): Promise<{ imageUrl?: string; error?: string }> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    return { error: 'GEMINI_API_KEY non configurée' };
  }

  const ratioMap: Record<MotionAspectRatio, string> = {
    '1:1': '1:1',
    '16:9': '16:9',
    '9:16': '9:16',
    '4:5': '3:4',
    a4: '3:4',
  };

  try {
    const res = await fetch(
      'https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          instances: [{ prompt: params.optimizedPrompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio: ratioMap[params.aspectRatio] || '1:1',
          },
        }),
        signal: AbortSignal.timeout(15000),
      }
    );

    if (!res.ok) {
      return { error: `Gemini Imagen HTTP ${res.status}` };
    }

    const data = (await res.json()) as {
      predictions?: Array<{ bytesBase64Encoded?: string; mimeType?: string }>;
    };
    const pred = data?.predictions?.[0];
    if (pred?.bytesBase64Encoded) {
      const mime = pred.mimeType || 'image/png';
      return { imageUrl: `data:${mime};base64,${pred.bytesBase64Encoded}` };
    }
    return { error: 'Réponse Gemini Imagen vide' };
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Échec Gemini Imagen' };
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user } = await requireUser(req);
    const rl = checkRateLimit(`ai:${user.id}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Limite de requêtes IA atteinte. Veuillez patienter.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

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

    // 2. Try configured Studio API connectors ONLY if requested (never fall back to stock burger SVG)
    let resolvedImageUrl: string | null = null;
    let providerUsed: string = 'motion_design';
    const notices: string[] = [];

    const tryOrder: Array<'n8n' | 'flux' | 'leonardo' | 'gemini_imagen'> =
      validated.provider === 'motion_design'
        ? []
        : validated.provider === 'auto'
          ? ['n8n', 'flux', 'leonardo', 'gemini_imagen']
          : [validated.provider];

    for (const p of tryOrder) {
      if (resolvedImageUrl) break;
      if (p === 'n8n') {
        const res = await callN8nStudioConnector({
          prompt: sanitizedPrompt,
          optimizedPrompt: finalVisualPrompt,
          aspectRatio: validated.aspectRatio,
          style: validated.style,
          platform: validated.platform,
          workspaceId: user.workspaceId || user.workspace_id,
        });
        if (res.imageUrl) {
          resolvedImageUrl = res.imageUrl;
          providerUsed = 'n8n';
        } else if (res.error) {
          notices.push(`n8n: ${res.error}`);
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
          notices.push(`FLUX: ${res.error}`);
        }
      } else if (p === 'leonardo') {
        const res = await callLeonardoAI({
          optimizedPrompt: finalVisualPrompt,
          width,
          height,
        });
        if (res.imageUrl) {
          resolvedImageUrl = res.imageUrl;
          providerUsed = 'leonardo';
        } else if (res.error) {
          notices.push(`Leonardo.AI: ${res.error}`);
        }
      } else if (p === 'gemini_imagen') {
        const res = await callGeminiImagen({
          optimizedPrompt: finalVisualPrompt,
          aspectRatio: validated.aspectRatio,
        });
        if (res.imageUrl) {
          resolvedImageUrl = res.imageUrl;
          providerUsed = 'gemini_imagen';
        } else if (res.error) {
          notices.push(`Imagen: ${res.error}`);
        }
      }
    }

    const motionBlueprint = buildDeterministicMotionBlueprint(
      sanitizedPrompt,
      validated.style,
      validated.aspectRatio,
      {
        motionPreset: validated.motionPreset as MotionPresetId | undefined,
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
        ? `Visuel généré via ${providerUsed.toUpperCase()} et prêt pour l'animation Motion Design.`
        : validated.provider === 'motion_design'
          ? 'Scène Motion Design générée sur mesure depuis votre prompt (export HD PNG & vidéo .webm).'
          : `Connecteur API externe indisponible (${notices.join(' • ') || 'clé API non configurée'}). Scène Motion Design générée sur mesure en direct — configurez N8N_STUDIO_WEBHOOK_URL, HUGGINGFACE_API_KEY (FLUX) ou LEONARDO_API_KEY pour combiner un fond photoréaliste.`;

    return NextResponse.json({
      success: true,
      mode: resolvedImageUrl ? 'hybrid_api_motion' : 'motion_design',
      providerUsed,
      providerNotice,
      configuredConnectors: {
        n8n: Boolean(process.env.N8N_STUDIO_WEBHOOK_URL?.trim()),
        flux: Boolean(process.env.HUGGINGFACE_API_KEY?.trim()),
        leonardo: Boolean(process.env.LEONARDO_API_KEY?.trim()),
        geminiImagen: Boolean(process.env.GEMINI_API_KEY?.trim()),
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
      architecture: 'Studio Motion Design (Canvas 60fps + .webm/PNG) & API Générative Sur Mesure (n8n/FLUX/Leonardo)',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
