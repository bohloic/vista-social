import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  requireUser,
  requireWorkspaceRoleOrOwner,
  handleApiError,
  ApiError,
} from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { dispatchDueScheduledPosts } from '@/lib/scheduled-dispatcher';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const dispatchBodySchema = z
  .object({
    workspace_id: z.string().uuid('workspace_id invalide').optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);

    const rl = checkRateLimit(`dispatch_due:${user.id}`, 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Limite de requêtes atteinte. Veuillez patienter.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    let rawBody: unknown = {};
    try {
      const txt = await req.text();
      if (txt.trim()) rawBody = JSON.parse(txt);
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'Corps JSON invalide');
    }

    const parsed = dispatchBodySchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ApiError(422, 'VALIDATION_ERROR', parsed.error.issues[0]?.message || 'Payload invalide');
    }

    const workspaceId = parsed.data.workspace_id || user.workspaceId || user.workspace_id;
    if (!workspaceId) {
      throw new ApiError(400, 'MISSING_WORKSPACE_ID', 'workspace_id requis');
    }

    await requireWorkspaceRoleOrOwner({
      supabase,
      userId: user.id,
      workspaceId,
      allowedRoles: ['super_admin', 'admin', 'manager', 'editor'],
      currentUserRole: user.role,
    });

    if (!supabase) {
      return NextResponse.json({
        ok: true,
        scanned: 0,
        claimed: 0,
        published: 0,
        failed: 0,
        skipped: 0,
        recoveredStale: 0,
        results: [],
      });
    }

    const summary = await dispatchDueScheduledPosts({
      supabase,
      workspaceId,
      limit: 10,
    });

    return NextResponse.json({
      ok: true,
      executedAt: new Date().toISOString(),
      ...summary,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
