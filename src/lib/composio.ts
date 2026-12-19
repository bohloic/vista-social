// Multi-Tenant Composio v3/v3.1 REST Client & Account Sync for PulseSocial PRO
// Strictly server-side: never import into client components or expose COMPOSIO_API_KEY.

export const COMPOSIO_TOOLKIT_MAP: Record<string, string> = {
  instagram: 'instagram',
  facebook: 'facebook',
  linkedin: 'linkedin',
  twitter: 'twitter',
  x: 'twitter',
  tiktok: 'tiktok',
  whatsapp: 'whatsapp',
  google_business: 'googlemybusiness',
  googlebusiness: 'googlemybusiness',
  googlemybusiness: 'googlemybusiness',
  gmail: 'gmail',
  youtube: 'youtube',
  pinterest: 'pinterest',
  threads: 'threads',
};

const TOOLKIT_TO_PLATFORM_MAP: Record<string, string> = {
  instagram: 'instagram',
  facebook: 'facebook',
  linkedin: 'linkedin',
  twitter: 'twitter',
  tiktok: 'tiktok',
  whatsapp: 'whatsapp',
  googlemybusiness: 'google_business',
  gmail: 'gmail',
  youtube: 'youtube',
  pinterest: 'pinterest',
  threads: 'threads',
};

export interface NormalizedComposioAccount {
  id: string;
  userId: string;
  toolkitSlug: string;
  platform: string;
  status: string;
  accountName: string;
  username: string;
  avatarUrl?: string;
  followersCount?: number;
  syncDiagnostic?: string;
  createdAt?: string;
}

export class ComposioApiError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = 'COMPOSIO_API_ERROR') {
    super(message);
    this.name = 'ComposioApiError';
    this.status = status;
    this.code = code;
  }
}

export function getComposioApiKey(): string {
  return (process.env.COMPOSIO_API_KEY || '').trim();
}

export function isComposioConfigured(): boolean {
  return getComposioApiKey().length > 8;
}

export function normalizePlatformAndToolkit(
  input: string
): { platform: string; toolkitSlug: string } | null {
  const cleaned = String(input || '')
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, '_');

  const toolkitSlug = COMPOSIO_TOOLKIT_MAP[cleaned];
  if (!toolkitSlug) return null;

  const platform = TOOLKIT_TO_PLATFORM_MAP[toolkitSlug] || cleaned;
  return { platform, toolkitSlug };
}

export function composioToolkitToPlatform(toolkitSlug: string): string {
  const cleaned = String(toolkitSlug || '')
    .toLowerCase()
    .trim()
    .replace(/[\s-]+/g, '');
  return TOOLKIT_TO_PLATFORM_MAP[cleaned] || String(toolkitSlug || '').toLowerCase().trim();
}

function isLocalhostHost(hostname: string): boolean {
  const clean = hostname.toLowerCase().trim();
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '0.0.0.0' || clean === '[::1]' || clean === '::1';
}

/**
 * Resolves the canonical origin for OAuth / payment callback URLs.
 * Always prefers the live request origin so cookies and callbacks match the active host
 * (never letting a localhost NEXT_PUBLIC_APP_URL override Production).
 */
export function resolveAppOrigin(req: {
  url: string;
  nextUrl?: { origin?: string };
  headers?: { get(name: string): string | null };
}): string {
  try {
    const reqOrigin = req.nextUrl?.origin || new URL(req.url).origin;
    if (/^https?:\/\/[^/\s]+/i.test(reqOrigin)) {
      const parsed = new URL(reqOrigin);
      if (parsed.hostname !== '0.0.0.0') {
        return reqOrigin.replace(/\/+$/, '');
      }
    }
  } catch {
    // ignore malformed url
  }

  const forwardedHost = req.headers?.get('x-forwarded-host') || req.headers?.get('host') || '';
  if (forwardedHost && !forwardedHost.startsWith('0.0.0.0')) {
    const proto = req.headers?.get('x-forwarded-proto') || (isLocalhostHost(forwardedHost.split(':')[0] || '') ? 'http' : 'https');
    return `${proto}://${forwardedHost}`.replace(/\/+$/, '');
  }

  const configured = (process.env.NEXT_PUBLIC_SITE_URL || process.env.NEXT_PUBLIC_APP_URL || '').trim();
  if (configured && /^https?:\/\/[^/\s]+/i.test(configured)) {
    try {
      const envHost = new URL(configured).hostname;
      const isProdRuntime = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
      if (!(isProdRuntime && isLocalhostHost(envHost))) {
        return configured.replace(/\/+$/, '');
      }
    } catch {
      // ignore invalid env url
    }
  }

  return 'https://vista-social-app.vercel.app';
}

/**
 * Strict Open-Redirect defense for OAuth ?next=... redirect targets.
 */
export function sanitizeNextPath(raw?: string | null, fallback = '/settings'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('/') ||
    trimmed.startsWith('//') ||
    trimmed.includes('\\') ||
    trimmed.includes('://') ||
    /[\r\n\0]/.test(trimmed)
  ) {
    return fallback;
  }
  return trimmed;
}

export function buildComposioCallbackUrl(
  origin: string,
  params: { next?: string; toolkit: string; platform: string }
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const safeNext = sanitizeNextPath(params.next, '/settings');
  const query = new URLSearchParams({
    next: safeNext,
    toolkit: params.toolkit,
    platform: params.platform,
  });
  return `${cleanOrigin}/api/composio/callback?${query.toString()}`;
}

