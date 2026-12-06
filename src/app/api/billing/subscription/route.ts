import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, requireWorkspaceRole, handleApiError } from '@/lib/security/guards';
import { getRoleCapabilities } from '@/lib/permissions';
import { getPlanConfig, getWorkspaceUsageAndPlan, normalizePlanId } from '@/lib/plans';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const isUuid = (val?: string) =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const supabase = getAdminSupabase();
    let workspaceId = user.workspaceId || user.workspace_id;

    if ((!workspaceId || !isUuid(workspaceId)) && supabase && user.role === 'super_admin') {
      const { data: firstWs } = await supabase.from('workspaces').select('id').limit(1).maybeSingle();
      if (firstWs?.id) workspaceId = firstWs.id;
    }

    if (workspaceId && isUuid(workspaceId)) {
      await requireWorkspaceRole(
        user.id,
        workspaceId,
        ['super_admin', 'admin', 'manager', 'client'],
        user.role
      );
    }

    const canManageBilling = getRoleCapabilities(user.role).canSubscribeOrPayBilling;

    if (!supabase || !workspaceId || !isUuid(workspaceId)) {
      const fallbackPlan = user.isLifetimeFree || user.role === 'super_admin' ? 'agency' : 'free';
      return NextResponse.json({
        success: true,
        plan: fallbackPlan,
        planConfig: getPlanConfig(fallbackPlan),
        subscription: null,
        usage: {
          socialAccounts: { current: 0, limit: getPlanConfig(fallbackPlan).limits.socialAccounts },
          pulsePages: { current: 0, limit: getPlanConfig(fallbackPlan).limits.pulsePages },
          teamMembers: { current: 1, limit: getPlanConfig(fallbackPlan).limits.teamMembers },
          monthlyPosts: { current: 0, limit: getPlanConfig(fallbackPlan).limits.monthlyPosts },
        },
        transactions: [],
        isLifetimeFree: Boolean(user.isLifetimeFree || user.role === 'super_admin'),
        canManageBilling,
      });
    }

    const [{ workspaceName, plan, planConfig, usage }, subRes, txRes] = await Promise.all([
      getWorkspaceUsageAndPlan({ supabase, workspaceId }),
      supabase
        .from('subscriptions')
        .select('id, plan, status, currency, amount, billing_cycle, expires_at, created_at')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from('mobile_money_transactions')
        .select('id, provider, currency, amount, plan, status, transaction_ref, created_at, verified_at')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(15),
    ]);

    const subscription = subRes.data || null;
    const isExpired = Boolean(
      subscription?.expires_at && new Date(subscription.expires_at).getTime() < Date.now()
    );
    const effectivePlan =
      user.isLifetimeFree || user.role === 'super_admin'
        ? 'agency'
        : isExpired
          ? 'free'
          : normalizePlanId(subscription?.status === 'active' ? subscription.plan : plan);

    return NextResponse.json({
      success: true,
      workspaceId,
      workspaceName,
      plan: effectivePlan,
      planConfig: getPlanConfig(effectivePlan),
      subscription: subscription ? { ...subscription, isExpired } : null,
      usage,
      transactions: txRes.data || [],
      isLifetimeFree: Boolean(user.isLifetimeFree || user.role === 'super_admin'),
      canManageBilling,
    });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
