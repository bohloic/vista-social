'use client';

export const dynamic = 'force-dynamic';

import React, { useState, useEffect } from 'react';
import { SocialAccount } from '@/lib/types';
import { getRoleCapabilities, normalizeRole, ROLE_BADGE_STYLES, ROLE_LABELS, UserRole } from '@/lib/permissions';
import { buildUrlWithParams, sanitizeAllowedValue } from '@/lib/usePersistentState';
import { isSuccessfulPaymentStatus } from '@/lib/payment-payer';
import { FeatureKey } from '@/lib/entitlements';
import {
  Settings,
  Share2,
  Users,
  ShieldCheck,
  Key,
  CheckCircle2,
  RefreshCw,
  Plus,
  Trash2,
  Pencil,
  Shield,
  Sparkles,
  Database,
  Lock,
  Save,
  Zap,
  ExternalLink,
  Check,
  Loader2,
  X,
  Mail,
  UserCheck,
  AlertTriangle,
  Eye,
  EyeOff,
  Copy,
  Wrench,
  CreditCard,
  Upload,
  Building2,
  Crown,
  Activity,
  Laptop,
  CalendarClock,
  RotateCcw,
} from 'lucide-react';

interface TeamMember {
  id: string;
  full_name: string;
  email: string;
  role: 'super_admin' | 'admin' | 'manager' | 'editor' | 'client';
  avatar_url?: string;
  is_lifetime_free?: boolean;
  created_at?: string;
}

const OAUTH_PROVIDERS = [
  {
    id: 'instagram',
    name: 'Instagram Business',
    platform: 'instagram' as const,
    color: 'from-amber-500 via-pink-500 to-purple-600',
    description: 'Publication de Posts, Reels, Stories & Statistiques d\'audience',
    suggestedHandle: '@pulsesocial.brand',
    suggestedName: 'PulseSocial Instagram Officiel',
    scopes: ['instagram_basic', 'instagram_content_publish', 'instagram_manage_insights', 'instagram_manage_comments'],
  },
  {
    id: 'facebook',
    name: 'Facebook Pages',
    platform: 'facebook' as const,
    color: 'from-blue-600 to-indigo-600',
    description: 'Gestion de pages officielles, commentaires & DMs Messenger',
    suggestedHandle: '@pulsesocial.page',
    suggestedName: 'PulseSocial Facebook Page',
    scopes: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'pages_messaging'],
  },
  {
    id: 'linkedin',
    name: 'LinkedIn Entreprise & Profil',
    platform: 'linkedin' as const,
    color: 'from-sky-700 to-blue-800',
    description: 'Posts B2B, articles, carrousels et surveillance de mentions',
    suggestedHandle: '@pulsesocial-media',
    suggestedName: 'PulseSocial LinkedIn Entreprise',
    scopes: ['w_member_social', 'r_organization_social', 'w_organization_social', 'r_basicprofile'],
  },
  {
    id: 'twitter',
    name: 'X (ex-Twitter)',
    platform: 'twitter' as const,
    color: 'from-slate-800 to-slate-950',
    description: 'Tweets instantanés, threads, veille de marque et réponses DMs',
    suggestedHandle: '@PulseSocialHQ',
    suggestedName: 'PulseSocial X Pro',
    scopes: ['tweet.read', 'tweet.write', 'users.read', 'dm.read', 'dm.write'],
  },
  {
    id: 'tiktok',
    name: 'TikTok for Business',
    platform: 'tiktok' as const,
    color: 'from-teal-400 via-pink-500 to-black',
    description: 'Publication de vidéos courtes HD, analyse des tendances',
    suggestedHandle: '@pulsesocial.tok',
    suggestedName: 'PulseSocial TikTok Pro',
    scopes: ['user.info.basic', 'video.list', 'video.upload', 'video.publish'],
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp Business Cloud API',
    platform: 'whatsapp' as const,
    color: 'from-emerald-500 via-teal-600 to-green-700',
    description: 'Messagerie directe, notifications automatisées et gestion des prospects clients',
    suggestedHandle: '+225 07 00 00 00 00',
    suggestedName: 'PulseSocial WhatsApp Pro',
    scopes: ['whatsapp_business_messaging', 'whatsapp_business_management'],
  },
  {
    id: 'google_business',
    name: 'Google Business Profile',
    platform: 'google_business' as const,
    color: 'from-blue-600 via-indigo-600 to-emerald-600',
    description: 'Publication d’actualités Google Maps et réponses IA aux avis clients',
    suggestedHandle: 'PulseSocial Abidjan',
    suggestedName: 'Google Business Profile',
    scopes: ['business.manage'],
  },
  {
    id: 'gmail',
    name: 'Gmail & Google Workspace',
    platform: 'gmail' as const,
    color: 'from-red-500 via-amber-500 to-emerald-600',
    description: 'Synchronisation des e-mails commerciaux et automatisations IA dans /chat',
    suggestedHandle: 'contact@pulsesocial.ai',
    suggestedName: 'Gmail Professionnel',
    scopes: ['gmail.readonly', 'gmail.send'],
  },
];

const SETTINGS_TABS = ['oauth', 'tokens', 'accounts', 'team', 'supervision', 'api', 'profile', 'security'] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number];
const SUPER_SUB_TABS = ['overview', 'workspaces', 'payments', 'accounts', 'security_telemetry'] as const;
type SuperSubTab = (typeof SUPER_SUB_TABS)[number];