export function appendQueryParams(
  baseOrigin: string,
  pathWithOptionalQuery: string,
  extraParams: Record<string, string>
): string {
  const safePath = sanitizeNextPath(pathWithOptionalQuery, '/settings');
  const url = new URL(safePath, baseOrigin);
  for (const [k, v] of Object.entries(extraParams)) {
    if (v !== undefined && v !== '') {
      url.searchParams.set(k, v);
    }
  }
  return url.toString();
}

async function composioFetch(
  path: string,
  init: RequestInit & { timeoutMs?: number } = {}
): Promise<Response> {
  const apiKey = getComposioApiKey();
  if (!apiKey || apiKey.length <= 8) {
    throw new ComposioApiError(
      'Variable COMPOSIO_API_KEY manquante ou invalide côté serveur. Ajoutez-la dans Vercel → Environment Variables.',
      503,
      'COMPOSIO_NOT_CONFIGURED'
    );
  }

  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  const versions = normalizedPath.startsWith('/api/v3')
    ? [normalizedPath]
    : [`/api/v3${normalizedPath}`, `/api/v3.1${normalizedPath}`];

  const { timeoutMs = 10000, headers, ...rest } = init;
  let lastRes: Response | null = null;

  for (let i = 0; i < versions.length; i++) {
    const res = await fetch(`https://backend.composio.dev${versions[i]}`, {
      ...rest,
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        ...(headers || {}),
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    lastRes = res;
    if (res.status !== 404 || i === versions.length - 1) {
      return res;
    }
  }

  return lastRes!;
}

async function extractComposioErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const json = (await res.json()) as Record<string, unknown>;
    const msg =
      (typeof json?.message === 'string' && json.message) ||
      (typeof (json?.error as Record<string, unknown> | undefined)?.message === 'string' &&
        ((json.error as Record<string, unknown>).message as string)) ||
      (typeof json?.error === 'string' && json.error) ||
      (typeof json?.detail === 'string' && json.detail);
    if (msg) return msg;
  } catch {
    // ignore json parse failure
  }
  return `${fallback} (HTTP ${res.status})`;
}

export async function resolveAuthConfigId(
  toolkitSlug: string,
  explicitAuthConfigId?: string
): Promise<{ authConfigId: string; created: boolean }> {
  if (explicitAuthConfigId && /^ac_[a-zA-Z0-9_-]+$/.test(explicitAuthConfigId.trim())) {
    return { authConfigId: explicitAuthConfigId.trim(), created: false };
  }

  const upperSlug = toolkitSlug.toUpperCase().replace(/[^A-Z0-9]/g, '_');
  const envSpecific =
    process.env[`COMPOSIO_AUTH_CONFIG_${upperSlug}`] ||
    (toolkitSlug === 'googlemybusiness' ? process.env.COMPOSIO_AUTH_CONFIG_GOOGLE_BUSINESS : undefined);
  if (envSpecific && envSpecific.trim().length > 3) {
    return { authConfigId: envSpecific.trim(), created: false };
  }

  // 1. Lookup existing auth_configs for this toolkit
  const listRes = await composioFetch(
    `/auth_configs?toolkit_slug=${encodeURIComponent(toolkitSlug)}`,
    { method: 'GET' }
  );

  if (listRes.ok) {
    const data = (await listRes.json()) as Record<string, unknown>;
    const items = Array.isArray(data?.items)
      ? (data.items as Array<Record<string, unknown>>)
      : Array.isArray(data)
        ? (data as Array<Record<string, unknown>>)
        : [];

    const matching = items.filter((item) => {
      const slug =
        typeof (item?.toolkit as Record<string, unknown> | undefined)?.slug === 'string'
          ? String((item.toolkit as Record<string, unknown>).slug).toLowerCase()
          : typeof item?.toolkit_slug === 'string'
            ? String(item.toolkit_slug).toLowerCase()
            : '';
      const status = String(item?.status || 'ENABLED').toUpperCase();
      return (!slug || slug === toolkitSlug.toLowerCase()) && status !== 'DISABLED';
    });

    const selected =
      matching.find((item) => Boolean(item?.is_composio_managed)) ||
      matching[0];

    const foundId = selected?.id ? String(selected.id) : '';
    if (foundId) {
      return { authConfigId: foundId, created: false };
    }
  }

  // 2. Auto-provision a Composio Managed Auth config if none exists yet
  const createRes = await composioFetch('/auth_configs', {
    method: 'POST',
    body: JSON.stringify({
      toolkit: { slug: toolkitSlug },
      auth_config: { type: 'use_composio_managed_auth' },
    }),
  });

  if (createRes.ok) {
    const created = (await createRes.json()) as Record<string, unknown>;
    const createdId =
      (created?.auth_config as Record<string, unknown> | undefined)?.id || created?.id;
    if (createdId) {
      return { authConfigId: String(createdId), created: true };
    }
  }

  const errMsg = await extractComposioErrorMessage(
    createRes,
    `Aucune Auth Config trouvée pour "${toolkitSlug}"`
  );
  throw new ComposioApiError(
    `Auth Config Composio introuvable ou OAuth personnalisé requis pour "${toolkitSlug}" : ${errMsg}. Configurez-la dans app.composio.dev → Auth Configs.`,
    createRes.status === 401 || createRes.status === 403 ? 502 : 400,
    'AUTH_CONFIG_REQUIRED'
  );
}

