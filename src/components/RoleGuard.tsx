'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { canAccessRoute, normalizeRole, ROLE_LABELS, UserRole } from '@/lib/permissions';
import {
  AccessTier,
  FEATURE_LABELS,
  FeatureKey,
  getRequiredFeatureForRoute,
} from '@/lib/entitlements';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Crown,
  Lock,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';

interface GuardEntitlementState {
  accessTier: AccessTier;
  isTrialActive: boolean;
  trialDaysRemaining: number;
  isExpired: boolean;
  isWorkspaceOwner: boolean;
  features: Partial<Record<FeatureKey, boolean>>;
}

export function RoleGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const [role, setRole] = useState<UserRole | null>(null);
  const [entitlements, setEntitlements] = useState<GuardEntitlementState | null>(null);
  const [checked, setChecked] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  useEffect(() => {
    let active = true;

    try {
      const cached = localStorage.getItem('pulsesocial_user');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.role) {
          const r = normalizeRole(parsed.role);
          setRole(r);
          if (parsed?.features) {
            setEntitlements({
              accessTier: parsed.accessTier || 'free',
              isTrialActive: Boolean(parsed.isTrialActive),
              trialDaysRemaining: Number(parsed.trialDaysRemaining || 0),
              isExpired: Boolean(parsed.isExpired),
              isWorkspaceOwner: Boolean(parsed.isWorkspaceOwner),
              features: parsed.features || {},
            });
          }
        }
      }
    } catch {
      // ignore
    }

    fetch('/api/auth/me', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active) return;
        if (data?.authenticated && data?.user) {
          const r = normalizeRole(data.user.role);
          const ownerFlag = Boolean(data.user.isWorkspaceOwner);
          setRole(r);
          setEntitlements({
            accessTier: data.user.accessTier || 'free',
            isTrialActive: Boolean(data.user.isTrialActive),
            trialDaysRemaining: Number(data.user.trialDaysRemaining || 0),
            isExpired: Boolean(data.user.isExpired),
            isWorkspaceOwner: ownerFlag,
            features: data.user.features || {},
          });

          try {
            localStorage.setItem('pulsesocial_user', JSON.stringify(data.user));
          } catch {
            // ignore
          }

          const allowedByRole =
            canAccessRoute(r, pathname) || (r === 'client' && ownerFlag);
          if (!allowedByRole) {
            router.replace(`/?restricted=1&from=${encodeURIComponent(pathname)}`);
            return;
          }
        }
        setChecked(true);
      })
      .catch(() => {
        if (active) setChecked(true);
      });

    return () => {
      active = false;
    };
  }, [pathname, router]);

  const allowedByRole =
    role === null ||
    canAccessRoute(role, pathname) ||
    (role === 'client' && Boolean(entitlements?.isWorkspaceOwner));

  if (role && !allowedByRole) {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center p-6 text-center space-y-3">
        <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shadow-sm">
          <ShieldAlert className="w-6 h-6" />
        </div>
        <h2 className="text-base font-extrabold text-slate-900">
          Accès réservé — Rôle actuel : {ROLE_LABELS[role]}
        </h2>
        <p className="text-xs text-slate-600 max-w-md">
          Votre profil ne dispose pas des autorisations nécessaires pour consulter cette section. Redirection vers votre tableau de bord...
        </p>
      </div>
    );
  }

  if (!checked && !role && pathname !== '/') {
    return (
      <div className="min-h-[50vh] flex flex-col items-center justify-center gap-2">
        <div className="w-8 h-8 rounded-full border-3 border-[#7C3AED] border-t-transparent animate-spin" />
        <span className="text-xs font-semibold text-slate-500">Vérification des habilitations...</span>
      </div>
    );
  }

  const requiredFeature = getRequiredFeatureForRoute(pathname);
  const isLockedByPlan = Boolean(
    checked &&
      requiredFeature &&
      entitlements &&
      Object.keys(entitlements.features).length > 0 &&
      entitlements.features[requiredFeature] === false &&
      role !== 'super_admin'
  );

  if (isLockedByPlan && requiredFeature) {
    const meta = FEATURE_LABELS[requiredFeature];
    const minPlanLabel =
      meta.minPlan === 'pro' ? 'Pro' : meta.minPlan === 'agency' ? 'Agence' : 'Starter';

    return (
      <div className="min-h-[62vh] flex items-center justify-center p-4">
        <div className="max-w-lg w-full bg-white rounded-3xl border border-violet-200 shadow-xl p-7 sm:p-8 text-center space-y-5">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#7C3AED] to-[#4F46E5] text-white flex items-center justify-center mx-auto shadow-lg shadow-violet-500/25">
            <Lock className="w-6 h-6" />
          </div>

          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-bold uppercase tracking-wide">
              <Crown className="w-3.5 h-3.5" />
              <span>Formule {minPlanLabel} requise</span>
            </span>
            <h2 className="text-xl font-black font-fredoka text-[#1E1B4B]">
              {meta.title}
            </h2>
            <p className="text-xs text-slate-600 leading-relaxed font-jakarta">
              {entitlements?.isExpired
                ? 'Votre période d’essai ou votre abonnement a expiré : votre espace est repassé automatiquement au Plan Gratuit.'
                : meta.description}
            </p>
          </div>

          <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs flex items-start gap-2.5 text-left">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>
              <strong>Aucune perte de données :</strong> vos publications, prospects, messages et pages restent sauvegardés en coffre-fort. Activez une formule pour tout débloquer instantanément.
            </span>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
            <Link
              href="/billing"
              className="flex-1 py-3 px-4 rounded-2xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold shadow-lg shadow-violet-500/25 inline-flex items-center justify-center gap-2"
            >
              <Sparkles className="w-4 h-4" />
              <span>Débloquer avec SasPay (FCFA / Carte)</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
            <Link
              href="/"
              className="py-3 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center justify-center"
            >
              Tableau de bord
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const showTrialBanner = Boolean(
    !bannerDismissed &&
      role !== 'super_admin' &&
      entitlements?.isTrialActive &&
      entitlements.trialDaysRemaining > 0 &&
      pathname !== '/billing'
  );

  const showExpiredBanner = Boolean(
    !bannerDismissed &&
      role !== 'super_admin' &&
      entitlements?.isExpired &&
      entitlements.accessTier === 'free' &&
      pathname !== '/billing'
  );

  return (
    <div className="space-y-4">
      {showTrialBanner && entitlements && (
        <div
          data-testid="trial-status-banner"
          className="px-4 py-2.5 rounded-2xl bg-gradient-to-r from-violet-600 via-indigo-600 to-purple-700 text-white text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-md"
        >
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-amber-300 shrink-0" />
            <span>
              <strong>Essai Pro gratuit actif :</strong> il vous reste{' '}
              <strong>{entitlements.trialDaysRemaining} jour(s)</strong> (sans carte requise, retour automatique au Plan Gratuit ensuite).
            </span>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            <Link
              href="/billing"
              className="px-3 py-1 rounded-xl bg-white text-[#7C3AED] hover:bg-violet-50 font-bold text-[11px] whitespace-nowrap"
            >
              Choisir mon forfait
            </Link>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              aria-label="Fermer"
              className="p-1 text-white/80 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {showExpiredBanner && (
        <div
          data-testid="expired-plan-banner"
          className="px-4 py-2.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-950 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-xs"
        >
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              <strong>Plan Gratuit actif après expiration :</strong> les modules premium (IA, Inbox, CRM, Studio) sont verrouillés. Vos données restent conservées en sécurité.
            </span>
          </div>
          <div className="flex items-center gap-2 self-end sm:self-auto">
            <Link
              href="/billing"
              className="px-3 py-1 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-bold text-[11px] whitespace-nowrap"
            >
              Réactiver un abonnement
            </Link>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              aria-label="Fermer"
              className="p-1 text-amber-700 hover:text-amber-950 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {children}
    </div>
  );
}
