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
  PlayCircle,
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
  switch (status.toUpperCase()) {
    case 'SUCCESS':
      return 'Validé';
    case 'PENDING':
      return 'En attente';
    case 'FAILED':
      return 'Échoué';
    default:
      return status;
  }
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
    (VaultStatusInfo & { ownerEmailMasked?: string; sessionExpiresAt?: string | null; stepUpValid?: boolean }) | null
  >(null);

  const [activeTab, setActiveTab] = useState<VaultTab>('command');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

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
  const [wsFilter, setWsFilter] = useState<'all' | 'paid' | 'trial' | 'expired' | 'suspended'>('all');
  const [paySearch, setPaySearch] = useState('');
  const [payStatusFilter, setPayStatusFilter] = useState<'all' | 'SUCCESS' | 'PENDING' | 'FAILED'>('all');
  const [telSearch, setTelSearch] = useState('');
  const [telRiskOnly, setTelRiskOnly] = useState(false);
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

  const notify = useCallback((msg: string) => {
    setBannerMsg(msg);
    setTimeout(() => {
      setBannerMsg((prev) => (prev === msg ? null : prev));
    }, 6000);
  }, []);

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
        // Session expired or revoked -> return to auth gate
        setVaultStatus((prev) => (prev ? { ...prev, authenticated: false } : prev));
        return firstRes;
      }

      if (firstRes.status === 428) {
        const verified = await requestStepUpInteractive();
        if (!verified) {
          return firstRes;
        }
        setVaultStatus((prev) => (prev ? { ...prev, stepUpValid: true } : prev));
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
        const rVal = riskOverride !== undefined ? riskOverride : telRiskOnly;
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
    [vaultFetch, telSearch, telRiskOnly]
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

  const handleOverviewPatch = async (payload: Record<string, unknown>) => {
    const res = await vaultFetch('/api/sa-vault/overview', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      notify(`✓ ${data.message}`);
      await loadOverview();
    } else {
      notify(`Erreur : ${data?.error || 'Action refusée'}`);
    }
  };

  const handleSuspendToggle = async (wsId: string, wsName: string, currentlySuspended: boolean) => {
    let reason = '';
    if (!currentlySuspended) {
      const input = prompt(`Motif de suspension pour « ${wsName} » :`, 'Violation CGU / Impayé');
      if (input === null) return;
      reason = input.trim();
    } else if (!confirm(`Réactiver immédiatement l'espace de travail « ${wsName} » ?`)) {
      return;
    }
    await handleOverviewPatch({
      action: 'suspend_workspace',
      workspaceId: wsId,
      suspended: !currentlySuspended,
      reason,
    });
  };

  const handleDeleteWorkspace = async (wsId: string, wsName: string) => {
    if (!confirm(`SUPPRESSION DÉFINITIVE : effacer « ${wsName} » et toutes ses données ?`)) return;
    const res = await vaultFetch(`/api/sa-vault/overview?workspaceId=${encodeURIComponent(wsId)}`, {
      method: 'DELETE',
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      notify(`✓ ${data.message}`);
      await loadOverview();
    } else {
      notify(`Erreur : ${data?.error || 'Suppression refusée'}`);
    }
  };

  const handleDeleteUser = async (userId: string, name: string) => {
    if (!confirm(`SUPPRESSION DÉFINITIVE du compte « ${name} » ?`)) return;
    const res = await vaultFetch(
      `/api/sa-vault/overview?userId=${encodeURIComponent(userId)}&deleteAccount=1`,
      { method: 'DELETE' }
    );
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      notify(`✓ ${data.message}`);
      await loadOverview();
    } else {
      notify(`Erreur : ${data?.error || 'Suppression refusée'}`);
    }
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
        notify(`✓ ${data.message}`);
        await Promise.all([loadOverview(), loadTelemetry()]);
      } else {
        notify(`Erreur : ${data?.error || 'Synchronisation impossible'}`);
      }
    } finally {
      setSyncingExpirations(false);
    }
  };

  const handleResetTrial = async (entry: {
    email_hash: string;
    device_fingerprint_hash?: string | null;
    first_workspace_id?: string | null;
    email_masked: string;
  }) => {
    if (!confirm(`Réinitialiser l'éligibilité d'essai pour ${entry.email_masked} ?`)) return;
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
      notify(`✓ ${data.message}`);
      await Promise.all([loadTelemetry(), loadOverview()]);
    } else {
      notify(`Erreur : ${data?.error || 'Réinitialisation refusée'}`);
    }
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

  const filteredWorkspaces = useMemo(() => {
    const list = overview?.workspaces || [];
    const q = wsSearch.trim().toLowerCase();
    return list.filter((ws) => {
      if (wsFilter === 'suspended' && !ws.is_suspended) return false;
      if (wsFilter === 'paid' && ws.accessTier !== 'paid' && ws.accessTier !== 'lifetime_free') return false;
      if (wsFilter === 'trial' && ws.accessTier !== 'trial') return false;
      if (wsFilter === 'expired' && !ws.isExpired) return false;
      if (!q) return true;
      return (
        ws.name.toLowerCase().includes(q) ||
        ws.slug.toLowerCase().includes(q) ||
        ws.members.some(
          (m) => m.email.toLowerCase().includes(q) || m.full_name.toLowerCase().includes(q)
        )
      );
    });
  }, [overview, wsSearch, wsFilter]);

  const filteredPayments = useMemo(() => {
    const list = overview?.payments || [];
    const q = paySearch.trim().toLowerCase();
    return list.filter((p) => {
      const st = String(p.status || '').toUpperCase();
      if (payStatusFilter !== 'all' && st !== payStatusFilter) return false;
      if (!q) return true;
      return (
        p.workspace_name.toLowerCase().includes(q) ||
        String(p.payer_email || '').toLowerCase().includes(q) ||
        String(p.payer_phone || '').toLowerCase().includes(q) ||
        String(p.transaction_ref || '').toLowerCase().includes(q)
      );
    });
  }, [overview, paySearch, payStatusFilter]);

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
          {bannerMsg && (
            <div className="p-3.5 rounded-2xl bg-violet-500/15 border border-violet-500/40 text-xs text-violet-100 font-semibold flex items-center justify-between">
              <span>{bannerMsg}</span>
              <button type="button" onClick={() => setBannerMsg(null)} className="text-slate-300 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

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
                      placeholder="Rechercher espace, courriel, membre..."
                      className="w-full pl-9 pr-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
                    />
                  </div>
                  <select
                    value={wsFilter}
                    onChange={(e) => setWsFilter(e.target.value as any)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200 focus:outline-none"
                  >
                    <option value="all">Tous les états</option>
                    <option value="paid">Payants / À vie</option>
                    <option value="trial">Essai 7j actif</option>
                    <option value="expired">Expirés</option>
                    <option value="suspended">Suspendus / Gelés</option>
                  </select>
                </div>

                <div className="flex items-center gap-2">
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
                            {ws.badgeLabel || ws.plan.toUpperCase()}
                          </span>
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
                          onChange={(e) =>
                            handleOverviewPatch({
                              action: 'update_workspace_plan',
                              workspaceId: ws.id,
                              plan: e.target.value,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white cursor-pointer"
                        >
                          <option value="free">Forfait Gratuit</option>
                          <option value="starter">Démarrage</option>
                          <option value="pro">Pro</option>
                          <option value="agency">Agence</option>
                          <option value="enterprise">Entreprise</option>
                        </select>

                        <button
                          type="button"
                          onClick={() =>
                            handleOverviewPatch({
                              action: 'grant_trial',
                              workspaceId: ws.id,
                              days: 7,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[11px] font-bold cursor-pointer"
                        >
                          Essai 7j
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            handleOverviewPatch({
                              action: 'expire_workspace',
                              workspaceId: ws.id,
                            })
                          }
                          className="px-2.5 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-[11px] font-bold cursor-pointer"
                        >
                          Passer en Gratuit
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSuspendToggle(ws.id, ws.name, Boolean(ws.is_suspended))}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border cursor-pointer ${
                            ws.is_suspended
                              ? 'bg-emerald-600 text-white border-emerald-500'
                              : 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border-rose-500/30'
                          }`}
                        >
                          {ws.is_suspended ? (
                            <>
                              <PlayCircle className="w-3.5 h-3.5" /> Réactiver
                            </>
                          ) : (
                            <>
                              <PauseCircle className="w-3.5 h-3.5" /> Suspendre
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDeleteWorkspace(ws.id, ws.name)}
                          className="p-1.5 rounded-xl bg-rose-500/10 hover:bg-rose-500/25 text-rose-400 border border-rose-500/30 cursor-pointer"
                          title="Supprimer cet espace de travail"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  handleOverviewPatch({
                                    action: 'toggle_lifetime_free',
                                    userId: m.id,
                                    isLifetimeFree: !m.is_lifetime_free,
                                  })
                                }
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] font-bold border cursor-pointer ${
                                  m.is_lifetime_free
                                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                    : 'bg-slate-800 text-slate-400 border-slate-700 hover:text-white'
                                }`}
                              >
                                <Crown className="w-3 h-3" />
                                <span>{m.is_lifetime_free ? 'Gratuit à vie' : 'Offrir à vie'}</span>
                              </button>
                              {m.role !== 'super_admin' && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(m.id, m.full_name)}
                                  className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                                  title="Supprimer compte"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 3: PAYMENTS SASPAY */}
          {activeTab === 'payments' && (
            <div className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap gap-2 flex-1">
                  <input
                    type="text"
                    value={paySearch}
                    onChange={(e) => setPaySearch(e.target.value)}
                    placeholder="Rechercher payeur, téléphone, référence, espace..."
                    className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
                  />
                  <select
                    value={payStatusFilter}
                    onChange={(e) => setPayStatusFilter(e.target.value as any)}
                    className="px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-slate-200"
                  >
                    <option value="all">Tous statuts</option>
                    <option value="SUCCESS">Validé</option>
                    <option value="PENDING">En attente</option>
                    <option value="FAILED">Échoué</option>
                  </select>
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
                              String(p.status).toUpperCase() === 'SUCCESS'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : String(p.status).toUpperCase() === 'PENDING'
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
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* TAB 4: SOCIAL ACCOUNTS */}
          {activeTab === 'accounts' && (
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
                  {(overview?.socialAccounts || []).map((acc) => (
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
                </tbody>
              </table>
            </div>
          )}

          {/* TAB 5: TELEMETRY & ANTI-ABUSE */}
          {activeTab === 'telemetry' && (
            <div className="space-y-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2 flex-1">
                  <input
                    type="text"
                    value={telSearch}
                    onChange={(e) => setTelSearch(e.target.value)}
                    placeholder="Filtrer email, IP, empreinte, ville, OS..."
                    className="flex-1 min-w-[220px] px-3.5 py-2 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white focus:outline-none focus:border-violet-500"
                  />
                  <label className="inline-flex items-center gap-2 text-xs text-slate-300 px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={telRiskOnly}
                      onChange={(e) => setTelRiskOnly(e.target.checked)}
                    />
                    <span>Risque ≥ 25 uniquement</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => loadTelemetry(telSearch, telRiskOnly)}
                    className="px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Rechercher
                  </button>
                </div>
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
                    <h4 className="text-sm font-bold text-white">Registre Anti-Abus Essais 7 Jours</h4>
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
                          {(telemetry?.trialLedger || []).map((entry) => (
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
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Forensic Events */}
                  <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
                    <h4 className="text-sm font-bold text-white">Événements Forensiques Machines</h4>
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
                          {(telemetry?.telemetryEvents || []).map((ev) => (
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

                <button
                  type="submit"
                  disabled={maintenanceSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {maintenanceSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>Enregistrer la configuration maintenance</span>
                </button>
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

      <StepUpModal
        open={stepUpOpen}
        vaultSlug={vaultSlug}
        onClose={() => {
          setStepUpOpen(false);
          stepUpResolverRef.current?.(false);
          stepUpResolverRef.current = null;
        }}
        onVerified={() => {
          setStepUpOpen(false);
          stepUpResolverRef.current?.(true);
          stepUpResolverRef.current = null;
        }}
      />
    </div>
  );
}