export async function createComposioConnectLink(params: {
  userId: string;
  platformOrToolkit: string;
  callbackUrl: string;
  authConfigIdOverride?: string;
}): Promise<{
  redirectUrl: string;
  connectedAccountId: string | null;
  linkToken: string | null;
  authConfigId: string;
  toolkitSlug: string;
  platform: string;
}> {
  const userId = String(params.userId || '').trim();
  if (!userId) {
    throw new ComposioApiError('userId authentifié requis pour générer un lien Composio.', 401, 'USER_ID_REQUIRED');
  }

  const normalized = normalizePlatformAndToolkit(params.platformOrToolkit);
  if (!normalized) {
    throw new ComposioApiError(
      `Toolkit/plateforme non supporté : ${params.platformOrToolkit}`,
      400,
      'UNSUPPORTED_TOOLKIT'
    );
  }

  const { authConfigId } = await resolveAuthConfigId(
    normalized.toolkitSlug,
    params.authConfigIdOverride
  );

  // Use /api/v3.1/connected_accounts/link (or /api/v3 fallback) with user_id + callback_url
  let res = await composioFetch('/api/v3.1/connected_accounts/link', {
    method: 'POST',
    body: JSON.stringify({
      auth_config_id: authConfigId,
      user_id: userId,
      callback_url: params.callbackUrl,
    }),
  });

  if (res.status === 404) {
    res = await composioFetch('/api/v3/connected_accounts/link', {
      method: 'POST',
      body: JSON.stringify({
        auth_config_id: authConfigId,
        user_id: userId,
        callback_url: params.callbackUrl,
      }),
    });
  }

  if (!res.ok) {
    const errMsg = await extractComposioErrorMessage(
      res,
      `Échec création Connect Link Composio pour ${normalized.toolkitSlug}`
    );
    throw new ComposioApiError(errMsg, res.status >= 400 && res.status < 500 ? res.status : 502);
  }

  const data = (await res.json()) as Record<string, unknown>;
  const redirectUrl = String(data?.redirect_url || data?.redirectUrl || '');
  if (!redirectUrl) {
    throw new ComposioApiError(
      `Réponse Composio sans redirect_url pour ${normalized.toolkitSlug}.`,
      502,
      'MISSING_REDIRECT_URL'
    );
  }

  return {
    redirectUrl,
    connectedAccountId: data?.connected_account_id
      ? String(data.connected_account_id)
      : data?.id
        ? String(data.id)
        : null,
    linkToken: data?.link_token ? String(data.link_token) : null,
    authConfigId,
    toolkitSlug: normalized.toolkitSlug,
    platform: normalized.platform,
  };
}

function normalizeConnectedAccountItem(raw: Record<string, unknown>): NormalizedComposioAccount {
  const toolkitObj = raw?.toolkit as Record<string, unknown> | undefined;
  const toolkitSlug = String(
    toolkitObj?.slug || raw?.toolkit_slug || raw?.appName || raw?.app_name || 'composio'
  )
    .toLowerCase()
    .trim();

  const platform = composioToolkitToPlatform(toolkitSlug);
  const rawState = raw?.state as Record<string, unknown> | undefined;
  const stateVal = (rawState?.val || raw?.data) as Record<string, unknown> | undefined;
  const metaVal = raw?.metadata as Record<string, unknown> | undefined;
  const connParams = raw?.connectionParams as Record<string, unknown> | undefined;

  const extractedHandle =
    metaVal?.username ||
    stateVal?.username ||
    stateVal?.vanityName ||
    stateVal?.email ||
    metaVal?.email ||
    connParams?.email ||
    raw?.alias;

  const username = String(extractedHandle || `@${platform}.composio`).trim();

  const extractedName =
    metaVal?.name ||
    metaVal?.full_name ||
    stateVal?.name ||
    stateVal?.fullName ||
    raw?.alias;

  const accountName = String(
    extractedName || `${platform.charAt(0).toUpperCase() + platform.slice(1)} (${username})`
  ).trim();

  const rawAvatar =
    metaVal?.avatar_url ||
    metaVal?.picture ||
    stateVal?.picture ||
    stateVal?.avatar_url;

  return {
    id: String(raw?.id || raw?.nanoid || ''),
    userId: String(raw?.user_id || raw?.entity_id || raw?.userId || ''),
    toolkitSlug,
    platform,
    status: String(raw?.status || 'UNKNOWN').toUpperCase(),
    accountName,
    username,
    avatarUrl: typeof rawAvatar === 'string' && /^https?:\/\//i.test(rawAvatar) ? rawAvatar : undefined,
    createdAt: raw?.created_at ? String(raw.created_at) : undefined,
  };
}

export async function listComposioConnectedAccounts(
  userId: string,
  statuses: string[] = ['ACTIVE']
): Promise<NormalizedComposioAccount[]> {
  const cleanUserId = String(userId || '').trim();
  if (!cleanUserId || !isComposioConfigured()) return [];

  const params = new URLSearchParams({ user_ids: cleanUserId });
  if (statuses.length > 0) {
    params.set('statuses', statuses.join(','));
  }

  const res = await composioFetch(`/connected_accounts?${params.toString()}`, {
    method: 'GET',
    timeoutMs: 6000,
  });

  if (!res.ok) {
    return [];
  }

  const data = (await res.json()) as Record<string, unknown>;
  const items = Array.isArray(data?.items)
    ? (data.items as Array<Record<string, unknown>>)
    : Array.isArray(data)
      ? (data as Array<Record<string, unknown>>)
      : [];

  return items
    .map(normalizeConnectedAccountItem)
    .filter((acc) => Boolean(acc.id) && (!acc.userId || acc.userId === cleanUserId));
}

