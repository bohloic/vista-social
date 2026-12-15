import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, handleApiError, sanitizePromptForLLM } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { consumeAiCredit, requireFeatureEntitlement } from '@/lib/entitlements';
import { planFlowVideoStoryboard } from '@/lib/flow-video-director';
import { getConfiguredVideoProviders } from '@/lib/flow-video-config';

export const dynamic = 'force-dynamic';

const storyboardSchema = z
  .object({
    prompt: z.string().min(2, 'Le prompt doit comporter au moins 2 caractères').max(1000, 'Prompt trop long'),
    totalDurationSec: z.number().int().min(12).max(30).default(15),
    aspectRatio: z.enum(['9:16', '16:9', '1:1']).default('9:16'),
    style: z.string().min(2).max(40).default('cinematic'),
    hasIngredientImage: z.boolean().default(false),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);
    const rl = checkRateLimit(`ai:${user.id}`, 12, 60_000);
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
      feature: 'flow_storyboard',
    });

    const body = await req.json();
    const validated = storyboardSchema.parse(body);
    const sanitizedPrompt = sanitizePromptForLLM(validated.prompt);

    const storyboard = await planFlowVideoStoryboard({
      prompt: sanitizedPrompt,
      totalDurationSec: validated.totalDurationSec,
      aspectRatio: validated.aspectRatio,
      style: validated.style,
      hasIngredientImage: validated.hasIngredientImage,
    });

    return NextResponse.json({
      success: true,
      storyboard,
      configuredVideoProviders: getConfiguredVideoProviders(),
    });
  } catch (err) {
    return handleApiError(err);
  }
}
