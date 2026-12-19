// Single Source of Truth for PulseSocial Subscription Plans, Authoritative Server Pricing & Quotas

export type PlanId = 'free' | 'starter' | 'pro' | 'agency';
export type PaidPlanId = 'starter' | 'pro' | 'agency';
export type BillingCurrency = 'XOF' | 'EUR' | 'USD';
export type QuotaResource = 'social_accounts' | 'pulse_pages' | 'team_members' | 'posts';

export interface PlanPriceEntry {
  amount: number;
  symbol: string;
  period: string;
}

export interface PlanLimits {
  socialAccounts: number | null; // null = unlimited
  pulsePages: number | null;
  teamMembers: number | null;
  monthlyPosts: number | null;
  monthlyAiCredits: number | null;
}

export interface PlanDefinition {
  id: PlanId;
  name: string;
  badge: string;
  description: string;
  price: Record<BillingCurrency, PlanPriceEntry>;
  limits: PlanLimits;
  features: string[];
  popular: boolean;
}

export const PLAN_CATALOG: Record<PlanId, PlanDefinition> = {
  free: {
    id: 'free',
    name: 'Découverte Gratuit',
    badge: 'Plan Gratuit',
    description: 'Plan gratuit permanent après votre essai : 1 réseau social, 5 posts/mois et 1 Pulse Page.',
    price: {
      XOF: { amount: 0, symbol: 'FCFA', period: '/mois' },
      EUR: { amount: 0, symbol: '€', period: '/mois' },
      USD: { amount: 0, symbol: '$', period: '/mois' },
    },
    limits: {
      socialAccounts: 1,
      pulsePages: 1,
      teamMembers: 1,
      monthlyPosts: 5,
      monthlyAiCredits: 0,
    },
    features: [
      '1 compte social connecté & Planificateur de base',
      '5 publications programmées / mois',
      '1 Pulse Page (Link-in-bio)',
      'Analytics essentiels (7 derniers jours)',
    ],
    popular: false,
  },
  starter: {
    id: 'starter',
    name: 'Starter Solo',
    badge: 'Idéal Débutant & Créateur',
    description: 'Pour les indépendants et créateurs gérant jusqu’à 3 réseaux sociaux.',
    price: {
      XOF: { amount: 5000, symbol: 'FCFA', period: '/mois' },
      EUR: { amount: 9, symbol: '€', period: '/mois' },
      USD: { amount: 10, symbol: '$', period: '/mois' },
    },
    limits: {
      socialAccounts: 3,
      pulsePages: 2,
      teamMembers: 3,
      monthlyPosts: 60,
      monthlyAiCredits: 50,
    },
    features: [
      'Jusqu’à 3 comptes sociaux connectés',
      '60 publications / mois & Calendrier mensuel',
      'Génération IA & Studio Motion (50 crédits/mois)',
      'Boîte de réception unifiée (DMs & Commentaires)',
      '2 Pulse Pages & jusqu’à 3 membres d’équipe (avantages Starter partagés)',
    ],
    popular: false,
  },
  pro: {
    id: 'pro',
    name: 'Pro Community Manager',
    badge: 'Le Plus Populaire 🔥',
    description: 'Pour les CMs et PME cherchant à développer une audience engagée.',
    price: {
      XOF: { amount: 15000, symbol: 'FCFA', period: '/mois' },
      EUR: { amount: 25, symbol: '€', period: '/mois' },
      USD: { amount: 28, symbol: '$', period: '/mois' },
    },
    limits: {
      socialAccounts: 10,
      pulsePages: null,
      teamMembers: 10,
      monthlyPosts: null,
      monthlyAiCredits: null,
    },
    features: [
      'Jusqu’à 10 comptes sociaux connectés',
      'Publications illimitées & Carrousels HD',
      'Réponses intelligentes IA Gemini 3.5 Flash Lite illimitées',
      'Social Listening & Veille de réputation de marque',
      'Hub complet de gestion des avis clients',
      'Jusqu’à 10 membres d’équipe (avantages Pro partagés)',
      'Pulse Pages illimitées avec thèmes avancés',
      'Export de rapports d’audience & Analytics PDF',
    ],
    popular: true,
  },
  agency: {
    id: 'agency',
    name: 'Agence & Entreprise',
    badge: 'Multi-Équipes & Haute Performance',
    description: 'Pour les agences digitales gérant plusieurs marques et clients.',
    price: {
      XOF: { amount: 35000, symbol: 'FCFA', period: '/mois' },
      EUR: { amount: 55, symbol: '€', period: '/mois' },
      USD: { amount: 60, symbol: '$', period: '/mois' },
    },
    limits: {
      socialAccounts: null,
      pulsePages: null,
      teamMembers: null,
      monthlyPosts: null,
      monthlyAiCredits: null,
    },
    features: [
      'Comptes sociaux, posts & membres d’équipe illimités (avantages Agence partagés)',
      'Gestion multi-espaces de travail & Rôles d’équipe',
      'Workflow d’approbation client avant publication',
      'IA Gemini 3.5 Flash Lite personnalisée au ton de marque',
      'Support prioritaire WhatsApp & Mobile Money dédié',
      'Accès API développeur & Webhooks en temps réel',
    ],
    popular: false,
  },
};

