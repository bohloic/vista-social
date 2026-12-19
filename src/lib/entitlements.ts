export type EntitlementPlanId = 'free' | 'starter' | 'pro' | 'agency';
export type TrialStatus = 'none' | 'active' | 'expired' | 'converted' | 'ineligible';
export type AccessTier = 'super_admin' | 'lifetime_free' | 'paid' | 'trial' | 'free';

export type FeatureKey =
  | 'dashboard'
  | 'publish'
  | 'pulse_pages'
  | 'analytics'
  | 'inbox'
  | 'crm'
  | 'listening'
  | 'reviews'
  | 'studio'
  | 'ai_copilot'
  | 'team_management'
  | 'multi_workspace'
  | 'manual_tokens'
  | 'infra_diagnostics';

export interface PlanLimitsShape {
  socialAccounts: number | null;
  pulsePages: number | null;
  teamMembers: number | null;
  monthlyPosts: number | null;
  monthlyAiCredits: number | null;
}

export const TRIAL_DURATION_DAYS = 7;

export const TRIAL_LIMITS: PlanLimitsShape = {
  socialAccounts: 3,
  pulsePages: 2,
  teamMembers: 2,
  monthlyPosts: 15,
  monthlyAiCredits: 15,
};

export const PLAN_LIMITS_MAP: Record<EntitlementPlanId, PlanLimitsShape> = {
  free: {
    socialAccounts: 1,
    pulsePages: 1,
    teamMembers: 1,
    monthlyPosts: 5,
    monthlyAiCredits: 0,
  },
  starter: {
    socialAccounts: 3,
    pulsePages: 2,
    teamMembers: 3,
    monthlyPosts: 60,
    monthlyAiCredits: 50,
  },
  pro: {
    socialAccounts: 10,
    pulsePages: null,
    teamMembers: 10,
    monthlyPosts: null,
    monthlyAiCredits: null,
  },
  agency: {
    socialAccounts: null,
    pulsePages: null,
    teamMembers: null,
    monthlyPosts: null,
    monthlyAiCredits: null,
  },
};

export const PLAN_FEATURE_ACCESS: Record<EntitlementPlanId, Record<FeatureKey, boolean>> = {
  free: {
    dashboard: true,
    publish: true,
    pulse_pages: true,
    analytics: true,
    inbox: false,
    crm: false,
    listening: false,
    reviews: false,
    studio: false,
    ai_copilot: false,
    team_management: false,
    multi_workspace: false,
    manual_tokens: false,
    infra_diagnostics: false,
  },
  starter: {
    dashboard: true,
    publish: true,
    pulse_pages: true,
    analytics: true,
    inbox: true,
    crm: false,
    listening: false,
    reviews: false,
    studio: true,
    ai_copilot: true,
    team_management: true,
    multi_workspace: false,
    manual_tokens: true,
    infra_diagnostics: true,
  },
  pro: {
    dashboard: true,
    publish: true,
    pulse_pages: true,
    analytics: true,
    inbox: true,
    crm: true,
    listening: true,
    reviews: true,
    studio: true,
    ai_copilot: true,
    team_management: true,
    multi_workspace: true,
    manual_tokens: true,
    infra_diagnostics: true,
  },
  agency: {
    dashboard: true,
    publish: true,
    pulse_pages: true,
    analytics: true,
    inbox: true,
    crm: true,
    listening: true,
    reviews: true,
    studio: true,
    ai_copilot: true,
    team_management: true,
    multi_workspace: true,
    manual_tokens: true,
    infra_diagnostics: true,
  },
};

export const ROUTE_REQUIRED_FEATURE: Record<string, FeatureKey> = {
  '/chat': 'ai_copilot',
  '/studio': 'studio',
  '/inbox': 'inbox',
  '/crm': 'crm',
  '/listening': 'listening',
  '/reviews': 'reviews',
};

export const FEATURE_LABELS: Record<
  FeatureKey,
  { title: string; minPlan: 'starter' | 'pro' | 'agency'; description: string }
