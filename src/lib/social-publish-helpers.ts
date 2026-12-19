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

export type DetectedImageMime = 'image/jpeg' | 'image/png' | 'image/gif' | 'image/webp';

/**
 * Detects the true image MIME type directly from binary magic bytes,
 * ignoring potentially mislabeled filenames or Data URL headers (e.g. WebP labeled as JPEG).
 */
export function detectImageMimeFromBytes(bytes: Uint8Array): DetectedImageMime | null {
  if (!bytes || bytes.length < 12) return null;

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  ) {
    return 'image/gif';
  }

  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }

  return null;
}

/**
 * Returns the last 3 completed monthly LinkedIn API versions (YYYYMM),
 * avoiding future/unreleased version rejections (e.g. Dec 2026 -> ['202611', '202610', '202609']).
 */
export function getLinkedInApiVersions(now: Date = new Date()): string[] {
  const baseYear = now.getUTCFullYear();
  const baseMonth = now.getUTCMonth(); // 0..11; subtracting 1..3 gives last 3 completed months
  const versions: string[] = [];

  for (let offset = 1; offset <= 3; offset++) {
    const d = new Date(Date.UTC(baseYear, baseMonth - offset, 1));
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    versions.push(`${y}${m}`);
  }

  return versions;
}

/**
 * Determines whether a persisted post is eligible for automatic scheduled publishing right now.
 */
export function isPostDueForPublishing(
  post: { status?: string; scheduled_for?: string | null },
  now: Date = new Date()
): boolean {
  const status = String(post?.status || '').toLowerCase().trim();
  if (status !== 'scheduled' && status !== 'approved') return false;
  if (!post?.scheduled_for) return false;
  const ts = Date.parse(post.scheduled_for);
  if (!Number.isFinite(ts)) return false;
  return ts <= now.getTime();
}

/**
 * Constant-time verification of `Authorization: Bearer <CRON_SECRET>`.
 * Rejects missing/short secrets (< 16 chars) and length mismatches without throwing.
 */
export function verifyCronBearerToken(
  authHeader: string | null | undefined,
  expectedSecret: string | null | undefined
): boolean {
  const secret = String(expectedSecret || '').trim();
  if (secret.length < 16) return false;

  const header = String(authHeader || '').trim();
  if (!header.toLowerCase().startsWith('bearer ')) return false;
  const token = header.slice(7).trim();
  if (!token || token.length !== secret.length) return false;

  let diff = 0;
  for (let i = 0; i < secret.length; i++) {
    diff |= token.charCodeAt(i) ^ secret.charCodeAt(i);
  }
  return diff === 0;
}

export interface PlatformMediaCapability {
  textOnly: boolean;
  singleImage: boolean;
  multiImage: boolean;
  maxImages: number;
  video: boolean;
}

export const PLATFORM_MEDIA_CAPABILITIES: Record<string, PlatformMediaCapability> = {
  linkedin: { textOnly: true, singleImage: true, multiImage: true, maxImages: 9, video: true },
  facebook: { textOnly: true, singleImage: true, multiImage: true, maxImages: 10, video: true },
  instagram: { textOnly: false, singleImage: true, multiImage: true, maxImages: 10, video: true },
  twitter: { textOnly: true, singleImage: true, multiImage: true, maxImages: 4, video: true },
  tiktok: { textOnly: false, singleImage: true, multiImage: true, maxImages: 35, video: true },
  pinterest: { textOnly: false, singleImage: true, multiImage: true, maxImages: 5, video: true },
  youtube: { textOnly: false, singleImage: false, multiImage: false, maxImages: 0, video: true },
  threads: { textOnly: true, singleImage: true, multiImage: true, maxImages: 20, video: true },
  whatsapp: { textOnly: true, singleImage: true, multiImage: true, maxImages: 10, video: true },
};

/**
 * Validates whether the attached media counts satisfy a social network's official API requirements.
 */
export function validatePlatformMediaCompatibility(
  platform: string,
  counts: { images: number; videos: number }
): { ok: boolean; error?: string } {
  const key = String(platform || '').toLowerCase().trim();
  const cap = PLATFORM_MEDIA_CAPABILITIES[key];
  if (!cap) {
    return { ok: false, error: `Réseau social non pris en charge : ${platform}.` };
  }

  const images = Math.max(0, Math.floor(counts.images || 0));
  const videos = Math.max(0, Math.floor(counts.videos || 0));

  if (key === 'youtube' && videos === 0) {
    return { ok: false, error: 'YouTube exige une vidéo MP4/WebM/MOV pour publier.' };
  }

  if (!cap.textOnly && images === 0 && videos === 0) {
    return {
      ok: false,
      error: `${key.charAt(0).toUpperCase() + key.slice(1)} exige au moins une image ou une vidéo pour publier.`,
    };
  }

  return { ok: true };
}

/**
 * Picks the broadest allowed TikTok privacy level from creator_info/query options.
 * Defaults safely to SELF_ONLY (required by TikTok for unaudited/sandbox apps).
 */
export function selectTikTokPrivacyLevel(options?: string[]): string {
  const normalized = new Set((options || []).map((o) => String(o || '').toUpperCase().trim()));
  const priority = [
    'PUBLIC_TO_EVERYONE',
    'FOLLOWER_OF_CREATOR',
    'MUTUAL_FOLLOW_FRIENDS',
    'SELF_ONLY',
  ];
  for (const level of priority) {
    if (normalized.has(level)) return level;
  }
  return 'SELF_ONLY';
}

/**
 * Builds YouTube Data API v3 snippet metadata (title <= 100 chars, description <= 5000 chars).
 * Automatically appends #Shorts when postType === 'short'.
 */
export function buildYouTubeMetadata(
  content: string,
  postType?: string
): { title: string; description: string } {
  const raw = String(content || '').trim();
  const isShort = String(postType || '').toLowerCase().trim() === 'short';
  const firstLine =
    raw
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) || 'Nouvelle vidéo PulseSocial';

  let title = firstLine.replace(/\s+/g, ' ');
  if (isShort && !/#shorts\b/i.test(title)) {
    const suffix = ' #Shorts';
    title =
      title.length + suffix.length <= 100
        ? `${title}${suffix}`
        : `${title.slice(0, 100 - suffix.length - 1).trim()}…${suffix}`;
  } else if (title.length > 100) {
    title = `${title.slice(0, 99).trim()}…`;
  }

  let description = raw;
  if (isShort && !/#shorts\b/i.test(description)) {
    description = description ? `${description}\n\n#Shorts` : '#Shorts';
  }
  if (description.length > 5000) {
    description = description.slice(0, 5000);
  }

  return { title, description };
}