export const PAID_PLANS: PlanDefinition[] = [
  PLAN_CATALOG.starter,
  PLAN_CATALOG.pro,
  PLAN_CATALOG.agency,
];

export function normalizePlanId(plan?: string | null): PlanId {
  const clean = String(plan || '').toLowerCase().trim();
  if (clean === 'enterprise' || clean === 'agency') return 'agency';
  if (clean === 'pro') return 'pro';
  if (clean === 'starter') return 'starter';
  return 'free';
}

export function isPaidPlanId(plan?: string | null): plan is PaidPlanId {
  const clean = String(plan || '').toLowerCase().trim();
  return clean === 'starter' || clean === 'pro' || clean === 'agency' || clean === 'enterprise';
}

export function getPlanConfig(plan?: string | null): PlanDefinition {
  return PLAN_CATALOG[normalizePlanId(plan)];
}

export function getServerPlanPrice(
  planId: PaidPlanId | 'enterprise',
  currency: BillingCurrency = 'XOF'
): number {
  const normalized: PaidPlanId = planId === 'enterprise' ? 'agency' : planId;
  const cur: BillingCurrency =
    currency === 'EUR' || currency === 'USD' ? currency : 'XOF';
  return PLAN_CATALOG[normalized].price[cur].amount;
}

const RESOURCE_META: Record<
  QuotaResource,
  { table: string; limitKey: keyof PlanLimits; label: string; monthly?: boolean }
> = {
  social_accounts: {
    table: 'social_accounts',
    limitKey: 'socialAccounts',
    label: 'comptes sociaux connectés',
  },
  pulse_pages: {
    table: 'pulse_pages',
    limitKey: 'pulsePages',
    label: 'Pulse Pages',
  },
  team_members: {
    table: 'workspace_members',
    limitKey: 'teamMembers',
    label: "membres d'équipe",
  },
  posts: {
    table: 'posts',
    limitKey: 'monthlyPosts',
    label: 'publications ce mois-ci',
    monthly: true,
  },
};

export async function countUniqueWorkspaceMembers(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  workspaceId: string,
  excludeUserId?: string
): Promise<number> {
  if (!supabase || !workspaceId) return 0;

  const [membersRes, profilesRes] = await Promise.all([
    supabase
      .from('workspace_members')
      .select('user_id')
      .eq('workspace_id', workspaceId),
    supabase
      .from('user_profiles')
      .select('id')
      .eq('workspace_id', workspaceId),
  ]);

  const uniqueIds = new Set<string>();
  for (const row of membersRes?.data || []) {
    if (row?.user_id) uniqueIds.add(String(row.user_id));
  }
  for (const row of profilesRes?.data || []) {
    if (row?.id) uniqueIds.add(String(row.id));
  }
  if (excludeUserId) {
    uniqueIds.delete(String(excludeUserId));
  }
  return uniqueIds.size;
}

