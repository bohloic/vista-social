import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

interface OverviewMember {
  id: string;
  full_name: string;
  email: string;
  role: string;
  is_lifetime_free: boolean;
  workspace_id: string | null;
  created_at?: string;
}

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    if (user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Accès réservé au Super-Admin.');
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin_overview:${user.id}:${ip}`, {
      maxTokens: 30,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const [wsRes, membersRes, profilesRes] = await Promise.all([
      supabase
        .from('workspaces')
        .select('id, name, slug, plan, created_at')
        .order('created_at', { ascending: false }),
      supabase
        .from('workspace_members')
        .select('id, workspace_id, user_id, role, created_at')
        .order('created_at', { ascending: true }),
      // Strictly exclude sensitive credential fields (password_hash, salt)
      supabase
        .from('user_profiles')
        .select('id, full_name, email, role, workspace_id, is_lifetime_free, created_at')
        .order('created_at', { ascending: false }),
    ]);

    if (wsRes.error) {
      throw new ApiError(500, 'ADMIN_OVERVIEW_ERROR', wsRes.error.message);
    }

    const workspacesRaw = wsRes.data || [];
    const membershipsRaw = membersRes.data || [];
    const profilesRaw = profilesRes.data || [];

    const profileById = new Map<string, (typeof profilesRaw)[number]>();
    for (const p of profilesRaw) {
      profileById.set(p.id, p);
    }

    const assignedUserIds = new Set<string>();
    const workspaces = workspacesRaw.map((ws) => {
      const byUser = new Map<string, OverviewMember>();

      for (const m of membershipsRaw) {
        if (m.workspace_id !== ws.id) continue;
        const p = profileById.get(m.user_id);
        assignedUserIds.add(m.user_id);
        byUser.set(m.user_id, {
          id: m.user_id,
          full_name: p?.full_name || 'Collaborateur',
          email: p?.email || '',
          role: m.role || p?.role || 'editor',
          is_lifetime_free: Boolean(p?.is_lifetime_free),
          workspace_id: ws.id,
          created_at: m.created_at || p?.created_at,
        });
      }

      for (const p of profilesRaw) {
        if (p.workspace_id !== ws.id) continue;
        assignedUserIds.add(p.id);
        if (!byUser.has(p.id)) {
          byUser.set(p.id, {
            id: p.id,
            full_name: p.full_name || 'Collaborateur',
            email: p.email || '',
            role: p.role || 'admin',
            is_lifetime_free: Boolean(p.is_lifetime_free),
            workspace_id: ws.id,
            created_at: p.created_at,
          });
        }
      }

      const members = Array.from(byUser.values());
      const adminsCount = members.filter(
        (mem) => mem.role === 'admin' || mem.role === 'super_admin'
      ).length;

      return {
        id: ws.id,
        name: ws.name,
        slug: ws.slug,
        plan: ws.plan || 'free',
        created_at: ws.created_at,
        adminsCount,
        membersCount: members.length,
        members,
      };
    });

    const unassignedUsers: OverviewMember[] = profilesRaw
      .filter((p) => !assignedUserIds.has(p.id) && !p.workspace_id)
      .map((p) => ({
        id: p.id,
        full_name: p.full_name || 'Utilisateur',
        email: p.email || '',
        role: p.role || 'client',
        is_lifetime_free: Boolean(p.is_lifetime_free),
        workspace_id: null,
        created_at: p.created_at,
      }));

    return NextResponse.json({
      success: true,
      summary: {
        totalWorkspaces: workspaces.length,
        totalUsers: profilesRaw.length,
        totalAdmins: profilesRaw.filter((p) => p.role === 'admin').length,
        totalSuperAdmins: profilesRaw.filter((p) => p.role === 'super_admin').length,
      },
      workspaces,
      unassignedUsers,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