> = {
  dashboard: {
    title: 'Tableau de bord',
    minPlan: 'starter',
    description: 'Vue globale de votre espace social.',
  },
  publish: {
    title: 'Planificateur multi-réseaux',
    minPlan: 'starter',
    description: 'Programmation et publication de posts.',
  },
  pulse_pages: {
    title: 'Pulse Pages (Link-in-Bio)',
    minPlan: 'starter',
    description: 'Mini-page bio avec liens et produits.',
  },
  analytics: {
    title: 'Analytics',
    minPlan: 'starter',
    description: 'Suivi de la performance de vos publications.',
  },
  inbox: {
    title: 'Boîte de réception unifiée & Radar Social Selling',
    minPlan: 'starter',
    description: 'Centralisez DMs, commentaires, liens de paiement SasPay et RDV Cal.com.',
  },
  crm: {
    title: 'Pipeline CRM & Suivi des Prospects',
    minPlan: 'pro',
    description: 'Convertissez vos messages en opportunités commerciales XOF.',
  },
  listening: {
    title: 'Social Listening & Veille de Marque',
    minPlan: 'pro',
    description: 'Surveillez les mentions de votre marque et vos concurrents en temps réel.',
  },
  reviews: {
    title: 'Gestion des Avis Clients',
    minPlan: 'pro',
    description: 'Centralisez et répondez aux avis Google, Facebook et Trustpilot.',
  },
  studio: {
    title: 'Studio Motion & Flyers IA',
    minPlan: 'starter',
    description: 'Générez des visuels HD et animations vidéo marketing avec l’IA.',
  },
  ai_copilot: {
    title: 'Copilote Vocal & IA Gemini',
    minPlan: 'starter',
    description: 'Rédaction assistée, réponses intelligentes et commandes vocales.',
  },
  team_management: {
    title: 'Gestion d’Équipe & Rôles',
    minPlan: 'starter',
    description: 'Invitez des collaborateurs et assignez des rôles sécurisés.',
  },
  multi_workspace: {
    title: 'Multi-Workspaces & Marques',
    minPlan: 'pro',
    description: 'Gérez plusieurs marques ou clients depuis des espaces isolés.',
  },
  manual_tokens: {
    title: 'Clés API & Tokens Manuels',
    minPlan: 'starter',
    description: 'Configurez vos connecteurs et tokens d’accès personnalisés.',
  },
  infra_diagnostics: {
    title: 'Diagnostics Infrastructure',
    minPlan: 'starter',
    description: 'Tests de latence base de données et API IA.',
  },
};

export function normalizeEntitlementPlan(plan?: string | null): EntitlementPlanId {
  const clean = String(plan || '').toLowerCase().trim();
  if (clean === 'enterprise' || clean === 'agency') return 'agency';
  if (clean === 'pro') return 'pro';
  if (clean === 'starter') return 'starter';
  return 'free';
}

export class EntitlementError extends Error {
  status: number;
  code: string;
  upgradeUrl: string;
  feature?: FeatureKey;

  constructor(params: {
    status?: number;
    code: string;
    message: string;
    feature?: FeatureKey;
  }) {
    super(params.message);
    this.name = 'EntitlementError';
    this.status = params.status ?? 402;
    this.code = params.code;
    this.upgradeUrl = '/billing';
    this.feature = params.feature;
  }
}

export interface ComputeEntitlementsInput {
  workspacePlan?: string | null;
  ownerUserId?: string | null;
  ownerIsLifetimeFree?: boolean;
  userId?: string | null;
  role?: string | null;
  isLifetimeFree?: boolean;
  trialStatus?: string | null;
  trialEndsAt?: string | null;
  subscriptionStatus?: string | null;
  subscriptionPlan?: string | null;
  subscriptionExpiresAt?: string | null;
  nowMs?: number;
}

export interface EffectiveEntitlements {
  effectivePlan: EntitlementPlanId;
  basePlan: EntitlementPlanId;
  accessTier: AccessTier;
  badgeLabel: string;
  isTrialActive: boolean;
  trialStatus: TrialStatus;
  trialEndsAt: string | null;
  trialDaysRemaining: number;
  subscriptionStatus: string | null;
  subscriptionExpiresAt: string | null;
  subscriptionDaysRemaining: number;
  isExpired: boolean;
  features: Record<FeatureKey, boolean>;
  limits: PlanLimitsShape;
  isWorkspaceOwner: boolean;
  canMutateOwnWorkspace: boolean;
}

function normalizeTrialStatus(raw?: string | null): TrialStatus {
  if (
    raw === 'active' ||
    raw === 'expired' ||
    raw === 'converted' ||
    raw === 'ineligible'
  ) {
    return raw;
  }
  return 'none';
}