export async function getWorkspaceUsageAndPlan(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId: string;
  userId?: string;
  role?: string;
  isLifetimeFree?: boolean;
}) {
  const { supabase, workspaceId, userId, role, isLifetimeFree } = params;
  const { syncWorkspaceSubscriptionLifecycle, getMonthlyAiCreditsUsed } = await import(
    '@/lib/entitlements'
  );

  const [{ data: ws }, entitlements] = await Promise.all([
    supabase
      .from('workspaces')
      .select('id, name, plan')
      .eq('id', workspaceId)
      .maybeSingle(),
    syncWorkspaceSubscriptionLifecycle({
      supabase,
      workspaceId,
      userId,
      role,
      isLifetimeFree,
    }),
  ]);

  const plan = normalizePlanId(entitlements.effectivePlan);
  const planConfig = PLAN_CATALOG[plan];
  const effectiveLimits = entitlements.limits;

  const monthStart = new Date();
  monthStart.setUTCDate(1);
  monthStart.setUTCHours(0, 0, 0, 0);

  const [socialRes, pagesRes, memberCount, postsRes, aiUsed] = await Promise.all([
    supabase
      .from('social_accounts')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId),
    supabase
      .from('pulse_pages')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId),
    countUniqueWorkspaceMembers(supabase, workspaceId),
    supabase
      .from('posts')
      .select('id', { count: 'exact', head: true })
      .eq('workspace_id', workspaceId)
      .gte('created_at', monthStart.toISOString()),
    getMonthlyAiCreditsUsed({ supabase, workspaceId }),
  ]);

  return {
    workspaceName: ws?.name || 'Mon Espace PulseSocial',
    plan,
    planConfig,
    entitlements,
    usage: {
      socialAccounts: { current: socialRes.count || 0, limit: effectiveLimits.socialAccounts },
      pulsePages: { current: pagesRes.count || 0, limit: effectiveLimits.pulsePages },
      teamMembers: { current: memberCount, limit: effectiveLimits.teamMembers },
      monthlyPosts: { current: postsRes.count || 0, limit: effectiveLimits.monthlyPosts },
      monthlyAiCredits: { current: aiUsed, limit: effectiveLimits.monthlyAiCredits },
    },
  };
}

export async function checkWorkspaceQuota(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId?: string;
  resource: QuotaResource;
  isLifetimeFree?: boolean;
  role?: string;
  userId?: string;
  excludeUserId?: string;
}): Promise<{
  allowed: boolean;
  current?: number;
  limit?: number | null;
  plan?: PlanId;
  message?: string;
  upgradeUrl: string;
}> {
  const upgradeUrl = '/billing';
  const { supabase, workspaceId, resource, isLifetimeFree, role, userId, excludeUserId } = params;

  if (isLifetimeFree || role === 'super_admin' || !supabase || !workspaceId) {
    return { allowed: true, upgradeUrl };
  }

  try {
    const { syncWorkspaceSubscriptionLifecycle } = await import('@/lib/entitlements');
    const entitlements = await syncWorkspaceSubscriptionLifecycle({
      supabase,
      workspaceId,
      userId,
      role,
      isLifetimeFree,
    });

    const plan = normalizePlanId(entitlements.effectivePlan);
    const meta = RESOURCE_META[resource];
    const limit = entitlements.limits[meta.limitKey];

    if (limit === null) {
      return { allowed: true, plan, limit: null, upgradeUrl };
    }

    let current = 0;
    if (resource === 'team_members') {
      current = await countUniqueWorkspaceMembers(supabase, workspaceId, excludeUserId);
    } else {
      let query = supabase
        .from(meta.table)
        .select('id', { count: 'exact', head: true })
        .eq('workspace_id', workspaceId);

      if (meta.monthly) {
        const monthStart = new Date();
        monthStart.setUTCDate(1);
        monthStart.setUTCHours(0, 0, 0, 0);
        query = query.gte('created_at', monthStart.toISOString());
      }

      const { count } = await query;
      current = count || 0;
    }

    if (current >= limit) {
      const tierLabel = entitlements.isTrialActive
        ? 'Essai Pro 7j'
        : PLAN_CATALOG[plan].name;
      return {
        allowed: false,
        current,
        limit,
        plan,
        upgradeUrl,
        message: `Limite de la formule ${tierLabel} atteinte (${current}/${limit} ${meta.label}). Passez à une formule supérieure dans Abonnements.`,
      };
    }

    return { allowed: true, current, limit, plan, upgradeUrl };
  } catch {
    return { allowed: true, upgradeUrl };
  }
}

