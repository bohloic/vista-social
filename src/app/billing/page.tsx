'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect, useCallback } from 'react';
import { LegalModal } from '@/components/LegalModals';
import { getRoleCapabilities, normalizeRole, ROLE_LABELS, UserRole } from '@/lib/permissions';
import { BillingCurrency, PAID_PLANS, PLAN_CATALOG, PlanId } from '@/lib/plans';
import { buildUrlWithParams, useUrlSyncedTab } from '@/lib/usePersistentState';
import {
  CreditCard,
  CheckCircle2,
  Zap,
  ShieldCheck,
  Smartphone,
  Sparkles,
  ArrowRight,
  Loader2,
  Lock,
  Mail,
  AlertCircle,
  Receipt,
  CalendarClock,
  Crown,
} from 'lucide-react';

interface UsageMetric {
  current: number;
  limit: number | null;
}

interface SubscriptionInfo {
  id: string;
  plan: string;
  status: string;
  currency: string;
  amount: number;
  billing_cycle: string;
  expires_at?: string;
  isExpired?: boolean;
}

interface BillingEntitlements {
  effectivePlan: PlanId;
  accessTier: string;
  badgeLabel: string;
  isTrialActive: boolean;
  trialStatus: string;
  trialEndsAt: string | null;
  trialDaysRemaining: number;
  subscriptionStatus: string | null;
  subscriptionExpiresAt: string | null;
  subscriptionDaysRemaining: number;
  isExpired: boolean;
}

interface TransactionItem {
  id: string;
  provider: string;
  currency: string;
  amount: number;
  plan: string;
  status: string;
  transaction_ref: string;
  created_at: string;
  verified_at?: string;
  payer_name?: string;
  payer_email?: string;
  payer_phone?: string;
  payer_source?: string;
}

const PROVIDERS = [
  { id: 'orange_money', name: 'Orange Money', icon: '🟠', code: 'CI', hint: 'Prompt USSD #144#' },
  { id: 'mtn_momo', name: 'MTN Mobile Money', icon: '🟡', code: 'CI', hint: 'Prompt USSD *133#' },
  { id: 'wave', name: 'Wave', icon: '🌊', code: 'CI', hint: 'App Wave QR' },
  { id: 'moov', name: 'Moov Money', icon: '🔵', code: 'CI', hint: 'Prompt USSD *155#' },
  { id: 'card', name: 'Carte Bancaire', icon: '💳', code: 'ALL', hint: 'Visa / Mastercard' },
];

const CURRENCY_OPTIONS = ['XOF', 'EUR', 'USD'] as const;