export function computeEffectiveEntitlements(
  input: ComputeEntitlementsInput
): EffectiveEntitlements {
  const now = input.nowMs ?? Date.now();
  const role = String(input.role || 'client').toLowerCase();
  const isSuperAdmin = role === 'super_admin';
  const isLifetimeFree = Boolean(input.isLifetimeFree);
  const isWorkspaceOwner = Boolean(
    input.ownerUserId && input.userId && input.ownerUserId === input.userId
  );

  const basePlan = normalizeEntitlementPlan(input.workspacePlan);
  const subExpiresMs = input.subscriptionExpiresAt
    ? new Date(input.subscriptionExpiresAt).getTime()
    : null;
  const hasValidSubExpiry = subExpiresMs !== null && Number.isFinite(subExpiresMs);
  const isSubExpired = Boolean(
    input.subscriptionStatus === 'expired' ||
      (input.subscriptionStatus === 'active' && hasValidSubExpiry && (subExpiresMs as number) <= now)
  );
  const resolvedSubPlan = normalizeEntitlementPlan(input.subscriptionPlan || basePlan);
  const isSubActive = Boolean(
    input.subscriptionStatus === 'active' && !isSubExpired && resolvedSubPlan !== 'free'
  );

  const trialEndsMs = input.trialEndsAt ? new Date(input.trialEndsAt).getTime() : null;
  const hasValidTrialEnd = trialEndsMs !== null && Number.isFinite(trialEndsMs);
  const rawTrialStatus = normalizeTrialStatus(input.trialStatus);
  const isTrialExpiredByClock = Boolean(
    rawTrialStatus === 'active' && hasValidTrialEnd && (trialEndsMs as number) <= now
  );
  const isTrialActive = Boolean(
    !isSubActive && rawTrialStatus === 'active' && hasValidTrialEnd && (trialEndsMs as number) > now
  );

  const trialDaysRemaining =
    isTrialActive && hasValidTrialEnd
      ? Math.max(1, Math.ceil(((trialEndsMs as number) - now) / (24 * 60 * 60 * 1000)))
      : 0;

  const subscriptionDaysRemaining =
    isSubActive && hasValidSubExpiry
      ? Math.max(1, Math.ceil(((subExpiresMs as number) - now) / (24 * 60 * 60 * 1000)))
      : 0;

  const effectiveTrialStatus: TrialStatus = isSubActive
    ? rawTrialStatus === 'active' || rawTrialStatus === 'converted'
      ? 'converted'
      : rawTrialStatus
    : isTrialExpiredByClock
      ? 'expired'
      : rawTrialStatus;

  const isExpired = Boolean(!isSubActive && !isTrialActive && (isSubExpired || effectiveTrialStatus === 'expired'));

  const canMutateOwnWorkspace =
    isSuperAdmin ||
    role === 'admin' ||
    role === 'manager' ||
    role === 'editor' ||
    (role === 'client' && isWorkspaceOwner);

  if (isSuperAdmin) {
    return {
      effectivePlan: 'agency',
      basePlan: 'agency',
      accessTier: 'super_admin',
      badgeLabel: 'SUPER',
      isTrialActive: false,
      trialStatus: effectiveTrialStatus,
      trialEndsAt: input.trialEndsAt || null,
      trialDaysRemaining: 0,
      subscriptionStatus: input.subscriptionStatus || 'active',
      subscriptionExpiresAt: input.subscriptionExpiresAt || null,
      subscriptionDaysRemaining: 0,
      isExpired: false,
      features: { ...PLAN_FEATURE_ACCESS.agency },
      limits: { ...PLAN_LIMITS_MAP.agency },
      isWorkspaceOwner,
      canMutateOwnWorkspace: true,
    };
  }

  if (isLifetimeFree) {
    return {
      effectivePlan: 'agency',
      basePlan: 'agency',
      accessTier: 'lifetime_free',
      badgeLabel: 'AGENCE',
      isTrialActive: false,
      trialStatus: effectiveTrialStatus,
      trialEndsAt: input.trialEndsAt || null,
      trialDaysRemaining: 0,
      subscriptionStatus: input.subscriptionStatus || 'active',
      subscriptionExpiresAt: input.subscriptionExpiresAt || null,
      subscriptionDaysRemaining: 0,
      isExpired: false,
      features: { ...PLAN_FEATURE_ACCESS.agency },
      limits: { ...PLAN_LIMITS_MAP.agency },
      isWorkspaceOwner,
      canMutateOwnWorkspace: true,
    };
  }

  if (isSubActive) {
    const badgeLabel =
      resolvedSubPlan === 'agency' ? 'AGENCE' : resolvedSubPlan.toUpperCase();
    return {
      effectivePlan: resolvedSubPlan,
      basePlan: resolvedSubPlan,
      accessTier: 'paid',
      badgeLabel,
      isTrialActive: false,
      trialStatus: effectiveTrialStatus,
      trialEndsAt: input.trialEndsAt || null,
      trialDaysRemaining: 0,
      subscriptionStatus: 'active',
      subscriptionExpiresAt: input.subscriptionExpiresAt || null,
      subscriptionDaysRemaining,
      isExpired: false,
      features: { ...PLAN_FEATURE_ACCESS[resolvedSubPlan] },
      limits: { ...PLAN_LIMITS_MAP[resolvedSubPlan] },
      isWorkspaceOwner,
      canMutateOwnWorkspace,
    };
  }

  // Team members invited into a workspace owned by a Super-Admin or Lifetime Free account inherit full Agency plan features (never super_admin role)
  if (input.ownerIsLifetimeFree) {
    return {
      effectivePlan: 'agency',
      basePlan: 'agency',
      accessTier: 'paid',
      badgeLabel: 'AGENCE',
      isTrialActive: false,
      trialStatus: effectiveTrialStatus,
      trialEndsAt: input.trialEndsAt || null,
      trialDaysRemaining: 0,
      subscriptionStatus: input.subscriptionStatus || 'active',
      subscriptionExpiresAt: input.subscriptionExpiresAt || null,
      subscriptionDaysRemaining: 0,
      isExpired: false,
      features: { ...PLAN_FEATURE_ACCESS.agency },
      limits: { ...PLAN_LIMITS_MAP.agency },
      isWorkspaceOwner,
      canMutateOwnWorkspace,
    };
  }

  if (isTrialActive) {
    return {
      effectivePlan: 'pro',
      basePlan: 'free',
      accessTier: 'trial',
      badgeLabel: `ESSAI ${trialDaysRemaining}J`,
      isTrialActive: true,
      trialStatus: 'active',
      trialEndsAt: input.trialEndsAt || null,
      trialDaysRemaining,
      subscriptionStatus: input.subscriptionStatus || null,
      subscriptionExpiresAt: input.subscriptionExpiresAt || null,
      subscriptionDaysRemaining: 0,
      isExpired: false,
      features: {
        ...PLAN_FEATURE_ACCESS.pro,
        manual_tokens: false,
        infra_diagnostics: false,
        multi_workspace: false,
      },
      limits: { ...TRIAL_LIMITS },
      isWorkspaceOwner,
      canMutateOwnWorkspace,
    };
  }

  return {
    effectivePlan: 'free',
    basePlan: 'free',
    accessTier: 'free',
    badgeLabel: 'FREE',
    isTrialActive: false,
    trialStatus: effectiveTrialStatus,
    trialEndsAt: input.trialEndsAt || null,
    trialDaysRemaining: 0,
    subscriptionStatus: isSubExpired ? 'expired' : input.subscriptionStatus || null,
    subscriptionExpiresAt: input.subscriptionExpiresAt || null,
    subscriptionDaysRemaining: 0,
    isExpired,
    features: { ...PLAN_FEATURE_ACCESS.free },
    limits: { ...PLAN_LIMITS_MAP.free },
    isWorkspaceOwner,
    canMutateOwnWorkspace,
  };
}

