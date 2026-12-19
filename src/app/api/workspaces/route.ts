import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { createSignedSession, verifySignedSession } from '@/lib/auth-crypto';
import { requireUser, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { createWorkspaceSchema, switchWorkspaceSchema } from '@/lib/workspace-validation';
import { requireFeatureEntitlement } from '@/lib/entitlements';
import { buildUserSessionPayload, getUserSessionCookieOptions } from '@/lib/session-policy';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const supabase = getAdminSupabase();
    if (!supabase) {
      return NextResponse.json({
        success: true,
        activeWorkspaceId: user.workspaceId || user.workspace_id || null,
        workspaces: [],
      });
    }

    const activeWsId = user.workspaceId || user.workspace_id || null;

    const { data: memberships } = await supabase
      .from('workspace_members')
      .select('workspace_id, role, workspaces(id, name, slug, plan, created_at)')
      .eq('user_id', user.id)
      .order('created_at', { ascending: true });

    const byId = new Map<
      string,
      { id: string; name: string; slug: string; plan: string; role: string; created_at?: string }
    >();

    for (const m of memberships || []) {
      const ws = Array.isArray(m.workspaces) ? m.workspaces[0] : m.workspaces;
      if (ws?.id) {
        byId.set(ws.id, {
          id: ws.id,
          name: ws.name,
          slug: ws.slug,
          plan: ws.plan || 'free',
          role: m.role || user.role,
          created_at: ws.created_at,
        });
      }
    }

    if (activeWsId && !byId.has(activeWsId)) {
      const { data: activeWs } = await supabase
        .from('workspaces')
        .select('id, name, slug, plan, created_at')
        .eq('id', activeWsId)
        .maybeSingle();
      if (activeWs?.id) {
        byId.set(activeWs.id, {
          id: activeWs.id,
          name: activeWs.name,
          slug: activeWs.slug,
          plan: activeWs.plan || 'free',
          role: user.role,
          created_at: activeWs.created_at,
        });
      }
    }

    return NextResponse.json({
      success: true,
      activeWorkspaceId: activeWsId,
      workspaces: Array.from(byId.values()),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rl = checkRateLimit(`workspaces_create:${user.id}:${ip}`, {
      maxTokens: 10,
      refillRate: 1,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = createWorkspaceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides' },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    // Enforce multi_workspace entitlement when creating an additional workspace
    const { count: existingCount } = await supabase
      .from('workspace_members')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', user.id);

    if ((existingCount || 0) >= 1 && user.role !== 'super_admin' && !user.isLifetimeFree) {
      await requireFeatureEntitlement({
        supabase,
        user,
        workspaceId: user.workspaceId || user.workspace_id,
        feature: 'multi_workspace',
      });
    }

    // Limit workspaces created per non-super_admin user to prevent abuse
    if (user.role !== 'super_admin' && !user.isLifetimeFree) {
      const { count } = await supabase
        .from('workspace_members')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id);
      if ((count || 0) >= 3) {
        throw new ApiError(
          402,
          'FREE_WORKSPACE_LIMIT',
          'Vous avez atteint la limite de 3 espaces de travail. Passez au forfait Agence pour gérer plus d’espaces.'
        );
      }
    }

    const { name, workflowMode } = parsed.data;
    const slugBase = name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 32) || 'workspace';

    let wsInsertRes = await supabase
      .from('workspaces')
      .insert({
        name,
        slug: `${slugBase}-${Date.now().toString(36)}`,
        plan: 'free',
        owner_user_id: user.id,
      })
      .select('id, name, slug, plan, created_at')
      .single();

    if (wsInsertRes.error) {
      wsInsertRes = await supabase
        .from('workspaces')
        .insert({
          name,
          slug: `${slugBase}-${Date.now().toString(36)}`,
          plan: 'free',
        })
        .select('id, name, slug, plan, created_at')
        .single();
    }

    const { data: workspace, error: wsErr } = wsInsertRes;

    if (wsErr || !workspace) {
      throw new ApiError(500, 'WORKSPACE_CREATE_FAILED', wsErr?.message || 'Impossible de créer le workspace');
    }

    const assignedRole =
      user.role === 'super_admin'
        ? 'super_admin'
        : user.role === 'admin'
          ? 'admin'
          : 'client';

    await supabase.from('workspace_members').upsert(
      {
        workspace_id: workspace.id,
        user_id: user.id,
        role: assignedRole,
      },
      { onConflict: 'workspace_id,user_id' }
    );

    await supabase
      .from('user_profiles')
      .update({
        workspace_id: workspace.id,
      })
      .eq('id', user.id);

    const existingCookieVal = req.cookies.get('pulsesocial_session')?.value;
    const existingDecoded = existingCookieVal ? verifySignedSession(existingCookieVal) : null;

    const { payload: createSessionPayload, cookieMaxAgeSec: createMaxAgeSec } = buildUserSessionPayload(
      {
        id: user.id,
        userId: user.id,
        email: user.email,
        role: assignedRole,
        workspaceId: workspace.id,
        isLifetimeFree: Boolean(user.isLifetimeFree),
        ...(existingDecoded?.authProvider ? { authProvider: existingDecoded.authProvider } : {}),
        ...(existingDecoded?.aal ? { aal: existingDecoded.aal } : {}),
        ...(existingDecoded?.mfaVerified ? { mfaVerified: existingDecoded.mfaVerified } : {}),
      },
      existingDecoded
    );
    const sessionToken = createSignedSession(createSessionPayload);

    const res = NextResponse.json(
      {
        success: true,
        workspace: { ...workspace, role: assignedRole, workflowMode },
        message: `Workspace « ${workspace.name} » créé en plan Free (équipe & workflow prêts) !`,
      },
      { status: 201 }
    );

    res.cookies.set('pulsesocial_session', sessionToken, getUserSessionCookieOptions(createMaxAgeSec));

    return res;
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const body = await req.json();
    const parsed = switchWorkspaceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'workspaceId invalide' },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const targetWsId = parsed.data.workspaceId;

    // Strict anti-BOLA membership check
    const { data: member } = await supabase
      .from('workspace_members')
      .select('role')
      .eq('workspace_id', targetWsId)
      .eq('user_id', user.id)
      .maybeSingle();

    if (!member && user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Vous n’êtes pas membre de cet espace de travail.');
    }

    const { data: workspace } = await supabase
      .from('workspaces')
      .select('id, name, slug, plan')
      .eq('id', targetWsId)
      .maybeSingle();

    if (!workspace) {
      throw new ApiError(404, 'WORKSPACE_NOT_FOUND', 'Espace de travail introuvable.');
    }

    const nextRole = user.role === 'super_admin' ? 'super_admin' : member?.role || user.role;

    await supabase
      .from('user_profiles')
      .update({ workspace_id: workspace.id, role: nextRole })
      .eq('id', user.id);

    const existingCookieVal = req.cookies.get('pulsesocial_session')?.value;
    const existingDecoded = existingCookieVal ? verifySignedSession(existingCookieVal) : null;

    const { payload: switchSessionPayload, cookieMaxAgeSec: switchMaxAgeSec } = buildUserSessionPayload(
      {
        id: user.id,
        userId: user.id,
        email: user.email,
        role: nextRole,
        workspaceId: workspace.id,
        isLifetimeFree: Boolean(user.isLifetimeFree),
        ...(existingDecoded?.authProvider ? { authProvider: existingDecoded.authProvider } : {}),
        ...(existingDecoded?.aal ? { aal: existingDecoded.aal } : {}),
        ...(existingDecoded?.mfaVerified ? { mfaVerified: existingDecoded.mfaVerified } : {}),
      },
      existingDecoded
    );
    const sessionToken = createSignedSession(switchSessionPayload);

    const res = NextResponse.json({
      success: true,
      activeWorkspaceId: workspace.id,
      workspace: { ...workspace, role: nextRole },
      message: `Espace actif basculé sur « ${workspace.name} ».`,
    });

    res.cookies.set('pulsesocial_session', sessionToken, getUserSessionCookieOptions(switchMaxAgeSec));

    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