export async function recordSubscriptionPayment(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  reference: string;
  plan: string;
  amount: number;
  currency: string;
  provider: string;
  phoneNumber?: string;
  workspaceId: string;
  providerRef?: string;
  customerEmail?: string;
  customerName?: string;
  appOrigin?: string;
  payerUserId?: string;
}): Promise<{ alreadyProcessed: boolean; upgradedRole?: 'admin' }> {
  const {
    supabase,
    reference,
    plan,
    amount,
    currency,
    provider,
    phoneNumber,
    workspaceId,
    providerRef,
    customerEmail,
    customerName,
    appOrigin,
    payerUserId,
  } = params;

  const { data: existingTx } = await supabase
    .from('mobile_money_transactions')
    .select('id, status, user_id')
    .eq('transaction_ref', reference)
    .maybeSingle();

  if (existingTx && existingTx.status === 'successful') {
    return { alreadyProcessed: true };
  }

  const validPlan = normalizePlanId(plan === 'enterprise' ? 'agency' : plan);
  const effectivePlan = validPlan === 'free' ? 'pro' : validPlan;
  const validCurrency: BillingCurrency =
    currency === 'EUR' || currency === 'USD' ? currency : 'XOF';
  const validProvider = ['orange_money', 'mtn_momo', 'wave', 'moov', 'card'].includes(provider)
    ? provider
    : 'card';
  const nowIso = new Date().toISOString();
  const isPayerUuid =
    typeof payerUserId === 'string' &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payerUserId);
  const payerMetadata = {
    ...(customerName ? { payer_name: customerName } : {}),
    ...(customerEmail ? { payer_email: customerEmail } : {}),
    ...(phoneNumber ? { payer_phone: phoneNumber } : {}),
    plan: effectivePlan,
    provider: validProvider,
  };

  if (existingTx) {
    const baseUpdate: Record<string, unknown> = {
      status: 'successful',
      provider: validProvider,
      provider_ref: providerRef || `SASPAY-${reference}`,
      verified_at: nowIso,
      ...(isPayerUuid && !existingTx.user_id ? { user_id: payerUserId } : {}),
    };
    const { error: updErr } = await supabase
      .from('mobile_money_transactions')
      .update({ ...baseUpdate, metadata: payerMetadata })
      .eq('id', existingTx.id);
    if (updErr) {
      await supabase
        .from('mobile_money_transactions')
        .update(baseUpdate)
        .eq('id', existingTx.id);
    }
  } else {
    const baseInsert: Record<string, unknown> = {
      workspace_id: workspaceId,
      ...(isPayerUuid ? { user_id: payerUserId } : {}),
      provider: validProvider,
      phone_number: phoneNumber || '+2250700000000',
      country_code: 'CI',
      currency: validCurrency,
      amount,
      plan: effectivePlan,
      status: 'successful',
      transaction_ref: reference,
      provider_ref: providerRef || `SASPAY-${reference}`,
      verified_at: nowIso,
    };
    const { error: insErr } = await supabase
      .from('mobile_money_transactions')
      .insert({ ...baseInsert, metadata: payerMetadata });
    if (insErr) {
      await supabase.from('mobile_money_transactions').insert(baseInsert);
    }
  }

  const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
  await supabase
    .from('subscriptions')
    .update({ status: 'replaced' })
    .eq('workspace_id', workspaceId)
    .eq('status', 'active');

  await supabase.from('subscriptions').insert({
    workspace_id: workspaceId,
    plan: effectivePlan,
    status: 'active',
    currency: validCurrency,
    amount,
    billing_cycle: 'monthly',
    expires_at: expiresAt,
  });

  try {
    const wsUpd = await supabase
      .from('workspaces')
      .update({ plan: effectivePlan, trial_status: 'converted' })
      .eq('id', workspaceId);
    if (wsUpd.error) {
      await supabase.from('workspaces').update({ plan: effectivePlan }).eq('id', workspaceId);
    }
  } catch {
    await supabase.from('workspaces').update({ plan: effectivePlan }).eq('id', workspaceId);
  }

  try {
    await supabase.from('subscription_events').insert({
      workspace_id: workspaceId,
      user_id: isPayerUuid ? payerUserId : null,
      event_type: 'plan_upgraded',
      from_plan: 'free',
      to_plan: effectivePlan,
      metadata: { reference, amount, currency: validCurrency, provider: validProvider },
    });
  } catch {
    // non-blocking
  }

  // Automatic Privilege Elevation: promote ONLY the paying user / workspace owner -> admin (never promote invited read-only clients)
  let upgradedRole: 'admin' | undefined;
  try {
    const promoteTargets = new Set<string>();
    if (payerUserId) promoteTargets.add(payerUserId);

    const { data: wsOwnerRow } = await supabase
      .from('workspaces')
      .select('owner_user_id')
      .eq('id', workspaceId)
      .maybeSingle();
    if (wsOwnerRow?.owner_user_id) {
      promoteTargets.add(String(wsOwnerRow.owner_user_id));
    }

    for (const targetId of promoteTargets) {
      const { data: targetProfile } = await supabase
        .from('user_profiles')
        .select('id, role')
        .eq('id', targetId)
        .maybeSingle();

      if (targetProfile && targetProfile.role !== 'super_admin' && targetProfile.role !== 'admin') {
        await supabase.from('user_profiles').update({ role: 'admin' }).eq('id', targetId);
        await supabase
          .from('workspace_members')
          .update({ role: 'admin' })
          .eq('workspace_id', workspaceId)
          .eq('user_id', targetId);
        if (targetId === payerUserId) {
          upgradedRole = 'admin';
        }
      }
    }
  } catch {
    // non-blocking
  }

  if ((process.env.RESEND_API_KEY || '').trim()) {
    try {
      const { isResendConfigured, sendSasPayReceiptEmail } = await import('@/lib/resend');
      if (!isResendConfigured()) return { alreadyProcessed: false, upgradedRole };
      let recipientEmail = customerEmail?.trim();
      let recipientName = customerName?.trim();

      if (!recipientEmail) {
        const { data: profiles } = await supabase
          .from('user_profiles')
          .select('email, full_name, role')
          .eq('workspace_id', workspaceId)
          .limit(10);

        if (Array.isArray(profiles) && profiles.length > 0) {
          const preferred =
            profiles.find((p: { role?: string; email?: string }) => p.email && (p.role === 'super_admin' || p.role === 'admin')) ||
            profiles.find((p: { email?: string }) => Boolean(p.email));
          if (preferred?.email) {
            recipientEmail = String(preferred.email).trim();
            recipientName = recipientName || (preferred.full_name ? String(preferred.full_name) : undefined);
          }
        }
      }

      if (recipientEmail) {
        const baseOrigin = (
          appOrigin ||
          process.env.APP_URL ||
          process.env.NEXT_PUBLIC_APP_URL ||
          'https://vista-social-app.vercel.app'
        ).replace(/\/$/, '');

        await sendSasPayReceiptEmail({
          to: recipientEmail,
          fullName: recipientName,
          reference,
          planName: PLAN_CATALOG[effectivePlan].name,
          amount,
          currency: validCurrency,
          provider: validProvider,
          paidAtIso: nowIso,
          billingUrl: `${baseOrigin}/billing`,
          idempotencyKey: `saspay-receipt-${reference}`,
        });
      }
    } catch {
      // Non-blocking: never prevent subscription activation if receipt delivery fails
    }
  }

  return { alreadyProcessed: false, upgradedRole };
}