export function getRequiredFeatureForRoute(pathname: string): FeatureKey | null {
  const clean = (pathname || '/').split('?')[0];
  for (const [prefix, feature] of Object.entries(ROUTE_REQUIRED_FEATURE)) {
    if (clean === prefix || clean.startsWith(`${prefix}/`)) {
      return feature;
    }
  }
  return null;
}

export type AccountStatusNoticeKind =
  | 'super_admin'
  | 'lifetime_free'
  | 'trial_active'
  | 'expired_free'
  | 'free_ineligible'
  | 'free_active'
  | 'paid_active';

export type AccountStatusNoticeTone =
  | 'violet'
  | 'amber'
  | 'slate'
  | 'emerald'
  | 'indigo';

export interface AccountStatusNotice {
  kind: AccountStatusNoticeKind;
  badge: string;
  title: string;
  description: string;
  ctaLabel: string;
  ctaHref: string;
  tone: AccountStatusNoticeTone;
  isSharedWorkspace: boolean;
  sharedWorkspaceNote: string | null;
}

const ROLE_DISPLAY_FR: Record<string, string> = {
  super_admin: 'Super-Admin',
  admin: 'Admin',
  manager: 'Manager',
  editor: 'Éditeur',
  client: 'Client / Membre',
};

export function buildAccountStatusNotice(
  entitlements: Pick<
    EffectiveEntitlements,
    | 'accessTier'
    | 'effectivePlan'
    | 'isTrialActive'
    | 'trialStatus'
    | 'trialDaysRemaining'
    | 'subscriptionDaysRemaining'
    | 'isExpired'
    | 'isWorkspaceOwner'
    | 'limits'
  >,
  opts?: {
    role?: string | null;
    workspaceName?: string | null;
  }
): AccountStatusNotice {
  const role = String(opts?.role || 'client').toLowerCase();
  const wsName = String(opts?.workspaceName || '').trim() || 'cet espace';
  const isSharedWorkspace =
    role !== 'super_admin' && !entitlements.isWorkspaceOwner && Boolean(opts?.workspaceName);
  const roleLabel = ROLE_DISPLAY_FR[role] || 'Membre';
  const sharedWorkspaceNote = isSharedWorkspace
    ? `Vous êtes rattaché en tant que ${roleLabel} à l'espace partagé « ${wsName} ».`
    : null;

  if (entitlements.accessTier === 'super_admin') {
    return {
      kind: 'super_admin',
      badge: 'Super-Admin',
      title: 'Accès plateforme complet',
      description: 'Vous disposez de tous les privilèges Agence et d’administration globale.',
      ctaLabel: 'Gérer la facturation',
      ctaHref: '/billing',
      tone: 'indigo',
      isSharedWorkspace: false,
      sharedWorkspaceNote: null,
    };
  }

  if (entitlements.accessTier === 'lifetime_free') {
    return {
      kind: 'lifetime_free',
      badge: 'Accès à Vie',
      title: 'Pass Accès Gratuit à Vie actif',
      description:
        'Toutes les fonctionnalités Agence (IA, Inbox, CRM, Studio, multi-réseaux) sont débloquées sans limite de durée.',
      ctaLabel: 'Voir mes avantages',
      ctaHref: '/billing',
      tone: 'emerald',
      isSharedWorkspace,
      sharedWorkspaceNote,
    };
  }

  if (entitlements.accessTier === 'paid') {
    const planLabel =
      entitlements.effectivePlan === 'agency'
        ? 'Agence'
        : entitlements.effectivePlan === 'pro'
          ? 'Pro'
          : 'Starter';
    const daysText =
      entitlements.subscriptionDaysRemaining > 0
        ? ` — ${entitlements.subscriptionDaysRemaining} jour(s) restant(s)`
        : '';
    return {
      kind: 'paid_active',
      badge: `Forfait ${planLabel}`,
      title: `Abonnement ${planLabel} actif${daysText}`,
      description: isSharedWorkspace
        ? `Vous bénéficiez automatiquement des fonctionnalités du forfait ${planLabel} de l’espace partagé « ${wsName} »${
            entitlements.limits.teamMembers !== null
              ? ` (équipe limitée à ${entitlements.limits.teamMembers} membres).`
              : ' (membres illimités).'
          }`
        : `Votre formule ${planLabel} est active.${
            entitlements.limits.teamMembers !== null
              ? ` Toute votre équipe (jusqu’à ${entitlements.limits.teamMembers} membres) profite des avantages du forfait.`
              : ' Toute votre équipe (membres illimités) profite des avantages du forfait.'
          }`,
      ctaLabel: entitlements.subscriptionDaysRemaining > 0 && entitlements.subscriptionDaysRemaining <= 7
        ? 'Renouveler'
        : 'Gérer mon forfait',
      ctaHref: '/billing',
      tone:
        entitlements.subscriptionDaysRemaining > 0 && entitlements.subscriptionDaysRemaining <= 7
          ? 'amber'
          : 'emerald',
      isSharedWorkspace,
      sharedWorkspaceNote,
    };
  }

  if (entitlements.accessTier === 'trial' && entitlements.isTrialActive) {
    const d = Math.max(1, entitlements.trialDaysRemaining || 1);
    return {
      kind: 'trial_active',
      badge: `Essai Pro — J-${d}`,
      title: `Essai Pro gratuit actif : ${d} jour(s) restant(s)`,
      description: isSharedWorkspace
        ? `Vous bénéficiez de l’essai Pro partagé sur l’espace « ${wsName} »${
            entitlements.limits.teamMembers !== null
              ? ` (équipe limitée à ${entitlements.limits.teamMembers} membres).`
              : '.'
          } À la fin des 7 jours, l’espace repasse automatiquement au Plan Gratuit.`
        : 'Testez librement l’IA, l’Inbox Unifiée, le CRM et le Studio (sans carte bancaire). À la fin des 7 jours, votre espace repasse automatiquement au Plan Gratuit sans prélèvement.',
      ctaLabel: 'Choisir mon forfait',
      ctaHref: '/billing',
      tone: 'violet',
      isSharedWorkspace,
      sharedWorkspaceNote,
    };
  }

  const maxAcc = entitlements.limits.socialAccounts ?? 1;
  const maxPosts = entitlements.limits.monthlyPosts ?? 5;
  const maxPages = entitlements.limits.pulsePages ?? 1;
  const freeQuotaSummary = `${maxAcc} réseau social, ${maxPosts} publications/mois et ${maxPages} Pulse Page`;

  if (entitlements.isExpired) {
    return {
      kind: 'expired_free',
      badge: 'Essai / Forfait expiré',
      title: 'Votre espace est repassé au Plan Gratuit',
      description: `Vous conservez ${freeQuotaSummary}. Les modules premium (IA, Inbox, CRM, Studio) sont verrouillés mais vos données restent sauvegardées en sécurité.`,
      ctaLabel: 'Réactiver un forfait',
      ctaHref: '/billing',
      tone: 'amber',
      isSharedWorkspace,
      sharedWorkspaceNote,
    };
  }

  if (entitlements.trialStatus === 'ineligible') {
    return {
      kind: 'free_ineligible',
      badge: 'Plan Gratuit — Essai déjà utilisé',
      title: 'Plan Gratuit actif (essai 7 jours non disponible)',
      description: `L’essai Pro 7 jours a déjà été consommé sur cet appareil ou cette adresse. Vous avez actuellement accès à ${freeQuotaSummary}. Passez à Starter ou Pro pour débloquer IA, Inbox & CRM.`,
      ctaLabel: 'Voir ce que je débloque',
      ctaHref: '/billing',
      tone: 'amber',
      isSharedWorkspace,
      sharedWorkspaceNote,
    };
  }

  return {
    kind: 'free_active',
    badge: 'Plan Gratuit',
    title: 'Plan Gratuit actif — Aucun essai ni abonnement en cours',
    description: `Votre formule actuelle inclut ${freeQuotaSummary}. Passez à Starter ou Pro pour débloquer le Copilote IA, l’Inbox Unifiée, le CRM Social Selling et le multi-réseaux.`,
    ctaLabel: 'Passer à Starter / Pro',
    ctaHref: '/billing',
    tone: 'indigo',
    isSharedWorkspace,
    sharedWorkspaceNote,
  };
}