export async function getComposioConnectedAccount(
  connectedAccountId: string
): Promise<NormalizedComposioAccount | null> {
  const cleanId = String(connectedAccountId || '').trim();
  if (!cleanId || !isComposioConfigured()) return null;

  const res = await composioFetch(`/connected_accounts/${encodeURIComponent(cleanId)}`, {
    method: 'GET',
    timeoutMs: 6000,
  });

  if (!res.ok) return null;
  const data = (await res.json()) as Record<string, unknown>;
  if (!data || typeof data !== 'object') return null;
  return normalizeConnectedAccountItem(data);
}

export async function verifyComposioAccountOwnership(
  userId: string,
  connectedAccountId: string
): Promise<{ valid: boolean; mismatch: boolean; account: NormalizedComposioAccount | null }> {
  const cleanUserId = String(userId || '').trim();
  const cleanId = String(connectedAccountId || '').trim();
  if (!cleanUserId || !cleanId) {
    return { valid: false, mismatch: false, account: null };
  }

  const allUserAccounts = await listComposioConnectedAccounts(cleanUserId, []);
  const matchedInList = allUserAccounts.find((a) => a.id === cleanId);
  if (matchedInList) {
    return { valid: true, mismatch: false, account: matchedInList };
  }

  const direct = await getComposioConnectedAccount(cleanId);
  if (!direct) {
    return { valid: false, mismatch: false, account: null };
  }

  if (direct.userId && direct.userId !== cleanUserId) {
    return { valid: false, mismatch: true, account: null };
  }

  return { valid: true, mismatch: false, account: direct };
}

export async function revokeComposioConnectedAccount(
  userId: string,
  connectedAccountId: string
): Promise<boolean> {
  const cleanUserId = String(userId || '').trim();
  const cleanId = String(connectedAccountId || '').trim();
  if (!cleanUserId || !cleanId || !isComposioConfigured()) return false;

  const ownership = await verifyComposioAccountOwnership(cleanUserId, cleanId);
  if (ownership.mismatch || !ownership.valid) {
    return false;
  }

  try {
    await composioFetch(`/connected_accounts/${encodeURIComponent(cleanId)}/revoke`, {
      method: 'POST',
      timeoutMs: 6000,
    });
  } catch {
    // try DELETE fallback below
  }

  const delRes = await composioFetch(`/connected_accounts/${encodeURIComponent(cleanId)}`, {
    method: 'DELETE',
    timeoutMs: 6000,
  });
  return delRes.ok;
}

export async function executeComposioTool(params: {
  userId: string;
  toolSlug: string;
  connectedAccountId?: string;
  version?: string;
  arguments: Record<string, unknown>;
}): Promise<{ ok: boolean; data?: unknown; error?: string; status: number }> {
  const cleanUserId = String(params.userId || '').trim();
  if (!cleanUserId) {
    return { ok: false, error: 'userId requis', status: 401 };
  }

  const bodyStr = JSON.stringify({
    user_id: cleanUserId,
    ...(params.connectedAccountId ? { connected_account_id: params.connectedAccountId } : {}),
    version: params.version || 'latest',
    arguments: params.arguments || {},
  });

  let res = await composioFetch(
    `/api/v3.1/tools/execute/${encodeURIComponent(params.toolSlug)}`,
    {
      method: 'POST',
      timeoutMs: 10000,
      body: bodyStr,
    }
  );

  if (res.status === 404) {
    res = await composioFetch(
      `/api/v3/tools/execute/${encodeURIComponent(params.toolSlug)}`,
      {
        method: 'POST',
        timeoutMs: 10000,
        body: bodyStr,
      }
    );
  }

  if (!res.ok) {
    const errMsg = await extractComposioErrorMessage(
      res,
      `Échec exécution outil Composio ${params.toolSlug}`
    );
    return { ok: false, error: errMsg, status: res.status };
  }

  const data = await res.json();
  return { ok: true, data, status: res.status };
}

/**
 * Inspects a Composio `/tools/execute/proxy` JSON envelope so upstream HTTP 4xx/5xx errors
 * wrapped inside a Composio HTTP 200 response are never silently treated as success.
 */
