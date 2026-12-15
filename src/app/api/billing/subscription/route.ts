import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, requireWorkspaceRole, handleApiError } from '@/lib/security/guards';
import { getRoleCapabilities } from '@/lib/permissions';
import { getPlanConfig, getWorkspaceUsageAndPlan } from '@/lib/plans';
import { computeEffectiveEntitlements } from '@/lib/entitlements';
import { PayerProfileCandidate, resolvePaymentPayer } from '@/lib/payment-payer';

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
      const ents = computeEffectiveEntitlements({
        workspacePlan: 'free',
        userId: user.id,
        role: user.role,
        isLifetimeFree: user.isLifetimeFree,
      });
      const fallbackPlan = ents.effectivePlan;
      return NextResponse.json({
        success: true,
        plan: fallbackPlan,
        planConfig: getPlanConfig(fallbackPlan),
        entitlements: ents,
        subscription: null,
        subscriptionEvents: [],
        usage: {
          socialAccounts: { current: 0, limit: ents.limits.socialAccounts },
          pulsePages: { current: 0, limit: ents.limits.pulsePages },
          teamMembers: { current: 1, limit: ents.limits.teamMembers },
          monthlyPosts: { current: 0, limit: ents.limits.monthlyPosts },
          monthlyAiCredits: { current: 0, limit: ents.limits.monthlyAiCredits },
        },
        transactions: [],
        isLifetimeFree: Boolean(user.isLifetimeFree || user.role === 'super_admin'),
        canManageBilling,
      });
    }

    const [{ workspaceName, plan, planConfig, entitlements, usage }, subRes, txRes, wsProfilesRes, eventsRes] =
      await Promise.all([
        getWorkspaceUsageAndPlan({
          supabase,
          workspaceId,
          userId: user.id,
          role: user.role,
          isLifetimeFree: user.isLifetimeFree,
        }),
        supabase
          .from('subscriptions')
          .select('id, plan, status, currency, amount, billing_cycle, expires_at, created_at')
          .eq('workspace_id', workspaceId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('mobile_money_transactions')
          .select('id, user_id, phone_number, provider, currency, amount, plan, status, transaction_ref, metadata, created_at, verified_at')
          .eq('workspace_id', workspaceId)
          .order('created_at', { ascending: false })
          .limit(15),
        supabase
          .from('user_profiles')
          .select('id, full_name, email, role')
          .eq('workspace_id', workspaceId)
          .limit(20),
        supabase
          .from('subscription_events')
          .select('id, event_type, from_plan, to_plan, metadata, created_at')
          .eq('workspace_id', workspaceId)
          .order('created_at', { ascending: false })
          .limit(10),
      ]);

    let rawTransactions = (txRes.data || []) as Array<Record<string, any>>;
    if (txRes.error) {
      const fallbackTxRes = await supabase
        .from('mobile_money_transactions')
        .select('id, user_id, phone_number, provider, currency, amount, plan, status, transaction_ref, created_at, verified_at')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(15);
      rawTransactions = (fallbackTxRes.data || []) as Array<Record<string, any>>;
    }

    const wsProfiles = (wsProfilesRes.data || []) as PayerProfileCandidate[];
    const profileById = new Map<string, PayerProfileCandidate>();
    for (const p of wsProfiles) {
      if (p.id) profileById.set(p.id, p);
    }
    const workspaceOwner =
      wsProfiles.find((p) => p.role === 'admin' || p.role === 'super_admin') || wsProfiles[0] || null;

    const enrichedTransactions = rawTransactions.map((tx) => {
      const payer = resolvePaymentPayer({
        tx: {
          user_id: tx.user_id || null,
          phone_number: tx.phone_number || null,
          metadata: (tx.metadata as Record<string, unknown> | null) || null,
        },
        profileById,
        workspaceOwner,
      });
      return {
        id: tx.id,
        provider: tx.provider,
        currency: tx.currency,
        amount: tx.amount,
        plan: tx.plan,
        status: tx.status,
        transaction_ref: tx.transaction_ref,
        created_at: tx.created_at,
        verified_at: tx.verified_at,
        payer_name: payer.payer_name,
        payer_email: payer.payer_email,
        payer_phone: payer.payer_phone,
        payer_source: payer.payer_source,
      };
    });

    const subscription = subRes.data || null;
    const isExpired = entitlements.isExpired;
    const effectivePlan = entitlements.effectivePlan;
    const subscriptionEvents = eventsRes.error ? [] : eventsRes.data || [];

    return NextResponse.json({
      success: true,
      workspaceId,
      workspaceName,
      plan: effectivePlan,
      planConfig: planConfig || getPlanConfig(effectivePlan),
      entitlements,
      subscription: subscription ? { ...subscription, isExpired } : null,
      subscriptionEvents,
      usage,
      transactions: enrichedTransactions,
      isLifetimeFree: Boolean(user.isLifetimeFree || user.role === 'super_admin'),
      canManageBilling,
    });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
