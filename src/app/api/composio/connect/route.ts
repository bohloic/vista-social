import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, requireWorkspaceRoleOrOwner, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { checkWorkspaceQuota } from '@/lib/plans';
import {
  ComposioApiError,
  buildComposioCallbackUrl,
  createComposioConnectLink,
  normalizePlatformAndToolkit,
  resolveAppOrigin,
  sanitizeNextPath,
} from '@/lib/composio';

export const dynamic = 'force-dynamic';

const isUuid = (val?: string) =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

const connectBodySchema = z
  .object({
    toolkit: z.string().min(1).max(64).optional(),
    platform: z.string().min(1).max(64).optional(),
    next: z.string().max(256).optional(),
    authConfigId: z.string().max(128).optional(),
    workspaceId: z.string().max(64).optional(),
  })
  .strict()
  .refine((data) => Boolean(data.toolkit || data.platform), {
    message: 'Un paramètre toolkit ou platform est requis.',
  });

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rl = checkRateLimit(`composio_connect:${user.id}:${ip}`, {
      maxTokens: 20,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { success: false, error: 'Trop de requêtes, veuillez patienter.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = connectBodySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || 'Paramètres de connexion invalides.',
        },
        { status: 422 }
      );
    }

    const requestedWsId = parsed.data.workspaceId;
    const workspaceId =
      (requestedWsId && isUuid(requestedWsId) ? requestedWsId : undefined) ||
      user.workspaceId ||
      user.workspace_id;

    if (workspaceId && isUuid(workspaceId)) {
      await requireWorkspaceRoleOrOwner({
        supabase: getAdminSupabase(),
        userId: user.id,
        workspaceId,
        allowedRoles: ['super_admin', 'admin', 'manager', 'editor'],
        currentUserRole: user.role,
      });
    }

    const targetInput = parsed.data.platform || parsed.data.toolkit || '';
    const normalized = normalizePlatformAndToolkit(targetInput);
    if (!normalized) {
      return NextResponse.json(
        { success: false, error: `Réseau ou toolkit non supporté : ${targetInput}` },
        { status: 400 }
      );
    }

    // Enforce plan quota only when adding a net-new social account (allow re-connecting existing ones)
    if (workspaceId && isUuid(workspaceId)) {
      const supabase = getAdminSupabase();
      if (supabase) {
        const { data: existingPlatformAcc } = await supabase
          .from('social_accounts')
          .select('id')
          .eq('workspace_id', workspaceId)
          .eq('platform', normalized.platform)
          .limit(1)
          .maybeSingle();

        if (!existingPlatformAcc) {
          const quota = await checkWorkspaceQuota({
            supabase,
            workspaceId,
            resource: 'social_accounts',
            isLifetimeFree: user.isLifetimeFree,
            role: user.role,
            userId: user.id,
          });
          if (!quota.allowed) {
            return NextResponse.json(
              {
                success: false,
                code: 'PLAN_LIMIT_REACHED',
                error: quota.message,
                upgradeUrl: quota.upgradeUrl,
              },
              { status: 402 }
            );
          }
        }
      }
    }

    const origin = resolveAppOrigin(req);
    const safeNext = sanitizeNextPath(parsed.data.next, '/settings');
    const callbackUrl = buildComposioCallbackUrl(origin, {
      next: safeNext,
      toolkit: normalized.toolkitSlug,
      platform: normalized.platform,
    });

    // Multi-tenant Connect Link bound strictly to authenticated Supabase user.id
    const linkResult = await createComposioConnectLink({
      userId: user.id,
      platformOrToolkit: normalized.platform,
      callbackUrl,
      authConfigIdOverride: parsed.data.authConfigId,
    });

    return NextResponse.json({
      success: true,
      redirectUrl: linkResult.redirectUrl,
      connectedAccountId: linkResult.connectedAccountId,
      toolkit: linkResult.toolkitSlug,
      platform: linkResult.platform,
      callbackUrl,
    });
  } catch (err: unknown) {
    if (err instanceof ComposioApiError) {
      return NextResponse.json(
        { success: false, error: err.message, code: err.code },
        { status: err.status }
      );
    }
    return handleApiError(err);
  }
}