export function inspectComposioProxyOutcome(raw: unknown): {
  ok: boolean;
  status?: number;
  error?: string;
  headers?: Record<string, string>;
} {
  if (!raw || typeof raw !== 'object') {
    return { ok: true };
  }

  const obj = raw as Record<string, unknown>;
  const dataObj =
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : undefined;

  // Normalize response headers (case-insensitive lowercase keys)
  const headers: Record<string, string> = {};
  const rawHeaders =
    (dataObj?.headers as Record<string, unknown> | undefined) ||
    (dataObj?.response_headers as Record<string, unknown> | undefined) ||
    (obj.headers as Record<string, unknown> | undefined) ||
    (obj.response_headers as Record<string, unknown> | undefined);

  if (rawHeaders && typeof rawHeaders === 'object') {
    for (const [k, v] of Object.entries(rawHeaders)) {
      if (typeof v === 'string') {
        headers[k.toLowerCase()] = v;
      } else if (Array.isArray(v) && typeof v[0] === 'string') {
        headers[k.toLowerCase()] = v[0];
      }
    }
  }

  const statusCandidate = [
    dataObj?.status,
    dataObj?.status_code,
    dataObj?.http_status,
    obj.status_code,
    obj.status,
  ].find((s) => typeof s === 'number' && Number.isFinite(s)) as number | undefined;

  const explicitlyFailed =
    obj.successful === false ||
    dataObj?.successful === false ||
    (typeof statusCandidate === 'number' && statusCandidate >= 400);

  if (explicitlyFailed) {
    const respData =
      dataObj?.response_data && typeof dataObj.response_data === 'object'
        ? (dataObj.response_data as Record<string, unknown>)
        : undefined;
    const errorMsg =
      (typeof respData?.message === 'string' && respData.message) ||
      (typeof respData?.error === 'string' && respData.error) ||
      (typeof (dataObj?.error as Record<string, unknown> | undefined)?.message === 'string' &&
        String((dataObj?.error as Record<string, unknown>).message)) ||
      (typeof dataObj?.error === 'string' && dataObj.error) ||
      (typeof dataObj?.message === 'string' && dataObj.message) ||
      (typeof (obj.error as Record<string, unknown> | undefined)?.message === 'string' &&
        String((obj.error as Record<string, unknown>).message)) ||
      (typeof obj.error === 'string' && obj.error) ||
      (typeof obj.message === 'string' && obj.message) ||
      `Erreur API distante (HTTP ${statusCandidate ?? 'inconnu'})`;

    return {
      ok: false,
      status: statusCandidate,
      error: errorMsg,
      ...(Object.keys(headers).length > 0 ? { headers } : {}),
    };
  }

  return {
    ok: true,
    ...(typeof statusCandidate === 'number' ? { status: statusCandidate } : {}),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  };
}

/**
 * Server-only helper to fetch the upstream OAuth Bearer token for a Composio connected account
 * exclusively for authenticated binary media PUT uploads (never log or return to clients).
 */
