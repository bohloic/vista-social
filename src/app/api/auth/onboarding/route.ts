import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { ApiError, handleApiError, requireUser } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { onboardingSubmissionSchema } from '@/lib/onboarding';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);

    const rl = checkRateLimit(`onboarding:${user.id}`, {
      maxTokens: 10,
      refillRate: 1,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: 'Trop de requêtes. Veuillez patienter quelques secondes.',
          retryAfter: rl.retryAfter,
        },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = onboardingSubmissionSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsed.error.issues[0]?.message || 'Données d’inscription invalides.',
        },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DB_UNAVAILABLE', 'Base de données indisponible.');
    }

    const {
      firstName,
      lastName,
      workspaceName,
      businessType,
      acquisitionSource,
      primaryGoal,
    } = parsed.data;

    const fullName = `${firstName} ${lastName}`.trim();
    const nowIso = new Date().toISOString();

    const fullUpdate = {
      first_name: firstName,
      last_name: lastName,
      full_name: fullName,
      business_type: businessType,
      acquisition_source: acquisitionSource,
      primary_goal: primaryGoal,
      onboarding_completed: true,
      onboarding_completed_at: nowIso,
    };

    let updateRes = await supabase
      .from('user_profiles')
      .update(fullUpdate)
      .eq('id', user.id)
      .select('id, workspace_id, role')
      .maybeSingle();

    if (updateRes.error) {
      updateRes = await supabase
        .from('user_profiles')
        .update({ full_name: fullName })
        .eq('id', user.id)
        .select('id, workspace_id, role')
        .maybeSingle();
    }

    if (updateRes.error) {
      throw new ApiError(500, 'ONBOARDING_UPDATE_FAILED', updateRes.error.message);
    }

    const sessionWsId = updateRes.data?.workspace_id || user.workspaceId || user.workspace_id || null;
    const liveRole = String(updateRes.data?.role || user.role || 'client').toLowerCase();
    let finalWorkspaceName: string | undefined;

    if (sessionWsId) {
      const wsRes = await supabase
        .from('workspaces')
        .select('id, name, owner_user_id')
        .eq('id', sessionWsId)
        .maybeSingle();

      const wsData = wsRes.data;
      if (wsData) {
        finalWorkspaceName = wsData.name;
        const canRenameWorkspace =
          liveRole === 'super_admin' ||
          liveRole === 'admin' ||
          (wsData.owner_user_id && wsData.owner_user_id === user.id);

        if (workspaceName && canRenameWorkspace) {
          const { error: wsRenameErr } = await supabase
            .from('workspaces')
            .update({ name: workspaceName })
            .eq('id', sessionWsId);
          if (!wsRenameErr) {
            finalWorkspaceName = workspaceName;
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      profile: {
        firstName,
        lastName,
        fullName,
        workspaceName: finalWorkspaceName,
        businessType,
        acquisitionSource,
        primaryGoal,
        onboardingCompleted: true,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}
