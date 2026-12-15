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