async function safeLogSubscriptionEvent(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId: string;
  userId?: string | null;
  eventType: string;
  fromPlan?: string | null;
  toPlan?: string | null;
  metadata?: Record<string, unknown>;
}) {
  try {
    await params.supabase.from('subscription_events').insert({
      workspace_id: params.workspaceId,
      user_id: params.userId || null,
      event_type: params.eventType,
      from_plan: params.fromPlan || null,
      to_plan: params.toPlan || null,
      metadata: params.metadata || {},
    });
  } catch {
    // non-blocking when migration not yet applied
  }
}

async function downgradeWorkspaceAdminsToClient(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId: string;
}) {
  const { supabase, workspaceId } = params;
  try {
    const { data: adminProfiles } = await supabase
      .from('user_profiles')
      .select('id, role, is_lifetime_free')
      .eq('workspace_id', workspaceId)
      .eq('role', 'admin');

    const idsToDowngrade = (adminProfiles || [])
      .filter((p: { role?: string; is_lifetime_free?: boolean }) => p.role === 'admin' && !p.is_lifetime_free)
      .map((p: { id: string }) => p.id);

    if (idsToDowngrade.length > 0) {
      await supabase
        .from('user_profiles')
        .update({ role: 'client' })
        .in('id', idsToDowngrade);

      await supabase
        .from('workspace_members')
        .update({ role: 'client' })
        .eq('workspace_id', workspaceId)
        .in('user_id', idsToDowngrade);
    }
  } catch {
    // non-blocking
  }
}

