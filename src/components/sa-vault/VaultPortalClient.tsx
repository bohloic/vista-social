'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Crown,
  Download,
  Laptop,
  LayoutDashboard,
  Loader2,
  Lock,
  LogOut,
  Menu,
  PauseCircle,
  Pencil,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Share2,
  Shield,
  ShieldCheck,
  Trash2,
  Users,
  Wrench,
  X,
} from 'lucide-react';
import { VaultAuthGate, VaultStatusInfo } from './VaultAuthGate';
import { StepUpModal } from './StepUpModal';
import { SecuritySnapshot, VaultSecurityPanel } from './VaultSecurityPanel';
import { InfraSnapshot, VaultInfraPanel } from './VaultInfraPanel';
import { VaultActionModal, VaultActionModalConfig } from './VaultActionModal';
import {
  PaymentStatusFilter,
  PeriodFilter,
  SocialStatusFilter,
  TrialLedgerStatusFilter,
  WorkspacePlanFilter,
  WorkspaceStateFilter,
  filterPayments,
  filterSocialAccounts,
  filterTelemetryEvents,
  filterTrialLedger,
  filterWorkspaces,
  matchesSearchTokens,
  normalizePaymentStatusGroup,
} from '@/lib/super-admin/filters';

const PLAN_BADGE_LABELS_FR: Record<string, string> = {
  free: 'Gratuit',
  starter: 'Démarrage',
  pro: 'Pro',
  agency: 'Agence',
  enterprise: 'Entreprise',
};

const VAULT_TABS = [
  'command',
  'workspaces',
  'payments',
  'accounts',
  'telemetry',
  'maintenance_infra',
  'security',
] as const;

type VaultTab = (typeof VAULT_TABS)[number];

const VAULT_TAB_STORAGE_KEY = 'pulsesocial_vault_active_tab';

function isVaultTab(value: string | null | undefined): value is VaultTab {
  return Boolean(value && (VAULT_TABS as readonly string[]).includes(value));
}

function formatPaymentStatusFr(status: string): string {
  const group = normalizePaymentStatusGroup(status);
  if (group === 'SUCCESS') return 'Validé';
  if (group === 'PENDING') return 'En attente';
  return 'Échoué';
}

function formatRoleFr(role: string): string {
  switch (role.toLowerCase()) {
    case 'owner':
      return 'Propriétaire';
    case 'admin':
      return 'Administrateur';
    case 'manager':
      return 'Gestionnaire';
    case 'editor':
      return 'Éditeur';
    case 'client':
      return 'Client';
    case 'member':
      return 'Membre';
    default:
      return role;
  }
}

function formatTelemetryEventFr(eventType: string): string {
  switch (eventType) {
    case 'signup_trial':
      return 'Inscription (essai)';
    case 'social_connect':
      return 'Connexion réseau social';
    case 'payment_attempt':
      return 'Tentative de paiement';
    case 'post_publish':
      return 'Publication programmée';
    case 'login':
      return 'Connexion';
    default:
      return eventType;
  }
}

interface VaultMember {
  id: string;
  full_name: string;
  email: string;
  role: string;
  is_lifetime_free: boolean;
  workspace_id: string | null;
  created_at?: string;
}

interface VaultOverviewData {
  summary: {
    totalWorkspaces: number;
    totalUsers: number;
    totalAdmins: number;
    totalClients: number;
    totalSuperAdmins: number;
    totalSocialAccounts: number;
    totalPosts: number;
    activePaidWorkspaces: number;
    activeTrialWorkspaces: number;
    expiredWorkspaces: number;
    suspendedWorkspaces: number;
    totalRevenueXof: number;
    successfulPaymentsCount: number;
    pendingPaymentsCount: number;
  };
  workspaces: Array<{
    id: string;
    name: string;
    slug: string;
    plan: string;
    effectivePlan?: string;
    accessTier?: string;
    badgeLabel?: string;
    trial_status?: string;
    trial_ends_at?: string | null;
    trialDaysRemaining?: number;
    isExpired?: boolean;
    is_suspended?: boolean;
    suspended_at?: string | null;
    suspended_reason?: string;
    created_at?: string;
    adminsCount: number;
    membersCount: number;
    socialAccountsCount: number;
    postsCount: number;
    subscription?: {
      status?: string;
      plan?: string;
      amount?: number;
      currency?: string;
      expires_at?: string | null;
      isExpired?: boolean;
    } | null;
    members: VaultMember[];
  }>;
  unassignedUsers: VaultMember[];
  payments: Array<{
    id: string;
    workspace_id: string;
    workspace_name: string;
    payer_name?: string;
    payer_email?: string;
    payer_phone?: string;
    provider: string;
    currency: string;
    amount: number;
    plan: string;
    status: string;
    transaction_ref: string;
    created_at: string;
  }>;
  socialAccounts: Array<{
    id: string;
    workspace_id: string;
    workspace_name: string;
    platform: string;
    account_name: string;
    username: string;
    status: string;
    is_connected: boolean;
    followers_count: number;
    updated_at: string;
  }>;
  maintenance: {
    enabled: boolean;
    message: string;
    estimatedReturn: string;
  };
}

interface VaultTelemetryData {
  migrationPending?: boolean;
  stats: {
    totalTelemetryEvents: number;
    uniqueDevices: number;
    flaggedEvents: number;
    blockedTrialAbuses: number;
    activeTrials: number;
    expiredWorkspaces: number;
  };
  telemetryEvents: Array<{
    id: string;
    user_email: string;
    workspace_name?: string | null;
    event_type: string;
    device_fingerprint_hash: string;
    ip_address: string;
    geo_country?: string;
    geo_city?: string;
    os_name?: string;
    browser_name?: string;
    device_type?: string;
    risk_score: number;
    risk_flags?: string[];
    created_at: string;
  }>;
  trialLedger: Array<{
    id: string;
    email_hash: string;
    email_masked: string;
    device_fingerprint_hash?: string | null;
    first_workspace_id?: string | null;
    trial_started_at: string;
    trial_ends_at: string;
    revoked_by_super_admin: boolean;
    created_at: string;
  }>;
}

