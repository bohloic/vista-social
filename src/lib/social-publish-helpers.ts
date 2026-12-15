export interface PublishAccountResult {
  accountId: string;
  platform: string;
  accountName: string;
  ok: boolean;
  platformPostId?: string;
  platformPostUrl?: string;
  warning?: string;
  error?: string;
}

export interface PublishExecutionReport {
  attempted: number;
  publishedCount: number;
  failedCount: number;
  unlinkedPlatforms: string[];
  results: PublishAccountResult[];
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NON_PUBLISHING_PLATFORMS = new Set(['gmail', 'google_calendar', 'google_drive']);

export interface WorkspaceAccountSummary {
  id: string;
  platform: string;
  account_name?: string;
  is_connected?: boolean;
}

export interface TargetSnapshot {
  id: string;
  platform: string;
  account_name: string;
}

/**
 * Reconciles raw post target_accounts (which may contain valid UUIDs, `platform:<slug>` placeholders,
 * or orphaned UUIDs left after historical deduplication) against live workspace accounts.
 */
export function reconcilePostTargets(params: {
  rawTargets: string[];
  targetPlatforms?: string[];
  workspaceAccounts: WorkspaceAccountSummary[];
}): {
  targetAccounts: string[];
  targetPlatforms: string[];
  resolvedSnapshots: TargetSnapshot[];
} {
  const accountById = new Map<string, WorkspaceAccountSummary>();
  for (const acc of params.workspaceAccounts) {
    if (acc?.id) accountById.set(acc.id, acc);
  }

  const targetAccountSet = new Set<string>();
  const platformSet = new Set<string>();
  const snapshotById = new Map<string, TargetSnapshot>();

  const addConnectedAccount = (acc: WorkspaceAccountSummary) => {
    const plat = String(acc.platform || '').toLowerCase().trim();
    if (!plat || NON_PUBLISHING_PLATFORMS.has(plat)) return;
    targetAccountSet.add(acc.id);
    platformSet.add(plat);
    if (!snapshotById.has(acc.id)) {
      snapshotById.set(acc.id, {
        id: acc.id,
        platform: plat,
        account_name: acc.account_name || plat,
      });
    }
  };

  let hadOrphanedUuid = false;

  for (const raw of params.rawTargets || []) {
    const token = String(raw || '').trim();
    if (!token) continue;

    if (token.startsWith('platform:')) {
      const plat = token.slice('platform:'.length).toLowerCase().trim();
      if (!plat || NON_PUBLISHING_PLATFORMS.has(plat)) continue;
      targetAccountSet.add(`platform:${plat}`);
      platformSet.add(plat);
      continue;
    }

    const matched = accountById.get(token);
    if (matched) {
      addConnectedAccount(matched);
    } else if (UUID_REGEX.test(token)) {
      hadOrphanedUuid = true;
    }
  }

  // Also resolve any explicit targetPlatforms metadata (or orphaned targets with known platforms)
  for (const rawPlat of params.targetPlatforms || []) {
    const plat = String(rawPlat || '').toLowerCase().trim();
    if (!plat || NON_PUBLISHING_PLATFORMS.has(plat)) continue;
    platformSet.add(plat);

    const alreadyHasPlatAccount = Array.from(snapshotById.values()).some((s) => s.platform === plat);
    const alreadyHasVirtual = targetAccountSet.has(`platform:${plat}`);
    if (!alreadyHasPlatAccount && !alreadyHasVirtual) {
      const matchingConnected = params.workspaceAccounts.filter(
        (a) =>
          String(a.platform || '').toLowerCase().trim() === plat &&
          a.is_connected !== false
      );
      if (matchingConnected.length > 0) {
        matchingConnected.forEach(addConnectedAccount);
      } else {
        targetAccountSet.add(`platform:${plat}`);
      }
    }
  }

  // Legacy orphan auto-heal: if post had orphaned UUIDs (churned before fix), no targetPlatforms,
  // and resolved to nothing while workspace has connected publishing accounts, bind cleanly.
  if (hadOrphanedUuid && targetAccountSet.size === 0 && platformSet.size === 0) {
    const publishingAccounts = params.workspaceAccounts.filter((a) => {
      const plat = String(a.platform || '').toLowerCase().trim();
      return Boolean(plat) && !NON_PUBLISHING_PLATFORMS.has(plat) && a.is_connected !== false;
    });
    for (const acc of publishingAccounts) {
      addConnectedAccount(acc);
    }
  }

  return {
    targetAccounts: Array.from(targetAccountSet),
    targetPlatforms: Array.from(platformSet),
    resolvedSnapshots: Array.from(snapshotById.values()),
  };
}

/**
 * Pure helper: combines post caption and optional first-comment hashtags cleanly.
 */
export function buildPublishPayloadText(content: string, firstComment?: string | null): string {
  const main = String(content || '').trim();
  const fc = String(firstComment || '').trim();
  if (!fc) return main;
  if (main.includes(fc)) return main;
  return `${main}\n\n${fc}`;
}

/**
 * Splits target_accounts into connected UUID account IDs and unlinked `platform:<slug>` placeholders.
 */
export function partitionTargetAccounts(targetAccountIds: string[]): {
  uuidTargets: string[];
  unlinkedPlatforms: string[];
} {
  const unlinkedPlatforms = targetAccountIds
    .filter((t) => t.startsWith('platform:'))
    .map((t) => t.replace('platform:', ''));
  const uuidTargets = targetAccountIds.filter((t) => UUID_REGEX.test(t));
  return { uuidTargets, unlinkedPlatforms };
}

/**
 * Builds an honest PublishExecutionReport from executed account results and unlinked placeholders.
 */
export function buildPublishExecutionReport(
  results: PublishAccountResult[],
  unlinkedPlatforms: string[]
): PublishExecutionReport {
  return {
    attempted: results.length,
    publishedCount: results.filter((r) => r.ok).length,
    failedCount: results.filter((r) => !r.ok).length,
    unlinkedPlatforms,
    results,
  };
}