export async function syncWorkspaceSubscriptionLifecycle(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId?: string | null;
  userId?: string | null;
  role?: string | null;
  isLifetimeFree?: boolean;
}): Promise<EffectiveEntitlements> {
  const { supabase, workspaceId, userId, role, isLifetimeFree } = params;

  if (!supabase || !workspaceId) {
    return computeEffectiveEntitlements({
      workspacePlan: 'free',
      userId,
      role,
      isLifetimeFree,
    });
  }

  let ws: {
    id: string;
    plan?: string | null;
    owner_user_id?: string | null;
    trial_status?: string | null;
    trial_ends_at?: string | null;
  } | null = null;

  try {
    const fullWs = await supabase
      .from('workspaces')
      .select('id, plan, owner_user_id, trial_status, trial_ends_at')
      .eq('id', workspaceId)
      .maybeSingle();

    if (fullWs.error) {
      const basicWs = await supabase
        .from('workspaces')
        .select('id, plan')
        .eq('id', workspaceId)
        .maybeSingle();
      ws = basicWs.data || null;
    } else {
      ws = fullWs.data || null;
    }
  } catch {
    ws = null;
  }

  let latestSub: {
    id: string;
    plan?: string | null;
    status?: string | null;
    expires_at?: string | null;
  } | null = null;

  try {
    const activeSubRes = await supabase
      .from('subscriptions')
      .select('id, plan, status, expires_at, created_at')
      .eq('workspace_id', workspaceId)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (activeSubRes.data) {
      latestSub = activeSubRes.data;
    } else {
      const subRes = await supabase
        .from('subscriptions')
        .select('id, plan, status, expires_at, created_at')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      latestSub = subRes.data || null;
    }
  } catch {
    latestSub = null;
  }

  // Check if workspace owner itself has lifetime_free or super_admin privilege
  let ownerIsExempt = Boolean(isLifetimeFree || role === 'super_admin');
  if (!ownerIsExempt && ws?.owner_user_id) {
    try {
      const { data: ownerProf } = await supabase
        .from('user_profiles')
        .select('role, is_lifetime_free')
        .eq('id', ws.owner_user_id)
        .maybeSingle();
      if (ownerProf && (ownerProf.role === 'super_admin' || ownerProf.is_lifetime_free)) {
        ownerIsExempt = true;
      }
    } catch {
      // ignore
    }
  }

  const now = Date.now();
  const nowIso = new Date(now).toISOString();

  // 1. Handle expired paid subscription
  if (
    latestSub &&
    latestSub.status === 'active' &&
    latestSub.expires_at &&
    new Date(latestSub.expires_at).getTime() <= now &&
    !ownerIsExempt
  ) {
    try {
      await supabase
        .from('subscriptions')
        .update({ status: 'expired' })
        .eq('id', latestSub.id);
    } catch {
      // ignore
    }

    try {
      const updRes = await supabase
        .from('workspaces')
        .update({ plan: 'free', downgraded_at: nowIso })
        .eq('id', workspaceId);
      if (updRes.error) {
        await supabase.from('workspaces').update({ plan: 'free' }).eq('id', workspaceId);
      }
    } catch {
      // ignore
    }

    await downgradeWorkspaceAdminsToClient({ supabase, workspaceId });
    await safeLogSubscriptionEvent({
      supabase,
      workspaceId,
      userId,
      eventType: 'plan_expired_downgraded',
      fromPlan: latestSub.plan || ws?.plan || 'paid',
      toPlan: 'free',
      metadata: { subscriptionId: latestSub.id, expiredAt: latestSub.expires_at },
    });

    latestSub = { ...latestSub, status: 'expired' };
    if (ws) ws.plan = 'free';
  }

  // 2. Handle expired 7-day reverse trial
  const hasActivePaidSub = Boolean(
    latestSub &&
      latestSub.status === 'active' &&
      normalizeEntitlementPlan(latestSub.plan) !== 'free' &&
      (!latestSub.expires_at || new Date(latestSub.expires_at).getTime() > now)
  );

  if (
    ws &&
    ws.trial_status === 'active' &&
    ws.trial_ends_at &&
    new Date(ws.trial_ends_at).getTime() <= now &&
    !hasActivePaidSub &&
    !ownerIsExempt
  ) {
    try {
      await supabase
        .from('workspaces')
        .update({ trial_status: 'expired', plan: 'free', downgraded_at: nowIso })
        .eq('id', workspaceId);
    } catch {
      // ignore
    }

    await downgradeWorkspaceAdminsToClient({ supabase, workspaceId });
    await safeLogSubscriptionEvent({
      supabase,
      workspaceId,
      userId,
      eventType: 'trial_expired',
      fromPlan: 'trial_pro',
      toPlan: 'free',
      metadata: { trialEndsAt: ws.trial_ends_at },
    });

    ws.trial_status = 'expired';
    ws.plan = 'free';
  }

  // 3. Guard against plan drift (workspace.plan != free without active paid sub)
  if (
    ws &&
    normalizeEntitlementPlan(ws.plan) !== 'free' &&
    !hasActivePaidSub &&
    !ownerIsExempt
  ) {
    try {
      await supabase.from('workspaces').update({ plan: 'free' }).eq('id', workspaceId);
    } catch {
      // ignore
    }
    await downgradeWorkspaceAdminsToClient({ supabase, workspaceId });
    ws.plan = 'free';
  }

  return computeEffectiveEntitlements({
    workspacePlan: ws?.plan || 'free',
    ownerUserId: ws?.owner_user_id || null,
    ownerIsLifetimeFree: ownerIsExempt,
    userId,
    role,
    isLifetimeFree,
    trialStatus: ws?.trial_status || 'none',
    trialEndsAt: ws?.trial_ends_at || null,
    subscriptionStatus: latestSub?.status || null,
    subscriptionPlan: latestSub?.plan || null,
    subscriptionExpiresAt: latestSub?.expires_at || null,
    nowMs: now,
  });
}

