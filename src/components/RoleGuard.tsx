'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { canAccessRoute, normalizeRole, ROLE_LABELS, UserRole } from '@/lib/permissions';
import {
  AccessTier,
  AccountStatusNotice,
  FEATURE_LABELS,
  FeatureKey,
  getRequiredFeatureForRoute,
} from '@/lib/entitlements';
import { OnboardingModal } from '@/components/OnboardingModal';
import {
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  Crown,
  Info,
  KeyRound,
  Lock,
  ShieldAlert,
  Sparkles,
  Users,
  X,
} from 'lucide-react';

interface GuardUserState {
  role: UserRole;
  firstName: string;
  lastName: string;
  fullName: string;
  workspaceName: string;
  businessType: string;
  acquisitionSource: string;
  primaryGoal: string;
  onboardingCompleted: boolean;
  hasPassword: boolean;
  isSharedWorkspace: boolean;
  accessTier: AccessTier;
  isTrialActive: boolean;
  trialDaysRemaining: number;
  isExpired: boolean;
  isWorkspaceOwner: boolean;
  features: Partial<Record<FeatureKey, boolean>>;
  statusNotice: AccountStatusNotice | null;
}

const BANNER_TONE_CLASSES: Record<
  AccountStatusNotice['tone'],
  { container: string; badge: string; cta: string; close: string }
> = {
  violet: {
    container: 'bg-gradient-to-r from-violet-600 via-indigo-600 to-purple-700 text-white shadow-md',
    badge: 'bg-white/20 text-white border border-white/25',
    cta: 'bg-white text-[#7C3AED] hover:bg-violet-50',
    close: 'text-white/80 hover:text-white',
  },
  amber: {
    container: 'bg-amber-50 border border-amber-300 text-amber-950 shadow-xs',
    badge: 'bg-amber-100 text-amber-900 border border-amber-300',
    cta: 'bg-amber-600 hover:bg-amber-700 text-white',
    close: 'text-amber-700 hover:text-amber-950',
  },
  emerald: {
    container: 'bg-emerald-50 border border-emerald-200 text-emerald-950 shadow-xs',
    badge: 'bg-emerald-100 text-emerald-800 border border-emerald-300',
    cta: 'bg-emerald-600 hover:bg-emerald-700 text-white',
    close: 'text-emerald-700 hover:text-emerald-950',
  },
  indigo: {
    container: 'bg-indigo-50 border border-indigo-200 text-indigo-950 shadow-xs',
    badge: 'bg-indigo-100 text-indigo-800 border border-indigo-300',
    cta: 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white',
    close: 'text-indigo-600 hover:text-indigo-950',
  },
  slate: {
    container: 'bg-slate-100 border border-slate-300 text-slate-900 shadow-xs',
    badge: 'bg-white text-slate-800 border border-slate-300',
    cta: 'bg-slate-900 hover:bg-slate-800 text-white',
    close: 'text-slate-600 hover:text-slate-950',
  },
};