export default function SettingsPage() {
  const [accounts, setAccounts] = useState<SocialAccount[]>([]);
  const [userRole, setUserRole] = useState<UserRole>('client');
  const [isWorkspaceOwner, setIsWorkspaceOwner] = useState<boolean>(false);
  const [userFeatures, setUserFeatures] = useState<Partial<Record<FeatureKey, boolean>>>({});
  const [currentUser, setCurrentUser] = useState<{
    id: string;
    fullName: string;
    email: string;
    workspaceName: string;
  }>({ id: '', fullName: 'Utilisateur', email: '', workspaceName: 'Mon Espace' });
  const [activeTab, setActiveTab] = useState<SettingsTab>('profile');
  const [connectingPlatform, setConnectingPlatform] = useState<string | null>(null);
  const [connectMessage, setConnectMessage] = useState<string | null>(null);

  // MFA (TOTP) State
  const [mfaFactors, setMfaFactors] = useState<
    { id: string; friendly_name: string; factor_type: string; status: string }[]
  >([]);
  const [mfaCurrentLevel, setMfaCurrentLevel] = useState<'aal1' | 'aal2'>('aal1');
  const [enrollingFactorId, setEnrollingFactorId] = useState<string | null>(null);
  const [enrollingQr, setEnrollingQr] = useState<string | null>(null);
  const [enrollingSecret, setEnrollingSecret] = useState<string | null>(null);
  const [enrollingUri, setEnrollingUri] = useState<string | null>(null);
  const [copiedMfaSecret, setCopiedMfaSecret] = useState(false);
  const [copiedMfaUri, setCopiedMfaUri] = useState(false);
  const [totpCode, setTotpCode] = useState<string>('');
  const [mfaLoading, setMfaLoading] = useState<boolean>(false);
  const [mfaError, setMfaError] = useState<string | null>(null);

  // Full User Profile State
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    avatarUrl: '',
    phone: '',
    jobTitle: '',
    bio: '',
    country: "Côte d'Ivoire",
    timezone: 'Africa/Abidjan',
    language: 'fr' as 'fr' | 'en',
    workspaceName: '',
    hasPassword: false,
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileSaving, setProfileSaving] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [syncingAccounts, setSyncingAccounts] = useState(false);
  const [calApiKeyInput, setCalApiKeyInput] = useState('');
  const [calSyncStatus, setCalSyncStatus] = useState<{ configured: boolean; username?: string | null; count: number }>({
    configured: false,
    count: 0,
  });
  const [calSaving, setCalSaving] = useState(false);

  // Interactive OAuth Modal state
  const [oauthModalProvider, setOauthModalProvider] = useState<typeof OAUTH_PROVIDERS[0] | null>(null);
  const [oauthAccountName, setOauthAccountName] = useState('');
  const [oauthUsername, setOauthUsername] = useState('');

  // Team management state
  const [teamMembers, setTeamMembers] = useState<TeamMember[]>([]);
  const [teamLoading, setTeamLoading] = useState(false);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteWorkspaceId, setInviteWorkspaceId] = useState<string | null>(null);
  const [inviteFullName, setInviteFullName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'super_admin' | 'admin' | 'manager' | 'editor' | 'client'>('editor');
  const [inviteLoading, setInviteLoading] = useState(false);

  // Edit team member modal state
  const [editingMember, setEditingMember] = useState<(TeamMember & { workspace_id?: string | null }) | null>(null);
  const [editMemberName, setEditMemberName] = useState('');
  const [editMemberRole, setEditMemberRole] = useState<'super_admin' | 'admin' | 'manager' | 'editor' | 'client'>('editor');
  const [editMemberLoading, setEditMemberLoading] = useState(false);

  // Super-Admin global overview state
  const [adminOverviewLoading, setAdminOverviewLoading] = useState(false);
  const [adminSearch, setAdminSearch] = useState('');
  const [superSubTab, setSuperSubTab] = useState<SuperSubTab>('overview');

  // Super-Admin forensic device & anti-abuse telemetry state
  const [telemetryLoading, setTelemetryLoading] = useState(false);
  const [telemetrySearch, setTelemetrySearch] = useState('');
  const [telemetryRiskOnly, setTelemetryRiskOnly] = useState(false);
  const [syncingExpirations, setSyncingExpirations] = useState(false);
  const [adminTelemetry, setAdminTelemetry] = useState<{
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
      user_id?: string | null;
      user_email: string;
      workspace_id?: string | null;
      workspace_name?: string | null;
      event_type: string;
      device_fingerprint_hash: string;
      ip_address: string;
      geo_country?: string;
      geo_city?: string;
      geo_region?: string;
      os_name?: string;
      browser_name?: string;
      device_type?: string;
      screen_resolution?: string;
      timezone?: string;
      language?: string;
      hardware_concurrency?: number | null;
      device_memory_gb?: number | null;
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
      notes?: string;
      created_at: string;
    }>;
    subscriptionEvents: Array<{
      id: string;
      workspace_id: string;
      workspace_name?: string;
      event_type: string;
      from_plan?: string | null;
      to_plan?: string | null;
      created_at: string;
    }>;
  } | null>(null);

  const isTabAllowedForRole = (
    tab: SettingsTab,
    role: UserRole,
    ownerFlag = isWorkspaceOwner,
    featuresMap = userFeatures
  ): boolean => {
    const caps = getRoleCapabilities(role);
    if (tab === 'profile' || tab === 'security') return true;
    if (tab === 'oauth' || tab === 'accounts') {
      return caps.canManageSocialAccounts || (role === 'client' && ownerFlag);
    }
    if (tab === 'team') {
      return caps.canManageTeam || Boolean(role === 'client' && ownerFlag && featuresMap.team_management);
    }
    if (tab === 'supervision') return role === 'super_admin';
    if (tab === 'tokens') return caps.canManageManualTokens;
    if (tab === 'api') return caps.canTestInfrastructure;
    return false;
  };

  const handleSelectTab = (nextTab: SettingsTab) => {
    setActiveTab(nextTab);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('pulsesocial_settings_tab', nextTab);
        const nextUrl = buildUrlWithParams(
          `${window.location.pathname}${window.location.search}${window.location.hash}`,
          {
            tab: nextTab,
            subtab: nextTab === 'supervision' ? superSubTab : null,
          }
        );
        window.history.replaceState({}, '', nextUrl);
      } catch {
        // ignore
      }
    }
  };

  const handleSelectSuperSubTab = (nextSubTab: SuperSubTab) => {
    setSuperSubTab(nextSubTab);
    if (typeof window !== 'undefined') {
      try {
        sessionStorage.setItem('pulsesocial_settings_subtab', nextSubTab);
        const nextUrl = buildUrlWithParams(
          `${window.location.pathname}${window.location.search}${window.location.hash}`,
          { tab: 'supervision', subtab: nextSubTab }
        );
        window.history.replaceState({}, '', nextUrl);
      } catch {
        // ignore
      }
    }
  };
  const [maintenanceForm, setMaintenanceForm] = useState({
    enabled: false,
    message: 'PulseSocial est actuellement en maintenance planifiée. Nos équipes rétablissent le service très rapidement.',
    estimatedReturn: '',
  });
  const [maintenanceSaving, setMaintenanceSaving] = useState(false);
  const [adminOverview, setAdminOverview] = useState<{
    summary: {
      totalWorkspaces: number;
      totalUsers: number;
      totalAdmins: number;
      totalClients?: number;
      totalSuperAdmins: number;
      totalSocialAccounts?: number;
      totalPosts?: number;
      activePaidWorkspaces?: number;
      totalRevenueXof?: number;
      successfulPaymentsCount?: number;
      pendingPaymentsCount?: number;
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
      subscription?: {
        status?: string;
        plan?: string;
        expires_at?: string | null;
        isExpired?: boolean;
      } | null;
      created_at?: string;
      adminsCount: number;
      membersCount: number;
      socialAccountsCount?: number;
      postsCount?: number;
      members: Array<TeamMember & { workspace_id?: string | null }>;
    }>;
    unassignedUsers: Array<TeamMember & { workspace_id?: string | null }>;
    payments?: Array<{
      id: string;
      workspace_id: string;
      workspace_name: string;
      payer_user_id?: string | null;
      payer_name?: string;
      payer_email?: string;
      payer_phone?: string;
      payer_source?: string;
      provider: string;
      currency: string;
      amount: number;
      plan: string;
      status: string;
      transaction_ref: string;
      created_at: string;
    }>;
    socialAccounts?: Array<{
      id: string;
      workspace_id: string;
      workspace_name: string;
      platform: string;
      account_name: string;
      username: string;
      status: string;
      is_connected: boolean;
      followers_count?: number;
      updated_at?: string;
    }>;
    maintenance?: {
      enabled: boolean;
      message: string;
      estimatedReturn: string;
    };
  } | null>(null);

  // Real API Tokens form
  const [userWorkspaces, setUserWorkspaces] = useState<
    Array<{ id: string; name: string; slug: string; plan: string; role: string }>
  >([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>('');
  const [workspaceFormOpen, setWorkspaceFormOpen] = useState(false);
  const [newWorkspaceName, setNewWorkspaceName] = useState('');
  const [newWorkflowMode, setNewWorkflowMode] = useState<'solo' | 'team' | 'agency'>('team');
  const [workspaceSaving, setWorkspaceSaving] = useState(false);

  const [tokens, setTokens] = useState({
    composioApiKey: '',
    saspayApiKey: '',
    calComUrl: 'https://cal.com/pulsesocial/rdv-15min',
    metaToken: '',
    xBearerToken: '',
    linkedInToken: '',
    tiktokToken: '',
    googleBusinessKey: '',
    whatsappToken: '',
    whatsappPhoneId: '',
  });
  const [savedTokens, setSavedTokens] = useState(false);
  const [showTokens, setShowTokens] = useState<Record<string, boolean>>({});

  // Ping test state
  const [pingLoading, setPingLoading] = useState(false);
  const [pingResult, setPingResult] = useState<{
    supabase: { status: string; latencyMs: number };
    ai: { status: string; model: string };
  } | null>(null);

  const toggleTokenVisibility = (key: string) => {
    setShowTokens((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Fetch real accounts from database
  const fetchAccounts = async () => {
    try {
      const res = await fetch('/api/social/connect', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.accounts) setAccounts(data.accounts);
      }
    } catch (err) {
      console.warn('Failed to fetch accounts from Supabase');
    }
  };

  // Fetch real team members from database
  const fetchTeamMembers = async () => {
    setTeamLoading(true);
    try {
      const res = await fetch('/api/team/members', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.members) setTeamMembers(data.members);
      }
    } catch (err) {
      console.warn('Failed to fetch team members');
    } finally {
      setTeamLoading(false);
    }
  };

  // Fetch user's workspaces & active workflow plan
  const fetchUserWorkspaces = async () => {
    try {
      const res = await fetch('/api/workspaces', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.workspaces)) setUserWorkspaces(data.workspaces);
        if (data.activeWorkspaceId) setActiveWorkspaceId(data.activeWorkspaceId);
      }
    } catch {
      // non-blocking
    }
  };

  const handleCreateWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newWorkspaceName.trim().length < 2) return;
    setWorkspaceSaving(true);
    setConnectMessage(null);
    try {
      const res = await fetch('/api/workspaces', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newWorkspaceName.trim(),
          workflowMode: newWorkflowMode,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setConnectMessage(`Erreur : ${data.error || 'Création impossible'}`);
      } else {
        setConnectMessage(`✓ ${data.message || 'Workspace créé en plan Free !'}`);
        setNewWorkspaceName('');
        setWorkspaceFormOpen(false);
        await fetchUserWorkspaces();
        await fetchTeamMembers();
        await fetchAccounts();
        window.dispatchEvent(new Event('profile-updated'));
      }
    } catch {
      setConnectMessage('Erreur réseau lors de la création du workspace.');
    } finally {
      setWorkspaceSaving(false);
    }
  };

  const handleSwitchWorkspace = async (workspaceId: string) => {
    if (!workspaceId || workspaceId === activeWorkspaceId) return;
    setWorkspaceSaving(true);
    setConnectMessage(null);
    try {
      const res = await fetch('/api/workspaces', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspaceId }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setActiveWorkspaceId(workspaceId);
        if (data.workspace?.name) {
          setCurrentUser((prev) => ({ ...prev, workspaceName: data.workspace.name }));
          setProfileForm((prev) => ({ ...prev, workspaceName: data.workspace.name }));
        }
        setConnectMessage(`✓ ${data.message}`);
        await fetchUserWorkspaces();
        await fetchTeamMembers();
        await fetchAccounts();
        window.dispatchEvent(new Event('profile-updated'));
      } else {
        setConnectMessage(`Erreur : ${data.error || 'Changement impossible'}`);
      }
    } catch {
      setConnectMessage('Erreur réseau lors du changement de workspace.');
    } finally {
      setWorkspaceSaving(false);
    }
  };

  // Fetch forensic machine telemetry & anti-abuse ledger (Super-Admin only)
  const fetchAdminTelemetry = async (queryOverride?: string, riskOverride?: boolean) => {
    setTelemetryLoading(true);
    try {
      const qVal = queryOverride !== undefined ? queryOverride : telemetrySearch;
      const riskVal = riskOverride !== undefined ? riskOverride : telemetryRiskOnly;
      const params = new URLSearchParams();
      if (qVal.trim()) params.set('q', qVal.trim());
      if (riskVal) params.set('riskOnly', '1');
      const res = await fetch(`/api/admin/telemetry?${params.toString()}`, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setAdminTelemetry({
            migrationPending: Boolean(data.migrationPending),
            stats: data.stats,
            telemetryEvents: data.telemetryEvents || [],
            trialLedger: data.trialLedger || [],
            subscriptionEvents: data.subscriptionEvents || [],
          });
        }
      }
    } catch {
      console.warn('Failed to fetch super-admin telemetry');
    } finally {
      setTelemetryLoading(false);
    }
  };

  const handleSyncExpirations = async () => {
    setSyncingExpirations(true);
    try {
      const res = await fetch('/api/admin/telemetry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'sync_expirations' }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ ${data.message}`);
        await Promise.all([fetchAdminOverview(), fetchAdminTelemetry()]);
      } else {
        setConnectMessage(`Erreur : ${data.error || 'Synchronisation impossible'}`);
      }
    } catch {
      setConnectMessage('Erreur réseau lors de la synchronisation des expirations.');
    } finally {
      setSyncingExpirations(false);
    }
  };

  const handleResetTrialEligibility = async (entry: {
    email_hash: string;
    device_fingerprint_hash?: string | null;
    first_workspace_id?: string | null;
    email_masked: string;
  }) => {
    if (
      !confirm(
        `Réinitialiser l'éligibilité à l'essai 7 jours pour ${entry.email_masked} et cette machine ?`
      )
    ) {
      return;
    }
    try {
      const res = await fetch('/api/admin/telemetry', {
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
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ ${data.message}`);
        await Promise.all([fetchAdminTelemetry(), fetchAdminOverview()]);
      } else {
        alert(data.error || 'Réinitialisation impossible');
      }
    } catch {
      alert('Erreur réseau lors de la réinitialisation.');
    }
  };

  // Fetch global Super-Admin overview across all workspaces, payments, accounts & maintenance
  const fetchAdminOverview = async () => {
    setAdminOverviewLoading(true);
    try {
      const res = await fetch('/api/admin/overview', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.success) {
          setAdminOverview({
            summary: data.summary,
            workspaces: data.workspaces || [],
            unassignedUsers: data.unassignedUsers || [],
            payments: data.payments || [],
            socialAccounts: data.socialAccounts || [],
            maintenance: data.maintenance,
          });
          if (data.maintenance) {
            setMaintenanceForm({
              enabled: Boolean(data.maintenance.enabled),
              message:
                data.maintenance.message ||
                'PulseSocial est actuellement en maintenance planifiée. Nos équipes rétablissent le service très rapidement.',
              estimatedReturn: data.maintenance.estimatedReturn || '',
            });
          }
        }
      }
    } catch {
      console.warn('Failed to fetch super-admin overview');
    } finally {
      setAdminOverviewLoading(false);
    }
  };

  const fetchUserProfile = async () => {
    setProfileLoading(true);
    try {
      const res = await fetch('/api/auth/profile', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        if (data.success && data.profile) {
          setProfileForm((prev) => ({
            ...prev,
            fullName: data.profile.fullName || '',
            avatarUrl: data.profile.avatarUrl || '',
            phone: data.profile.phone || '',
            jobTitle: data.profile.jobTitle || '',
            bio: data.profile.bio || '',
            country: data.profile.country || "Côte d'Ivoire",
            timezone: data.profile.timezone || 'Africa/Abidjan',
            language: data.profile.language === 'en' ? 'en' : 'fr',
            workspaceName: data.profile.workspaceName || '',
            hasPassword: Boolean(data.profile.hasPassword),
          }));
        }
      }
    } catch {
      // ignore
    } finally {
      setProfileLoading(false);
    }
  };

  const handleUploadAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAvatarUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/upload', { method: 'POST', body: formData });
      const data = await res.json();
      if (res.ok && data?.url) {
        setProfileForm((prev) => ({ ...prev, avatarUrl: data.url }));
        setConnectMessage('✓ Photo importée. Pensez à enregistrer votre profil.');
      } else {
        setConnectMessage(`Erreur import photo : ${data?.error || 'Format non supporté'}`);
      }
    } catch {
      setConnectMessage('Erreur réseau lors de l’import de la photo.');
    } finally {
      setAvatarUploading(false);
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (profileForm.newPassword && profileForm.newPassword !== profileForm.confirmPassword) {
      setConnectMessage('Erreur : les deux mots de passe ne correspondent pas.');
      return;
    }

    setProfileSaving(true);
    try {
      const payload: Record<string, unknown> = {
        fullName: profileForm.fullName.trim(),
        avatarUrl: profileForm.avatarUrl.trim(),
        phone: profileForm.phone.trim(),
        jobTitle: profileForm.jobTitle.trim(),
        bio: profileForm.bio.trim(),
        country: profileForm.country.trim() || "Côte d'Ivoire",
        timezone: profileForm.timezone.trim() || 'Africa/Abidjan',
        language: profileForm.language,
      };
      if (isAdminOrSuper && profileForm.workspaceName.trim()) {
        payload.workspaceName = profileForm.workspaceName.trim();
      }
      if (profileForm.newPassword.trim()) {
        if (profileForm.currentPassword) {
          payload.currentPassword = profileForm.currentPassword;
        }
        payload.newPassword = profileForm.newPassword.trim();
      }

      const res = await fetch('/api/auth/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ ${data.message || 'Profil mis à jour.'}`);
        setCurrentUser((prev) => ({
          ...prev,
          fullName: data.profile?.fullName || prev.fullName,
          workspaceName: data.profile?.workspaceName || prev.workspaceName,
        }));
        setProfileForm((prev) => ({
          ...prev,
          currentPassword: '',
          newPassword: '',
          confirmPassword: '',
          hasPassword: prev.hasPassword || Boolean(payload.newPassword),
        }));
        try {
          const cached = JSON.parse(localStorage.getItem('pulsesocial_user') || '{}');
          localStorage.setItem(
            'pulsesocial_user',
            JSON.stringify({
              ...cached,
              fullName: data.profile?.fullName || cached.fullName,
              avatarUrl: data.profile?.avatarUrl ?? cached.avatarUrl,
            })
          );
          window.dispatchEvent(new Event('profile-updated'));
        } catch {
          // ignore
        }
      } else {
        setConnectMessage(`Erreur : ${data?.error || 'Mise à jour impossible.'}`);
      }
    } catch {
      setConnectMessage('Erreur réseau lors de la mise à jour du profil.');
    } finally {
      setProfileSaving(false);
    }
  };

  const handleSyncComposioAccounts = async () => {
    setSyncingAccounts(true);
    try {
      const res = await fetch('/api/composio/accounts', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      await fetchAccounts();
      if (res.ok) {
        const diags = Array.isArray(data?.diagnostics) ? data.diagnostics : [];
        const summary = diags
          .map((d: { platform: string; accountName: string; status: string }) => `${d.platform}: ${d.accountName} (${d.status})`)
          .join(' • ');
        setConnectMessage(
          summary
            ? `✓ Synchronisation Composio terminée — ${summary}`
            : '✓ Profils sociaux synchronisés depuis Composio.'
        );
      } else {
        setConnectMessage(`⚠️ Synchronisation Composio incomplète : ${data?.error || res.status}`);
      }
    } catch {
      setConnectMessage('Erreur réseau lors de la synchronisation.');
    } finally {
      setSyncingAccounts(false);
    }
  };

  const handleSaveCalCom = async () => {
    setCalSaving(true);
    try {
      const res = await fetch('/api/inbox/calcom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...(calApiKeyInput.trim() ? { apiKey: calApiKeyInput.trim() } : {}),
          ...(tokens.calComUrl.trim() ? { bookingUrl: tokens.calComUrl.trim() } : {}),
          autoCreateDefaultEvent: true,
        }),
      });
      const data = await res.json();
      if (res.ok && data?.success) {
        setCalSyncStatus({
          configured: Boolean(data.configured),
          username: data.username || null,
          count: Array.isArray(data.eventTypes) ? data.eventTypes.length : 0,
        });
        if (data.bookingUrl) {
          setTokens((prev) => ({ ...prev, calComUrl: data.bookingUrl }));
        }
        setCalApiKeyInput('');
        setConnectMessage(`✓ ${data.message}`);
      } else {
        setConnectMessage(`Erreur Cal.com : ${data?.error || 'Vérifiez votre clé ou lien'}`);
      }
    } catch {
      setConnectMessage('Erreur réseau Cal.com.');
    } finally {
      setCalSaving(false);
    }
  };

  const handleSaveMaintenance = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setMaintenanceSaving(true);
    try {
      const res = await fetch('/api/admin/maintenance', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(maintenanceForm),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ ${data.message}`);
        fetchAdminOverview();
      } else {
        setConnectMessage(`Erreur : ${data.error || 'Mise à jour maintenance impossible.'}`);
      }
    } catch {
      setConnectMessage('Erreur réseau lors de la mise à jour maintenance.');
    } finally {
      setMaintenanceSaving(false);
    }
  };

  const handleSuperAdminPatch = async (payload: Record<string, unknown>) => {
    try {
      const res = await fetch('/api/admin/overview', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ ${data.message}`);
        fetchAdminOverview();
      } else {
        alert(data.error || 'Action Super-Admin refusée');
      }
    } catch {
      alert('Erreur réseau');
    }
  };

  const fetchMfaStatus = async () => {
    try {
      const res = await fetch('/api/auth/mfa', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setMfaFactors(data.factors || []);
        if (data.currentLevel) setMfaCurrentLevel(data.currentLevel);
      }
    } catch {
      // ignore
    }
  };

  const handleEnrollTotp = async () => {
    setMfaLoading(true);
    setMfaError(null);
    try {
      const res = await fetch('/api/auth/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'enroll',
          factorType: 'totp',
          friendlyName: 'PulseSocial Authenticator',
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setMfaError(data.error || 'Échec de l’initialisation TOTP.');
      } else {
        setEnrollingFactorId(data.id);
        setEnrollingQr(data.totp?.qr_code || null);
        setEnrollingSecret(data.totp?.secret || null);
        setEnrollingUri(data.totp?.uri || null);
        setCopiedMfaSecret(false);
        setCopiedMfaUri(false);
      }
    } catch {
      setMfaError('Erreur réseau lors de l’activation MFA.');
    } finally {
      setMfaLoading(false);
    }
  };

  const handleVerifyTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (totpCode.trim().length !== 6) {
      setMfaError('Veuillez saisir le code à 6 chiffres.');
      return;
    }
    setMfaLoading(true);
    setMfaError(null);
    try {
      const res = await fetch('/api/auth/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'verify',
          factorId: enrollingFactorId || undefined,
          code: totpCode.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setMfaError(data.error || 'Code TOTP invalide.');
      } else {
        setConnectMessage('✓ Double authentification TOTP (AAL2) activée avec succès !');
        setEnrollingQr(null);
        setEnrollingSecret(null);
        setEnrollingUri(null);
        setEnrollingFactorId(null);
        setTotpCode('');
        await fetchMfaStatus();
      }
    } catch {
      setMfaError('Erreur lors de la vérification du code TOTP.');
    } finally {
      setMfaLoading(false);
    }
  };

  const handleUnenrollTotp = async (factorId: string) => {
    setMfaLoading(true);
    setMfaError(null);
    try {
      const res = await fetch('/api/auth/mfa', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'unenroll',
          factorId,
        }),
      });
      if (res.ok) {
        setConnectMessage('Facteur MFA TOTP désactivé.');
        setEnrollingQr(null);
        setEnrollingSecret(null);
        await fetchMfaStatus();
      }
    } catch {
      setMfaError('Impossible de désactiver le facteur MFA.');
    } finally {
      setMfaLoading(false);
    }
  };

  useEffect(() => {
    // 1. Resolve persisted tab & subtab from URL query params first, then sessionStorage
    let restoredTab: SettingsTab | null = null;
    let restoredSubTab: SuperSubTab | null = null;

    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const tabParam = sp.get('tab');
      const subTabParam = sp.get('subtab');
      const connectedParam = sp.get('connected');
      const composioErrParam = sp.get('composio_error');
      const toolkitErrParam = sp.get('toolkit');

      if (tabParam && (SETTINGS_TABS as readonly string[]).includes(tabParam)) {
        restoredTab = tabParam as SettingsTab;
      } else {
        try {
          const savedTab = sessionStorage.getItem('pulsesocial_settings_tab');
          if (savedTab && (SETTINGS_TABS as readonly string[]).includes(savedTab)) {
            restoredTab = savedTab as SettingsTab;
          }
        } catch {
          // ignore
        }
      }

      if (subTabParam && (SUPER_SUB_TABS as readonly string[]).includes(subTabParam)) {
        restoredSubTab = subTabParam as SuperSubTab;
      } else {
        try {
          const savedSubTab = sessionStorage.getItem('pulsesocial_settings_subtab');
          if (savedSubTab && (SUPER_SUB_TABS as readonly string[]).includes(savedSubTab)) {
            restoredSubTab = savedSubTab as SuperSubTab;
          }
        } catch {
          // ignore
        }
      }

      if (connectedParam) {
        setConnectMessage(
          `✓ Compte ${connectedParam.toUpperCase()} connecté et synchronisé avec succès via Composio !`
        );
        if (!restoredTab) {
          restoredTab = 'accounts';
        }
        window.history.replaceState(
          {},
          '',
          buildUrlWithParams(`${window.location.pathname}${window.location.search}`, {
            tab: restoredTab,
            connected: null,
            composio_error: null,
            toolkit: null,
          })
        );
      } else if (composioErrParam) {
        setConnectMessage(
          `Erreur OAuth Composio (${toolkitErrParam || 'réseau'}) : ${composioErrParam}`
        );
        window.history.replaceState(
          {},
          '',
          buildUrlWithParams(`${window.location.pathname}${window.location.search}`, {
            tab: restoredTab || 'oauth',
            connected: null,
            composio_error: null,
            toolkit: null,
          })
        );
      }
    }

    if (restoredSubTab) {
      setSuperSubTab(restoredSubTab);
    }

    // 2. Synchronous role hydration from localStorage to avoid tab flash
    let initialRole: UserRole = 'client';
    let initialOwner = false;
    try {
      const cachedUser = localStorage.getItem('pulsesocial_user');
      if (cachedUser) {
        const parsed = JSON.parse(cachedUser);
        if (parsed?.role) {
          initialRole = normalizeRole(parsed.role);
          initialOwner = Boolean(parsed.isWorkspaceOwner);
          setUserRole(initialRole);
          setIsWorkspaceOwner(initialOwner);
          if (parsed.features) setUserFeatures(parsed.features);
          setCurrentUser({
            id: parsed.id || parsed.userId || '',
            fullName: parsed.fullName || 'Utilisateur',
            email: parsed.email || '',
            workspaceName: parsed.workspaceName || parsed.workspace?.name || 'Mon Espace',
          });
        }
      }
    } catch {
      // ignore
    }

    if (restoredTab) {
      setActiveTab(restoredTab);
      try {
        sessionStorage.setItem('pulsesocial_settings_tab', restoredTab);
      } catch {
        // ignore
      }
    } else if (initialRole === 'super_admin' || initialRole === 'admin' || initialOwner) {
      setActiveTab('oauth');
    } else {
      setActiveTab('profile');
    }

    // 3. Authoritative verification from /api/auth/me
    fetch('/api/auth/me', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data?.authenticated && data?.user) {
          const r = normalizeRole(data.user.role);
          const ownerFlag = Boolean(data.user.isWorkspaceOwner);
          const feats = (data.user.features || {}) as Partial<Record<FeatureKey, boolean>>;
          setUserRole(r);
          setIsWorkspaceOwner(ownerFlag);
          setUserFeatures(feats);
          setCurrentUser({
            id: data.user.id || '',
            fullName: data.user.fullName || 'Utilisateur',
            email: data.user.email || '',
            workspaceName: data.user.workspace?.name || 'Mon Espace',
          });
          fetchUserWorkspaces();
          if (r === 'super_admin' || r === 'admin' || ownerFlag) {
            fetchAccounts();
            fetchTeamMembers();
            if (r === 'super_admin') {
              fetchAdminOverview();
              fetchAdminTelemetry();
            }
          }
          setActiveTab((prev) => {
            const candidate =
              restoredTab ||
              (prev === 'profile' &&
              initialRole === 'client' &&
              (r === 'super_admin' || r === 'admin' || ownerFlag)
                ? 'oauth'
                : prev);
            const finalTab: SettingsTab = isTabAllowedForRole(candidate, r, ownerFlag, feats)
              ? candidate
              : r === 'super_admin' || r === 'admin' || ownerFlag
                ? 'oauth'
                : 'profile';
            if (typeof window !== 'undefined') {
              try {
                sessionStorage.setItem('pulsesocial_settings_tab', finalTab);
                const syncedUrl = buildUrlWithParams(
                  `${window.location.pathname}${window.location.search}${window.location.hash}`,
                  {
                    tab: finalTab,
                    subtab: finalTab === 'supervision' ? (restoredSubTab || superSubTab) : null,
                  }
                );
                window.history.replaceState({}, '', syncedUrl);
              } catch {
                // ignore
              }
            }
            return finalTab;
          });
        }
      })
      .catch(() => {});

    fetchMfaStatus();
    fetchUserProfile();
    fetch('/api/inbox/calcom', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.success) {
          setCalSyncStatus({
            configured: Boolean(d.configured),
            username: d.username || null,
            count: Array.isArray(d.eventTypes) ? d.eventTypes.length : 0,
          });
          if (d.bookingUrl) {
            setTokens((prev) => ({ ...prev, calComUrl: d.bookingUrl }));
          }
        }
      })
      .catch(() => {});

    try {
      const saved = localStorage.getItem('pulsesocial_manual_tokens');
      if (saved) {
        setTokens((prev) => ({ ...prev, ...JSON.parse(saved) }));
      }
    } catch (e) {
      console.warn('Could not load manual tokens', e);
    }

    const handleOAuthPopupMessage = (event: MessageEvent) => {
      if (event.data?.type === 'COMPOSIO_OAUTH_SUCCESS' || event.data?.type === 'OAUTH_SUCCESS') {
        const accName = event.data.account?.account_name || event.data.platform?.toUpperCase() || 'Réseau';
        setConnectMessage(
          `✓ ${accName} authentifié et synchronisé avec succès via la fenêtre officielle OAuth 2.0 !`
        );
        setConnectingPlatform(null);
        fetchAccounts();
      }
    };

    window.addEventListener('message', handleOAuthPopupMessage);
    return () => window.removeEventListener('message', handleOAuthPopupMessage);
  }, []);

  const handleTestConnection = async () => {
    setPingLoading(true);
    try {
      const res = await fetch('/api/health?test=all');
      const data = await res.json();
      setPingResult(data);
    } catch (err) {
      console.error(err);
    } finally {
      setPingLoading(false);
    }
  };

  // Launch Multi-Tenant Composio Connect Link with automatic callback redirect
  const handleOpenOAuthModal = async (provider: typeof OAUTH_PROVIDERS[0]) => {
    setConnectingPlatform(provider.id);
    setConnectMessage(null);

    try {
      let workspaceId = '';
      try {
        const savedWs = localStorage.getItem('pulsesocial_active_workspace');
        if (savedWs) workspaceId = JSON.parse(savedWs).id || '';
      } catch {
        // ignore
      }

      const res = await fetch('/api/composio/connect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: provider.platform,
          next: '/settings',
          workspaceId: workspaceId || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok || !data.redirectUrl) {
        setConnectMessage(
          `Erreur OAuth : ${data.error || 'Impossible de générer le lien Composio Connect.'}`
        );
        setConnectingPlatform(null);
        return;
      }

      // Direct browser redirect so Composio returns to /api/composio/callback with session cookie
      window.location.href = data.redirectUrl;
    } catch {
      setConnectMessage('Erreur réseau lors de la connexion à la passerelle OAuth 2.0 Composio.');
      setConnectingPlatform(null);
    }
  };

  // Disconnect social account
  const handleDisconnectAccount = async (id: string, name: string) => {
    if (!confirm(`Êtes-vous sûr de vouloir déconnecter le compte ${name} ?`)) return;

    try {
      const res = await fetch(`/api/social/connect?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`Compte ${name} déconnecté.`);
        fetchAccounts();
      } else {
        alert(data.error || 'Impossible de déconnecter ce compte');
      }
    } catch (err) {
      alert('Erreur réseau lors de la déconnexion');
    }
  };

  // Invite team member
  const handleInviteMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteFullName.trim() || !inviteEmail.trim()) return;

    setInviteLoading(true);
    try {
      const res = await fetch('/api/team/members', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: inviteFullName.trim(),
          email: inviteEmail.trim(),
          role: inviteRole,
          ...(inviteWorkspaceId ? { workspaceId: inviteWorkspaceId } : {}),
        }),
      });

      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ Invitation envoyée à ${inviteEmail}`);
        setInviteModalOpen(false);
        setInviteWorkspaceId(null);
        setInviteFullName('');
        setInviteEmail('');
        fetchTeamMembers();
        if (userRole === 'super_admin') fetchAdminOverview();
      } else {
        alert(data.error || 'Erreur lors de l\'invitation');
      }
    } catch (err) {
      alert('Erreur réseau lors de l\'envoi de l\'invitation');
    } finally {
      setInviteLoading(false);
    }
  };

  // Update member role
  const handleUpdateRole = async (userId: string, newRole: any, targetWorkspaceId?: string | null) => {
    try {
      const res = await fetch('/api/team/members', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId,
          role: newRole,
          ...(targetWorkspaceId ? { workspaceId: targetWorkspaceId } : {}),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage('✓ Rôle mis à jour avec succès.');
        fetchTeamMembers();
        if (userRole === 'super_admin') fetchAdminOverview();
      } else {
        alert(data.error || 'Impossible de mettre à jour le rôle');
      }
    } catch (err) {
      alert('Erreur réseau');
    }
  };

  // Open Edit member modal
  const openEditMemberModal = (member: TeamMember & { workspace_id?: string | null }) => {
    setEditingMember(member);
    setEditMemberName(member.full_name || '');
    setEditMemberRole(member.role);
  };

  // Save edited member name + role
  const handleSaveEditedMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingMember || !editMemberName.trim()) return;
    setEditMemberLoading(true);
    try {
      const res = await fetch('/api/team/members', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: editingMember.id,
          fullName: editMemberName.trim(),
          role: editMemberRole,
          ...(editingMember.workspace_id ? { workspaceId: editingMember.workspace_id } : {}),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ Collaborateur ${editMemberName.trim()} mis à jour.`);
        setEditingMember(null);
        fetchTeamMembers();
        if (userRole === 'super_admin') fetchAdminOverview();
      } else {
        alert(data.error || 'Impossible de modifier ce membre');
      }
    } catch {
      alert('Erreur réseau lors de la modification');
    } finally {
      setEditMemberLoading(false);
    }
  };

  // Remove member from workspace
  const handleRemoveMember = async (
    userId: string,
    name: string,
    targetWorkspaceId?: string | null
  ) => {
    if (!confirm(`Voulez-vous vraiment retirer ${name} de l'espace de travail ?`)) return;

    try {
      const wsQuery = targetWorkspaceId ? `&workspaceId=${encodeURIComponent(targetWorkspaceId)}` : '';
      const res = await fetch(`/api/team/members?userId=${encodeURIComponent(userId)}${wsQuery}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ Membre ${name} retiré de l'espace.`);
        fetchTeamMembers();
        if (userRole === 'super_admin') fetchAdminOverview();
      } else {
        alert(data.error || 'Impossible de retirer le membre');
      }
    } catch (err) {
      alert('Erreur réseau');
    }
  };

  // Super-Admin: permanently delete a workspace (and all its data)
  const handleDeleteWorkspace = async (workspaceId: string, workspaceName: string) => {
    if (
      !confirm(
        `Supprimer définitivement l'espace « ${workspaceName} » ainsi que ses publications, comptes et membres associés ?`
      )
    ) {
      return;
    }

    try {
      const res = await fetch(`/api/admin/overview?workspaceId=${encodeURIComponent(workspaceId)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ Espace « ${workspaceName} » supprimé.`);
        fetchAdminOverview();
      } else {
        alert(data.error || "Impossible de supprimer cet espace de travail");
      }
    } catch {
      alert("Erreur réseau lors de la suppression de l'espace");
    }
  };

  // Super-Admin: permanently delete a user account
  const handleDeleteAccount = async (userId: string, name: string) => {
    if (
      !confirm(
        `Supprimer définitivement le compte utilisateur « ${name} » de la plateforme ? Cette action est irréversible.`
      )
    ) {
      return;
    }

    try {
      const res = await fetch(
        `/api/admin/overview?userId=${encodeURIComponent(userId)}&deleteAccount=1`,
        { method: 'DELETE' }
      );
      const data = await res.json();
      if (res.ok && data.success) {
        setConnectMessage(`✓ Compte utilisateur « ${name} » supprimé définitivement.`);
        fetchTeamMembers();
        fetchAdminOverview();
      } else {
        alert(data.error || 'Impossible de supprimer ce compte utilisateur');
      }
    } catch {
      alert('Erreur réseau lors de la suppression du compte');
    }
  };

  const handleSaveTokens = (e: React.FormEvent) => {
    e.preventDefault();
    try {
      localStorage.setItem('pulsesocial_manual_tokens', JSON.stringify(tokens));
    } catch (err) {
      console.warn('Failed to persist manual tokens', err);
    }
    setSavedTokens(true);
    setTimeout(() => setSavedTokens(false), 3000);
  };

  const capabilities = getRoleCapabilities(userRole);
  const isAdminOrSuper = userRole === 'super_admin' || userRole === 'admin';

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-black font-fredoka text-[#1E1B4B] flex items-center gap-2">
            <Settings className="w-6 h-6 text-[#7C3AED]" />
            Paramètres
          </h1>
          <p className="text-xs text-slate-500 font-medium font-jakarta">
            {isAdminOrSuper
              ? 'Réseaux sociaux, équipe, profil et sécurité.'
              : 'Profil personnel et sécurité MFA.'}
          </p>
        </div>
        <span
          data-testid="settings-role-badge"
          className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border self-start sm:self-auto ${ROLE_BADGE_STYLES[userRole]}`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>{ROLE_LABELS[userRole]}</span>
        </span>
      </div>

      {/* Role-Filtered Tabs */}
      <div className="flex items-center gap-1 sm:gap-2 border-b border-violet-100 pb-px overflow-x-auto scrollbar-thin scrollbar-thumb-violet-200">
        {(capabilities.canManageSocialAccounts || (userRole === 'client' && isWorkspaceOwner)) && (
          <>
            <button
              type="button"
              onClick={() => handleSelectTab('oauth')}
              className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold font-jakarta border-b-2 whitespace-nowrap transition-all cursor-pointer ${activeTab === 'oauth'
                ? 'border-[#7C3AED] text-[#7C3AED] font-bold'
                : 'border-transparent text-slate-500 hover:text-[#1E1B4B]'
                }`}
            >
              <Zap className="w-4 h-4 text-emerald-500 shrink-0" />
              <span>OAuth 1-Clic</span>
            </button>
            <button
              type="button"
              onClick={() => handleSelectTab('accounts')}
              className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold font-jakarta border-b-2 whitespace-nowrap transition-all cursor-pointer ${activeTab === 'accounts'
                ? 'border-[#7C3AED] text-[#7C3AED] font-bold'
                : 'border-transparent text-slate-500 hover:text-[#1E1B4B]'
                }`}
            >
              <Share2 className="w-4 h-4 shrink-0" />
              <span>Comptes ({accounts.length})</span>
            </button>
          </>
        )}

        {(capabilities.canManageTeam || (userRole === 'client' && isWorkspaceOwner && userFeatures.team_management)) && (
          <button
            type="button"
            onClick={() => handleSelectTab('team')}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold font-jakarta border-b-2 whitespace-nowrap transition-all cursor-pointer ${activeTab === 'team'
              ? 'border-[#7C3AED] text-[#7C3AED] font-bold'
              : 'border-transparent text-slate-500 hover:text-[#1E1B4B]'
              }`}
          >
            <Users className="w-4 h-4 shrink-0" />
            <span>Équipe ({teamMembers.length})</span>
          </button>
        )}

        {userRole === 'super_admin' && (
          <button
            type="button"
            data-testid="tab-supervision"
            onClick={() => {
              handleSelectTab('supervision');
              fetchAdminOverview();
            }}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold font-jakarta border-b-2 whitespace-nowrap transition-all cursor-pointer ${activeTab === 'supervision'
              ? 'border-[#7C3AED] text-[#7C3AED] font-bold'
              : 'border-transparent text-slate-500 hover:text-[#1E1B4B]'
              }`}
          >
            <Shield className="w-4 h-4 text-purple-600 shrink-0" />
            <span>Supervision Globale</span>
          </button>
        )}

        <button
          type="button"
          data-testid="tab-profile"
          onClick={() => handleSelectTab('profile')}
          className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold font-jakarta border-b-2 whitespace-nowrap transition-all cursor-pointer ${activeTab === 'profile'
            ? 'border-[#7C3AED] text-[#7C3AED] font-bold'
            : 'border-transparent text-slate-500 hover:text-[#1E1B4B]'
            }`}
        >
          <UserCheck className="w-4 h-4 shrink-0" />
          <span>Mon Profil</span>
        </button>

        <button
          type="button"
          data-testid="tab-security"
          onClick={() => handleSelectTab('security')}
          className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold font-jakarta border-b-2 whitespace-nowrap transition-all cursor-pointer ${activeTab === 'security'
            ? 'border-[#7C3AED] text-[#7C3AED] font-bold'
            : 'border-transparent text-slate-500 hover:text-[#1E1B4B]'
            }`}
        >
          <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>Sécurité &amp; MFA</span>
        </button>

        {capabilities.canManageManualTokens && (
          <button
            type="button"
            onClick={() => handleSelectTab('tokens')}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold font-jakarta border-b-2 whitespace-nowrap transition-all cursor-pointer ${activeTab === 'tokens'
              ? 'border-[#7C3AED] text-[#7C3AED] font-bold'
              : 'border-transparent text-slate-500 hover:text-[#1E1B4B]'
              }`}
          >
            <Lock className="w-4 h-4 shrink-0" />
            <span>Tokens Manuels</span>
          </button>
        )}

        {capabilities.canTestInfrastructure && (
          <button
            type="button"
            onClick={() => handleSelectTab('api')}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2 text-xs font-semibold font-jakarta border-b-2 whitespace-nowrap transition-all cursor-pointer ${activeTab === 'api'
              ? 'border-[#7C3AED] text-[#7C3AED] font-bold'
              : 'border-transparent text-slate-500 hover:text-[#1E1B4B]'
              }`}
          >
            <Key className="w-4 h-4 shrink-0" />
            <span>Supabase &amp; IA</span>
          </button>
        )}
      </div>

      {/* Feedback Alert */}
      {connectMessage && (
        <div
          className={`p-3.5 rounded-2xl text-xs flex items-center justify-between animate-in fade-in font-jakarta border ${connectMessage.startsWith('Erreur') || connectMessage.startsWith('⚠️')
            ? 'bg-rose-50 border-rose-200 text-rose-800'
            : 'bg-emerald-50 border-emerald-200 text-emerald-800'
            }`}
        >
          <div className="flex items-center gap-2">
            <CheckCircle2
              className={`w-4 h-4 shrink-0 ${connectMessage.startsWith('Erreur') || connectMessage.startsWith('⚠️')
                ? 'text-rose-600'
                : 'text-emerald-600'
                }`}
            />
            <span>{connectMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setConnectMessage(null)}
            className="text-slate-400 hover:text-slate-700 text-xs cursor-pointer"
          >
            Fermer
          </button>
        </div>
      )}

      {/* TAB 0: 1-CLIC OAUTH 2.0 CONNECT */}
      {activeTab === 'oauth' && (
        <div className="space-y-5">
          <div className="p-6 bg-white border border-violet-100 rounded-3xl space-y-2 shadow-sm font-jakarta">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-xs font-bold font-jakarta">
                <Zap className="w-3.5 h-3.5 text-emerald-600" />
                Passerelle OAuth 2.0 Unifiée (Composio • Nouvelle Fenêtre Officielle)
              </span>
              <span className="text-[11px] text-slate-400 font-jakarta">Fenêtre Pop-up Externe OAuth 2.0 • Tokens Chiffrés Supabase</span>
            </div>
            <h3 className="text-lg font-bold font-fredoka text-[#1E1B4B]">
              Connectez vos réseaux sociaux en 1 clic (Fenêtre OAuth Officielle)
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed max-w-2xl font-jakarta">
              Cliquez sur un réseau ci-dessous : une <strong>nouvelle fenêtre d&apos;authentification officielle (OAuth 2.0 via Composio)</strong> s&apos;ouvre pour vous permettre de saisir vos identifiants directement sur la plateforme et d&apos;autoriser PulseSocial en toute sécurité.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {OAUTH_PROVIDERS.map((prov) => {
              const isConnected = accounts.some((a) => a.platform === prov.platform);
              const isProcessing = connectingPlatform === prov.id;

              return (
                <div
                  key={prov.id}
                  className="p-5 flex flex-col justify-between space-y-4 hover:border-[#7C3AED]/40 transition-all bg-white border border-violet-100 rounded-2xl shadow-sm font-jakarta"
                >
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <div className={`w-10 h-10 rounded-xl bg-gradient-to-tr ${prov.color} flex items-center justify-center font-black text-white text-xs shadow-md`}>
                        {prov.name.slice(0, 2).toUpperCase()}
                      </div>
                      {isConnected ? (
                        <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                          <Check className="w-3 h-3 text-emerald-600" /> Connecté
                        </span>
                      ) : (
                        <span className="text-[10px] text-slate-400">Prêt</span>
                      )}
                    </div>

                    <h4 className="font-bold font-fredoka text-sm text-[#1E1B4B]">{prov.name}</h4>
                    <p className="text-xs text-slate-500 leading-relaxed font-jakarta">{prov.description}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenOAuthModal(prov)}
                    disabled={isProcessing}
                    className={`w-full py-2.5 px-3.5 rounded-xl font-bold font-jakarta text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${isConnected
                      ? 'bg-violet-50 hover:bg-violet-100 text-[#7C3AED] border border-violet-200/60'
                      : 'bg-[#7C3AED] hover:bg-[#6D28D9] text-white shadow-lg shadow-violet-600/25 active:scale-98'
                      }`}
                  >
                    {isProcessing ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Autorisation OAuth en cours...</span>
                      </>
                    ) : isConnected ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Reconfigurer / Reconnecter</span>
                      </>
                    ) : (
                      <>
                        <Zap className="w-3.5 h-3.5 text-amber-300" />
                        <span>Connecter en 1 Clic</span>
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 1: ACCOUNTS LIST */}
      {activeTab === 'accounts' && (
        <div className="pulse-card p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h3 className="font-bold text-sm text-slate-900">
                Comptes connectés ({accounts.length})
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Profils synchronisés avec vos réseaux sociaux.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleSyncComposioAccounts}
                disabled={syncingAccounts}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold border border-slate-200 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAccounts ? 'animate-spin' : ''}`} />
                <span>{syncingAccounts ? 'Synchronisation...' : 'Synchroniser les profils'}</span>
              </button>
              <button
                type="button"
                onClick={() => handleSelectTab('oauth')}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-500 transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Connecter un compte</span>
              </button>
            </div>
          </div>

          {accounts.length === 0 ? (
            <div className="text-center py-12 space-y-3">
              <Share2 className="w-12 h-12 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-500">
                Aucun compte connecté.
              </p>
              <button
                type="button"
                onClick={() => handleSelectTab('oauth')}
                className="px-4 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-500 cursor-pointer"
              >
                Connecter en 1 Clic
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {accounts.map((acc) => (
                <div
                  key={acc.id}
                  className="flex items-center justify-between p-4 rounded-2xl bg-white border border-slate-200 hover:border-violet-200 shadow-xs transition-all"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <img
                      src={acc.avatar_url || '/flyers/tech-saas.svg'}
                      alt={acc.account_name}
                      className="w-10 h-10 rounded-full object-cover ring-2 ring-violet-100 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h4 className="font-bold text-xs text-slate-900 truncate">
                          {acc.account_name}
                        </h4>
                        <span className="text-[9px] uppercase font-bold px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-200 shrink-0">
                          {acc.platform}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 truncate">{acc.username}</p>
                      <span className="text-[10px] text-slate-400 mt-0.5 block">
                        {(acc.followers_count || 0).toLocaleString()} abonnés
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-2 shrink-0 ml-2">
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                      <Check className="w-3 h-3" /> Actif
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDisconnectAccount(acc.id, acc.account_name)}
                      className="inline-flex items-center gap-1 text-rose-600 hover:text-rose-700 hover:bg-rose-50 text-[10px] font-semibold px-2 py-1 rounded-lg border border-rose-200 transition-colors cursor-pointer"
                      title="Déconnecter / Révoquer ce compte"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>Révoquer</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: TEAM & ROLES (REAL DATABASE CRUD) */}
      {activeTab === 'team' && (
        <div className="pulse-card p-6 space-y-5">
          {/* Active Workspace & Free Plan Workflow Switcher */}
          <div className="p-4 rounded-2xl bg-violet-50/70 border border-violet-200 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-extrabold text-[#1E1B4B] flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#7C3AED]" />
                  <span>Workspace &amp; Workflow d&apos;Équipe actif</span>
                  <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-white text-[#7C3AED] border border-violet-200">
                    Plan {(userWorkspaces.find((w) => w.id === activeWorkspaceId)?.plan || 'free').toUpperCase()}
                  </span>
                </h4>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Créez un workspace gratuit pour votre workflow solo ou collaboratif et invitez votre équipe.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {userWorkspaces.length > 1 && (
                  <select
                    value={activeWorkspaceId}
                    onChange={(e) => handleSwitchWorkspace(e.target.value)}
                    disabled={workspaceSaving}
                    className="px-3 py-1.5 rounded-xl bg-white border border-violet-200 text-xs font-bold text-slate-800"
                  >
                    {userWorkspaces.map((ws) => (
                      <option key={ws.id} value={ws.id}>
                        {ws.name} ({ws.plan.toUpperCase()})
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setWorkspaceFormOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white hover:bg-violet-100 text-[#7C3AED] border border-violet-300 text-xs font-bold cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Nouveau Workspace / Workflow</span>
                </button>
              </div>
            </div>

            {workspaceFormOpen && (
              <form onSubmit={handleCreateWorkspace} className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-violet-200/70">
                <input
                  type="text"
                  required
                  minLength={2}
                  value={newWorkspaceName}
                  onChange={(e) => setNewWorkspaceName(e.target.value)}
                  placeholder="Nom de votre espace ou équipe (ex: Studio Marketing)"
                  className="sm:col-span-1 px-3 py-2 rounded-xl border border-violet-200 bg-white text-xs text-slate-900"
                />
                <select
                  value={newWorkflowMode}
                  onChange={(e) => setNewWorkflowMode(e.target.value as 'solo' | 'team' | 'agency')}
                  className="px-3 py-2 rounded-xl border border-violet-200 bg-white text-xs text-slate-900"
                >
                  <option value="team">Workflow Équipe (Collaboratif — Plan Free)</option>
                  <option value="solo">Workflow Personnel Solo (Plan Free)</option>
                  <option value="agency">Workflow Multi-Marques (Plan Free)</option>
                </select>
                <button
                  type="submit"
                  disabled={workspaceSaving}
                  className="px-4 py-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {workspaceSaving ? 'Création...' : 'Créer en Plan Free'}
                </button>
              </form>
            )}
          </div>

          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div>
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-violet-600" />
                Membres & Rôles de l&apos;Espace de Travail ({teamMembers.length})
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Gérez les permissions de publication, les rôles (Admin, Manager, Éditeur, Client) et les accès à votre Supabase.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setInviteModalOpen(true)}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-600 text-white text-xs font-bold hover:bg-violet-500 transition-colors cursor-pointer shadow-md shadow-violet-600/20"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Inviter un collaborateur</span>
            </button>
          </div>

          {teamLoading ? (
            <div className="py-8 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
              <span>Chargement des membres...</span>
            </div>
          ) : teamMembers.length === 0 ? (
            <p className="text-xs text-slate-400 italic py-4">Aucun membre enregistré.</p>
          ) : (
            <div className="space-y-3">
              {teamMembers.map((m) => {
                const isSuperAdmin = m.role === 'super_admin';
                return (
                  <div
                    key={m.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between p-4 rounded-2xl bg-white border border-slate-200 shadow-xs hover:border-violet-200 transition-colors gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <div className="w-9 h-9 rounded-full bg-violet-100 border border-violet-200 flex items-center justify-center text-violet-700 font-bold text-xs uppercase">
                        {m.full_name ? m.full_name.slice(0, 2) : 'US'}
                      </div>
                      <div>
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-bold text-xs text-slate-900">{m.full_name}</p>
                          {m.is_lifetime_free && (
                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                              LIFETIME FREE
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-500">{m.email}</p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                      {isSuperAdmin ? (
                        <span className="text-xs font-bold text-emerald-700 px-3 py-1 rounded-xl bg-emerald-50 border border-emerald-200">
                          Super-Admin (Propriétaire)
                        </span>
                      ) : (
                        <select
                          value={m.role}
                          onChange={(e) => handleUpdateRole(m.id, e.target.value)}
                          className="px-2.5 py-1.5 text-xs rounded-xl border border-slate-300 bg-slate-50 text-slate-800 font-medium cursor-pointer focus:outline-none focus:border-violet-500"
                        >
                          <option value="admin">Admin</option>
                          <option value="manager">Manager</option>
                          <option value="editor">Éditeur</option>
                          <option value="client">Client (Lecture seule)</option>
                        </select>
                      )}

                      {!isSuperAdmin && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEditMemberModal(m)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 text-[11px] font-semibold transition-colors cursor-pointer"
                            title="Modifier ce membre"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Modifier</span>
                          </button>
                          {m.id !== currentUser.id && (
                            <button
                              type="button"
                              onClick={() => handleRemoveMember(m.id, m.full_name)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-semibold transition-colors cursor-pointer"
                              title="Retirer ce membre"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>Retirer</span>
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: MANUAL TOKENS */}
      {activeTab === 'tokens' && (
        <form onSubmit={handleSaveTokens} className="pulse-card p-6 space-y-5">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200">
            <div>
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-violet-600" />
                Saisie Manuelle de Tokens Développeurs (Mode Avancé)
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Optionnel : pour injecter directement vos jetons d&apos;accès personnalisés générés depuis Meta for Developers ou Twitter Developer Portal.
              </p>
            </div>
            <button
              type="submit"
              className={`flex items-center gap-2 px-4 py-2 rounded-xl text-white text-xs font-bold transition-all shadow-md cursor-pointer ${savedTokens ? 'bg-emerald-600 shadow-emerald-600/30' : 'bg-violet-600 hover:bg-violet-500 shadow-violet-600/30'
                }`}
            >
              {savedTokens ? <CheckCircle2 className="w-4 h-4" /> : <Save className="w-4 h-4" />}
              <span>{savedTokens ? 'Tokens Enregistrés !' : 'Enregistrer les Tokens'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2 p-4 rounded-2xl bg-violet-50/80 border border-violet-200">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-violet-950 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  Passerelle OAuth 2.0 Composio
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                  Sécurisé Serveur
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                Connexion OAuth 2.0 unifiée 1-clic pour vos réseaux sociaux. La clé secrète est gérée exclusivement via les variables d&apos;environnement Vercel (<code className="text-violet-700 font-mono text-[10px]">COMPOSIO_API_KEY</code>) avec zéro exposition client.
              </p>
            </div>

            <div className="space-y-2 p-4 rounded-2xl bg-cyan-50/80 border border-cyan-200">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-cyan-950 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                  Passerelle SasPay (Mobile Money &amp; Cartes XOF)
                </span>
                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                  Sécurisé Serveur
                </span>
              </div>
              <p className="text-[11px] text-slate-600 leading-snug">
                Paiements Wave, Orange Money, MTN MoMo, Moov et cartes bancaires. Les secrets (<code className="text-cyan-700 font-mono text-[10px]">SASPAY_API_KEY</code> et <code className="text-cyan-700 font-mono text-[10px]">SASPAY_WEBHOOK_SECRET</code>) sont protégés exclusivement côté serveur et ne transitent jamais dans le navigateur.
              </p>
            </div>

            <div className="space-y-3 p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 md:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-extrabold text-emerald-950 flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  Agenda Cal.com API v2 (Prise de RDV automatique dans /inbox)
                </label>
                <span className="text-[10px] font-bold px-2.5 py-0.5 rounded-full bg-white text-emerald-700 border border-emerald-200">
                  {calSyncStatus.configured
                    ? `Connecté${calSyncStatus.username ? ` (@${calSyncStatus.username})` : ''} • ${calSyncStatus.count} événement(s)`
                    : 'Non connecté'}
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="password"
                  placeholder="Clé API Cal.com v2 (cal_live_...)"
                  value={calApiKeyInput}
                  onChange={(e) => setCalApiKeyInput(e.target.value)}
                  className="w-full text-xs p-2.5 rounded-xl border border-emerald-200 bg-white text-slate-900 focus:outline-none focus:border-emerald-500 font-mono"
                />
                <input
                  type="url"
                  placeholder="https://cal.com/votre-entreprise/15min"
                  value={tokens.calComUrl}
                  onChange={(e) => setTokens({ ...tokens, calComUrl: e.target.value })}
                  className="w-full text-xs p-2.5 rounded-xl border border-emerald-200 bg-white text-slate-900 focus:outline-none focus:border-emerald-500 font-mono"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={handleSaveCalCom}
                  disabled={calSaving}
                  className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {calSaving ? 'Connexion Cal.com v2...' : 'Connecter & Synchroniser Cal.com'}
                </button>
              </div>
            </div>

            <div className="space-y-1.5 p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-pink-500" />
                  Meta Graph Access Token (Instagram & Facebook)
                </label>
                <button
                  type="button"
                  onClick={() => toggleTokenVisibility('meta')}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  title="Afficher/Masquer"
                >
                  {showTokens['meta'] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <input
                type={showTokens['meta'] ? 'text' : 'password'}
                placeholder="EAA..."
                value={tokens.metaToken}
                onChange={(e) => setTokens({ ...tokens, metaToken: e.target.value })}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500 font-mono"
              />
            </div>

            <div className="space-y-1.5 p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-sky-400" />
                  X (Twitter) Bearer Token / API Key
                </label>
                <button
                  type="button"
                  onClick={() => toggleTokenVisibility('x')}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  title="Afficher/Masquer"
                >
                  {showTokens['x'] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <input
                type={showTokens['x'] ? 'text' : 'password'}
                placeholder="AAAA..."
                value={tokens.xBearerToken}
                onChange={(e) => setTokens({ ...tokens, xBearerToken: e.target.value })}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500 font-mono"
              />
            </div>

            <div className="space-y-1.5 p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-blue-600" />
                  LinkedIn Member / Page Access Token
                </label>
                <button
                  type="button"
                  onClick={() => toggleTokenVisibility('linkedin')}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  title="Afficher/Masquer"
                >
                  {showTokens['linkedin'] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <input
                type={showTokens['linkedin'] ? 'text' : 'password'}
                placeholder="AQX..."
                value={tokens.linkedInToken}
                onChange={(e) => setTokens({ ...tokens, linkedInToken: e.target.value })}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500 font-mono"
              />
            </div>

            <div className="space-y-1.5 p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  TikTok Content Posting API Token
                </label>
                <button
                  type="button"
                  onClick={() => toggleTokenVisibility('tiktok')}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  title="Afficher/Masquer"
                >
                  {showTokens['tiktok'] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <input
                type={showTokens['tiktok'] ? 'text' : 'password'}
                placeholder="act.example..."
                value={tokens.tiktokToken}
                onChange={(e) => setTokens({ ...tokens, tiktokToken: e.target.value })}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500 font-mono"
              />
            </div>

            <div className="space-y-1.5 p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" />
                  WhatsApp Business Cloud API Token (Bearer)
                </label>
                <button
                  type="button"
                  onClick={() => toggleTokenVisibility('whatsapp')}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  title="Afficher/Masquer"
                >
                  {showTokens['whatsapp'] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <input
                type={showTokens['whatsapp'] ? 'text' : 'password'}
                placeholder="EAABw..."
                value={tokens.whatsappToken}
                onChange={(e) => setTokens({ ...tokens, whatsappToken: e.target.value })}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500 font-mono"
              />
            </div>

            <div className="space-y-1.5 p-4 rounded-2xl bg-slate-900/60 border border-slate-800">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-white flex items-center gap-2">
                  <span className="w-2 h-2 rounded-full bg-teal-400" />
                  WhatsApp Phone Number ID
                </label>
                <button
                  type="button"
                  onClick={() => toggleTokenVisibility('whatsappPhone')}
                  className="text-slate-400 hover:text-white text-xs cursor-pointer"
                  title="Afficher/Masquer"
                >
                  {showTokens['whatsappPhone'] ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
              <input
                type={showTokens['whatsappPhone'] ? 'text' : 'password'}
                placeholder="1045239928..."
                value={tokens.whatsappPhoneId}
                onChange={(e) => setTokens({ ...tokens, whatsappPhoneId: e.target.value })}
                className="w-full text-xs p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white focus:outline-none focus:border-violet-500 font-mono"
              />
            </div>
          </div>
        </form>
      )}

      {/* TAB 4: API, GEMINI & SUPABASE */}
      {activeTab === 'api' && (
        <div className="pulse-card p-6 space-y-5">
          <div className="pb-3 border-b border-slate-200">
            <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-emerald-600" />
              Moteur IA Gemini & Base de Données
            </h3>
            <p className="text-xs text-slate-500 font-medium">
              Génère automatiquement les légendes, réécritures multi-canaux et réponses intelligentes.
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <div>
                <p className="font-bold text-xs text-emerald-300">
                  Clé d&apos;API Gemini connectée et opérationnelle
                </p>
                <p className="text-[10px] text-emerald-400">
                  Modèles : gemini-3.5-flash-lite (Texte) &amp; gemini-3.1-flash-live-preview (Vocal Audio-to-Audio Live) • Variables d&apos;environnement serveur sécurisées
                </p>
              </div>
            </div>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500 text-slate-950">
              Actif
            </span>
          </div>

          <div className="p-4 rounded-2xl bg-slate-900 border border-violet-500/40 space-y-2 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-violet-300" />
                <p className="font-bold text-xs text-white">
                  Base de données Supabase PostgreSQL
                </p>
              </div>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/30 text-violet-100 border border-violet-400/40">
                SSL Actif
              </span>
            </div>
            <p className="text-[11px] font-mono text-slate-200">
              Projet : https://••••••••.supabase.co • Schéma complet avec RLS (Row Level Security) activé sur 14 tables
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-slate-900/80 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <p className="font-bold text-xs text-white flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-400" />
                Vérification du Pipeline & Diagnostic Latence
              </p>
              <p className="text-[11px] text-slate-400">
                Teste en direct la connectivité Supabase PostgreSQL et l&apos;accès à l&apos;API Gemini.
              </p>
            </div>
            <button
              type="button"
              onClick={handleTestConnection}
              disabled={pingLoading}
              className="flex items-center gap-2 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold transition-all shadow-md cursor-pointer disabled:opacity-50"
            >
              {pingLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
              <span>{pingLoading ? 'Test en cours...' : 'Tester la connexion Supabase & IA'}</span>
            </button>
          </div>

          {pingResult && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 animate-in fade-in">
              <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs">
                <span className="font-bold text-emerald-400 flex items-center gap-1.5">
                  <Check className="w-3.5 h-3.5" /> Supabase DB : Connecté ({pingResult.supabase.latencyMs} ms)
                </span>
                <p className="text-[10px] text-slate-400 mt-0.5">Tables vérifiées, accès instantané.</p>
              </div>
              <div className="p-3.5 rounded-xl bg-violet-500/10 border border-violet-500/20 text-xs">
                <span className="font-bold text-violet-300 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-violet-400" /> Moteur Gemini : {pingResult.ai.status.toUpperCase()}
                </span>
                <p className="text-[10px] text-slate-400 mt-0.5">Modèle : {pingResult.ai.model} opérationnel.</p>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB: MON PROFIL COMPLET & MODIFIABLE */}
      {activeTab === 'profile' && (
        <form
          onSubmit={handleSaveProfile}
          className="p-6 rounded-3xl bg-white border border-violet-100 shadow-sm space-y-6 font-jakarta"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div className="flex items-center gap-3">
              {profileForm.avatarUrl ? (
                <img
                  src={profileForm.avatarUrl}
                  alt={profileForm.fullName || currentUser.fullName}
                  className="w-12 h-12 rounded-2xl object-cover ring-2 ring-violet-200"
                />
              ) : (
                <div className="w-12 h-12 rounded-2xl bg-gradient-to-tr from-[#6366F1] to-[#EC4899] text-white font-black flex items-center justify-center text-sm shadow-sm">
                  {(profileForm.fullName || currentUser.fullName || 'PS').slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <h3 className="font-bold text-sm text-[#1E1B4B] flex items-center gap-2">
                  <span>Mon Profil</span>
                  <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full border ${ROLE_BADGE_STYLES[userRole]}`}>
                    {ROLE_LABELS[userRole]}
                  </span>
                </h3>
                <p className="text-xs text-slate-500">{currentUser.email}</p>
              </div>
            </div>

            <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-50 hover:bg-violet-100 text-violet-700 border border-violet-200 text-xs font-bold cursor-pointer">
              {avatarUploading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
              <span>{avatarUploading ? 'Import...' : 'Changer la photo'}</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={handleUploadAvatar}
                className="hidden"
              />
            </label>
          </div>

          {profileLoading ? (
            <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-500">
              <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
              <span>Chargement du profil...</span>
            </div>
          ) : (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Nom complet *</label>
                  <input
                    type="text"
                    required
                    value={profileForm.fullName}
                    onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Adresse e-mail</label>
                  <input
                    type="email"
                    disabled
                    value={currentUser.email}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-100 text-xs text-slate-500 cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Téléphone / WhatsApp</label>
                  <input
                    type="tel"
                    placeholder="+225 07 00 00 00 00"
                    value={profileForm.phone}
                    onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Poste / Fonction</label>
                  <input
                    type="text"
                    placeholder="Ex: Community Manager, Fondateur..."
                    value={profileForm.jobTitle}
                    onChange={(e) => setProfileForm({ ...profileForm, jobTitle: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Pays</label>
                  <input
                    type="text"
                    value={profileForm.country}
                    onChange={(e) => setProfileForm({ ...profileForm, country: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Fuseau horaire</label>
                  <select
                    value={profileForm.timezone}
                    onChange={(e) => setProfileForm({ ...profileForm, timezone: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                  >
                    <option value="Africa/Abidjan">Africa/Abidjan (GMT)</option>
                    <option value="Africa/Dakar">Africa/Dakar (GMT)</option>
                    <option value="Africa/Douala">Africa/Douala (WAT)</option>
                    <option value="Europe/Paris">Europe/Paris (CET)</option>
                    <option value="UTC">UTC</option>
                  </select>
                </div>

                {isAdminOrSuper && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Nom de l&apos;espace de travail
                    </label>
                    <input
                      type="text"
                      value={profileForm.workspaceName}
                      onChange={(e) => setProfileForm({ ...profileForm, workspaceName: e.target.value })}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                    />
                  </div>
                )}

                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">Bio / Présentation</label>
                  <textarea
                    rows={3}
                    maxLength={500}
                    placeholder="Quelques mots sur votre activité..."
                    value={profileForm.bio}
                    onChange={(e) => setProfileForm({ ...profileForm, bio: e.target.value })}
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                  />
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 space-y-3">
                <h4 className="text-xs font-extrabold text-[#1E1B4B] flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-violet-600" />
                  <span>Sécurité du mot de passe (optionnel)</span>
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {profileForm.hasPassword && (
                    <div>
                      <label className="block text-[11px] font-bold text-slate-600 mb-1">
                        Mot de passe actuel
                      </label>
                      <input
                        type="password"
                        value={profileForm.currentPassword}
                        onChange={(e) => setProfileForm({ ...profileForm, currentPassword: e.target.value })}
                        placeholder="••••••••"
                        className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Nouveau mot de passe
                    </label>
                    <input
                      type="password"
                      minLength={8}
                      value={profileForm.newPassword}
                      onChange={(e) => setProfileForm({ ...profileForm, newPassword: e.target.value })}
                      placeholder="Min. 8 caractères"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold text-slate-600 mb-1">
                      Confirmer le mot de passe
                    </label>
                    <input
                      type="password"
                      minLength={8}
                      value={profileForm.confirmPassword}
                      onChange={(e) => setProfileForm({ ...profileForm, confirmPassword: e.target.value })}
                      placeholder="Répéter le mot de passe"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs text-slate-900 focus:outline-none focus:border-violet-500 focus:bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-50"
                >
                  {profileSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>{profileSaving ? 'Enregistrement...' : 'Enregistrer mon profil'}</span>
                </button>
              </div>
            </>
          )}

          {/* Personal / Team Free Workspace Creator */}
          <div className="pt-4 border-t border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-xs font-extrabold text-[#1E1B4B] flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-[#7C3AED]" />
                  <span>Mes Espaces &amp; Workflows d&apos;Équipe ({userWorkspaces.length || 1})</span>
                </h4>
                <p className="text-[11px] text-slate-500">
                  Chaque nouvel inscrit dispose d&apos;un plan Free pour créer son workflow et inviter son équipe.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWorkspaceFormOpen((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-violet-50 hover:bg-violet-100 text-[#7C3AED] border border-violet-200 text-xs font-bold cursor-pointer"
              >
                + Créer un workspace Free
              </button>
            </div>
            {userWorkspaces.length > 1 && (
              <div className="flex flex-wrap gap-2">
                {userWorkspaces.map((ws) => (
                  <button
                    key={ws.id}
                    type="button"
                    onClick={() => handleSwitchWorkspace(ws.id)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
                      ws.id === activeWorkspaceId
                        ? 'bg-[#7C3AED] text-white border-[#7C3AED]'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:border-violet-300'
                    }`}
                  >
                    {ws.name} • {ws.plan.toUpperCase()}
                  </button>
                ))}
              </div>
            )}
          </div>
        </form>
      )}

      {/* TAB: SÉCURITÉ & MFA (TOTP AUTHENTICATOR) */}
      {activeTab === 'security' && (
        <div className="p-6 rounded-3xl bg-white border border-violet-100 shadow-sm space-y-6 font-jakarta">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
            <div>
              <h3 className="font-bold text-sm text-[#1E1B4B] flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                Sécurité &amp; Double Authentification (MFA / TOTP)
              </h3>
              <p className="text-xs text-slate-500">
                Protégez votre compte avec Google Authenticator ou Authy (norme RFC 6238 / Supabase AAL2).
              </p>
            </div>
            <span
              data-testid="mfa-aal-badge"
              className={`inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full border ${mfaCurrentLevel === 'aal2'
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Niveau d&apos;assurance : {mfaCurrentLevel.toUpperCase()}</span>
            </span>
          </div>

          {mfaError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{mfaError}</span>
            </div>
          )}

          {/* Active Verified Factors List */}
          {mfaFactors.filter((f) => f.status === 'verified').length > 0 ? (
            <div className="space-y-3">
              <h4 className="text-xs font-bold text-slate-700">Facteurs Authenticator actifs :</h4>
              {mfaFactors
                .filter((f) => f.status === 'verified')
                .map((factor) => (
                  <div
                    key={factor.id}
                    className="p-4 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                      <div>
                        <p className="text-xs font-extrabold text-slate-900">{factor.friendly_name}</p>
                        <p className="text-[11px] text-emerald-700">
                          TOTP 6 chiffres actif • Protection RLS AAL2 activée
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      data-testid="settings-mfa-unenroll"
                      onClick={() => handleUnenrollTotp(factor.id)}
                      disabled={mfaLoading}
                      className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                    >
                      Désactiver
                    </button>
                  </div>
                ))}
            </div>
          ) : !enrollingSecret ? (
            <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-extrabold text-slate-900">
                  Aucun facteur TOTP configuré sur ce compte
                </p>
                <p className="text-[11px] text-slate-600">
                  {capabilities.requiresMfa
                    ? 'Recommandation Critique : votre rôle Administrateur requiert l’activation de la double authentification TOTP.'
                    : 'Activez un code temporaire à 6 chiffres pour renforcer la sécurité de vos accès.'}
                </p>
              </div>
              <button
                type="button"
                data-testid="settings-mfa-enroll-btn"
                onClick={handleEnrollTotp}
                disabled={mfaLoading}
                className="px-4 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold shadow-md cursor-pointer shrink-0 disabled:opacity-50"
              >
                {mfaLoading ? 'Initialisation...' : 'Activer TOTP (QR Code)'}
              </button>
            </div>
          ) : (
            <form onSubmit={handleVerifyTotp} className="p-5 rounded-2xl bg-slate-50 border border-violet-200 space-y-4">
              <div className="flex flex-col sm:flex-row items-center gap-6">
                {enrollingQr && (
                  <div
                    data-testid="settings-mfa-qr"
                    className="p-4 bg-white rounded-2xl border border-slate-200 shadow-xs shrink-0 flex items-center justify-center"
                    dangerouslySetInnerHTML={{ __html: enrollingQr }}
                  />
                )}
                <div className="space-y-3 flex-1 min-w-0">
                  <h4 className="text-xs font-extrabold text-slate-900">
                    1. Scannez ce QR Code avec Google Authenticator ou Authy
                  </h4>
                  <p className="text-[11px] text-slate-600">
                    Ou copiez manuellement la clé de configuration Base32 dans votre application :
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <code
                      data-testid="settings-mfa-secret"
                      className="inline-block px-3 py-2 rounded-xl bg-violet-100 text-[#1E1B4B] font-mono text-xs font-black tracking-wider select-all break-all"
                    >
                      {enrollingSecret.match(/.{1,4}/g)?.join(' ') || enrollingSecret}
                    </code>
                    <button
                      type="button"
                      data-testid="settings-mfa-copy-secret"
                      onClick={() => {
                        navigator.clipboard.writeText(enrollingSecret);
                        setCopiedMfaSecret(true);
                        setTimeout(() => setCopiedMfaSecret(false), 2500);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-violet-50 text-violet-700 border border-violet-200 text-xs font-bold shadow-2xs cursor-pointer"
                    >
                      {copiedMfaSecret ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedMfaSecret ? 'Clé copiée !' : 'Copier la clé'}</span>
                    </button>
                    {enrollingUri && (
                      <button
                        type="button"
                        onClick={() => {
                          navigator.clipboard.writeText(enrollingUri);
                          setCopiedMfaUri(true);
                          setTimeout(() => setCopiedMfaUri(false), 2500);
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 text-xs font-semibold cursor-pointer"
                      >
                        {copiedMfaUri ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <ExternalLink className="w-3.5 h-3.5" />}
                        <span>{copiedMfaUri ? 'Lien copié !' : 'Copier le lien otpauth'}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-3 border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
                <div className="flex-1">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    2. Entrez le code à 6 chiffres généré pour confirmer :
                  </label>
                  <input
                    type="text"
                    data-testid="settings-mfa-code"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000"
                    className="w-full px-4 py-2.5 rounded-xl border border-slate-300 bg-white font-mono text-sm font-black tracking-widest text-slate-900 focus:outline-none focus:border-[#7C3AED]"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEnrollingQr(null);
                      setEnrollingSecret(null);
                      setEnrollingUri(null);
                      setEnrollingFactorId(null);
                      setTotpCode('');
                    }}
                    className="px-4 py-2.5 rounded-xl bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 text-xs font-bold cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="submit"
                    data-testid="settings-mfa-verify-btn"
                    disabled={mfaLoading}
                    className="px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-md cursor-pointer disabled:opacity-50"
                  >
                    {mfaLoading ? 'Vérification...' : 'Valider et Activer AAL2'}
                  </button>
                </div>
              </div>
            </form>
          )}
        </div>
      )}

      {/* TAB: SUPERVISION GLOBALE SUPER-ADMIN */}
      {activeTab === 'supervision' && userRole === 'super_admin' && (
        <div className="pulse-card p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200">
            <div>
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Shield className="w-4 h-4 text-purple-600" />
                Supervision Globale Plateforme
              </h3>
              <p className="text-xs text-slate-500 font-medium">
                Maintenance, workspaces, comptes, abonnements, paiements SasPay et réseaux connectés.
              </p>
            </div>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={handleSyncExpirations}
                disabled={syncingExpirations}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <CalendarClock className={`w-3.5 h-3.5 ${syncingExpirations ? 'animate-spin' : ''}`} />
                <span>Synchroniser expirations</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  fetchAdminOverview();
                  fetchAdminTelemetry();
                }}
                disabled={adminOverviewLoading || telemetryLoading}
                className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${adminOverviewLoading || telemetryLoading ? 'animate-spin' : ''}`} />
                <span>Actualiser</span>
              </button>
            </div>
          </div>

          {/* Sub-tabs */}
          <div className="flex items-center gap-2 flex-wrap border-b border-slate-200 pb-3">
            {[
              { id: 'overview', label: 'Vue & Maintenance', icon: Wrench },
              { id: 'workspaces', label: `Workspaces & Comptes (${adminOverview?.workspaces.length || 0})`, icon: Building2 },
              { id: 'payments', label: `Paiements (${adminOverview?.payments?.length || 0})`, icon: CreditCard },
              { id: 'accounts', label: `Réseaux (${adminOverview?.socialAccounts?.length || 0})`, icon: Share2 },
              { id: 'security_telemetry', label: `Sécurité & Machines (${adminTelemetry?.stats?.uniqueDevices || 0})`, icon: Laptop },
            ].map((st) => {
              const Icon = st.icon;
              return (
                <button
                  key={st.id}
                  type="button"
                  data-testid={`super-subtab-${st.id}`}
                  onClick={() => {
                    handleSelectSuperSubTab(st.id as SuperSubTab);
                    if (st.id === 'security_telemetry') {
                      fetchAdminTelemetry();
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors cursor-pointer ${superSubTab === st.id
                    ? 'bg-[#7C3AED] text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{st.label}</span>
                </button>
              );
            })}
          </div>

          {adminOverviewLoading && !adminOverview ? (
            <div className="py-8 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
              <Loader2 className="w-4 h-4 animate-spin text-violet-600" />
              <span>Chargement de la supervision globale...</span>
            </div>
          ) : (
            <>
              {/* SUB-TAB 1: OVERVIEW & MAINTENANCE */}
              {superSubTab === 'overview' && (
                <div className="space-y-5">
                  {adminOverview?.summary && (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="p-3.5 rounded-2xl bg-violet-50 border border-violet-200">
                        <p className="text-[10px] font-bold uppercase text-violet-700">Workspaces (Payants)</p>
                        <p className="text-xl font-black text-slate-900">
                          {adminOverview.summary.totalWorkspaces}{' '}
                          <span className="text-xs font-bold text-violet-600">
                            ({adminOverview.summary.activePaidWorkspaces || 0} payants)
                          </span>
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-indigo-50 border border-indigo-200">
                        <p className="text-[10px] font-bold uppercase text-indigo-700">Utilisateurs</p>
                        <p className="text-xl font-black text-slate-900">
                          {adminOverview.summary.totalUsers}{' '}
                          <span className="text-xs font-bold text-indigo-600">
                            ({adminOverview.summary.totalAdmins} admins / {adminOverview.summary.totalClients || 0} clients)
                          </span>
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
                        <p className="text-[10px] font-bold uppercase text-emerald-700">Revenus Validés</p>
                        <p className="text-xl font-black text-slate-900">
                          {(adminOverview.summary.totalRevenueXof || 0).toLocaleString('fr-FR')} F
                        </p>
                      </div>
                      <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-200">
                        <p className="text-[10px] font-bold uppercase text-amber-800">Réseaux &amp; Posts</p>
                        <p className="text-xl font-black text-slate-900">
                          {adminOverview.summary.totalSocialAccounts || 0} comptes • {adminOverview.summary.totalPosts || 0} posts
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Maintenance Control Card */}
                  <form
                    onSubmit={handleSaveMaintenance}
                    data-testid="superadmin-maintenance-panel"
                    className={`p-5 rounded-2xl border space-y-4 ${maintenanceForm.enabled
                      ? 'bg-amber-50 border-amber-300'
                      : 'bg-slate-50 border-slate-200'
                      }`}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <div className={`p-2 rounded-xl ${maintenanceForm.enabled ? 'bg-amber-500 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}>
                          <Wrench className="w-4 h-4" />
                        </div>
                        <div>
                          <h4 className="font-bold text-sm text-slate-900">Mode Maintenance du Site</h4>
                          <p className="text-[11px] text-slate-600">
                            Redirige les visiteurs et clients vers <code className="font-mono">/maintenance</code> tout en gardant votre accès Super-Admin actif.
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        data-testid="maintenance-toggle-btn"
                        onClick={() => setMaintenanceForm((prev) => ({ ...prev, enabled: !prev.enabled }))}
                        className={`px-4 py-2 rounded-xl text-xs font-extrabold transition-colors cursor-pointer ${maintenanceForm.enabled
                          ? 'bg-amber-600 hover:bg-amber-700 text-white'
                          : 'bg-slate-900 hover:bg-slate-800 text-white'
                          }`}
                      >
                        {maintenanceForm.enabled ? 'Maintenance ACTIVE (Cliquer pour couper)' : 'Site En Ligne (Activer maintenance)'}
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Message affiché aux visiteurs
                        </label>
                        <input
                          type="text"
                          required
                          minLength={4}
                          value={maintenanceForm.message}
                          onChange={(e) => setMaintenanceForm({ ...maintenanceForm, message: e.target.value })}
                          className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-violet-500"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-700 mb-1">
                          Retour estimé (optionnel)
                        </label>
                        <input
                          type="text"
                          placeholder="Ex: Aujourd'hui à 18h00 GMT"
                          value={maintenanceForm.estimatedReturn}
                          onChange={(e) => setMaintenanceForm({ ...maintenanceForm, estimatedReturn: e.target.value })}
                          className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-violet-500"
                        />
                      </div>
                    </div>

                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={maintenanceSaving}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {maintenanceSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                        <span>Enregistrer l&apos;état maintenance</span>
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* SUB-TAB 2: WORKSPACES & COMPTES */}
              {superSubTab === 'workspaces' && (
                <div className="space-y-4">
                  <input
                    type="text"
                    value={adminSearch}
                    onChange={(e) => setAdminSearch(e.target.value)}
                    placeholder="Filtrer par workspace, nom ou email..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-violet-500"
                  />

                  {(adminOverview?.workspaces || [])
                    .filter((ws) => {
                      const q = adminSearch.trim().toLowerCase();
                      if (!q) return true;
                      return (
                        ws.name.toLowerCase().includes(q) ||
                        ws.members.some(
                          (m) =>
                            m.full_name.toLowerCase().includes(q) || m.email.toLowerCase().includes(q)
                        )
                      );
                    })
                    .map((ws) => (
                      <div
                        key={ws.id}
                        className="rounded-2xl border border-slate-200 bg-slate-50/80 p-4 space-y-3 text-slate-900"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-200">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <h4 className="font-bold text-sm text-slate-900">{ws.name}</h4>
                              <select
                                aria-label={`Plan de ${ws.name}`}
                                value={ws.plan || 'free'}
                                onChange={(e) =>
                                  handleSuperAdminPatch({
                                    action: 'update_workspace_plan',
                                    workspaceId: ws.id,
                                    plan: e.target.value,
                                  })
                                }
                                className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-violet-100 text-violet-800 border border-violet-200 cursor-pointer"
                              >
                                <option value="free">Plan FREE</option>
                                <option value="starter">Plan STARTER</option>
                                <option value="pro">Plan PRO</option>
                                <option value="agency">Plan AGENCY</option>
                                <option value="enterprise">Plan ENTERPRISE</option>
                              </select>
                              {ws.badgeLabel && (
                                <span
                                  className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                    ws.accessTier === 'trial'
                                      ? 'bg-amber-100 text-amber-800 border-amber-200'
                                      : ws.isExpired
                                        ? 'bg-rose-100 text-rose-700 border-rose-200'
                                        : 'bg-emerald-100 text-emerald-700 border-emerald-200'
                                  }`}
                                >
                                  {ws.badgeLabel}
                                  {ws.trial_status === 'active' && ws.trial_ends_at
                                    ? ` (fin ${new Date(ws.trial_ends_at).toLocaleDateString('fr-FR')})`
                                    : ws.subscription?.expires_at && !ws.subscription.isExpired
                                      ? ` (exp ${new Date(ws.subscription.expires_at).toLocaleDateString('fr-FR')})`
                                      : ws.isExpired
                                        ? ' • Expiré'
                                        : ''}
                                </span>
                              )}
                              <span className="text-[10px] text-slate-500 font-medium">
                                {ws.membersCount} membre(s) • {ws.socialAccountsCount || 0} réseau(x) • {ws.postsCount || 0} post(s)
                              </span>
                            </div>
                            <p className="text-[10px] text-slate-400 font-mono">ID : {ws.id}</p>
                          </div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <button
                              type="button"
                              onClick={() =>
                                handleSuperAdminPatch({
                                  action: 'grant_trial',
                                  workspaceId: ws.id,
                                  days: 7,
                                })
                              }
                              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-[11px] font-bold cursor-pointer"
                            >
                              <CalendarClock className="w-3.5 h-3.5" />
                              <span>Essai 7j</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleSuperAdminPatch({
                                  action: 'expire_workspace',
                                  workspaceId: ws.id,
                                })
                              }
                              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 text-[11px] font-bold cursor-pointer"
                            >
                              <Lock className="w-3.5 h-3.5" />
                              <span>Expirer -&gt; Free</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setInviteWorkspaceId(ws.id);
                                setInviteModalOpen(true);
                              }}
                              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-bold cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" />
                              <span>Inviter ici</span>
                            </button>
                            {!ws.members.some((m) => m.id === currentUser.id) && (
                              <button
                                type="button"
                                onClick={() => handleDeleteWorkspace(ws.id, ws.name)}
                                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-[11px] font-bold cursor-pointer"
                                title="Supprimer cet espace de travail"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Supprimer l&apos;espace</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {ws.members.length === 0 ? (
                          <p className="text-xs text-slate-500 italic">Aucun membre actif dans cet espace.</p>
                        ) : (
                          <div className="space-y-2">
                            {ws.members.map((m) => (
                              <div
                                key={`${ws.id}-${m.id}`}
                                className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl bg-white border border-slate-200 shadow-2xs"
                              >
                                <div>
                                  <p className="font-bold text-xs text-slate-900 flex items-center gap-2 flex-wrap">
                                    <span>{m.full_name}</span>
                                    <span
                                      className={`text-[10px] px-1.5 py-0.5 rounded border ${ROLE_BADGE_STYLES[m.role as UserRole] || ROLE_BADGE_STYLES.client}`}
                                    >
                                      {ROLE_LABELS[m.role as UserRole] || m.role}
                                    </span>
                                    {m.is_lifetime_free && (
                                      <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                        LIFETIME FREE
                                      </span>
                                    )}
                                  </p>
                                  <p className="text-[11px] text-slate-500">{m.email}</p>
                                </div>

                                <div className="flex items-center gap-2 flex-wrap">
                                  <button
                                    type="button"
                                    disabled={m.id === currentUser.id}
                                    onClick={() =>
                                      handleSuperAdminPatch({
                                        action: 'toggle_lifetime_free',
                                        userId: m.id,
                                        isLifetimeFree: !m.is_lifetime_free,
                                      })
                                    }
                                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[10px] font-bold cursor-pointer disabled:opacity-40 ${m.is_lifetime_free
                                      ? 'bg-amber-100 text-amber-800 border-amber-300'
                                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-amber-50'
                                      }`}
                                    title="Basculer l'accès gratuit à vie"
                                  >
                                    <Crown className="w-3 h-3" />
                                    <span>VIP</span>
                                  </button>
                                  <select
                                    value={m.role}
                                    disabled={m.id === currentUser.id}
                                    onChange={(e) => handleUpdateRole(m.id, e.target.value, ws.id)}
                                    className="px-2 py-1 text-[11px] rounded-lg border border-slate-300 bg-slate-50 text-slate-800 cursor-pointer disabled:opacity-50"
                                  >
                                    <option value="super_admin">Super-Admin</option>
                                    <option value="admin">Admin</option>
                                    <option value="manager">Manager</option>
                                    <option value="editor">Éditeur</option>
                                    <option value="client">Client</option>
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => openEditMemberModal({ ...m, workspace_id: ws.id })}
                                    className="p-1.5 rounded-lg bg-violet-50 text-violet-700 border border-violet-200 hover:bg-violet-100 cursor-pointer"
                                    title="Modifier ce membre"
                                  >
                                    <Pencil className="w-3.5 h-3.5" />
                                  </button>
                                  {m.id !== currentUser.id && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleRemoveMember(m.id, m.full_name, ws.id)}
                                        className="px-2 py-1 rounded-lg bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 text-[10px] font-bold cursor-pointer"
                                        title="Retirer de cet espace"
                                      >
                                        Retirer
                                      </button>
                                      {m.role !== 'super_admin' && (
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteAccount(m.id, m.full_name)}
                                          className="p-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                                          title="Supprimer définitivement ce compte utilisateur"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}

                  {(adminOverview?.unassignedUsers || []).length > 0 && (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-2">
                      <h4 className="font-bold text-xs text-amber-900">
                        Comptes détachés / sans espace ({adminOverview?.unassignedUsers.length})
                      </h4>
                      <div className="space-y-1.5">
                        {adminOverview?.unassignedUsers.map((u) => (
                          <div key={u.id} className="text-[11px] text-amber-950 flex items-center justify-between gap-2">
                            <span>
                              <strong>{u.full_name}</strong> ({u.email}) — <span className="font-mono text-amber-700">{u.role}</span>
                            </span>
                            {u.id !== currentUser.id && u.role !== 'super_admin' && (
                              <button
                                type="button"
                                onClick={() => handleDeleteAccount(u.id, u.full_name)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-[10px] cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>Supprimer compte</span>
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* SUB-TAB 3: PAIEMENTS SASPAY */}
              {superSubTab === 'payments' && (
                <div className="space-y-3">
                  <input
                    type="text"
                    value={adminSearch}
                    onChange={(e) => setAdminSearch(e.target.value)}
                    placeholder="Filtrer les paiements par payeur, email, workspace ou référence..."
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-violet-500"
                  />

                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 font-bold">
                        <tr>
                          <th className="px-4 py-3">Référence</th>
                          <th className="px-4 py-3">Payeur</th>
                          <th className="px-4 py-3">Workspace</th>
                          <th className="px-4 py-3">Formule</th>
                          <th className="px-4 py-3">Opérateur</th>
                          <th className="px-4 py-3">Montant</th>
                          <th className="px-4 py-3">Statut</th>
                          <th className="px-4 py-3">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {(() => {
                          const q = adminSearch.trim().toLowerCase();
                          const filteredPayments = (adminOverview?.payments || []).filter((tx) => {
                            if (!q) return true;
                            return (
                              String(tx.transaction_ref || '').toLowerCase().includes(q) ||
                              String(tx.workspace_name || '').toLowerCase().includes(q) ||
                              String(tx.payer_name || '').toLowerCase().includes(q) ||
                              String(tx.payer_email || '').toLowerCase().includes(q) ||
                              String(tx.payer_phone || '').toLowerCase().includes(q)
                            );
                          });

                          if (filteredPayments.length === 0) {
                            return (
                              <tr>
                                <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                                  Aucune transaction enregistrée.
                                </td>
                              </tr>
                            );
                          }

                          return filteredPayments.map((tx) => {
                            const isPaid = isSuccessfulPaymentStatus(tx.status);
                            return (
                              <tr key={tx.id} className="hover:bg-slate-50/60">
                                <td className="px-4 py-3 font-mono text-[11px] text-slate-700">{tx.transaction_ref}</td>
                                <td className="px-4 py-3">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="font-bold text-slate-900">
                                      {tx.payer_name || 'Client Workspace'}
                                    </span>
                                    {tx.payer_source === 'workspace_owner' && (
                                      <span className="text-[9px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 border border-slate-200">
                                        Titulaire
                                      </span>
                                    )}
                                  </div>
                                  {(tx.payer_email || tx.payer_phone) && (
                                    <p className="text-[10px] text-slate-500">
                                      {[tx.payer_email, tx.payer_phone].filter(Boolean).join(' • ')}
                                    </p>
                                  )}
                                </td>
                                <td className="px-4 py-3 font-semibold text-slate-900">{tx.workspace_name}</td>
                                <td className="px-4 py-3 uppercase font-bold text-violet-700">{tx.plan}</td>
                                <td className="px-4 py-3 uppercase text-slate-600">{tx.provider}</td>
                                <td className="px-4 py-3 font-bold text-slate-900">
                                  {tx.amount.toLocaleString('fr-FR')} {tx.currency}
                                </td>
                                <td className="px-4 py-3">
                                  <span
                                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${
                                      isPaid
                                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                        : String(tx.status).toUpperCase() === 'PENDING'
                                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                                          : 'bg-rose-50 text-rose-700 border-rose-200'
                                    }`}
                                  >
                                    {isPaid ? 'SUCCESS' : tx.status}
                                  </span>
                                </td>
                                <td className="px-4 py-3 text-[11px] text-slate-500">
                                  {tx.created_at ? new Date(tx.created_at).toLocaleDateString('fr-FR') : '-'}
                                </td>
                              </tr>
                            );
                          });
                        })()}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* SUB-TAB 4: RÉSEAUX CONNECTÉS */}
              {superSubTab === 'accounts' && (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(adminOverview?.socialAccounts || []).length === 0 ? (
                    <div className="col-span-full py-8 text-center text-xs text-slate-400">
                      Aucun réseau social connecté sur la plateforme.
                    </div>
                  ) : (
                    (adminOverview?.socialAccounts || []).map((acc) => (
                      <div key={acc.id} className="p-4 rounded-2xl bg-white border border-slate-200 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[10px] uppercase font-bold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700 border border-violet-200">
                            {acc.platform}
                          </span>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${acc.is_connected ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                              }`}
                          >
                            {acc.status || 'active'}
                          </span>
                        </div>
                        <p className="font-bold text-xs text-slate-900 truncate">{acc.account_name}</p>
                        <p className="text-[11px] text-slate-500 truncate">{acc.username}</p>
                        <p className="text-[10px] text-slate-400">Workspace : {acc.workspace_name}</p>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* SUB-TAB 5: SÉCURITÉ, ANTI-ABUS & IDENTIFICATION MACHINES (STRICT SUPER-ADMIN) */}
              {superSubTab === 'security_telemetry' && (
                <div className="space-y-5" data-testid="superadmin-telemetry-panel">
                  {adminTelemetry?.migrationPending && (
                    <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                      <span>
                        Migration SQL requise : appliquez{' '}
                        <code className="font-mono font-bold">
                          supabase/migrations/20261214_trials_entitlements_and_device_telemetry.sql
                        </code>{' '}
                        dans Supabase pour activer la journalisation forensique persistante.
                      </span>
                    </div>
                  )}

                  {/* KPIs Anti-Abus */}
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                    <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                      <p className="text-[10px] font-bold uppercase text-slate-500">Machines Uniques</p>
                      <p className="text-lg font-black text-slate-900">
                        {adminTelemetry?.stats.uniqueDevices || 0}
                      </p>
                    </div>
                    <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                      <p className="text-[10px] font-bold uppercase text-amber-800">Alertes Risque</p>
                      <p className="text-lg font-black text-amber-900">
                        {adminTelemetry?.stats.flaggedEvents || 0}
                      </p>
                    </div>
                    <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200">
                      <p className="text-[10px] font-bold uppercase text-rose-700">Essais Bloqués</p>
                      <p className="text-lg font-black text-rose-800">
                        {adminTelemetry?.stats.blockedTrialAbuses || 0}
                      </p>
                    </div>
                    <div className="p-3 rounded-2xl bg-violet-50 border border-violet-200">
                      <p className="text-[10px] font-bold uppercase text-violet-700">Essais 7j Actifs</p>
                      <p className="text-lg font-black text-violet-900">
                        {adminTelemetry?.stats.activeTrials || 0}
                      </p>
                    </div>
                    <div className="p-3 rounded-2xl bg-indigo-50 border border-indigo-200">
                      <p className="text-[10px] font-bold uppercase text-indigo-700">Expirés -&gt; Free</p>
                      <p className="text-lg font-black text-indigo-900">
                        {adminTelemetry?.stats.expiredWorkspaces || 0}
                      </p>
                    </div>
                  </div>

                  {/* Filter Bar */}
                  <div className="flex flex-col sm:flex-row gap-2.5">
                    <input
                      type="text"
                      value={telemetrySearch}
                      onChange={(e) => setTelemetrySearch(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') fetchAdminTelemetry(telemetrySearch, telemetryRiskOnly);
                      }}
                      placeholder="Rechercher par email, IP, ville, OS, navigateur ou hash empreinte..."
                      className="flex-1 px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs text-slate-800 focus:outline-none focus:border-violet-500"
                    />
                    <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs font-semibold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={telemetryRiskOnly}
                        onChange={(e) => {
                          setTelemetryRiskOnly(e.target.checked);
                          fetchAdminTelemetry(telemetrySearch, e.target.checked);
                        }}
                      />
                      <span>Alertes uniquement</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => fetchAdminTelemetry(telemetrySearch, telemetryRiskOnly)}
                      className="px-4 py-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold cursor-pointer"
                    >
                      Filtrer
                    </button>
                  </div>

                  {/* Forensic Device & User Identification Table */}
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                      <Laptop className="w-3.5 h-3.5 text-purple-600" />
                      <span>Identification Utilisateurs &amp; Machines (Accès Super-Admin uniquement)</span>
                    </h4>
                    <div className="overflow-x-auto rounded-2xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 font-bold">
                          <tr>
                            <th className="px-3 py-2.5">Utilisateur</th>
                            <th className="px-3 py-2.5">Événement</th>
                            <th className="px-3 py-2.5">IP &amp; Géo</th>
                            <th className="px-3 py-2.5">Machine / Navigateur</th>
                            <th className="px-3 py-2.5">Empreinte Hash</th>
                            <th className="px-3 py-2.5">Risque</th>
                            <th className="px-3 py-2.5">Date</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {(adminTelemetry?.telemetryEvents || []).length === 0 ? (
                            <tr>
                              <td colSpan={7} className="px-4 py-6 text-center text-slate-400">
                                Aucun événement machine enregistré pour le moment.
                              </td>
                            </tr>
                          ) : (
                            (adminTelemetry?.telemetryEvents || []).map((ev) => (
                              <tr key={ev.id} className="hover:bg-slate-50/70">
                                <td className="px-3 py-2.5">
                                  <p className="font-bold text-slate-900">{ev.user_email || 'Inconnu'}</p>
                                  {ev.workspace_name && (
                                    <p className="text-[10px] text-slate-500">{ev.workspace_name}</p>
                                  )}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-violet-50 text-violet-700 border border-violet-200">
                                    {ev.event_type}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5">
                                  <p className="font-mono text-[11px] text-slate-800">{ev.ip_address}</p>
                                  <p className="text-[10px] text-slate-500">
                                    {[ev.geo_city, ev.geo_country].filter(Boolean).join(', ') || 'Géo non fournie'}
                                  </p>
                                </td>
                                <td className="px-3 py-2.5">
                                  <p className="font-semibold text-slate-800">
                                    {ev.os_name || '?'} • {ev.browser_name || '?'} ({ev.device_type || 'desktop'})
                                  </p>
                                  <p className="text-[10px] text-slate-500">
                                    {[ev.screen_resolution, ev.timezone, ev.hardware_concurrency ? `${ev.hardware_concurrency} CPU` : '']
                                      .filter(Boolean)
                                      .join(' • ') || 'Signaux navigateur'}
                                  </p>
                                </td>
                                <td className="px-3 py-2.5 font-mono text-[10px] text-slate-600">
                                  {String(ev.device_fingerprint_hash || '').slice(0, 14)}…
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                      ev.risk_score >= 60
                                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                                        : ev.risk_score >= 25
                                          ? 'bg-amber-50 text-amber-800 border-amber-200'
                                          : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                    }`}
                                  >
                                    {ev.risk_score}/100
                                  </span>
                                  {Array.isArray(ev.risk_flags) && ev.risk_flags.length > 0 && (
                                    <p className="text-[9px] text-rose-600 mt-0.5">
                                      {ev.risk_flags.join(', ')}
                                    </p>
                                  )}
                                </td>
                                <td className="px-3 py-2.5 text-[10px] text-slate-500 whitespace-nowrap">
                                  {new Date(ev.created_at).toLocaleString('fr-FR')}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Persistent Trial Consumption Ledger (Survives account deletion) */}
                  <div className="space-y-2 pt-2">
                    <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wide flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Registre Anti-Abus des Essais 7 Jours (Persiste après suppression de compte)</span>
                    </h4>
                    <div className="overflow-x-auto rounded-2xl border border-slate-200">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200 text-[10px] uppercase text-slate-500 font-bold">
                          <tr>
                            <th className="px-3 py-2.5">E-mail (Masqué)</th>
                            <th className="px-3 py-2.5">Hash Machine</th>
                            <th className="px-3 py-2.5">Début / Fin Essai</th>
                            <th className="px-3 py-2.5">Statut</th>
                            <th className="px-3 py-2.5">Action Test / Support</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 bg-white">
                          {(adminTelemetry?.trialLedger || []).length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-4 py-6 text-center text-slate-400">
                                Aucun essai consommé enregistré.
                              </td>
                            </tr>
                          ) : (
                            (adminTelemetry?.trialLedger || []).map((entry) => (
                              <tr key={entry.id}>
                                <td className="px-3 py-2.5 font-semibold text-slate-900">
                                  {entry.email_masked}
                                  <p className="font-mono text-[9px] text-slate-400">
                                    {entry.email_hash.slice(0, 12)}…
                                  </p>
                                </td>
                                <td className="px-3 py-2.5 font-mono text-[10px] text-slate-600">
                                  {entry.device_fingerprint_hash
                                    ? `${entry.device_fingerprint_hash.slice(0, 14)}…`
                                    : '-'}
                                </td>
                                <td className="px-3 py-2.5 text-[10px] text-slate-600">
                                  {new Date(entry.trial_started_at).toLocaleDateString('fr-FR')} →{' '}
                                  {new Date(entry.trial_ends_at).toLocaleDateString('fr-FR')}
                                </td>
                                <td className="px-3 py-2.5">
                                  <span
                                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                                      entry.revoked_by_super_admin
                                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                                        : 'bg-slate-100 text-slate-700 border-slate-200'
                                    }`}
                                  >
                                    {entry.revoked_by_super_admin ? 'Réinitialisé (Test)' : 'Consommé'}
                                  </span>
                                </td>
                                <td className="px-3 py-2.5">
                                  {!entry.revoked_by_super_admin && (
                                    <button
                                      type="button"
                                      onClick={() => handleResetTrialEligibility(entry)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-violet-50 hover:bg-violet-100 text-[#7C3AED] border border-violet-200 text-[10px] font-bold cursor-pointer"
                                    >
                                      <RotateCcw className="w-3 h-3" />
                                      <span>Réinitialiser essai (Test)</span>
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* EDIT TEAM MEMBER MODAL */}
      {editingMember && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <form
            onSubmit={handleSaveEditedMember}
            className="w-full max-w-md bg-slate-900 border border-violet-500/40 rounded-3xl shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950">
              <div className="flex items-center gap-2">
                <Pencil className="w-4 h-4 text-violet-400" />
                <h3 className="font-bold text-sm text-white">Modifier {editingMember.full_name}</h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Nom complet :
                </label>
                <input
                  type="text"
                  required
                  value={editMemberName}
                  onChange={(e) => setEditMemberName(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white text-xs focus:outline-none focus:border-violet-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Rôle attribué :
                </label>
                <select
                  value={editMemberRole}
                  onChange={(e) => setEditMemberRole(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white text-xs focus:outline-none focus:border-violet-500"
                >
                  {userRole === 'super_admin' && <option value="super_admin">Super-Admin</option>}
                  <option value="admin">Admin</option>
                  <option value="manager">Manager</option>
                  <option value="editor">Éditeur</option>
                  <option value="client">Client (Lecture seule)</option>
                </select>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
              <button
                type="button"
                onClick={() => setEditingMember(null)}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={editMemberLoading}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow-lg cursor-pointer disabled:opacity-50"
              >
                {editMemberLoading ? 'Enregistrement...' : 'Enregistrer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* INVITE TEAM MEMBER MODAL */}
      {inviteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in">
          <form
            onSubmit={handleInviteMember}
            className="w-full max-w-md bg-slate-900 border border-violet-500/40 rounded-3xl shadow-2xl overflow-hidden flex flex-col"
          >
            <div className="px-6 py-4 border-b border-slate-800 flex items-center justify-between bg-slate-950">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-violet-400" />
                <h3 className="font-bold text-sm text-white">Inviter un Collaborateur</h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setInviteModalOpen(false);
                  setInviteWorkspaceId(null);
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Nom complet :
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ex: Sarah Koné"
                  value={inviteFullName}
                  onChange={(e) => setInviteFullName(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white text-xs focus:outline-none focus:border-violet-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Adresse email professionnelle :
                </label>
                <input
                  type="email"
                  required
                  placeholder="sarah@agence.com"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  className="w-full p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white text-xs focus:outline-none focus:border-violet-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Rôle &amp; Niveau de permissions :
                </label>
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as any)}
                  className="w-full p-2.5 rounded-xl border border-slate-800 bg-slate-950 text-white text-xs focus:outline-none focus:border-violet-500"
                >
                  <option value="editor">Éditeur (Création &amp; Planification)</option>
                  <option value="manager">Manager (Approbation &amp; Calendrier)</option>
                  <option value="admin">Admin (Accès complet sauf facturation)</option>
                  <option value="client">Client (Validation des posts uniquement)</option>
                </select>
              </div>
            </div>

            <div className="px-6 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-between">
              <button
                type="button"
                onClick={() => {
                  setInviteModalOpen(false);
                  setInviteWorkspaceId(null);
                }}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={inviteLoading}
                className="flex items-center gap-2 px-5 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow-lg shadow-violet-600/30 cursor-pointer disabled:opacity-50"
              >
                {inviteLoading ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Création du membre...</span>
                  </>
                ) : (
                  <>
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Envoyer l&apos;invitation</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