export async function requireFeatureEntitlement(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  user: { id: string; role?: string; isLifetimeFree?: boolean; workspaceId?: string; workspace_id?: string };
  workspaceId?: string | null;
  feature: FeatureKey;
}): Promise<EffectiveEntitlements> {
  const wsId = params.workspaceId || params.user.workspaceId || params.user.workspace_id || null;
  const entitlements = await syncWorkspaceSubscriptionLifecycle({
    supabase: params.supabase,
    workspaceId: wsId,
    userId: params.user.id,
    role: params.user.role,
    isLifetimeFree: params.user.isLifetimeFree,
  });

  if (!entitlements.features[params.feature]) {
    const meta = FEATURE_LABELS[params.feature];
    const planLabel = meta.minPlan === 'pro' ? 'Pro' : meta.minPlan === 'agency' ? 'Agence' : 'Starter';
    throw new EntitlementError({
      status: 402,
      code: 'FEATURE_LOCKED',
      feature: params.feature,
      message: `${meta.title} nécessite la formule ${planLabel} ou supérieure. Vos données existantes restent préservées en sécurité — passez à un abonnement dans /billing.`,
    });
  }

  return entitlements;
}

export async function getMonthlyAiCreditsUsed(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId: string;
}): Promise<number> {
  if (!params.supabase || !params.workspaceId) return 0;
  try {
    const monthStart = new Date();
    monthStart.setUTCDate(1);
    monthStart.setUTCHours(0, 0, 0, 0);

    const { data, error } = await params.supabase
      .from('ai_usage_logs')
      .select('credits')
      .eq('workspace_id', params.workspaceId)
      .gte('created_at', monthStart.toISOString());

    if (error || !Array.isArray(data)) return 0;
    return data.reduce((sum: number, row: { credits?: number }) => sum + Number(row.credits || 1), 0);
  } catch {
    return 0;
  }
}