export function VaultPortalClient({ vaultSlug }: { vaultSlug: string }) {
  const [statusLoading, setStatusLoading] = useState(true);
  const [vaultStatus, setVaultStatus] = useState<
    | (VaultStatusInfo & {
        ownerEmailMasked?: string;
        sessionExpiresAt?: string | null;
        stepUpValid?: boolean;
        lastStepUpAt?: string | null;
      })
    | null
  >(null);

  const [activeTab, setActiveTab] = useState<VaultTab>('command');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [toast, setToast] = useState<{
    text: string;
    kind: 'success' | 'error' | 'info';
  } | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [modalConfig, setModalConfig] = useState<VaultActionModalConfig | null>(null);
  const [createWsOpen, setCreateWsOpen] = useState(false);
  const [newWsName, setNewWsName] = useState('');
  const [newWsPlan, setNewWsPlan] = useState<'free' | 'starter' | 'pro' | 'agency' | 'enterprise'>('free');
  const toastTimerRef = useRef<number | null>(null);

  const handleSelectTab = useCallback((nextTab: VaultTab) => {
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem(VAULT_TAB_STORAGE_KEY, nextTab);
        const url = new URL(window.location.href);
        url.searchParams.set('onglet', nextTab);
        window.history.replaceState(null, '', url.toString());
      } catch {
        // Ignore storage / history restrictions
      }
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      const url = new URL(window.location.href);
      const fromUrl = url.searchParams.get('onglet');
      const fromStorage = window.sessionStorage.getItem(VAULT_TAB_STORAGE_KEY);
      const restored = isVaultTab(fromUrl) ? fromUrl : isVaultTab(fromStorage) ? fromStorage : 'command';
      setActiveTab(restored);
      window.sessionStorage.setItem(VAULT_TAB_STORAGE_KEY, restored);
      if (fromUrl !== restored) {
        url.searchParams.set('onglet', restored);
        window.history.replaceState(null, '', url.toString());
      }
    } catch {
      // Ignore storage / history restrictions
    }

    const onPopState = () => {
      try {
        const fromUrl = new URL(window.location.href).searchParams.get('onglet');
        if (isVaultTab(fromUrl)) {
          setActiveTab(fromUrl);
          window.sessionStorage.setItem(VAULT_TAB_STORAGE_KEY, fromUrl);
        }
      } catch {
        // Ignore
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Data states
  const [overview, setOverview] = useState<VaultOverviewData | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [telemetry, setTelemetry] = useState<VaultTelemetryData | null>(null);
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [infra, setInfra] = useState<InfraSnapshot | null>(null);
  const [infraLoading, setInfraLoading] = useState(false);
  const [securitySnap, setSecuritySnap] = useState<SecuritySnapshot | null>(null);
  const [securityLoading, setSecurityLoading] = useState(false);

  // Filters & forms
  const [wsSearch, setWsSearch] = useState('');
  const [wsFilter, setWsFilter] = useState<WorkspaceStateFilter>('all');
  const [wsPlanFilter, setWsPlanFilter] = useState<WorkspacePlanFilter>('all');
  const [paySearch, setPaySearch] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState<PaymentStatusFilter>('all');
  const [payProviderFilter, setPayProviderFilter] = useState<string>('all');
  const [payPlanFilter, setPayPlanFilter] = useState<string>('all');
  const [payPeriodFilter, setPayPeriodFilter] = useState<PeriodFilter>('all');
  const [accSearch, setAccSearch] = useState('');
  const [accPlatformFilter, setAccPlatformFilter] = useState<string>('all');
  const [accStatusFilter, setAccStatusFilter] = useState<SocialStatusFilter>('all');
  const [telSearch, setTelSearch] = useState('');
  const [telRiskMin, setTelRiskMin] = useState<0 | 25 | 50>(0);
  const [telEventTypeFilter, setTelEventTypeFilter] = useState<string>('all');
  const [telLedgerStatusFilter, setTelLedgerStatusFilter] = useState<TrialLedgerStatusFilter>('all');
  const [syncingExpirations, setSyncingExpirations] = useState(false);
  const [maintenanceForm, setMaintenanceForm] = useState({
    enabled: false,
    message: 'PulseSocial est actuellement en maintenance planifiée. Nos équipes rétablissent le service très rapidement.',
    estimatedReturn: '',
  });
  const [maintenanceSaving, setMaintenanceSaving] = useState(false);

  // Fenêtre de double vérification et promesse de relance
  const [stepUpOpen, setStepUpOpen] = useState(false);
  const stepUpResolverRef = useRef<((verified: boolean) => void) | null>(null);

  const notify = useCallback((msg: string, explicitKind?: 'success' | 'error' | 'info') => {
    const kind: 'success' | 'error' | 'info' =
      explicitKind ||
      (/^(erreur|impossible|échec)/i.test(msg.trim())
        ? 'error'
        : msg.trim().startsWith('✓')
          ? 'success'
          : 'info');
    setToast({ text: msg, kind });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast((prev) => (prev?.text === msg ? null : prev));
    }, 6500);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!vaultStatus?.authenticated) return;
    const syncStepUpValidity = () => {
      setVaultStatus((prev) => {
        if (!prev?.authenticated || !prev.lastStepUpAt) return prev;
        const ts = new Date(prev.lastStepUpAt).getTime();
        const isValid = Number.isFinite(ts) && Date.now() - ts <= 5 * 60 * 1000;
        if (prev.stepUpValid === isValid) return prev;
        return { ...prev, stepUpValid: isValid };
      });
    };
    const interval = window.setInterval(syncStepUpValidity, 15_000);
    return () => window.clearInterval(interval);
  }, [vaultStatus?.authenticated]);

  const requestStepUpInteractive = useCallback((): Promise<boolean> => {
    return new Promise((resolve) => {
      stepUpResolverRef.current = resolve;
      setStepUpOpen(true);
    });
  }, []);

  /**
   * Central authenticated Vault fetcher:
   * - Always sends x-sa-gate header
   * - Automatically triggers StepUpModal on 428 STEP_UP_REQUIRED and retries once
   */
  const vaultFetch = useCallback(
    async (url: string, init: RequestInit = {}): Promise<Response> => {
      const headers = new Headers(init.headers || {});
      headers.set('x-sa-gate', vaultSlug);

      const firstRes = await fetch(url, {
        ...init,
        headers,
        cache: 'no-store',
      });

      if (firstRes.status === 404) {
        // Only treat stealth 404 (no business error code) as session expired/revoked
        const errBody = await firstRes.clone().json().catch(() => null);
        if (!errBody?.code) {
          setVaultStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
        }
        return firstRes;
      }

      if (firstRes.status === 428) {
        const verified = await requestStepUpInteractive();
        if (!verified) {
          return firstRes;
        }
        return await fetch(url, {
          ...init,
          headers,
          cache: 'no-store',
        });
      }

      return firstRes;
    },
    [vaultSlug, requestStepUpInteractive]
  );

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    try {
      const res = await fetch('/api/sa-vault/auth/status', {
        headers: { 'x-sa-gate': vaultSlug },
        cache: 'no-store',
      });
      if (res.ok) {
        const data = await res.json();
        setVaultStatus(data);
      }
    } finally {
      setStatusLoading(false);
    }
  }, [vaultSlug]);

  const loadOverview = useCallback(async () => {
    setOverviewLoading(true);
    try {
      const res = await vaultFetch('/api/sa-vault/overview');
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setOverview(data);
          if (data.maintenance) {
            setMaintenanceForm({
              enabled: Boolean(data.maintenance.enabled),
              message: data.maintenance.message || '',
              estimatedReturn: data.maintenance.estimatedReturn || '',
            });
          }
        }
      }
    } finally {
      setOverviewLoading(false);
    }
  }, [vaultFetch]);

  const loadTelemetry = useCallback(
    async (qOverride?: string, riskOverride?: boolean) => {
      setTelemetryLoading(true);
      try {
        const qVal = qOverride !== undefined ? qOverride : telSearch;
        const rVal = riskOverride !== undefined ? riskOverride : telRiskMin >= 25;
        const sp = new URLSearchParams();
        if (qVal.trim()) sp.set('q', qVal.trim());
        if (rVal) sp.set('riskOnly', '1');
        const res = await vaultFetch(`/api/sa-vault/telemetry?${sp.toString()}`);
        if (res.ok) {
          const data = await res.json();
          if (data.success) setTelemetry(data);
        }
      } finally {
        setTelemetryLoading(false);
      }
    },
    [vaultFetch, telSearch, telRiskMin]
  );

  const loadInfra = useCallback(async () => {
    setInfraLoading(true);
    try {
      const res = await vaultFetch('/api/sa-vault/infra');
      if (res.ok) {
        const data = await res.json();
        if (data.success) setInfra(data);
      }
    } finally {
      setInfraLoading(false);
    }
  }, [vaultFetch]);

  const loadSecurity = useCallback(async () => {
    setSecurityLoading(true);
    try {
      const res = await vaultFetch('/api/sa-vault/security');
      if (res.ok) {
        const data = await res.json();
        if (data.success) setSecuritySnap(data);
      }
    } finally {
      setSecurityLoading(false);
    }
  }, [vaultFetch]);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  useEffect(() => {
    if (vaultStatus?.authenticated) {
      loadOverview();
      loadInfra();
    }
  }, [vaultStatus?.authenticated, loadOverview, loadInfra]);

  useEffect(() => {
    if (!vaultStatus?.authenticated) return;
    if (activeTab === 'telemetry' && !telemetry) loadTelemetry();
    if (activeTab === 'security' && !securitySnap) loadSecurity();
    if (activeTab === 'maintenance_infra') loadInfra();
  }, [activeTab, vaultStatus?.authenticated, telemetry, securitySnap, loadTelemetry, loadSecurity, loadInfra]);

  const handleLogout = async () => {
    try {
      await fetch('/api/sa-vault/auth/logout', {
        method: 'POST',
        headers: { 'x-sa-gate': vaultSlug },
      });
    } finally {
      setOverview(null);
      setSecuritySnap(null);
      setTelemetry(null);
      setInfra(null);
      await loadStatus();
    }
  };

  const handleDownloadCsv = async (type: 'workspaces' | 'payments' | 'users' | 'audit') => {
    try {
      const res = await vaultFetch(`/api/sa-vault/export?type=${type}`);
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        notify(`Erreur export : ${errData?.error || res.status}`);
        return;
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pulsesocial-${type}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`✓ Export CSV (${type}) téléchargé.`);
    } catch {
      notify('Erreur réseau lors de l’export CSV.');
    }
  };

  const handleOverviewPatch = async (
    payload: Record<string, unknown>,
    busyKey?: string
  ): Promise<boolean> => {
    if (busyKey) setBusyAction(busyKey);
    try {
      const res = await vaultFetch('/api/sa-vault/overview', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        notify(`✓ ${data.message}`, 'success');
        await loadOverview();
        return true;
      }
      if (res.status === 428) {
        notify('Confirmation de sécurité annulée. Action non exécutée.', 'info');
      } else {
        notify(`Erreur : ${data?.error || 'Action refusée'}`, 'error');
      }
      return false;
    } catch {
      notify('Erreur réseau lors de la mise à jour.', 'error');
      return false;
    } finally {
      if (busyKey) setBusyAction(null);
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newWsName.trim();
    if (trimmed.length < 2) {
      notify('Erreur : le nom doit contenir au moins 2 caractères.', 'error');
      return;
    }
    setBusyAction('create_ws');
    try {
      const res = await vaultFetch('/api/sa-vault/overview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'create_workspace',
          name: trimmed,
          plan: newWsPlan,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        notify(`✓ ${data.message}`, 'success');
        setNewWsName('');
        setNewWsPlan('free');
        setCreateWsOpen(false);
        await loadOverview();
      } else {
        notify(`Erreur : ${data?.error || 'Création refusée'}`, 'error');
      }
    } catch {
      notify('Erreur réseau lors de la création de l’espace.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRenameWorkspace = (wsId: string, currentName: string) => {
    setModalConfig({
      mode: 'prompt',
      title: 'Renommer l’espace de travail',
      description: `Choisissez un nouveau nom pour « ${currentName} ».`,
      inputLabel: 'Nouveau nom de l’espace',
      placeholder: 'Ex. : Agence Émeraude',
      defaultValue: currentName,
      required: true,
      confirmLabel: 'Enregistrer',
      tone: 'primary',
      onConfirm: async (newName) => {
        if (newName.length < 2) {
          throw new Error('Le nom doit contenir au moins 2 caractères.');
        }
        await handleOverviewPatch(
          {
            action: 'update_workspace_name',
            workspaceId: wsId,
            name: newName,
          },
          `rename_${wsId}`
        );
      },
    });
  };

  const handleSuspendToggle = (wsId: string, wsName: string, currentlySuspended: boolean) => {
    if (!currentlySuspended) {
      setModalConfig({
        mode: 'prompt',
        title: 'Suspendre l’espace de travail',
        description: `Tous les accès de « ${wsName} » seront bloqués immédiatement jusqu’à réactivation.`,
        inputLabel: 'Motif de suspension',
        placeholder: 'Ex. : Violation CGU / Impayé',
        defaultValue: 'Violation CGU / Impayé',
        required: false,
        confirmLabel: 'Suspendre',
        tone: 'danger',
        onConfirm: async (reason) => {
          await handleOverviewPatch(
            {
              action: 'suspend_workspace',
              workspaceId: wsId,
              suspended: true,
              reason,
            },
            `suspend_${wsId}`
          );
        },
      });
    } else {
      setModalConfig({
        mode: 'confirm',
        title: 'Réactiver l’espace de travail',
        description: `Réactiver immédiatement l’accès pour « ${wsName} » et tous ses membres ?`,
        confirmLabel: 'Réactiver',
        tone: 'primary',
        onConfirm: async () => {
          await handleOverviewPatch(
            {
              action: 'suspend_workspace',
              workspaceId: wsId,
              suspended: false,
              reason: '',
            },
            `suspend_${wsId}`
          );
        },
      });
    }
  };

  const handleDeleteWorkspace = (wsId: string, wsName: string) => {
    setModalConfig({
      mode: 'confirm',
      title: 'Supprimer définitivement l’espace',
      description: `SUPPRESSION DÉFINITIVE : effacer « ${wsName} » ainsi que toutes ses publications, abonnements, comptes sociaux et données associées ?`,
      confirmLabel: 'Supprimer définitivement',
      tone: 'danger',
      onConfirm: async () => {
        setBusyAction(`del_ws_${wsId}`);
        try {
          const res = await vaultFetch(
            `/api/sa-vault/overview?workspaceId=${encodeURIComponent(wsId)}`,
            { method: 'DELETE' }
          );
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            notify(`✓ ${data.message}`, 'success');
            await loadOverview();
          } else if (res.status === 428) {
            notify('Confirmation de sécurité annulée. Suppression non exécutée.', 'info');
          } else {
            notify(`Erreur : ${data?.error || 'Suppression refusée'}`, 'error');
          }
        } catch {
          notify('Erreur réseau lors de la suppression.', 'error');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const handleDeleteUser = (userId: string, name: string) => {
    setModalConfig({
      mode: 'confirm',
      title: 'Supprimer définitivement le compte',
      description: `SUPPRESSION DÉFINITIVE du compte utilisateur « ${name} » ? Cette action est irréversible.`,
      confirmLabel: 'Supprimer le compte',
      tone: 'danger',
      onConfirm: async () => {
        setBusyAction(`del_user_${userId}`);
        try {
          const res = await vaultFetch(
            `/api/sa-vault/overview?userId=${encodeURIComponent(userId)}&deleteAccount=1`,
            { method: 'DELETE' }
          );
          const data = await res.json().catch(() => ({}));
          if (res.ok && data.success) {
            notify(`✓ ${data.message}`, 'success');
            await loadOverview();
          } else if (res.status === 428) {
            notify('Confirmation de sécurité annulée. Suppression non exécutée.', 'info');
          } else {
            notify(`Erreur : ${data?.error || 'Suppression refusée'}`, 'error');
          }
        } catch {
          notify('Erreur réseau lors de la suppression du compte.', 'error');
        } finally {
          setBusyAction(null);
        }
      },
    });
  };

  const handleSyncExpirations = async () => {
    setSyncingExpirations(true);
    try {
      const res = await vaultFetch('/api/sa-vault/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_expirations' }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        notify(`✓ ${data.message}`, 'success');
        await Promise.all([loadOverview(), loadTelemetry()]);
      } else {
        notify(`Erreur : ${data?.error || 'Synchronisation impossible'}`, 'error');
      }
    } catch {
      notify('Erreur réseau lors de la synchronisation.', 'error');
    } finally {
      setSyncingExpirations(false);
    }
  };

  const handleResetTrial = (entry: {
    email_hash: string;
    device_fingerprint_hash?: string | null;
    first_workspace_id?: string | null;
    email_masked: string;
  }) => {
    setModalConfig({
      mode: 'confirm',
      title: 'Réinitialiser l’éligibilité d’essai',
      description: `Autoriser un nouvel essai de 7 jours pour ${entry.email_masked} ?`,
      confirmLabel: 'Réinitialiser l’essai',
      tone: 'warning',
      onConfirm: async () => {
        const res = await vaultFetch('/api/sa-vault/telemetry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: 'reset_trial_eligibility',
            emailHash: entry.email_hash,
            ...(entry.device_fingerprint_hash
              ? { deviceFingerprintHash: entry.device_fingerprint_hash }
              : {}),
            ...(entry.first_workspace_id ? { workspaceId: entry.first_workspace_id } : {}),
            grantFreshTrial: true,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data.success) {
          notify(`✓ ${data.message}`, 'success');
          await Promise.all([loadTelemetry(), loadOverview()]);
        } else {
          notify(`Erreur : ${data?.error || 'Réinitialisation refusée'}`, 'error');
        }
      },
    });
  };

  const handleSaveMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    setMaintenanceSaving(true);
    try {
      const res = await vaultFetch('/api/sa-vault/maintenance', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(maintenanceForm),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        notify(`✓ ${data.message}`);
        await loadOverview();
      } else {
        notify(`Erreur : ${data?.error || 'Mise à jour impossible'}`);
      }
    } finally {
      setMaintenanceSaving(false);
    }
  };

  const filteredWorkspaces = useMemo(
    () =>
      filterWorkspaces(overview?.workspaces || [], {
        search: wsSearch,
        stateFilter: wsFilter,
        planFilter: wsPlanFilter,
      }),
    [overview, wsSearch, wsFilter, wsPlanFilter]
  );

  const filteredUnassignedUsers = useMemo(() => {
    const list = overview?.unassignedUsers || [];
    if (!wsSearch.trim()) return list;
    return list.filter((u) => matchesSearchTokens([u.id, u.full_name, u.email, u.role], wsSearch));
  }, [overview, wsSearch]);

  const paymentProviders = useMemo(() => {
    const set = new Set<string>();
    for (const p of overview?.payments || []) {
      const val = String(p.provider || '').trim();
      if (val) set.add(val);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [overview]);

  const paymentPlans = useMemo(() => {
    const set = new Set<string>();
    for (const p of overview?.payments || []) {
      const val = String(p.plan || '').trim().toLowerCase();
      if (val) set.add(val);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [overview]);

  const filteredPayments = useMemo(
    () =>
      filterPayments(overview?.payments || [], {
        search: paySearch,
        statusFilter: payStatusFilter,
        providerFilter: payProviderFilter,
        planFilter: payPlanFilter,
        periodFilter: payPeriodFilter,
      }),
    [overview, paySearch, payStatusFilter, payProviderFilter, payPlanFilter, payPeriodFilter]
  );

  const socialPlatforms = useMemo(() => {
    const set = new Set<string>();
    for (const acc of overview?.socialAccounts || []) {
      const val = String(acc.platform || '').trim().toLowerCase();
      if (val) set.add(val);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [overview]);

  const filteredSocialAccounts = useMemo(
    () =>
      filterSocialAccounts(overview?.socialAccounts || [], {
        search: accSearch,
        platformFilter: accPlatformFilter,
        statusFilter: accStatusFilter,
      }),
    [overview, accSearch, accPlatformFilter, accStatusFilter]
  );

  const telemetryEventTypes = useMemo(() => {
    const set = new Set<string>();
    for (const ev of telemetry?.telemetryEvents || []) {
      const val = String(ev.event_type || '').trim();
      if (val) set.add(val);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'fr'));
  }, [telemetry]);

  const filteredTrialLedger = useMemo(
    () =>
      filterTrialLedger(telemetry?.trialLedger || [], {
        search: telSearch,
        statusFilter: telLedgerStatusFilter,
      }),
    [telemetry, telSearch, telLedgerStatusFilter]
  );

  const filteredTelemetryEvents = useMemo(
    () =>
      filterTelemetryEvents(telemetry?.telemetryEvents || [], {
        search: telSearch,
        minRisk: telRiskMin,
        eventTypeFilter: telEventTypeFilter,
      }),
    [telemetry, telSearch, telRiskMin, telEventTypeFilter]
  );

  const hasWsFilters = Boolean(wsSearch.trim() || wsFilter !== 'all' || wsPlanFilter !== 'all');
  const hasPayFilters = Boolean(
    paySearch.trim() ||
      payStatusFilter !== 'all' ||
      payProviderFilter !== 'all' ||
      payPlanFilter !== 'all' ||
      payPeriodFilter !== 'all'
  );
  const hasAccFilters = Boolean(
    accSearch.trim() || accPlatformFilter !== 'all' || accStatusFilter !== 'all'
  );
  const hasTelFilters = Boolean(
    telSearch.trim() ||
      telRiskMin > 0 ||
      telEventTypeFilter !== 'all' ||
      telLedgerStatusFilter !== 'all'
  );

  if (statusLoading || !vaultStatus) {
    return (
      <div className="min-h-screen bg-[#070B14] flex items-center justify-center">
        <div className="flex items-center gap-3 text-xs text-slate-400">
          <Loader2 className="w-5 h-5 animate-spin text-violet-400" />
          <span>Vérification du coffre haute sécurité...</span>
        </div>
      </div>
    );
  }

  if (!vaultStatus.initialized || !vaultStatus.authenticated) {
    return (
      <VaultAuthGate
        vaultSlug={vaultSlug}
        status={vaultStatus}
        onAuthenticated={loadStatus}
      />
    );
  }

  const navItems: Array<{ id: VaultTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'command', label: 'Indicateurs & Commandement', icon: LayoutDashboard },
    { id: 'workspaces', label: `Espaces de travail (${overview?.workspaces.length ?? 0})`, icon: Building2 },
    { id: 'payments', label: `Paiements SasPay (${overview?.payments.length ?? 0})`, icon: CreditCard },
    { id: 'accounts', label: `Réseaux sociaux (${overview?.socialAccounts.length ?? 0})`, icon: Share2 },
    { id: 'telemetry', label: 'Télémétrie & Anti-abus', icon: Laptop },
    { id: 'maintenance_infra', label: 'Maintenance & Infrastructure', icon: Wrench },
    { id: 'security', label: 'Sécurité du Coffre', icon: Shield },
  ];

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex w-68 shrink-0 flex-col bg-[#0B1120] border-r border-slate-800/80 p-4 justify-between">
        <div className="space-y-6">
          <div className="px-2 py-2 flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-violet-600 to-indigo-600 flex items-center justify-center shadow-lg shadow-violet-600/30">
              <Lock className="w-4 h-4 text-white" />
            </div>
            <div>
              <p className="text-sm font-bold font-fredoka text-white">PulseSocial COFFRE</p>
              <p className="text-[10px] text-emerald-400 font-semibold">Super-Administrateur Isolé</p>
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectTab(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                    active
                      ? 'bg-violet-600/20 text-violet-300 border border-violet-500/40'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/60 border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="space-y-3 pt-4 border-t border-slate-800">
          <div className="px-2 text-[11px] text-slate-400 space-y-1">
            <p className="truncate text-slate-200 font-semibold">{vaultStatus.ownerEmailMasked}</p>
            <p className="text-[10px]">
              Expire à{' '}
              {vaultStatus.sessionExpiresAt
                ? new Date(vaultStatus.sessionExpiresAt).toLocaleTimeString('fr-FR')
                : '—'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-bold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Verrouiller le Coffre</span>
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden bg-slate-950/80 backdrop-blur-xs flex">
          <div className="w-72 bg-[#0B1120] border-r border-slate-800 p-4 flex flex-col justify-between">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold font-fredoka text-white">PulseSocial COFFRE</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-2 rounded-lg text-slate-400 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <nav className="space-y-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        handleSelectTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-xl text-xs font-semibold ${
                        activeTab === item.id
                          ? 'bg-violet-600/20 text-violet-300 border border-violet-500/40'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Verrouiller</span>
            </button>
          </div>
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="h-14 px-4 sm:px-6 border-b border-slate-800/80 bg-[#0B1120]/80 backdrop-blur-md flex items-center justify-between sticky top-0 z-30">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl text-slate-300 hover:bg-slate-800"
              aria-label="Menu Coffre"
            >
              <Menu className="w-5 h-5" />
            </button>
            <h2 className="text-sm font-bold text-white truncate">
              {navItems.find((n) => n.id === activeTab)?.label}
            </h2>
            {overview?.maintenance.enabled && (
              <span className="px-2.5 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-300 text-[10px] font-bold">
                MAINTENANCE ACTIVE
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => requestStepUpInteractive()}
              className={`hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer ${
                vaultStatus.stepUpValid
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
              }`}
              title="Re-valider la double vérification (5 min)"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{vaultStatus.stepUpValid ? 'Double vérif. active' : 'Confirmer mon identité'}</span>
            </button>
            <button
              type="button"
              onClick={() => loadOverview()}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
              title="Actualiser les données"
            >
              <RefreshCw className={`w-4 h-4 ${overviewLoading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="lg:hidden p-2 rounded-xl bg-rose-500/15 text-rose-300"
              title="Verrouiller"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto space-y-6">
          {/* TAB 1: COMMAND CENTER & KPIs */}
          {activeTab === 'command' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-400">Revenus SasPay Validés</p>
                  <p className="text-2xl font-black text-emerald-400 font-fredoka">
                    {(overview?.summary.totalRevenueXof || 0).toLocaleString('fr-FR')} FCFA
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {overview?.summary.successfulPaymentsCount || 0} validés •{' '}
                    {overview?.summary.pendingPaymentsCount || 0} en attente
                  </p>
                </div>

                <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-400">Espaces de travail</p>
                  <p className="text-2xl font-black text-white font-fredoka">
                    {overview?.summary.totalWorkspaces || 0}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {overview?.summary.activePaidWorkspaces || 0} payants •{' '}
                    {overview?.summary.activeTrialWorkspaces || 0} essais •{' '}
                    <span className="text-rose-400">{overview?.summary.suspendedWorkspaces || 0} suspendus</span>
                  </p>
                </div>

                <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-400">Utilisateurs &amp; Publications</p>
                  <p className="text-2xl font-black text-violet-300 font-fredoka">
                    {overview?.summary.totalUsers || 0}
                  </p>
                  <p className="text-[11px] text-slate-400">
                    {overview?.summary.totalPosts || 0} publications •{' '}
                    {overview?.summary.totalSocialAccounts || 0} réseaux connectés
                  </p>
                </div>

                <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-1">
                  <p className="text-[11px] font-semibold text-slate-400">Niveau de sécurité du Coffre</p>
                  <p className="text-2xl font-black text-amber-300 font-fredoka">
                    {infra?.vaultPosture.score ?? '—'}%
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Supabase {infra?.services.supabase.latencyMs ?? '—'} ms • SasPay{' '}
                    {infra?.services.saspay.mode === 'live'
                      ? 'PRODUCTION'
                      : infra?.services.saspay.mode === 'sandbox'
                        ? 'MODE TEST'
                        : '—'}
                  </p>
                </div>
              </div>

              {/* Quick Actions */}
              <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <h3 className="text-sm font-bold text-white">Actions Rapides d’Administration</h3>
                  <p className="text-xs text-slate-400">
                    Synchronisez les essais/abonnements expirés ou exportez les registres en CSV sécurisé.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={syncingExpirations}
                    onClick={handleSyncExpirations}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    <CalendarClock className="w-3.5 h-3.5" />
                    <span>{syncingExpirations ? 'Synchronisation...' : 'Synchroniser les expirations'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadCsv('workspaces')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Exporter les espaces</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadCsv('payments')}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Exporter les paiements</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: WORKSPACES & SUSPENSION */}
          {activeTab === 'workspaces' && (
            <div className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <div className="relative flex-1 min-w-[220px]">
                    <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={wsSearch}
                      onChange={(e) => setWsSearch(e.target.value)}
                      placeholder="Rechercher espace, identifiant, courriel, membre..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
                    />
                  </div>
                  <select
                    value={wsFilter}
                    onChange={(e) => setWsFilter(e.target.value as WorkspaceStateFilter)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="all">Tous les états</option>
                    <option value="paid">Payants / Actifs</option>
                    <option value="free">Forfait Gratuit</option>
                    <option value="trial">Essai 7j actif</option>
                    <option value="expired">Expirés</option>
                    <option value="suspended">Suspendus / Gelés</option>
                    <option value="owner">Propriétaire / À vie</option>
                  </select>
                  <select
                    value={wsPlanFilter}
                    onChange={(e) => setWsPlanFilter(e.target.value as WorkspacePlanFilter)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="all">Tous forfaits</option>
                    <option value="free">Gratuit</option>
                    <option value="starter">Démarrage</option>
                    <option value="pro">Pro</option>
                    <option value="agency">Agence</option>
                    <option value="enterprise">Entreprise</option>
                  </select>
                  {hasWsFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setWsSearch('');
                        setWsFilter('all');
                        setWsPlanFilter('all');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                    >
                      <X className="w-3 h-3" /> Réinitialiser
                    </button>
                  )}
                  <span className="text-[11px] font-semibold text-slate-400 px-1">
                    {filteredWorkspaces.length} / {overview?.workspaces.length ?? 0} espace(s)
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCreateWsOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-bold text-white cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Nouvel espace
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadCsv('workspaces')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> CSV Espaces
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadCsv('users')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> CSV Utilisateurs
                  </button>
                </div>
              </div>

              {createWsOpen && (
                <form
                  onSubmit={handleCreateWorkspace}
                  className="p-4 rounded-2xl bg-slate-900 border border-violet-500/40 flex flex-col sm:flex-row sm:items-end gap-3"
                >
                  <div className="flex-1 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Nom du nouvel espace
                    </label>
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={100}
                      value={newWsName}
                      onChange={(e) => setNewWsName(e.target.value)}
                      placeholder="Ex. : Studio Émeraude"
                      className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-violet-500"
                    />
                  </div>
                  <div className="sm:w-44 space-y-1">
                    <label className="block text-[11px] font-semibold text-slate-300">
                      Forfait initial
                    </label>
                    <select
                      value={newWsPlan}
                      onChange={(e) =>
                        setNewWsPlan(
                          e.target.value as 'free' | 'starter' | 'pro' | 'agency' | 'enterprise'
                        )
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                    >
                      <option value="free">Forfait Gratuit</option>
                      <option value="starter">Démarrage</option>
                      <option value="pro">Pro</option>
                      <option value="agency">Agence</option>
                      <option value="enterprise">Entreprise</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCreateWsOpen(false)}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200 cursor-pointer"
                    >
                      Annuler
                    </button>
                    <button
                      type="submit"
                      disabled={busyAction === 'create_ws'}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-bold text-white cursor-pointer disabled:opacity-50"
                    >
                      {busyAction === 'create_ws' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      <span>Créer</span>
                    </button>
                  </div>
                </form>
              )}

              <div className="space-y-4">
                {filteredWorkspaces.map((ws) => (
                  <div
                    key={ws.id}
                    className={`p-5 rounded-2xl border space-y-4 ${
                      ws.is_suspended
                        ? 'bg-rose-950/20 border-rose-500/40'
                        : 'bg-slate-900 border-slate-800'
                    }`}
                  >
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h4 className="text-sm font-bold text-white">{ws.name}</h4>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300 border border-violet-500/30 font-bold">
                            Forfait : {PLAN_BADGE_LABELS_FR[ws.plan] || ws.plan.toUpperCase()}
                          </span>
                          {ws.trial_status === 'active' && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-bold">
                              Essai 7j actif{ws.trialDaysRemaining ? ` · ${ws.trialDaysRemaining} j` : ''}
                            </span>
                          )}
                          {ws.isExpired && ws.trial_status !== 'active' && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold">
                              Expiré
                            </span>
                          )}
                          {ws.accessTier === 'super_admin' && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-sky-500/15 text-sky-300 border border-sky-500/30 font-bold">
                              Accès Propriétaire
                            </span>
                          )}
                          {ws.is_suspended && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold">
                              SUSPENDU {ws.suspended_reason ? `(${ws.suspended_reason})` : ''}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 font-mono">
                          Identifiant : {ws.id} • {ws.membersCount} membre(s) • {ws.socialAccountsCount} réseau(x) •{' '}
                          {ws.postsCount} publication(s)
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={ws.plan}
                          disabled={busyAction === `plan_${ws.id}`}
                          onChange={(e) =>
                            void handleOverviewPatch(
                              {
                                action: 'update_workspace_plan',
                                workspaceId: ws.id,
                                plan: e.target.value,
                              },
                              `plan_${ws.id}`
                            )
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white cursor-pointer disabled:opacity-50"
                        >
                          <option value="free">Forfait Gratuit</option>
                          <option value="starter">Démarrage</option>
                          <option value="pro">Pro</option>
                          <option value="agency">Agence</option>
                          <option value="enterprise">Entreprise</option>
                        </select>

                        <button
                          type="button"
                          disabled={busyAction === `rename_${ws.id}`}
                          onClick={() => handleRenameWorkspace(ws.id, ws.name)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                          title="Renommer cet espace de travail"
                        >
                          {busyAction === `rename_${ws.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Pencil className="w-3 h-3" />
                          )}
                          <span>Renommer</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyAction === `trial_${ws.id}`}
                          onClick={() =>
                            void handleOverviewPatch(
                              {
                                action: 'grant_trial',
                                workspaceId: ws.id,
                                days: 7,
                              },
                              `trial_${ws.id}`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {busyAction === `trial_${ws.id}` && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          <span>Essai 7j</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyAction === `expire_${ws.id}`}
                          onClick={() =>
                            void handleOverviewPatch(
                              {
                                action: 'expire_workspace',
                                workspaceId: ws.id,
                              },
                              `expire_${ws.id}`
                            )
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                        >
                          {busyAction === `expire_${ws.id}` && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          <span>Passer en Gratuit</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyAction === `suspend_${ws.id}`}
                          onClick={() => handleSuspendToggle(ws.id, ws.name, Boolean(ws.is_suspended))}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer disabled:opacity-50 ${
                            ws.is_suspended
                              ? 'bg-emerald-600 text-white border-emerald-500'
                              : 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border-rose-500/30'
                          }`}
                        >
                          {busyAction === `suspend_${ws.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : ws.is_suspended ? (
                            <PlayCircle className="w-3.5 h-3.5" />
                          ) : (
                            <PauseCircle className="w-3.5 h-3.5" />
                          )}
                          <span>{ws.is_suspended ? 'Réactiver' : 'Suspendre'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyAction === `del_ws_${ws.id}`}
                          onClick={() => handleDeleteWorkspace(ws.id, ws.name)}
                          className="p-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 cursor-pointer disabled:opacity-50"
                          title="Supprimer cet espace de travail"
                        >
                          {busyAction === `del_ws_${ws.id}` ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>

                    {/* Workspace Members */}
                    {ws.members.length > 0 && (
                      <div className="pt-3 border-t border-slate-800/80 grid grid-cols-1 md:grid-cols-2 gap-2">
                        {ws.members.map((m) => (
                          <div
                            key={m.id}
                            className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <p className="font-bold text-slate-200 truncate">
                                {m.full_name}{' '}
                                <span className="text-[10px] font-normal text-slate-400">
                                  ({formatRoleFr(m.role)})
                                </span>
                              </p>
                              <p className="text-[10px] text-slate-400 truncate">{m.email}</p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
                              {m.role !== 'super_admin' && (
                                <select
                                  value={
                                    ['admin', 'manager', 'editor', 'client'].includes(
                                      m.role.toLowerCase()
                                    )
                                      ? m.role.toLowerCase()
                                      : 'editor'
                                  }
                                  disabled={busyAction === `role_${m.id}`}
                                  onChange={(e) =>
                                    void handleOverviewPatch(
                                      {
                                        action: 'update_member_role',
                                        workspaceId: ws.id,
                                        userId: m.id,
                                        role: e.target.value,
                                      },
                                      `role_${m.id}`
                                    )
                                  }
                                  className="px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[10px] text-slate-200 cursor-pointer disabled:opacity-50"
                                  title="Modifier le rôle"
                                >
                                  <option value="admin">Administrateur</option>
                                  <option value="manager">Gestionnaire</option>
                                  <option value="editor">Éditeur</option>
                                  <option value="client">Client</option>
                                </select>
                              )}
                              <button
                                type="button"
                                disabled={busyAction === `lifetime_${m.id}`}
                                onClick={() =>
                                  void handleOverviewPatch(
                                    {
                                      action: 'toggle_lifetime_free',
                                      userId: m.id,
                                      isLifetimeFree: !m.is_lifetime_free,
                                    },
                                    `lifetime_${m.id}`
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer disabled:opacity-50 ${
                                  m.is_lifetime_free
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                    : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                                }`}
                              >
                                {busyAction === `lifetime_${m.id}` ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Crown className="w-3 h-3" />
                                )}
                                <span>{m.is_lifetime_free ? 'Gratuit à vie' : 'Offrir à vie'}</span>
                              </button>
                              {m.role !== 'super_admin' && (
                                <button
                                  type="button"
                                  disabled={busyAction === `del_user_${m.id}`}
                                  onClick={() => handleDeleteUser(m.id, m.full_name)}
                                  className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer disabled:opacity-50"
                                  title="Supprimer compte"
                                >
                                  {busyAction === `del_user_${m.id}` ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Trash2 className="w-3 h-3" />
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
                {filteredWorkspaces.length === 0 && (
                  <div className="p-8 rounded-2xl bg-slate-900/60 border border-slate-800 text-center space-y-2">
                    <p className="text-xs font-semibold text-slate-300">
                      Aucun espace de travail ne correspond aux filtres sélectionnés.
                    </p>
                    {hasWsFilters && (
                      <button
                        type="button"
                        onClick={() => {
                          setWsSearch('');
                          setWsFilter('all');
                          setWsPlanFilter('all');
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600/20 hover:bg-violet-600/30 text-violet-300 border border-violet-500/40 text-xs font-bold cursor-pointer"
                      >
                        <RotateCcw className="w-3 h-3" /> Réinitialiser les filtres
                      </button>
                    )}
                  </div>
                )}
              </div>

              {(overview?.unassignedUsers || []).length > 0 && (
                <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
                  <h4 className="text-sm font-bold text-white">
                    Utilisateurs sans espace ({filteredUnassignedUsers.length} / {overview?.unassignedUsers.length})
                  </h4>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {filteredUnassignedUsers.map((u) => (
                      <div
                        key={u.id}
                        className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-slate-200 truncate">
                            {u.full_name}{' '}
                            <span className="text-[10px] font-normal text-slate-400">
                              ({formatRoleFr(u.role)})
                            </span>
                          </p>
                          <p className="text-[10px] text-slate-400 truncate">{u.email}</p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={busyAction === `lifetime_${u.id}`}
                            onClick={() =>
                              void handleOverviewPatch(
                                {
                                  action: 'toggle_lifetime_free',
                                  userId: u.id,
                                  isLifetimeFree: !u.is_lifetime_free,
                                },
                                `lifetime_${u.id}`
                              )
                            }
                            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer disabled:opacity-50 ${
                              u.is_lifetime_free
                                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                            }`}
                          >
                            {busyAction === `lifetime_${u.id}` ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Crown className="w-3 h-3" />
                            )}
                            <span>{u.is_lifetime_free ? 'Gratuit à vie' : 'Offrir à vie'}</span>
                          </button>
                          {u.role !== 'super_admin' && (
                            <button
                              type="button"
                              disabled={busyAction === `del_user_${u.id}`}
                              onClick={() => handleDeleteUser(u.id, u.full_name)}
                              className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer disabled:opacity-50"
                              title="Supprimer compte"
                            >
                              {busyAction === `del_user_${u.id}` ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Trash2 className="w-3 h-3" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* TAB 3: PAYMENTS SASPAY */}
          {activeTab === 'payments' && (
            <div className="space-y-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <input
                    type="text"
                    value={paySearch}
                    onChange={(e) => setPaySearch(e.target.value)}
                    placeholder="Rechercher payeur, téléphone, référence, montant, espace..."
                    className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
                  />
                  <select
                    value={payStatusFilter}
                    onChange={(e) => setPayStatusFilter(e.target.value as PaymentStatusFilter)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="all">Tous statuts</option>
                    <option value="SUCCESS">Validé</option>
                    <option value="PENDING">En attente</option>
                    <option value="FAILED">Échoué</option>
                  </select>
                  <select
                    value={payProviderFilter}
                    onChange={(e) => setPayProviderFilter(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="all">Tous opérateurs</option>
                    {paymentProviders.map((prov) => (
                      <option key={prov} value={prov}>
                        {prov}
                      </option>
                    ))}
                  </select>
                  <select
                    value={payPlanFilter}
                    onChange={(e) => setPayPlanFilter(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="all">Tous forfaits</option>
                    {paymentPlans.map((pl) => (
                      <option key={pl} value={pl}>
                        {PLAN_BADGE_LABELS_FR[pl] || pl.toUpperCase()}
                      </option>
                    ))}
                  </select>
                  <select
                    value={payPeriodFilter}
                    onChange={(e) => setPayPeriodFilter(e.target.value as PeriodFilter)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="all">Toutes périodes</option>
                    <option value="today">Aujourd’hui</option>
                    <option value="7d">7 derniers jours</option>
                    <option value="30d">30 derniers jours</option>
                  </select>
                  {hasPayFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaySearch('');
                        setPayStatusFilter('all');
                        setPayProviderFilter('all');
                        setPayPlanFilter('all');
                        setPayPeriodFilter('all');
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                    >
                      <X className="w-3 h-3" /> Réinitialiser
                    </button>
                  )}
                  <span className="text-[11px] font-semibold text-slate-400 px-1">
                    {filteredPayments.length} / {overview?.payments.length ?? 0}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleDownloadCsv('payments')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Exporter (CSV)
                </button>
              </div>

              <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800 bg-slate-950/60">
                    <tr>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Espace / Payeur</th>
                      <th className="px-4 py-3">Opérateur</th>
                      <th className="px-4 py-3">Forfait</th>
                      <th className="px-4 py-3">Montant</th>
                      <th className="px-4 py-3">Statut</th>
                      <th className="px-4 py-3">Référence</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-950/50">
                        <td className="px-4 py-3 text-[11px] text-slate-400 whitespace-nowrap">
                          {new Date(p.created_at).toLocaleString('fr-FR')}
                        </td>
                        <td className="px-4 py-3">
                          <p className="font-bold text-white">{p.workspace_name}</p>
                          <p className="text-[10px] text-slate-400">
                            {p.payer_name} • {p.payer_email || p.payer_phone || '—'}
                          </p>
                        </td>
                        <td className="px-4 py-3 font-semibold text-slate-300">{p.provider}</td>
                        <td className="px-4 py-3 uppercase font-bold text-violet-300">{p.plan}</td>
                        <td className="px-4 py-3 font-mono font-bold text-white">
                          {p.amount.toLocaleString('fr-FR')} {p.currency}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              normalizePaymentStatusGroup(p.status) === 'SUCCESS'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : normalizePaymentStatusGroup(p.status) === 'PENDING'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            {formatPaymentStatusFr(p.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-mono text-[10px] text-slate-400">
                          {p.transaction_ref}
                        </td>
                      </tr>
                    ))}
                    {filteredPayments.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-4 py-8 text-center text-xs text-slate-400">
                          Aucun paiement ne correspond aux filtres sélectionnés.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: SOCIAL ACCOUNTS */}
          {activeTab === 'accounts' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={accSearch}
                    onChange={(e) => setAccSearch(e.target.value)}
                    placeholder="Rechercher compte, @pseudo, espace, plateforme..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
                  />
                </div>
                <select
                  value={accPlatformFilter}
                  onChange={(e) => setAccPlatformFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                >
                  <option value="all">Toutes plateformes</option>
                  {socialPlatforms.map((plat) => (
                    <option key={plat} value={plat}>
                      {plat.toUpperCase()}
                    </option>
                  ))}
                </select>
                <select
                  value={accStatusFilter}
                  onChange={(e) => setAccStatusFilter(e.target.value as SocialStatusFilter)}
                  className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                >
                  <option value="all">Tous statuts</option>
                  <option value="connected">Connectés</option>
                  <option value="disconnected">Déconnectés</option>
                </select>
                {hasAccFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccSearch('');
                      setAccPlatformFilter('all');
                      setAccStatusFilter('all');
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" /> Réinitialiser
                  </button>
                )}
                <span className="text-[11px] font-semibold text-slate-400 px-1">
                  {filteredSocialAccounts.length} / {overview?.socialAccounts.length ?? 0} réseau(x)
                </span>
              </div>

              <div className="rounded-2xl bg-slate-900 border border-slate-800 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800 bg-slate-950/60">
                    <tr>
                      <th className="px-4 py-3">Plateforme</th>
                      <th className="px-4 py-3">Compte</th>
                      <th className="px-4 py-3">Espace</th>
                      <th className="px-4 py-3">Abonnés</th>
                      <th className="px-4 py-3">Statut</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredSocialAccounts.map((acc) => (
                      <tr key={acc.id} className="hover:bg-slate-950/50">
                        <td className="px-4 py-3 font-bold uppercase text-violet-300">{acc.platform}</td>
                        <td className="px-4 py-3">
                          <p className="font-bold text-white">{acc.account_name}</p>
                          <p className="text-[10px] text-slate-400">{acc.username}</p>
                        </td>
                        <td className="px-4 py-3 text-slate-300">{acc.workspace_name}</td>
                        <td className="px-4 py-3 font-mono text-slate-200">
                          {acc.followers_count.toLocaleString('fr-FR')}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                              acc.is_connected
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {acc.is_connected ? 'Connecté' : acc.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                    {filteredSocialAccounts.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-8 text-center text-xs text-slate-400">
                          Aucun réseau social ne correspond aux filtres sélectionnés.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 5: TELEMETRY & ANTI-ABUSE */}
          {activeTab === 'telemetry' && (
            <div className="space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadTelemetry(telSearch, telRiskMin >= 25);
                  }}
                  className="flex flex-wrap items-center gap-2 flex-1"
                >
                  <input
                    type="text"
                    value={telSearch}
                    onChange={(e) => setTelSearch(e.target.value)}
                    placeholder="Filtrer courriel, IP, empreinte, ville, OS..."
                    className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
                  />
                  <select
                    value={String(telRiskMin)}
                    onChange={(e) => {
                      const nextRisk = Number(e.target.value) as 0 | 25 | 50;
                      setTelRiskMin(nextRisk);
                      void loadTelemetry(telSearch, nextRisk >= 25);
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="0">Tous niveaux de risque</option>
                    <option value="25">Risque ≥ 25</option>
                    <option value="50">Risque critique ≥ 50</option>
                  </select>
                  <select
                    value={telEventTypeFilter}
                    onChange={(e) => setTelEventTypeFilter(e.target.value)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="all">Tous événements</option>
                    {telemetryEventTypes.map((evType) => (
                      <option key={evType} value={evType}>
                        {formatTelemetryEventFr(evType)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Actualiser
                  </button>
                  {hasTelFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setTelSearch('');
                        setTelRiskMin(0);
                        setTelEventTypeFilter('all');
                        setTelLedgerStatusFilter('all');
                        void loadTelemetry('', false);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-[11px] font-bold text-slate-200 cursor-pointer"
                    >
                      <X className="w-3 h-3" /> Réinitialiser
                    </button>
                  )}
                </form>
                <button
                  type="button"
                  disabled={syncingExpirations}
                  onClick={handleSyncExpirations}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold cursor-pointer"
                >
                  <CalendarClock className="w-3.5 h-3.5" />
                  <span>Synchroniser les expirations</span>
                </button>
              </div>

              {telemetryLoading && !telemetry ? (
                <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-400">
                  <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
                  <span>Chargement de la télémétrie...</span>
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
                      <p className="text-[11px] text-slate-400">Machines uniques</p>
                      <p className="text-xl font-black text-white">{telemetry?.stats.uniqueDevices ?? 0}</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
                      <p className="text-[11px] text-slate-400">Événements à risque</p>
                      <p className="text-xl font-black text-amber-400">{telemetry?.stats.flaggedEvents ?? 0}</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
                      <p className="text-[11px] text-slate-400">Abus essais bloqués</p>
                      <p className="text-xl font-black text-rose-400">{telemetry?.stats.blockedTrialAbuses ?? 0}</p>
                    </div>
                    <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800">
                      <p className="text-[11px] text-slate-400">Essais actifs</p>
                      <p className="text-xl font-black text-emerald-400">{telemetry?.stats.activeTrials ?? 0}</p>
                    </div>
                  </div>

                  {/* Trial Consumption Ledger */}
                  <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <h4 className="text-sm font-bold text-white">
                        Registre Anti-Abus Essais 7 Jours ({filteredTrialLedger.length} / {telemetry?.trialLedger.length ?? 0})
                      </h4>
                      <select
                        value={telLedgerStatusFilter}
                        onChange={(e) => setTelLedgerStatusFilter(e.target.value as TrialLedgerStatusFilter)}
                        className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-slate-200"
                      >
                        <option value="all">Tous statuts</option>
                        <option value="consumed">Consommés</option>
                        <option value="revoked">Réinitialisés</option>
                      </select>
                    </div>
                    <div className="overflow-x-auto max-h-72">
                      <table className="w-full text-left text-xs">
                        <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800">
                          <tr>
                            <th className="py-2 pr-3">E-mail masqué</th>
                            <th className="py-2 pr-3">Empreinte machine</th>
                            <th className="py-2 pr-3">Période</th>
                            <th className="py-2 pr-3">Statut</th>
                            <th className="py-2">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {filteredTrialLedger.map((entry) => (
                            <tr key={entry.id}>
                              <td className="py-2 pr-3 font-semibold text-white">{entry.email_masked}</td>
                              <td className="py-2 pr-3 font-mono text-[10px] text-slate-400">
                                {entry.device_fingerprint_hash
                                  ? `${entry.device_fingerprint_hash.slice(0, 14)}…`
                                  : '—'}
                              </td>
                              <td className="py-2 pr-3 text-[11px] text-slate-400">
                                {new Date(entry.trial_started_at).toLocaleDateString('fr-FR')} →{' '}
                                {new Date(entry.trial_ends_at).toLocaleDateString('fr-FR')}
                              </td>
                              <td className="py-2 pr-3">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    entry.revoked_by_super_admin
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-slate-800 text-slate-300'
                                  }`}
                                >
                                  {entry.revoked_by_super_admin ? 'Réinitialisé' : 'Consommé'}
                                </span>
                              </td>
                              <td className="py-2">
                                {!entry.revoked_by_super_admin && (
                                  <button
                                    type="button"
                                    onClick={() => handleResetTrial(entry)}
                                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 text-violet-300 text-[10px] font-bold cursor-pointer"
                                  >
                                    <RotateCcw className="w-3 h-3" /> Réinitialiser essai
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                          {filteredTrialLedger.length === 0 && (
                            <tr>
                              <td colSpan={5} className="py-6 text-center text-xs text-slate-400">
                                Aucune entrée de registre ne correspond aux filtres.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Forensic Events */}
                  <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
                    <h4 className="text-sm font-bold text-white">
                      Événements Forensiques Machines ({filteredTelemetryEvents.length} / {telemetry?.telemetryEvents.length ?? 0})
                    </h4>
                    <div className="overflow-x-auto max-h-80">
                      <table className="w-full text-left text-xs">
                        <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800">
                          <tr>
                            <th className="py-2 pr-3">Date</th>
                            <th className="py-2 pr-3">Utilisateur</th>
                            <th className="py-2 pr-3">Événement</th>
                            <th className="py-2 pr-3">IP / Géo</th>
                            <th className="py-2 pr-3">Appareil</th>
                            <th className="py-2">Risque</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/70">
                          {filteredTelemetryEvents.map((ev) => (
                            <tr key={ev.id}>
                              <td className="py-2 pr-3 text-[10px] text-slate-400 whitespace-nowrap">
                                {new Date(ev.created_at).toLocaleString('fr-FR')}
                              </td>
                              <td className="py-2 pr-3 font-semibold text-white">{ev.user_email}</td>
                              <td className="py-2 pr-3 font-mono text-[10px] text-violet-300">{formatTelemetryEventFr(ev.event_type)}</td>
                              <td className="py-2 pr-3 text-[10px] text-slate-300">
                                {ev.ip_address} {ev.geo_city ? `(${ev.geo_city}, ${ev.geo_country})` : ''}
                              </td>
                              <td className="py-2 pr-3 text-[10px] text-slate-400">
                                {ev.os_name} • {ev.browser_name}
                              </td>
                              <td className="py-2">
                                <span
                                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                    ev.risk_score >= 50
                                      ? 'bg-rose-500/20 text-rose-300'
                                      : ev.risk_score >= 25
                                      ? 'bg-amber-500/20 text-amber-300'
                                      : 'bg-emerald-500/15 text-emerald-300'
                                  }`}
                                >
                                  {ev.risk_score}
                                </span>
                              </td>
                            </tr>
                          ))}
                          {filteredTelemetryEvents.length === 0 && (
                            <tr>
                              <td colSpan={6} className="py-6 text-center text-xs text-slate-400">
                                Aucun événement forensique ne correspond aux filtres.
                              </td>
                            </tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          {/* TAB 6: MAINTENANCE & INFRA */}
          {activeTab === 'maintenance_infra' && (
            <div className="space-y-6">
              <form
                onSubmit={handleSaveMaintenance}
                className={`p-5 rounded-2xl border space-y-4 ${
                  maintenanceForm.enabled
                    ? 'bg-amber-950/25 border-amber-500/40'
                    : 'bg-slate-900 border-slate-800'
                }`}
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`p-2.5 rounded-xl ${
                        maintenanceForm.enabled ? 'bg-amber-500 text-slate-950' : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      <Wrench className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">Mode Maintenance Global Plateforme</h3>
                      <p className="text-[11px] text-slate-400">
                        Redirige tous les utilisateurs SaaS vers /maintenance tout en conservant l’accès complet au Coffre.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setMaintenanceForm((prev) => ({ ...prev, enabled: !prev.enabled }))
                    }
                    className={`px-4 py-2 rounded-xl text-xs font-extrabold cursor-pointer ${
                      maintenanceForm.enabled
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    }`}
                  >
                    {maintenanceForm.enabled ? 'MAINTENANCE ACTIVÉE' : 'SITE EN LIGNE'}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="md:col-span-2">
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Message affiché aux utilisateurs :
                    </label>
                    <input
                      type="text"
                      required
                      value={maintenanceForm.message}
                      onChange={(e) =>
                        setMaintenanceForm({ ...maintenanceForm, message: e.target.value })
                      }
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-slate-300 mb-1">
                      Retour estimé (optionnel) :
                    </label>
                    <input
                      type="text"
                      value={maintenanceForm.estimatedReturn}
                      onChange={(e) =>
                        setMaintenanceForm({ ...maintenanceForm, estimatedReturn: e.target.value })
                      }
                      placeholder="Ex: 15h30 GMT"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {overview?.maintenance &&
                    (Boolean(overview.maintenance.enabled) !== maintenanceForm.enabled ||
                      (overview.maintenance.message || '') !== maintenanceForm.message ||
                      (overview.maintenance.estimatedReturn || '') !== maintenanceForm.estimatedReturn) && (
                      <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-300 text-[11px] font-bold">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        Modifications non enregistrées
                      </span>
                    )}
                  <button
                    type="submit"
                    disabled={maintenanceSaving}
                    className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {maintenanceSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                    <span>Enregistrer la configuration maintenance</span>
                  </button>
                </div>
              </form>

              <VaultInfraPanel infra={infra} loading={infraLoading} onRefresh={loadInfra} />
            </div>
          )}

          {/* TAB 7: VAULT SECURITY CENTER */}
          {activeTab === 'security' && (
            <VaultSecurityPanel
              vaultSlug={vaultSlug}
              snapshot={securitySnap}
              loading={securityLoading}
              onRefresh={loadSecurity}
              vaultFetch={vaultFetch}
              onNotify={notify}
              onLoggedOut={handleLogout}
              onDownloadCsv={handleDownloadCsv}
            />
          )}
        </main>
      </div>

      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-md px-4 py-3 rounded-2xl border shadow-2xl text-xs font-semibold flex items-center gap-3 backdrop-blur-md ${
            toast.kind === 'error'
              ? 'bg-rose-950/95 border-rose-500/50 text-rose-100'
              : toast.kind === 'success'
                ? 'bg-emerald-950/95 border-emerald-500/50 text-emerald-100'
                : 'bg-slate-900/95 border-violet-500/50 text-violet-100'
          }`}
        >
          {toast.kind === 'error' ? (
            <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          ) : (
            <CheckCircle2
              className={`w-4 h-4 shrink-0 ${
                toast.kind === 'success' ? 'text-emerald-400' : 'text-violet-400'
              }`}
            />
          )}
          <span className="leading-snug">{toast.text}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Fermer la notification"
            className="text-slate-300 hover:text-white shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <VaultActionModal
        config={modalConfig}
        onClose={() => setModalConfig(null)}
      />

      <StepUpModal
        open={stepUpOpen}
        vaultSlug={vaultSlug}
        onClose={() => {
          setStepUpOpen(false);
          stepUpResolverRef.current?.(false);
          stepUpResolverRef.current = null;
        }}
        onVerified={(verifiedAt) => {
          const ts = verifiedAt || new Date().toISOString();
          setStepUpOpen(false);
          setVaultStatus((prev) =>
            prev ? { ...prev, stepUpValid: true, lastStepUpAt: ts } : prev
          );
          if (stepUpResolverRef.current) {
            stepUpResolverRef.current(true);
            stepUpResolverRef.current = null;
          } else {
            notify('✓ Double vérification confirmée pour 5 minutes.', 'success');
          }
        }}
      />
    </div>
  );
}