export function RoleGuard({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() || '/';
  const router = useRouter();
  const [userState, setUserState] = useState<GuardUserState | null>(null);
  const [checked, setChecked] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [passwordAlertDismissed, setPasswordAlertDismissed] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);

  const hydrateFromUserObject = useCallback(
    (u: Record<string, any>) => {
      const r = normalizeRole(u.role);
      const ownerFlag = Boolean(u.isWorkspaceOwner);
      const next: GuardUserState = {
        role: r,
        firstName: String(u.firstName || ''),
        lastName: String(u.lastName || ''),
        fullName: String(u.fullName || ''),
        workspaceName: String(u.workspace?.name || u.workspaceName || ''),
        businessType: String(u.businessType || ''),
        acquisitionSource: String(u.acquisitionSource || ''),
        primaryGoal: String(u.primaryGoal || 'schedule_content'),
        onboardingCompleted:
          r === 'super_admin' ? true : Boolean(u.onboardingCompleted),
        hasPassword: typeof u.hasPassword === 'boolean' ? u.hasPassword : true,
        isSharedWorkspace: Boolean(u.isSharedWorkspace || u.statusNotice?.isSharedWorkspace),
        accessTier: (u.accessTier || 'free') as AccessTier,
        isTrialActive: Boolean(u.isTrialActive),
        trialDaysRemaining: Number(u.trialDaysRemaining || 0),
        isExpired: Boolean(u.isExpired),
        isWorkspaceOwner: ownerFlag,
        features: u.features || {},
        statusNotice: u.statusNotice || null,
      };
      setUserState(next);
      return next;
    },
    []
  );

  const fetchAuthState = useCallback(
    async (isCancelled: () => boolean) => {
      try {
        const res = await fetch('/api/auth/me', { cache: 'no-store' });
        const data = await res.json().catch(() => null);
        if (isCancelled()) return;

        if (res.status === 401 || (data && data.authenticated === false)) {
          try {
            localStorage.removeItem('pulsesocial_user');
            localStorage.removeItem('pulsesocial_active_workspace');
          } catch {
            // ignore
          }
          const reason = encodeURIComponent(data?.reason || 'session_expired');
          const target =
            typeof window !== 'undefined'
              ? `${window.location.pathname}${window.location.search}`
              : pathname;
          window.location.replace(`/login?reason=${reason}&redirect=${encodeURIComponent(target)}`);
          return;
        }

        if (res.ok && data?.authenticated && data?.user) {
          const next = hydrateFromUserObject(data.user);
          try {
            localStorage.setItem('pulsesocial_user', JSON.stringify(data.user));
          } catch {
            // ignore
          }

          const allowedByRole =
            canAccessRoute(next.role, pathname) ||
            (next.role === 'client' && next.isWorkspaceOwner);
          if (!allowedByRole) {
            router.replace(`/?restricted=1&from=${encodeURIComponent(pathname)}`);
            return;
          }

          if (
            next.role !== 'super_admin' &&
            !next.onboardingCompleted &&
            typeof window !== 'undefined' &&
            sessionStorage.getItem('pulsesocial_onboarding_dismissed') !== '1'
          ) {
            setOnboardingOpen(true);
          }
        }
      } catch {
        // ignore network errors
      } finally {
        if (!isCancelled()) setChecked(true);
      }
    },
    [hydrateFromUserObject, pathname, router]
  );

  useEffect(() => {
    let active = true;
    const isCancelled = () => !active;

    try {
      const cached = localStorage.getItem('pulsesocial_user');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.role) {
          hydrateFromUserObject(parsed);
        }
      }
    } catch {
      // ignore
    }

    fetchAuthState(isCancelled);

    const handleUserUpdated = () => {
      fetchAuthState(isCancelled);
    };
    const handleOpenOnboarding = () => {
      if (typeof window !== 'undefined') {
        sessionStorage.removeItem('pulsesocial_onboarding_dismissed');
      }
      setOnboardingOpen(true);
    };

    window.addEventListener('pulsesocial-user-updated', handleUserUpdated);
    window.addEventListener('open-onboarding-modal', handleOpenOnboarding);

    return () => {
      active = false;
      window.removeEventListener('pulsesocial-user-updated', handleUserUpdated);
      window.removeEventListener('open-onboarding-modal', handleOpenOnboarding);
    };
  }, [fetchAuthState, hydrateFromUserObject]);

  const role = userState?.role ?? null;
  const allowedByRole =
    role === null ||
    canAccessRoute(role, pathname) ||
    (role === 'client' && Boolean(userState?.isWorkspaceOwner));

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
      userState &&
      Object.keys(userState.features).length > 0 &&
      userState.features[requiredFeature] === false &&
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
              {userState?.isExpired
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

  // Always show an honest, explicit status banner for every non-super_admin user
  const notice = userState?.statusNotice;
  const shouldShowStatusBanner = Boolean(
    !bannerDismissed &&
      userState &&
      userState.role !== 'super_admin' &&
      notice &&
      notice.kind !== 'super_admin' &&
      pathname !== '/billing'
  );

  const toneStyle = notice ? BANNER_TONE_CLASSES[notice.tone] : BANNER_TONE_CLASSES.indigo;

  const NoticeIcon =
    notice?.kind === 'lifetime_free'
      ? Crown
      : notice?.kind === 'trial_active'
        ? CalendarClock
        : notice?.kind === 'expired_free' || notice?.kind === 'free_ineligible'
          ? Lock
          : notice?.kind === 'paid_active'
            ? CheckCircle2
            : Info;

  const testId =
    notice?.kind === 'trial_active'
      ? 'trial-status-banner'
      : notice?.kind === 'expired_free'
        ? 'expired-plan-banner'
        : notice?.kind === 'lifetime_free'
          ? 'lifetime-free-banner'
          : 'plan-status-banner';

  const shouldShowMissingPasswordAlert = Boolean(
    checked &&
      userState &&
      userState.hasPassword === false &&
      !passwordAlertDismissed
  );

  return (
    <div className="space-y-4">
      {shouldShowMissingPasswordAlert && (
        <div
          data-testid="missing-password-alert"
          className="px-4 py-3 rounded-2xl text-xs flex flex-col md:flex-row md:items-center justify-between gap-2.5 bg-amber-50 border border-amber-300 text-amber-950 shadow-xs"
        >
          <div className="flex items-start gap-2.5">
            <KeyRound className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide bg-amber-100 text-amber-900 border border-amber-300">
                  Sécurité du compte
                </span>
                <strong className="font-extrabold">
                  Aucun mot de passe enregistré sur votre compte
                </strong>
              </div>
              <p className="opacity-90 leading-snug">
                Vous vous êtes connecté en un clic (Google / Facebook). Ajoutez un mot de passe pour sécuriser votre compte et pouvoir aussi vous connecter par e-mail.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end md:self-center shrink-0">
            <Link
              href="/settings?tab=profile#set-password"
              className="px-3 py-1.5 rounded-xl font-bold text-[11px] whitespace-nowrap inline-flex items-center gap-1 bg-amber-600 hover:bg-amber-700 text-white"
            >
              <span>Ajouter un mot de passe</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
            <button
              type="button"
              onClick={() => setPasswordAlertDismissed(true)}
              aria-label="Fermer l'alerte mot de passe"
              className="p-1 cursor-pointer text-amber-700 hover:text-amber-950"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {shouldShowStatusBanner && notice && (
        <div
          data-testid={testId}
          className={`px-4 py-3 rounded-2xl text-xs flex flex-col md:flex-row md:items-center justify-between gap-2.5 ${toneStyle.container}`}
        >
          <div className="flex items-start gap-2.5">
            <NoticeIcon className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold uppercase tracking-wide ${toneStyle.badge}`}>
                  {notice.badge}
                </span>
                <strong className="font-extrabold">{notice.title}</strong>
                {notice.isSharedWorkspace && (
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${toneStyle.badge}`}>
                    <Users className="w-3 h-3" />
                    <span>Espace partagé</span>
                  </span>
                )}
              </div>
              <p className="opacity-90 leading-snug">{notice.description}</p>
              {notice.sharedWorkspaceNote && (
                <p className="text-[11px] font-semibold opacity-90">
                  {notice.sharedWorkspaceNote}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 self-end md:self-center shrink-0">
            <Link
              href={notice.ctaHref}
              className={`px-3 py-1.5 rounded-xl font-bold text-[11px] whitespace-nowrap inline-flex items-center gap-1 ${toneStyle.cta}`}
            >
              <span>{notice.ctaLabel}</span>
              <ArrowRight className="w-3 h-3" />
            </Link>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              aria-label="Fermer"
              className={`p-1 cursor-pointer ${toneStyle.close}`}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {children}

      {userState && userState.role !== 'super_admin' && (
        <OnboardingModal
          open={onboardingOpen}
          onClose={() => {
            if (typeof window !== 'undefined') {
              sessionStorage.setItem('pulsesocial_onboarding_dismissed', '1');
            }
            setOnboardingOpen(false);
          }}
          onCompleted={() => {
            setOnboardingOpen(false);
            setUserState((prev) =>
              prev ? { ...prev, onboardingCompleted: true } : prev
            );
          }}
          initialFirstName={userState.firstName}
          initialLastName={userState.lastName}
          initialWorkspaceName={userState.workspaceName}
          initialBusinessType={userState.businessType}
          initialAcquisitionSource={userState.acquisitionSource}
          initialPrimaryGoal={userState.primaryGoal}
          isSharedWorkspace={userState.isSharedWorkspace}
          canRenameWorkspace={
            userState.isWorkspaceOwner ||
            userState.role === 'admin'
          }
        />
      )}
    </div>
  );
}