export async function consumeAiCredit(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId?: string | null;
  userId: string;
  role?: string;
  isLifetimeFree?: boolean;
  feature: string;
  credits?: number;
}): Promise<{ used: number; limit: number | null }> {
  const { supabase, workspaceId, userId, role, isLifetimeFree, feature, credits = 1 } = params;

  const entitlements = await syncWorkspaceSubscriptionLifecycle({
    supabase,
    workspaceId,
    userId,
    role,
    isLifetimeFree,
  });

  const limit = entitlements.limits.monthlyAiCredits;
  if (!supabase || !workspaceId) {
    return { used: 0, limit };
  }

  if (limit === 0) {
    throw new EntitlementError({
      status: 402,
      code: 'AI_CREDITS_EXHAUSTED',
      feature: 'ai_copilot',
      message:
        'Les générations IA ne sont pas incluses dans le Plan Gratuit. Activez un abonnement Starter ou Pro dans /billing.',
    });
  }

  const used = await getMonthlyAiCreditsUsed({ supabase, workspaceId });
  if (limit !== null && used + credits > limit) {
    throw new EntitlementError({
      status: 402,
      code: 'AI_CREDITS_EXHAUSTED',
      feature: 'ai_copilot',
      message: `Quota de crédits IA atteint (${used}/${limit} ce mois-ci). Passez à la formule supérieure dans /billing.`,
    });
  }

  try {
    await supabase.from('ai_usage_logs').insert({
      workspace_id: workspaceId,
      user_id: userId,
      feature,
      credits,
    });
  } catch {
    // non-blocking when migration table is absent
  }

  return { used: used + credits, limit };
}

export async function sweepExpiredSubscriptionsAndTrials(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any
): Promise<{ checked: number; expiredCount: number }> {
  if (!supabase) return { checked: 0, expiredCount: 0 };
  let checked = 0;
  let expiredCount = 0;

  try {
    const nowIso = new Date().toISOString();
    const [{ data: trialWs }, { data: activeSubs }] = await Promise.all([
      supabase
        .from('workspaces')
        .select('id')
        .eq('trial_status', 'active')
        .lte('trial_ends_at', nowIso)
        .limit(100),
      supabase
        .from('subscriptions')
        .select('workspace_id')
        .eq('status', 'active')
        .lte('expires_at', nowIso)
        .limit(100),
    ]);

    const wsIds = new Set<string>();
    for (const row of trialWs || []) {
      if (row?.id) wsIds.add(row.id);
    }
    for (const row of activeSubs || []) {
      if (row?.workspace_id) wsIds.add(row.workspace_id);
    }

    for (const wsId of wsIds) {
      checked += 1;
      const before = await syncWorkspaceSubscriptionLifecycle({
        supabase,
        workspaceId: wsId,
      });
      if (before.isExpired || before.effectivePlan === 'free') {
        expiredCount += 1;
      }
    }
  } catch {
    // graceful fallback
  }

  return { checked, expiredCount };
}
