export type WorkspaceStateFilter =
  | 'all'
  | 'paid'
  | 'free'
  | 'trial'
  | 'expired'
  | 'suspended'
  | 'owner';

export type WorkspacePlanFilter =
  | 'all'
  | 'free'
  | 'starter'
  | 'pro'
  | 'agency'
  | 'enterprise';

export type PaymentStatusFilter = 'all' | 'SUCCESS' | 'PENDING' | 'FAILED';
export type PeriodFilter = 'all' | 'today' | '7d' | '30d';
export type SocialStatusFilter = 'all' | 'connected' | 'disconnected';
export type TrialLedgerStatusFilter = 'all' | 'consumed' | 'revoked';
export type VaultSessionStatusFilter = 'all' | 'active' | 'revoked';
export type TrustedDeviceStatusFilter = 'all' | 'trusted' | 'revoked';
export type AuditCategoryFilter =
  | 'all'
  | 'auth'
  | 'workspaces'
  | 'users'
  | 'security'
  | 'system';

export function normalizeFilterText(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function matchesSearchTokens(haystackParts: Array<unknown>, rawQuery: string): boolean {
  const normalizedQuery = normalizeFilterText(rawQuery);
  if (!normalizedQuery) return true;
  const tokens = normalizedQuery.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return true;

  const haystack = haystackParts.map(normalizeFilterText).filter(Boolean).join(' ');
  return tokens.every((tok) => haystack.includes(tok));
}

export function normalizePaymentStatusGroup(status: unknown): 'SUCCESS' | 'PENDING' | 'FAILED' {
  const s = normalizeFilterText(status).toUpperCase();
  if (s === 'SUCCESS' || s === 'SUCCESSFUL' || s === 'PAID' || s === 'COMPLETED') {
    return 'SUCCESS';
  }
  if (s === 'PENDING' || s === 'INITIATED' || s === 'PROCESSING' || s === 'CREATED') {
    return 'PENDING';
  }
  return 'FAILED';
}

export function isWithinPeriod(
  isoDate: string | null | undefined,
  period: PeriodFilter,
  nowMs = Date.now()
): boolean {
  if (period === 'all') return true;
  if (!isoDate) return false;
  const ts = new Date(isoDate).getTime();
  if (!Number.isFinite(ts)) return false;

  if (period === 'today') {
    const startOfDay = new Date(nowMs);
    startOfDay.setUTCHours(0, 0, 0, 0);
    return ts >= startOfDay.getTime() && ts <= nowMs + 60_000;
  }

  const windowMs =
    period === '7d' ? 7 * 24 * 60 * 60 * 1000 : 30 * 24 * 60 * 60 * 1000;
  return ts >= nowMs - windowMs && ts <= nowMs + 60_000;
}

export interface FilterableMember {
  id: string;
  full_name?: string | null;
  email?: string | null;
  role?: string | null;
  is_lifetime_free?: boolean;
}

export interface FilterableWorkspace {
  id: string;
  name?: string | null;
  slug?: string | null;
  plan?: string | null;
  accessTier?: string | null;
  trial_status?: string | null;
  isExpired?: boolean;
  is_suspended?: boolean;
  suspended_reason?: string | null;
  subscription?: {
    status?: string | null;
  } | null;
  members: FilterableMember[];
}

export function filterWorkspaces<T extends FilterableWorkspace>(
  workspaces: T[],
  criteria: {
    search?: string;
    stateFilter?: WorkspaceStateFilter;
    planFilter?: WorkspacePlanFilter;
  }
): T[] {
  const search = criteria.search || '';
  const stateFilter: WorkspaceStateFilter = criteria.stateFilter || 'all';
  const planFilter: WorkspacePlanFilter = criteria.planFilter || 'all';

  return workspaces.filter((ws) => {
    const wsPlan = normalizeFilterText(ws.plan || 'free');
    const isPaid =
      wsPlan !== 'free' ||
      ws.accessTier === 'paid' ||
      ws.accessTier === 'lifetime_free' ||
      normalizeFilterText(ws.subscription?.status) === 'active';
    const isTrial = ws.trial_status === 'active' || ws.accessTier === 'trial';
    const isFree = wsPlan === 'free' && !isTrial;
    const isExpired = Boolean(ws.isExpired) || ws.trial_status === 'expired';
    const isSuspended = Boolean(ws.is_suspended);
    const isOwner =
      ws.accessTier === 'super_admin' ||
      (ws.members || []).some(
        (m) => Boolean(m.is_lifetime_free) || normalizeFilterText(m.role) === 'super_admin'
      );

    if (stateFilter === 'paid' && !isPaid) return false;
    if (stateFilter === 'free' && !isFree) return false;
    if (stateFilter === 'trial' && !isTrial) return false;
    if (stateFilter === 'expired' && !isExpired) return false;
    if (stateFilter === 'suspended' && !isSuspended) return false;
    if (stateFilter === 'owner' && !isOwner) return false;

    if (planFilter !== 'all' && wsPlan !== planFilter) return false;

    if (!search.trim()) return true;
    const haystack: Array<unknown> = [
      ws.id,
      ws.name,
      ws.slug,
      wsPlan,
      ws.suspended_reason,
      ws.trial_status,
      ...(ws.members || []).flatMap((m) => [m.full_name, m.email, m.role]),
    ];
    return matchesSearchTokens(haystack, search);
  });
}

export interface FilterablePayment {
  id: string;
  workspace_name?: string | null;
  payer_name?: string | null;
  payer_email?: string | null;
  payer_phone?: string | null;
  provider?: string | null;
  plan?: string | null;
  amount?: number | string | null;
  currency?: string | null;
  status?: string | null;
  transaction_ref?: string | null;
  created_at?: string | null;
}

export function filterPayments<T extends FilterablePayment>(
  payments: T[],
  criteria: {
    search?: string;
    statusFilter?: PaymentStatusFilter;
    providerFilter?: string;
    planFilter?: string;
    periodFilter?: PeriodFilter;
    nowMs?: number;
  }
): T[] {
  const search = criteria.search || '';
  const statusFilter: PaymentStatusFilter = criteria.statusFilter || 'all';
  const providerFilter = normalizeFilterText(criteria.providerFilter || 'all');
  const planFilter = normalizeFilterText(criteria.planFilter || 'all');
  const periodFilter: PeriodFilter = criteria.periodFilter || 'all';

  return payments.filter((p) => {
    if (statusFilter !== 'all' && normalizePaymentStatusGroup(p.status) !== statusFilter) {
      return false;
    }
    if (
      providerFilter &&
      providerFilter !== 'all' &&
      normalizeFilterText(p.provider) !== providerFilter
    ) {
      return false;
    }
    if (planFilter && planFilter !== 'all' && normalizeFilterText(p.plan) !== planFilter) {
      return false;
    }
    if (!isWithinPeriod(p.created_at, periodFilter, criteria.nowMs)) {
      return false;
    }
    if (!search.trim()) return true;
    return matchesSearchTokens(
      [
        p.workspace_name,
        p.payer_name,
        p.payer_email,
        p.payer_phone,
        p.provider,
        p.plan,
        p.amount,
        p.currency,
        p.status,
        p.transaction_ref,
      ],
      search
    );
  });
}

export interface FilterableSocialAccount {
  id: string;
  platform?: string | null;
  account_name?: string | null;
  username?: string | null;
  workspace_name?: string | null;
  status?: string | null;
  is_connected?: boolean;
}

export function filterSocialAccounts<T extends FilterableSocialAccount>(
  accounts: T[],
  criteria: {
    search?: string;
    platformFilter?: string;
    statusFilter?: SocialStatusFilter;
  }
): T[] {
  const search = criteria.search || '';
  const platformFilter = normalizeFilterText(criteria.platformFilter || 'all');
  const statusFilter: SocialStatusFilter = criteria.statusFilter || 'all';

  return accounts.filter((acc) => {
    if (
      platformFilter &&
      platformFilter !== 'all' &&
      normalizeFilterText(acc.platform) !== platformFilter
    ) {
      return false;
    }
    if (statusFilter === 'connected' && !acc.is_connected) return false;
    if (statusFilter === 'disconnected' && acc.is_connected) return false;
    if (!search.trim()) return true;
    return matchesSearchTokens(
      [acc.platform, acc.account_name, acc.username, acc.workspace_name, acc.status],
      search
    );
  });
}

export interface FilterableTelemetryEvent {
  id: string;
  user_email?: string | null;
  event_type?: string | null;
  ip_address?: string | null;
  geo_city?: string | null;
  geo_country?: string | null;
  os_name?: string | null;
  browser_name?: string | null;
  device_fingerprint_hash?: string | null;
  risk_score?: number | null;
}

export function filterTelemetryEvents<T extends FilterableTelemetryEvent>(
  events: T[],
  criteria: {
    search?: string;
    minRisk?: 0 | 25 | 50;
    eventTypeFilter?: string;
  }
): T[] {
  const search = criteria.search || '';
  const minRisk = criteria.minRisk ?? 0;
  const eventTypeFilter = normalizeFilterText(criteria.eventTypeFilter || 'all');

  return events.filter((ev) => {
    if (Number(ev.risk_score || 0) < minRisk) return false;
    if (
      eventTypeFilter &&
      eventTypeFilter !== 'all' &&
      normalizeFilterText(ev.event_type) !== eventTypeFilter
    ) {
      return false;
    }
    if (!search.trim()) return true;
    return matchesSearchTokens(
      [
        ev.user_email,
        ev.event_type,
        ev.ip_address,
        ev.geo_city,
        ev.geo_country,
        ev.os_name,
        ev.browser_name,
        ev.device_fingerprint_hash,
      ],
      search
    );
  });
}

export interface FilterableTrialLedgerEntry {
  id: string;
  email_masked?: string | null;
  email_hash?: string | null;
  device_fingerprint_hash?: string | null;
  revoked_by_super_admin?: boolean;
}

export function filterTrialLedger<T extends FilterableTrialLedgerEntry>(
  entries: T[],
  criteria: {
    search?: string;
    statusFilter?: TrialLedgerStatusFilter;
  }
): T[] {
  const search = criteria.search || '';
  const statusFilter: TrialLedgerStatusFilter = criteria.statusFilter || 'all';

  return entries.filter((entry) => {
    if (statusFilter === 'consumed' && entry.revoked_by_super_admin) return false;
    if (statusFilter === 'revoked' && !entry.revoked_by_super_admin) return false;
    if (!search.trim()) return true;
    return matchesSearchTokens(
      [entry.email_masked, entry.email_hash, entry.device_fingerprint_hash],
      search
    );
  });
}

export function classifyAuditCategory(
  action: string
): Exclude<AuditCategoryFilter, 'all'> {
  const a = normalizeFilterText(action);
  if (
    a.includes('login') ||
    a.includes('auth') ||
    a.includes('step_up') ||
    a.includes('passkey') ||
    a.includes('passphrase') ||
    a.includes('recovery') ||
    a.includes('initialized')
  ) {
    return 'auth';
  }
  if (a.includes('workspace') || a.includes('trial') || a.includes('plan')) {
    return 'workspaces';
  }
  if (a.includes('user') || a.includes('member') || a.includes('lifetime')) {
    return 'users';
  }
  if (
    a.includes('session') ||
    a.includes('device') ||
    a.includes('kill_switch') ||
    a.includes('mfa') ||
    a.includes('hijack')
  ) {
    return 'security';
  }
  return 'system';
}

export interface FilterableAuditLog {
  id: string;
  admin_email?: string | null;
  admin_ip?: string | null;
  action?: string | null;
  target_id?: string | null;
  details?: Record<string, unknown> | null;
}

export function filterAuditLogs<T extends FilterableAuditLog>(
  logs: T[],
  criteria: {
    search?: string;
    categoryFilter?: AuditCategoryFilter;
  }
): T[] {
  const search = criteria.search || '';
  const categoryFilter: AuditCategoryFilter = criteria.categoryFilter || 'all';

  return logs.filter((log) => {
    if (
      categoryFilter !== 'all' &&
      classifyAuditCategory(log.action || '') !== categoryFilter
    ) {
      return false;
    }
    if (!search.trim()) return true;
    return matchesSearchTokens(
      [
        log.action,
        log.admin_email,
        log.admin_ip,
        log.target_id,
        log.details ? JSON.stringify(log.details) : '',
      ],
      search
    );
  });
}

export interface FilterableVaultSession {
  id: string;
  revoked_at?: string | null;
  expires_at?: string | null;
}

export function filterVaultSessions<T extends FilterableVaultSession>(
  sessions: T[],
  statusFilter: VaultSessionStatusFilter,
  nowMs = Date.now()
): T[] {
  if (statusFilter === 'all') return sessions;
  return sessions.filter((s) => {
    const expMs = s.expires_at ? new Date(s.expires_at).getTime() : 0;
    const isRevoked = Boolean(s.revoked_at) || !Number.isFinite(expMs) || expMs <= nowMs;
    return statusFilter === 'revoked' ? isRevoked : !isRevoked;
  });
}

export interface FilterableTrustedDevice {
  id: string;
  is_revoked?: boolean;
}

export function filterTrustedDevices<T extends FilterableTrustedDevice>(
  devices: T[],
  statusFilter: TrustedDeviceStatusFilter
): T[] {
  if (statusFilter === 'all') return devices;
  return devices.filter((d) =>
    statusFilter === 'revoked' ? Boolean(d.is_revoked) : !d.is_revoked
  );
}