export async function getComposioConnectedAccountToken(
  connectedAccountId: string
): Promise<string | null> {
  const cleanId = String(connectedAccountId || '').trim();
  if (!cleanId || !isComposioConfigured()) return null;

  try {
    let res = await composioFetch(`/api/v3/connected_accounts/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      timeoutMs: 8000,
    });
    if (res.status === 404) {
      res = await composioFetch(`/api/v3.1/connected_accounts/${encodeURIComponent(cleanId)}`, {
        method: 'GET',
        timeoutMs: 8000,
      });
    }
    if (!res.ok) return null;

    const json = (await res.json()) as Record<string, unknown>;
    const stateObj = json.state as Record<string, unknown> | undefined;
    const stateVal = stateObj?.val as Record<string, unknown> | undefined;
    const dataObj = json.data as Record<string, unknown> | undefined;
    const paramsObj = json.params as Record<string, unknown> | undefined;
    const connParams = json.connectionParams as Record<string, unknown> | undefined;

    const token =
      (typeof stateVal?.access_token === 'string' && stateVal.access_token) ||
      (typeof stateObj?.access_token === 'string' && stateObj.access_token) ||
      (typeof dataObj?.access_token === 'string' && dataObj.access_token) ||
      (typeof paramsObj?.access_token === 'string' && paramsObj.access_token) ||
      (typeof connParams?.access_token === 'string' && connParams.access_token) ||
      (typeof json.access_token === 'string' && json.access_token) ||
      '';

    return token.trim() || null;
  } catch {
    return null;
  }
}

/**
 * Executes a proxied HTTP GET/POST call against an upstream provider API using Composio's
 * server-side OAuth token injection (`/api/v3.1/tools/execute/proxy`).
 */
export async function executeComposioProxy(params: {
  userId: string;
  connectedAccountId: string;
  endpoint: string;
  method?: 'GET' | 'POST';
  body?: Record<string, unknown>;
  headers?: Record<string, string>;
}): Promise<{ ok: boolean; data?: unknown; headers?: Record<string, string>; error?: string; status: number }> {
  const cleanUserId = String(params.userId || '').trim();
  const cleanAccountId = String(params.connectedAccountId || '').trim();
  if (!cleanUserId || !cleanAccountId) {
    return { ok: false, error: 'userId et connectedAccountId requis', status: 400 };
  }

  const parameters: Array<{ name: string; value: string; in: string }> = [];
  if (params.headers) {
    for (const [k, v] of Object.entries(params.headers)) {
      parameters.push({ name: k, value: v, in: 'header' });
    }
  }

  const bodyStr = JSON.stringify({
    connected_account_id: cleanAccountId,
    user_id: cleanUserId,
    endpoint: params.endpoint,
    method: params.method || 'GET',
    ...(params.body ? { body: params.body } : {}),
    ...(parameters.length > 0 ? { parameters } : {}),
  });

  let res = await composioFetch('/api/v3.1/tools/execute/proxy', {
    method: 'POST',
    timeoutMs: 12000,
    body: bodyStr,
  });

  if (res.status === 404) {
    res = await composioFetch('/api/v3/tools/execute/proxy', {
      method: 'POST',
      timeoutMs: 12000,
      body: bodyStr,
    });
  }

  if (!res.ok) {
    const errMsg = await extractComposioErrorMessage(
      res,
      `Échec proxy Composio (${params.endpoint})`
    );
    return { ok: false, error: errMsg, status: res.status };
  }

  const data = await res.json();
  const outcome = inspectComposioProxyOutcome(data);
  if (!outcome.ok) {
    return {
      ok: false,
      data,
      headers: outcome.headers,
      error: outcome.error || `Échec API distante (${params.endpoint})`,
      status: outcome.status || res.status,
    };
  }

  return {
    ok: true,
    data,
    headers: outcome.headers,
    status: outcome.status || res.status,
  };
}

function extractToolPayload(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const dataObj = obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : undefined;
  const nested =
    (dataObj?.response_data as Record<string, unknown> | undefined) ||
    (dataObj?.body as Record<string, unknown> | undefined) ||
    dataObj ||
    (obj.response_data as Record<string, unknown> | undefined) ||
    (obj.body as Record<string, unknown> | undefined) ||
    obj;
  if (nested && typeof nested === 'object') {
    const inner = (nested as Record<string, unknown>).profile || nested;
    return inner && typeof inner === 'object' ? (inner as Record<string, unknown>) : null;
  }
  return null;
}

function validHttpUrl(val: unknown): string | undefined {
  return typeof val === 'string' && /^https?:\/\//i.test(val.trim()) ? val.trim() : undefined;
}

/**
 * Enriches a connected Composio account with real profile info from the upstream network
 * using Composio v3.1 Proxy Execute (with direct tool execution fallback).
 */
export async function enrichComposioAccountProfile(
  userId: string,
  acc: NormalizedComposioAccount
): Promise<NormalizedComposioAccount> {
  if (acc.status !== 'ACTIVE' || !isComposioConfigured()) return acc;

  try {
    if (acc.platform === 'linkedin') {
      // 1. Primary: LinkedIn OpenID Connect userinfo (matches openid + profile + email scopes)
      let res = await executeComposioProxy({
        userId,
        connectedAccountId: acc.id,
        endpoint: 'https://api.linkedin.com/v2/userinfo',
        method: 'GET',
      });

      // 2. Fallback: LINKEDIN_GET_MY_INFO tool
      if (!res.ok) {
        res = await executeComposioTool({
          userId,
          toolSlug: 'LINKEDIN_GET_MY_INFO',
          connectedAccountId: acc.id,
          version: 'latest',
          arguments: {},
        });
      }

      if (res.ok && res.data) {
        const p = extractToolPayload(res.data);
        if (p) {
          const fullName =
            (typeof p.name === 'string' && p.name.trim()) ||
            [p.given_name, p.family_name].filter((v) => typeof v === 'string' && v.trim()).join(' ').trim() ||
            [p.localizedFirstName, p.localizedLastName]
              .filter((v) => typeof v === 'string' && v.trim())
              .join(' ')
              .trim();
          const email =
            (typeof p.email === 'string' && p.email.trim()) ||
            (typeof p.emailAddress === 'string' && p.emailAddress.trim()) ||
            '';
          const vanity = typeof p.vanityName === 'string' && p.vanityName.trim() ? p.vanityName.trim() : '';
          const picture = validHttpUrl(p.picture) || validHttpUrl(p.profilePicture);

          if (fullName || email || vanity) {
            const nextHandle = vanity
              ? vanity.startsWith('@')
                ? vanity
                : `@${vanity}`
              : email || acc.username;
            return {
              ...acc,
              accountName: fullName || acc.accountName,
              username: nextHandle,
              avatarUrl: picture || acc.avatarUrl,
              syncDiagnostic: 'ok:linkedin_profile',
            };
          }
        }
      }
      return { ...acc, syncDiagnostic: res.error || `linkedin_sync_${res.status}` };
    }

    if (acc.platform === 'instagram') {
      let res = await executeComposioProxy({
        userId,
        connectedAccountId: acc.id,
        endpoint: 'https://graph.instagram.com/me?fields=id,username,name,profile_picture_url,followers_count',
        method: 'GET',
      });
      if (!res.ok) {
        res = await executeComposioProxy({
          userId,
          connectedAccountId: acc.id,
          endpoint:
            'https://graph.facebook.com/v21.0/me/accounts?fields=name,instagram_business_account{id,username,name,profile_picture_url,followers_count}',
          method: 'GET',
        });
      }
      if (res.ok && res.data) {
        const p = extractToolPayload(res.data);
        const ig =
          (Array.isArray(p?.data) && (p.data[0] as Record<string, unknown> | undefined)?.instagram_business_account as
            | Record<string, unknown>
            | undefined) || p;
        const uname = typeof ig?.username === 'string' ? ig.username.trim() : '';
        const name = typeof ig?.name === 'string' ? ig.name.trim() : '';
        const pic = validHttpUrl(ig?.profile_picture_url);
        const followers = typeof ig?.followers_count === 'number' ? ig.followers_count : undefined;
        if (uname || name) {
          return {
            ...acc,
            accountName: name || `@${uname}`,
            username: uname ? (uname.startsWith('@') ? uname : `@${uname}`) : acc.username,
            avatarUrl: pic || acc.avatarUrl,
            followersCount: followers,
            syncDiagnostic: 'ok:instagram_profile',
          };
        }
      }
      return { ...acc, syncDiagnostic: res.error || `instagram_sync_${res.status}` };
    }

    if (acc.platform === 'facebook') {
      const res = await executeComposioProxy({
        userId,
        connectedAccountId: acc.id,
        endpoint: 'https://graph.facebook.com/v21.0/me?fields=id,name,email,picture.type(large)',
        method: 'GET',
      });
      if (res.ok && res.data) {
        const p = extractToolPayload(res.data);
        const name = typeof p?.name === 'string' ? p.name.trim() : '';
        const email = typeof p?.email === 'string' ? p.email.trim() : '';
        const picData = (p?.picture as Record<string, unknown> | undefined)?.data as
          | Record<string, unknown>
          | undefined;
        const pic = validHttpUrl(picData?.url) || validHttpUrl(p?.picture);
        if (name || email) {
          return {
            ...acc,
            accountName: name || acc.accountName,
            username: email || name || acc.username,
            avatarUrl: pic || acc.avatarUrl,
            syncDiagnostic: 'ok:facebook_profile',
          };
        }
      }
      return { ...acc, syncDiagnostic: res.error || `facebook_sync_${res.status}` };
    }

    if (acc.platform === 'tiktok') {
      const res = await executeComposioProxy({
        userId,
        connectedAccountId: acc.id,
        endpoint:
          'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url,username,follower_count',
        method: 'GET',
      });
      if (res.ok && res.data) {
        const p = extractToolPayload(res.data);
        const userObj =
          ((p?.data as Record<string, unknown> | undefined)?.user as Record<string, unknown> | undefined) ||
          (p?.user as Record<string, unknown> | undefined) ||
          p;
        const displayName = typeof userObj?.display_name === 'string' ? userObj.display_name.trim() : '';
        const uname = typeof userObj?.username === 'string' ? userObj.username.trim() : '';
        const avatar = validHttpUrl(userObj?.avatar_url);
        const followers = typeof userObj?.follower_count === 'number' ? userObj.follower_count : undefined;
        if (displayName || uname) {
          return {
            ...acc,
            accountName: displayName || `@${uname}`,
            username: uname ? (uname.startsWith('@') ? uname : `@${uname}`) : acc.username,
            avatarUrl: avatar || acc.avatarUrl,
            followersCount: followers,
            syncDiagnostic: 'ok:tiktok_profile',
          };
        }
      }
      return { ...acc, syncDiagnostic: res.error || `tiktok_sync_${res.status}` };
    }

    if (acc.platform === 'twitter') {
      const res = await executeComposioProxy({
        userId,
        connectedAccountId: acc.id,
        endpoint: 'https://api.x.com/2/users/me?user.fields=name,username,profile_image_url,public_metrics',
        method: 'GET',
      });
      if (res.ok && res.data) {
        const p = extractToolPayload(res.data);
        const u = (p?.data as Record<string, unknown> | undefined) || p;
        const name = typeof u?.name === 'string' ? u.name.trim() : '';
        const uname = typeof u?.username === 'string' ? u.username.trim() : '';
        const pic = validHttpUrl(u?.profile_image_url);
        const metrics = u?.public_metrics as Record<string, unknown> | undefined;
        const followers = typeof metrics?.followers_count === 'number' ? metrics.followers_count : undefined;
        if (name || uname) {
          return {
            ...acc,
            accountName: name || `@${uname}`,
            username: uname ? (uname.startsWith('@') ? uname : `@${uname}`) : acc.username,
            avatarUrl: pic || acc.avatarUrl,
            followersCount: followers,
            syncDiagnostic: 'ok:twitter_profile',
          };
        }
      }
      return { ...acc, syncDiagnostic: res.error || `twitter_sync_${res.status}` };
    }

    if (acc.platform === 'youtube') {
      const res = await executeComposioProxy({
        userId,
        connectedAccountId: acc.id,
        endpoint: 'https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&mine=true',
        method: 'GET',
      });
      if (res.ok && res.data) {
        const p = extractToolPayload(res.data);
        const items = Array.isArray(p?.items) ? (p.items as Array<Record<string, unknown>>) : [];
        const ch = items[0];
        const snippet = ch?.snippet as Record<string, unknown> | undefined;
        const stats = ch?.statistics as Record<string, unknown> | undefined;
        const title = typeof snippet?.title === 'string' ? snippet.title.trim() : '';
        const customUrl = typeof snippet?.customUrl === 'string' ? snippet.customUrl.trim() : '';
        const thumb = validHttpUrl(
          ((snippet?.thumbnails as Record<string, unknown> | undefined)?.default as
            | Record<string, unknown>
            | undefined)?.url
        );
        const subs = stats?.subscriberCount ? Number(stats.subscriberCount) : undefined;
        if (title) {
          return {
            ...acc,
            accountName: title,
            username: customUrl || title,
            avatarUrl: thumb || acc.avatarUrl,
            followersCount: Number.isFinite(subs) ? subs : undefined,
            syncDiagnostic: 'ok:youtube_profile',
          };
        }
      }
      return { ...acc, syncDiagnostic: res.error || `youtube_sync_${res.status}` };
    }

    if (acc.platform === 'gmail') {
      let res = await executeComposioProxy({
        userId,
        connectedAccountId: acc.id,
        endpoint: 'https://gmail.googleapis.com/gmail/v1/users/me/profile',
        method: 'GET',
      });
      if (!res.ok) {
        res = await executeComposioTool({
          userId,
          toolSlug: 'GMAIL_GET_PROFILE',
          connectedAccountId: acc.id,
          version: 'latest',
          arguments: { user_id: 'me' },
        });
      }
      if (res.ok && res.data) {
        const p = extractToolPayload(res.data);
        const email =
          (typeof p?.emailAddress === 'string' && p.emailAddress.trim()) ||
          (typeof p?.email === 'string' && p.email.trim()) ||
          '';
        if (email) {
          return {
            ...acc,
            accountName: `Gmail (${email})`,
            username: email,
            syncDiagnostic: 'ok:gmail_profile',
          };
        }
      }
      return { ...acc, syncDiagnostic: res.error || `gmail_sync_${res.status}` };
    }
  } catch (err) {
    return {
      ...acc,
      syncDiagnostic: err instanceof Error ? err.message : 'enrichment_error',
    };
  }

  return acc;
}

export function normalizeSocialHandle(value?: string | null): string {
  return String(value || '')
    .toLowerCase()
    .trim()
    .replace(/^@+/, '');
}

export function deduplicateComposioAccounts<
  T extends { id: string; platform: string; username?: string; accountName?: string; status?: string },
>(accounts: T[], preferredPlatformAccountIds?: Set<string>): T[] {
  const chosenByKey = new Map<string, T>();

  for (const acc of accounts) {
    const plat = String(acc.platform || '').toLowerCase().trim();
    const handle = normalizeSocialHandle(acc.username || acc.accountName) || acc.id;
    const key = `${plat}::${handle}`;
    const existing = chosenByKey.get(key);

    if (!existing) {
      chosenByKey.set(key, acc);
      continue;
    }

    const accPreferred = Boolean(preferredPlatformAccountIds?.has(acc.id));
    const existingPreferred = Boolean(preferredPlatformAccountIds?.has(existing.id));
    if (accPreferred && !existingPreferred) {
      chosenByKey.set(key, acc);
    }
  }

  return Array.from(chosenByKey.values());
}

export async function syncComposioAccountsToSupabase(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  userId: string;
  workspaceId?: string;
  encryptTokenFn: (raw: string) => string;
  accounts?: NormalizedComposioAccount[];
}): Promise<{
  accounts: NormalizedComposioAccount[];
  activeToolkits: string[];
  diagnostics: Array<{ platform: string; accountName: string; status: string }>;
}> {
  const rawAccounts =
    params.accounts || (await listComposioConnectedAccounts(params.userId, ['ACTIVE']));

  const activeAccounts = await Promise.all(
    rawAccounts.map((acc) => enrichComposioAccountProfile(params.userId, acc))
  );

  const activeToolkits = Array.from(
    new Set(
      activeAccounts
        .filter((a) => a.status === 'ACTIVE')
        .map((a) => a.toolkitSlug)
    )
  );

  const diagnostics = activeAccounts.map((a) => ({
    platform: a.platform,
    accountName: a.accountName,
    status: a.syncDiagnostic || 'fallback',
  }));

  if (!params.supabase || !params.workspaceId || activeAccounts.length === 0) {
    return { accounts: activeAccounts, activeToolkits, diagnostics };
  }

  const nowIso = new Date().toISOString();

  // Fetch existing workspace accounts oldest-first so canonical UUIDs are preserved permanently
  const { data: existingRows } = await params.supabase
    .from('social_accounts')
    .select('id, platform, platform_account_id, username, account_name')
    .eq('workspace_id', params.workspaceId)
    .order('created_at', { ascending: true });

  const existingList = (existingRows || []) as Array<{
    id: string;
    platform: string;
    platform_account_id?: string | null;
    username?: string | null;
    account_name?: string | null;
  }>;

  const preferredPlatformIds = new Set<string>(
    existingList.map((r) => String(r.platform_account_id || '')).filter(Boolean)
  );
  const canonicalAccounts = deduplicateComposioAccounts(
    activeAccounts.filter((a) => a.status === 'ACTIVE'),
    preferredPlatformIds
  );

  for (const acc of canonicalAccounts) {
    try {
      const encryptedToken = params.encryptTokenFn(`composio:${acc.id}`);
      const normalizedHandle = normalizeSocialHandle(acc.username || acc.accountName);

      // 1. Exact platform + platform_account_id match; 2. Same platform + normalized handle match (prevents UUID churn)
      const existing =
        existingList.find(
          (r) => r.platform === acc.platform && r.platform_account_id === acc.id
        ) ||
        (normalizedHandle
          ? existingList.find(
              (r) =>
                r.platform === acc.platform &&
                normalizeSocialHandle(r.username || r.account_name) === normalizedHandle
            )
          : undefined);

      const metadata = {
        connected_via: 'composio_v3',
        composio_connection_id: acc.id,
        composio_user_id: params.userId,
        toolkit_slug: acc.toolkitSlug,
        sync_diagnostic: acc.syncDiagnostic || 'ok',
        synced_at: nowIso,
      };

      if (existing?.id) {
        await params.supabase
          .from('social_accounts')
          .update({
            platform_account_id: acc.id,
            account_name: acc.accountName.slice(0, 120),
            username: acc.username.slice(0, 120),
            ...(acc.avatarUrl ? { avatar_url: acc.avatarUrl } : {}),
            ...(typeof acc.followersCount === 'number' ? { followers_count: acc.followersCount } : {}),
            access_token: encryptedToken,
            is_connected: true,
            status: 'active',
            metadata,
            updated_at: nowIso,
          })
          .eq('id', existing.id);
      } else {
        const { data: insertedRow } = await params.supabase
          .from('social_accounts')
          .insert({
            workspace_id: params.workspaceId,
            platform: acc.platform,
            platform_account_id: acc.id,
            account_name: acc.accountName.slice(0, 120),
            username: acc.username.slice(0, 120),
            avatar_url: acc.avatarUrl || '/flyers/tech-saas.svg',
            access_token: encryptedToken,
            is_connected: true,
            status: 'active',
            followers_count: typeof acc.followersCount === 'number' ? acc.followersCount : 0,
            metadata,
          })
          .select('id, platform, platform_account_id, username, account_name')
          .maybeSingle();

        if (insertedRow) {
          existingList.push(insertedRow);
        }
      }
    } catch {
      // non-blocking per account sync
    }
  }

  return { accounts: activeAccounts, activeToolkits, diagnostics };
}