export default function BillingPage() {
  const [currency, setCurrency] = useUrlSyncedTab<BillingCurrency>({
    paramName: 'currency',
    allowed: CURRENCY_OPTIONS,
    defaultValue: 'XOF',
    storageKey: 'pulsesocial_billing_currency',
  });
  const [selectedPlan, setSelectedPlan] = useState<string>('pro');
  const [selectedProvider, setSelectedProvider] = useState<string>('wave');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [billingEmail, setBillingEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [checkoutModalOpen, setCheckoutModalOpen] = useState(false);
  const [workspaceId, setWorkspaceId] = useState<string>('');
  const [userRole, setUserRole] = useState<UserRole>('client');
  const [isLifetimeFree, setIsLifetimeFree] = useState<boolean>(false);
  const [legalModalType, setLegalModalType] = useState<'rgpd' | 'cgu' | null>(null);

  // Real subscription & quota status from /api/billing/subscription
  const [currentPlan, setCurrentPlan] = useState<PlanId>('free');
  const [subscription, setSubscription] = useState<SubscriptionInfo | null>(null);
  const [usage, setUsage] = useState<{
    socialAccounts: UsageMetric;
    pulsePages: UsageMetric;
    teamMembers: UsageMetric;
    monthlyPosts: UsageMetric;
    monthlyAiCredits?: UsageMetric;
  } | null>(null);
  const [entitlements, setEntitlements] = useState<BillingEntitlements | null>(null);
  const [transactions, setTransactions] = useState<TransactionItem[]>([]);
  const [pageBanner, setPageBanner] = useState<{
    type: 'success' | 'error' | 'pending';
    message: string;
  } | null>(null);
  const [pendingRef, setPendingRef] = useState<string | null>(null);
  const [verifyingPending, setVerifyingPending] = useState(false);

  const [paymentResult, setPaymentResult] = useState<{
    success: boolean;
    message: string;
    instruction?: string;
    ref?: string;
  } | null>(null);

  const activePlanObj = PAID_PLANS.find((p) => p.id === selectedPlan) || PAID_PLANS[1];
  const activePrice = activePlanObj.price[currency];

  const loadSubscriptionState = useCallback(async () => {
    try {
      const res = await fetch('/api/billing/subscription', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.success) {
        if (data.plan) setCurrentPlan(data.plan);
        if (data.subscription !== undefined) setSubscription(data.subscription);
        if (data.usage) setUsage(data.usage);
        if (data.entitlements) setEntitlements(data.entitlements);
        if (Array.isArray(data.transactions)) setTransactions(data.transactions);
        if (data.workspaceId) setWorkspaceId(data.workspaceId);
        if (typeof data.isLifetimeFree === 'boolean') setIsLifetimeFree(data.isLifetimeFree);
      }
    } catch {
      // non-blocking
    }
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem('pulsesocial_active_workspace');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.id) setWorkspaceId(parsed.id);
      }
    } catch {
      // ignore
    }

    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const paymentStatus = sp.get('payment');
      const paidPlan = sp.get('plan');
      const ref = sp.get('ref');
      const amount = sp.get('amount');
      const cur = sp.get('currency');
      const reason = sp.get('reason');

      if (paymentStatus === 'success') {
        const planLabel = paidPlan ? PLAN_CATALOG[paidPlan as PlanId]?.name || paidPlan.toUpperCase() : 'PRO';
        setPageBanner({
          type: 'success',
          message: `Paiement confirmé via SasPay (${amount ? `${Number(amount).toLocaleString('fr-FR')} ${cur || 'XOF'}` : 'Validé'}) ! Votre formule ${planLabel} est maintenant active${ref ? ` (Réf : ${ref})` : ''}.`,
        });
        setPendingRef(null);
        window.history.replaceState(
          {},
          '',
          buildUrlWithParams(`${window.location.pathname}${window.location.search}`, {
            payment: null,
            plan: null,
            ref: null,
            amount: null,
            reason: null,
          })
        );
      } else if (paymentStatus === 'pending') {
        setPendingRef(ref || null);
        setPageBanner({
          type: 'pending',
          message: `Paiement SasPay en attente de confirmation opérateur${ref ? ` (Réf : ${ref})` : ''}. Cliquez sur « Vérifier maintenant » une fois votre code validé.`,
        });
        window.history.replaceState(
          {},
          '',
          buildUrlWithParams(`${window.location.pathname}${window.location.search}`, {
            payment: null,
            plan: null,
            ref: null,
            amount: null,
            reason: null,
          })
        );
      } else if (paymentStatus === 'failed') {
        setPageBanner({
          type: 'error',
          message: `Le paiement SasPay n'a pas été confirmé (${reason || 'annulé ou refusé'}). Aucun montant n'a été facturé sur votre abonnement.`,
        });
        window.history.replaceState(
          {},
          '',
          buildUrlWithParams(`${window.location.pathname}${window.location.search}`, {
            payment: null,
            plan: null,
            ref: null,
            amount: null,
            reason: null,
          })
        );
      }
    }

    fetch('/api/auth/me', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.authenticated && data?.user) {
          const r = normalizeRole(data.user.role);
          setUserRole(r);
          setIsLifetimeFree(Boolean(data.user.isLifetimeFree));
          if (data.user.workspaceId) setWorkspaceId(data.user.workspaceId);
          if (data.user.email) setBillingEmail(data.user.email);
          try {
            localStorage.setItem('pulsesocial_user', JSON.stringify(data.user));
          } catch {
            // ignore
          }
        }
      })
      .catch(() => {});

    loadSubscriptionState();

    const handleSasPayMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === 'SASPAY_PAYMENT_SUCCESS') {
        setPaymentResult({
          success: true,
          message: `Paiement SasPay (${Number(event.data.amount || activePrice.amount).toLocaleString('fr-FR')} ${event.data.currency || currency}) validé ! Votre abonnement PulseSocial est actif.`,
          instruction: 'Transaction certifiée via la passerelle SasPay.',
          ref: event.data.reference,
        });
        setLoading(false);
        loadSubscriptionState();
      }
    };

    window.addEventListener('message', handleSasPayMessage);
    return () => window.removeEventListener('message', handleSasPayMessage);
  }, [activePrice.amount, currency, loadSubscriptionState]);

  const handleVerifyPending = async () => {
    if (!pendingRef || verifyingPending) return;
    setVerifyingPending(true);
    try {
      const res = await fetch('/api/billing/saspay/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          reference: pendingRef,
          workspaceId: workspaceId || undefined,
          plan: selectedPlan,
          currency,
          provider: selectedProvider,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.verified) {
        setPendingRef(null);
        setPageBanner({
          type: 'success',
          message: `Paiement SasPay vérifié et confirmé (${Number(data.charged || activePrice.amount).toLocaleString('fr-FR')} ${data.currency || currency}) ! Votre abonnement est actif.`,
        });
        loadSubscriptionState();
      } else {
        setPageBanner({
          type: data?.status === 'PENDING' ? 'pending' : 'error',
          message:
            data?.status === 'PENDING'
              ? `Transaction ${pendingRef} toujours en attente (PENDING). Réessayez dans quelques secondes.`
              : data?.error || `Paiement non confirmé (${data?.status || 'FAILED'}).`,
        });
        if (data?.status && data.status !== 'PENDING') {
          setPendingRef(null);
        }
      }
    } catch {
      setPageBanner({
        type: 'error',
        message: 'Erreur réseau lors de la vérification SasPay.',
      });
    } finally {
      setVerifyingPending(false);
    }
  };

  const handleOpenCheckout = (planId: string) => {
    setSelectedPlan(planId);
    setPaymentResult(null);
    setCheckoutModalOpen(true);
  };

  const isCardProvider = selectedProvider === 'card';

  const handleProcessPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setPaymentResult(null);

    try {
      const payload: Record<string, unknown> = {
        email: billingEmail.trim() || undefined,
        workspaceId: workspaceId || undefined,
        plan: selectedPlan,
        provider: selectedProvider,
        flow: 'checkout',
        country: 'CI',
        currency,
        amount: activePrice.amount,
      };
      if (!isCardProvider) {
        payload.phoneNumber = phoneNumber.trim() || '+2250700000000';
      }

      const res = await fetch('/api/billing/saspay/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      const checkoutUrl = data?.checkout_url || data?.authorization_url;
      if (!res.ok) {
        throw new Error(data.error || 'Erreur lors de l’initialisation SasPay');
      }

      if (checkoutUrl) {
        // Direct browser redirect to SasPay Checkout so callback cleanly verifies and returns to /billing
        window.location.href = checkoutUrl;
        return;
      }

      setPaymentResult({
        success: false,
        message: 'Session SasPay créée en attente de validation téléphone.',
        instruction:
          data.instructions ||
          'Validez le prompt Mobile Money sur votre téléphone puis rechargez la page.',
        ref: data.reference,
      });
      setLoading(false);
    } catch (err: unknown) {
      setPaymentResult({
        success: false,
        message: err instanceof Error ? err.message : 'Échec de l’initialisation SasPay',
      });
      setLoading(false);
    }
  };

  const currentPlanDef = PLAN_CATALOG[currentPlan] || PLAN_CATALOG.free;
  const planRank: Record<PlanId, number> = { free: 0, starter: 1, pro: 2, agency: 3 };

  const usageBars: Array<{ label: string; metric: UsageMetric }> = usage
    ? [
        { label: 'Comptes sociaux', metric: usage.socialAccounts },
        { label: 'Pulse Pages', metric: usage.pulsePages },
        { label: "Membres d'équipe", metric: usage.teamMembers },
        { label: 'Posts ce mois', metric: usage.monthlyPosts },
        ...(usage.monthlyAiCredits
          ? [{ label: 'Crédits IA ce mois', metric: usage.monthlyAiCredits }]
          : []),
      ]
    : [];

  return (
    <div className="space-y-8 max-w-7xl mx-auto pb-16">
      {/* Payment Return Banner */}
      {pageBanner && (
        <div
          role={pageBanner.type === 'error' ? 'alert' : 'status'}
          className={`p-4 rounded-2xl border flex items-center justify-between gap-3 text-xs font-semibold shadow-sm flex-wrap ${
            pageBanner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : pageBanner.type === 'pending'
                ? 'bg-amber-50 border-amber-200 text-amber-800'
                : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {pageBanner.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className={`w-5 h-5 shrink-0 ${pageBanner.type === 'pending' ? 'text-amber-600' : 'text-rose-600'}`} />
            )}
            <span>{pageBanner.message}</span>
          </div>
          <div className="flex items-center gap-2">
            {pageBanner.type === 'pending' && pendingRef && (
              <button
                type="button"
                onClick={handleVerifyPending}
                disabled={verifyingPending}
                className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer inline-flex items-center gap-1.5"
              >
                {verifyingPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Vérifier maintenant</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPageBanner(null);
                setPendingRef(null);
              }}
              className="text-slate-500 hover:text-slate-800 px-2 py-1 cursor-pointer"
            >
              Fermer
            </button>
          </div>
        </div>
      )}

      {/* Header */}
      <div className="text-center max-w-3xl mx-auto space-y-4 pt-4">
        <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-violet-950/60 border border-violet-800/40 text-violet-300 text-xs font-semibold shadow-inner">
          <Zap className="w-3.5 h-3.5 text-violet-400 fill-violet-400" />
          <span>Abonnements &amp; Monétisation PulseSocial</span>
        </div>

        <h1 className="text-3xl sm:text-4xl font-black font-fredoka text-[#1E1B4B] tracking-tight">
          Abonnements &amp;{' '}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#FF4D6D] via-[#7C3AED] to-[#6366F1]">
            Mobile Money
          </span>
        </h1>

        <p className="text-xs sm:text-sm text-slate-600 font-medium font-jakarta">
          Orange Money, MTN MoMo, Wave, Moov ou Carte Bancaire.
        </p>

        {/* Currency Switcher */}
        <div className="inline-flex items-center p-1 rounded-2xl bg-white border border-violet-100 shadow-sm font-jakarta">
          <button
            type="button"
            onClick={() => setCurrency('XOF')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              currency === 'XOF'
                ? 'bg-[#7C3AED] text-white shadow-md shadow-violet-600/25'
                : 'text-slate-600 hover:text-[#1E1B4B]'
            }`}
          >
            🇨🇮 FCFA (XOF)
          </button>
          <button
            type="button"
            onClick={() => setCurrency('EUR')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              currency === 'EUR'
                ? 'bg-[#7C3AED] text-white shadow-md shadow-violet-600/25'
                : 'text-slate-600 hover:text-[#1E1B4B]'
            }`}
          >
            🇪🇺 Euros (€)
          </button>
          <button
            type="button"
            onClick={() => setCurrency('USD')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              currency === 'USD'
                ? 'bg-[#7C3AED] text-white shadow-md shadow-violet-600/25'
                : 'text-slate-600 hover:text-[#1E1B4B]'
            }`}
          >
            🇺🇸 Dollars ($)
          </button>
        </div>
      </div>

      {/* Pricing Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-6 sm:gap-8 pt-2">
        {PAID_PLANS.map((plan) => {
          const priceObj = plan.price[currency];
          const isPop = plan.popular;
          const isCurrent = currentPlan === plan.id;
          const isUpgrade = planRank[plan.id] > planRank[currentPlan];

          return (
            <div
              key={plan.id}
              className={`rounded-3xl p-6 sm:p-8 flex flex-col justify-between transition-all duration-300 relative ${
                isCurrent
                  ? 'bg-white border-2 border-emerald-500 shadow-xl shadow-emerald-500/10'
                  : isPop
                    ? 'bg-white border-2 border-[#7C3AED] shadow-xl shadow-violet-500/10 scale-[1.02]'
                    : 'bg-white border border-violet-100/90 shadow-sm hover:border-violet-200'
              }`}
            >
              {isCurrent ? (
                <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full bg-emerald-600 text-white text-[11px] font-extrabold font-fredoka uppercase tracking-wider shadow-lg whitespace-nowrap inline-flex items-center gap-1">
                  <Crown className="w-3.5 h-3.5" /> Formule Actuelle
                </div>
              ) : (
                isPop && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 px-4 py-1 rounded-full bg-gradient-to-r from-[#FF4D6D] to-[#7C3AED] text-white text-[11px] font-extrabold font-fredoka uppercase tracking-wider shadow-lg shadow-violet-600/30 whitespace-nowrap inline-flex items-center gap-1">
                    {plan.badge}
                  </div>
                )
              )}

              <div>
                <div className="mb-4">
                  <h2 className="text-base font-black font-fredoka text-[#1E1B4B] uppercase tracking-wider">
                    {plan.name}
                  </h2>
                  <p className="text-xs text-slate-500 font-jakarta mt-1 leading-snug">
                    {plan.description}
                  </p>
                </div>

                {/* Price Display */}
                <div className="flex items-baseline gap-1 my-6">
                  <span className="text-3xl sm:text-4xl font-black font-fredoka text-[#1E1B4B]">
                    {priceObj.amount.toLocaleString()}
                  </span>
                  <span className="text-sm font-bold text-[#7C3AED] font-jakarta">
                    {priceObj.symbol}
                  </span>
                  <span className="text-xs text-slate-500 font-jakarta">{priceObj.period}</span>
                </div>

                {/* Feature List */}
                <ul className="space-y-3 pt-2 mb-8">
                  {plan.features.map((feat, idx) => (
                    <li key={idx} className="flex items-start gap-2.5 text-xs text-slate-600 font-jakarta leading-relaxed">
                      <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {getRoleCapabilities(userRole).canSubscribeOrPayBilling ? (
                <button
                  type="button"
                  onClick={() => handleOpenCheckout(plan.id)}
                  className={`w-full py-3.5 px-4 rounded-2xl text-xs font-bold font-jakarta flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer ${
                    isCurrent
                      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200'
                      : isPop
                        ? 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white shadow-xl shadow-violet-600/25'
                        : 'bg-violet-50 hover:bg-violet-100 text-[#7C3AED] border border-violet-200/60'
                  }`}
                >
                  <span>
                    {isCurrent
                      ? 'Renouveler 30 jours'
                      : isUpgrade
                        ? `Passer à ${plan.name}`
                        : `Choisir ${plan.name}`}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <div className="w-full py-3 px-4 rounded-2xl text-xs font-semibold font-jakarta text-center bg-slate-100 text-slate-600 border border-slate-200">
                  Consultation seule ({ROLE_LABELS[userRole]})
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Live Subscription Status & Quota Bars */}
      {userRole === 'super_admin' || (userRole === 'admin' && isLifetimeFree) ? (
        <div className="p-6 rounded-3xl bg-white border border-violet-100 shadow-sm flex flex-col sm:flex-row items-center justify-between gap-4 font-jakarta">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-sm font-bold font-fredoka text-[#1E1B4B]">Compte Super-Admin Privilégié</h3>
              <p className="text-xs text-slate-500 font-jakarta">
                En tant que propriétaire administrateur, votre accès est permanent, illimité et 100% gratuit.
              </p>
            </div>
          </div>
          <span className="px-3 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold font-jakarta">
            Pass Gratuit à Vie Actif
          </span>
        </div>
      ) : (
        <div className="p-6 rounded-3xl bg-white border border-violet-100 shadow-sm space-y-5 font-jakarta">
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-2xl bg-violet-50 border border-violet-200 text-[#7C3AED] flex items-center justify-center shrink-0">
                <CreditCard className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-sm font-bold font-fredoka text-[#1E1B4B]">
                  {entitlements?.isTrialActive
                    ? `Période d'Essai Pro 7 Jours (${entitlements.trialDaysRemaining} j restant(s))`
                    : `Formule active : ${currentPlanDef.name}`}
                </h3>
                <p className="text-xs text-slate-600 font-jakarta">
                  {entitlements?.isTrialActive && entitlements.trialEndsAt ? (
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="w-3.5 h-3.5 text-violet-600" />
                      Essai actif jusqu&apos;au{' '}
                      <strong>{new Date(entitlements.trialEndsAt).toLocaleDateString('fr-FR')}</strong> — puis retour automatique au Plan Gratuit sans prélèvement.
                    </span>
                  ) : subscription?.expires_at && !subscription.isExpired ? (
                    <span className="inline-flex items-center gap-1">
                      <CalendarClock className="w-3.5 h-3.5 text-emerald-600" />
                      Valable jusqu&apos;au{' '}
                      <strong>{new Date(subscription.expires_at).toLocaleDateString('fr-FR')}</strong>{' '}
                      ({entitlements?.subscriptionDaysRemaining || 0} j restants)
                    </span>
                  ) : entitlements?.isExpired ? (
                    <span className="text-rose-700 font-semibold">
                      Votre essai ou abonnement a expiré : votre compte a été automatiquement rétrogradé au Plan Gratuit (données conservées en sécurité).
                    </span>
                  ) : (
                    'Souscrivez à une offre Starter, Pro ou Agence ci-dessus pour débloquer plus de comptes, pages et crédits IA.'
                  )}
                </p>
              </div>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-xs font-bold font-jakarta border ${
                entitlements?.isTrialActive
                  ? 'bg-violet-50 border-violet-200 text-[#7C3AED]'
                  : currentPlan === 'free'
                    ? 'bg-amber-50 border-amber-200 text-amber-800'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-700'
              }`}
            >
              {entitlements?.isTrialActive
                ? `Essai Pro • J-${entitlements.trialDaysRemaining}`
                : currentPlan === 'free'
                  ? entitlements?.isExpired
                    ? 'Expiré • Plan Gratuit'
                    : 'Gratuit (Limité)'
                  : `${currentPlanDef.name} • Actif`}
            </span>
          </div>

          {/* Trial / Subscription Countdown Bar */}
          {(entitlements?.isTrialActive || (subscription?.expires_at && !subscription.isExpired)) && (
            <div className="p-3 rounded-2xl bg-violet-50/70 border border-violet-100 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] font-semibold text-[#1E1B4B]">
                <span>
                  {entitlements?.isTrialActive
                    ? 'Progression de la période d’essai (7 jours)'
                    : 'Cycle d’abonnement actif (30 jours)'}
                </span>
                <span className="text-[#7C3AED] font-bold">
                  {entitlements?.isTrialActive
                    ? `${entitlements.trialDaysRemaining} / 7 jours`
                    : `${entitlements?.subscriptionDaysRemaining || 0} / 30 jours`}
                </span>
              </div>
              <div className="h-2 w-full rounded-full bg-violet-200/70 overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-[#7C3AED] to-[#EC4899] transition-all"
                  style={{
                    width: `${Math.min(
                      100,
                      Math.max(
                        8,
                        entitlements?.isTrialActive
                          ? Math.round((entitlements.trialDaysRemaining / 7) * 100)
                          : Math.round(((entitlements?.subscriptionDaysRemaining || 0) / 30) * 100)
                      )
                    )}%`,
                  }}
                />
              </div>
            </div>
          )}

          {usageBars.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-100">
              {usageBars.map(({ label, metric }) => {
                const limit = metric.limit;
                const pct =
                  limit === null ? 100 : Math.min(100, Math.round((metric.current / Math.max(1, limit)) * 100));
                const reached = limit !== null && metric.current >= limit;
                return (
                  <div key={label} className="p-3 rounded-2xl bg-slate-50 border border-slate-200/70 space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700">{label}</span>
                      <span className={`font-bold ${reached ? 'text-rose-600' : 'text-[#1E1B4B]'}`}>
                        {metric.current} / {limit === null ? '∞' : limit}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          limit === null
                            ? 'bg-emerald-500'
                            : reached
                              ? 'bg-rose-500'
                              : 'bg-[#7C3AED]'
                        }`}
                        style={{ width: `${limit === null ? 35 : pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Payment History Table */}
      {transactions.length > 0 && (
        <div className="p-6 rounded-3xl bg-white border border-violet-100 shadow-sm space-y-4 font-jakarta">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-[#7C3AED]" />
            <h3 className="text-sm font-bold font-fredoka text-[#1E1B4B]">
              Historique des paiements &amp; factures
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4 font-semibold">Référence</th>
                  <th className="py-2 pr-4 font-semibold">Payé par</th>
                  <th className="py-2 pr-4 font-semibold">Formule</th>
                  <th className="py-2 pr-4 font-semibold">Moyen</th>
                  <th className="py-2 pr-4 font-semibold">Montant</th>
                  <th className="py-2 pr-4 font-semibold">Statut</th>
                  <th className="py-2 font-semibold">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2.5 pr-4 font-mono text-[11px] text-slate-700">{tx.transaction_ref}</td>
                    <td className="py-2.5 pr-4">
                      <p className="font-semibold text-slate-900">{tx.payer_name || 'Titulaire Workspace'}</p>
                      {(tx.payer_email || tx.payer_phone) && (
                        <p className="text-[10px] text-slate-500">
                          {[tx.payer_email, tx.payer_phone].filter(Boolean).join(' • ')}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 font-bold uppercase text-[#1E1B4B]">{tx.plan}</td>
                    <td className="py-2.5 pr-4 text-slate-600">{tx.provider}</td>
                    <td className="py-2.5 pr-4 font-semibold text-slate-800">
                      {Number(tx.amount).toLocaleString('fr-FR')} {tx.currency}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          tx.status === 'successful'
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-amber-50 text-amber-700 border border-amber-200'
                        }`}
                      >
                        {tx.status === 'successful' ? 'Payé' : 'En attente'}
                      </span>
                    </td>
                    <td className="py-2.5 text-slate-500">
                      {new Date(tx.verified_at || tx.created_at).toLocaleDateString('fr-FR')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Checkout Modal */}
      {checkoutModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-[#0B0F17] border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6 relative animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-white flex items-center gap-2">
                  <span>Souscrire :</span>
                  <span className="text-violet-400">{activePlanObj.name}</span>
                </h3>
                <p className="text-xs text-slate-400">
                  Montant : <strong className="text-white">{activePrice.amount.toLocaleString()} {activePrice.symbol}</strong> {activePrice.period}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCheckoutModalOpen(false)}
                className="w-8 h-8 rounded-full bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-xs cursor-pointer"
              >
                ✕
              </button>
            </div>

            {paymentResult ? (
              <div className="py-6 text-center space-y-4">
                <div
                  className={`w-14 h-14 rounded-full mx-auto flex items-center justify-center ${
                    paymentResult.success
                      ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/40'
                      : 'bg-red-500/20 text-red-400 border border-red-500/40'
                  }`}
                >
                  {paymentResult.success ? <CheckCircle2 className="w-8 h-8" /> : <Lock className="w-8 h-8" />}
                </div>

                <h4 className="text-base font-bold text-white">{paymentResult.message}</h4>
                {paymentResult.instruction && (
                  <p className="text-xs text-amber-300 bg-amber-950/40 p-3 rounded-xl border border-amber-800/30">
                    📲 {paymentResult.instruction}
                  </p>
                )}
                {paymentResult.ref && (
                  <p className="text-[11px] font-mono text-slate-400">
                    Réf transaction : {paymentResult.ref}
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => setCheckoutModalOpen(false)}
                  className="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-bold transition-all cursor-pointer"
                >
                  Fermer
                </button>
              </div>
            ) : (
              <form onSubmit={handleProcessPayment} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-2">
                    Moyen de Paiement Mobile Money &amp; Carte
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    {PROVIDERS.map((prov) => (
                      <button
                        key={prov.id}
                        type="button"
                        onClick={() => setSelectedProvider(prov.id)}
                        className={`p-3 rounded-2xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                          selectedProvider === prov.id
                            ? 'bg-violet-950/60 border-violet-500 text-white shadow-md shadow-violet-950'
                            : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:bg-slate-900'
                        }`}
                      >
                        <span className="text-xl">{prov.icon}</span>
                        <div>
                          <div className="text-xs font-bold leading-tight">{prov.name}</div>
                          <div className="text-[10px] text-slate-500">{prov.hint}</div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {isCardProvider ? (
                  <div className="space-y-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                        Email de facturation (SasPay Checkout • Visa / Mastercard)
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                        <input
                          type="email"
                          required
                          placeholder="facturation@entreprise.ci"
                          value={billingEmail}
                          onChange={(e) => setBillingEmail(e.target.value)}
                          className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-violet-500 transition-all"
                        />
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-indigo-950/50 border border-indigo-500/30 text-[11px] text-indigo-200 leading-relaxed">
                      💳 Vous serez redirigé vers le guichet sécurisé <strong>SasPay Checkout (Visa / Mastercard • 3D-Secure)</strong>. Aucun code USSD n&apos;est requis ; votre reçu officiel sera envoyé à cet email.
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Numéro de Téléphone (Orange / MTN / Wave / Moov)
                    </label>
                    <div className="relative">
                      <Smartphone className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-500" />
                      <input
                        type="tel"
                        required
                        placeholder="+225 07 00 00 00 00"
                        value={phoneNumber}
                        onChange={(e) => setPhoneNumber(e.target.value)}
                        className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-600 focus:outline-none focus:border-violet-500 transition-all font-mono"
                      />
                    </div>
                    <p className="text-[10px] text-slate-500 mt-1">
                      Un règlement sécurisé SasPay Mobile Money sera déclenché pour ce numéro.
                    </p>
                  </div>
                )}

                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-600 hover:from-emerald-400 hover:to-teal-500 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 transition-all active:scale-[0.98] cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Redirection vers SasPay...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-4 h-4 text-yellow-300" />
                        <span>
                          {isCardProvider
                            ? `Payer par Carte (${activePrice.amount.toLocaleString()} ${activePrice.symbol}) via SasPay`
                            : `Valider le paiement de ${activePrice.amount.toLocaleString()} ${activePrice.symbol}`}
                        </span>
                      </>
                    )}
                  </button>
                </div>

                <div className="text-[11px] text-slate-500 text-center flex items-center justify-center gap-2 pt-1 flex-wrap">
                  <button
                    type="button"
                    onClick={() => setLegalModalType('cgu')}
                    className="hover:underline hover:text-slate-300 cursor-pointer"
                  >
                    Conditions &amp; Mobile Money (FCFA)
                  </button>
                  <span>•</span>
                  <button
                    type="button"
                    onClick={() => setLegalModalType('rgpd')}
                    className="hover:underline hover:text-slate-300 cursor-pointer"
                  >
                    Confidentialité RGPD
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Page Footer Legal Links */}
      <div className="text-center pt-8 border-t border-slate-800/80">
        <p className="text-xs text-slate-500">
          PulseSocial est une plateforme SaaS souveraine hébergée en Europe et conforme aux réglementations de paiement CEMAC/UEMOA.
        </p>
        <div className="flex items-center justify-center gap-4 mt-2 text-xs text-slate-400">
          <button
            type="button"
            onClick={() => setLegalModalType('cgu')}
            className="hover:underline hover:text-violet-400 cursor-pointer"
          >
            CGU &amp; Mentions Légales Mobile Money
          </button>
          <span>•</span>
          <button
            type="button"
            onClick={() => setLegalModalType('rgpd')}
            className="hover:underline hover:text-violet-400 cursor-pointer"
          >
            Politique de Confidentialité &amp; RGPD
          </button>
        </div>
      </div>

      {/* Legal Modals */}
      {legalModalType && (
        <LegalModal type={legalModalType} onClose={() => setLegalModalType(null)} />
      )}
    </div>
  );
}
