import { encryptToken, decryptToken } from '@/lib/security/encryption';

export const CAL_API_BASE = 'https://api.cal.com/v2';

export interface CalComEventType {
  id: number;
  title: string;
  slug: string;
  lengthInMinutes: number;
  bookingUrl: string;
}

export interface CalComWorkspaceConfig {
  configured: boolean;
  source: 'env' | 'workspace' | 'none';
  apiKey?: string;
  username?: string;
  name?: string;
  email?: string;
  bookingUrl: string;
  eventTypes: CalComEventType[];
  error?: string;
}

function getCalApiKeyFromEnv(): string {
  return (process.env.CAL_API_KEY || process.env.CALCOM_API_KEY || '').trim();
}

function getCalBookingUrlFromEnv(): string {
  return (process.env.CAL_BOOKING_URL || process.env.NEXT_PUBLIC_CAL_URL || '').trim();
}

async function calFetch<T = Record<string, unknown>>(
  path: string,
  apiKey: string,
  options: { method?: 'GET' | 'POST'; body?: Record<string, unknown>; apiVersion?: string } = {}
): Promise<{ ok: boolean; status: number; data?: T; error?: string }> {
  try {
    const res = await fetch(`${CAL_API_BASE}${path}`, {
      method: options.method || 'GET',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'cal-api-version': options.apiVersion || '2024-06-14',
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(9000),
      cache: 'no-store',
    });

    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || json.status === 'error') {
      const errMsg =
        (typeof json.message === 'string' && json.message) ||
        (typeof (json.error as Record<string, unknown> | undefined)?.message === 'string' &&
          ((json.error as Record<string, unknown>).message as string)) ||
        `Cal.com HTTP ${res.status}`;
      return { ok: false, status: res.status, error: errMsg };
    }

    return { ok: true, status: res.status, data: (json.data ?? json) as T };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'Erreur réseau Cal.com v2',
    };
  }
}

export async function fetchCalComProfile(apiKey: string): Promise<{
  ok: boolean;
  username?: string;
  name?: string;
  email?: string;
  error?: string;
}> {
  // Cal.com v2 /v2/me uses cal-api-version 2024-08-13 (fallback 2024-06-14)
  let res = await calFetch<Record<string, unknown>>('/me', apiKey, {
    apiVersion: '2024-08-13',
  });
  if (!res.ok) {
    res = await calFetch<Record<string, unknown>>('/me', apiKey, {
      apiVersion: '2024-06-14',
    });
  }
  if (!res.ok || !res.data) {
    return { ok: false, error: res.error || 'Clé API Cal.com invalide' };
  }

  return {
    ok: true,
    username: typeof res.data.username === 'string' ? res.data.username : undefined,
    name: typeof res.data.name === 'string' ? res.data.name : undefined,
    email: typeof res.data.email === 'string' ? res.data.email : undefined,
  };
}

export async function listCalComEventTypes(
  apiKey: string,
  username?: string
): Promise<CalComEventType[]> {
  const res = await calFetch<Array<Record<string, unknown>> | Record<string, unknown>>(
    '/event-types',
    apiKey,
    { apiVersion: '2024-06-14' }
  );
  if (!res.ok || !res.data) return [];

  const rawList = Array.isArray(res.data)
    ? res.data
    : Array.isArray((res.data as Record<string, unknown>).eventTypeGroups)
      ? (((res.data as Record<string, unknown>).eventTypeGroups as Array<Record<string, unknown>>)[0]
          ?.eventTypes as Array<Record<string, unknown>> | undefined) || []
      : [];

  return rawList
    .filter((et) => typeof et?.slug === 'string')
    .map((et) => {
      const slug = String(et.slug);
      const ownerUsername =
        username ||
        (typeof (et.owner as Record<string, unknown> | undefined)?.username === 'string'
          ? String((et.owner as Record<string, unknown>).username)
          : '');
      const bookingUrl =
        (typeof et.link === 'string' && et.link) ||
        (ownerUsername ? `https://cal.com/${ownerUsername}/${slug}` : `https://cal.com/${slug}`);
      return {
        id: Number(et.id || 0),
        title: String(et.title || slug),
        slug,
        lengthInMinutes: Number(et.lengthInMinutes || et.length || 15),
        bookingUrl,
      };
    });
}

export async function createCalComEventType(
  apiKey: string,
  params: { title: string; slug: string; lengthInMinutes: number; username?: string }
): Promise<CalComEventType | null> {
  const res = await calFetch<Record<string, unknown>>('/event-types', apiKey, {
    method: 'POST',
    apiVersion: '2024-06-14',
    body: {
      title: params.title,
      slug: params.slug,
      lengthInMinutes: params.lengthInMinutes,
      description: 'Rendez-vous commercial réservé via PulseSocial',
    },
  });
  if (!res.ok || !res.data) return null;
  const slug = typeof res.data.slug === 'string' ? res.data.slug : params.slug;
  return {
    id: Number(res.data.id || 0),
    title: typeof res.data.title === 'string' ? res.data.title : params.title,
    slug,
    lengthInMinutes: Number(res.data.lengthInMinutes || params.lengthInMinutes),
    bookingUrl: params.username
      ? `https://cal.com/${params.username}/${slug}`
      : `https://cal.com/${slug}`,
  };
}

export async function loadWorkspaceCalComConfig(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  workspaceId?: string
): Promise<CalComWorkspaceConfig> {
  const envKey = getCalApiKeyFromEnv();
  const envUrl = getCalBookingUrlFromEnv();

  let storedKey = '';
  let storedUrl = '';
  let storedUsername = '';

  if (supabase && workspaceId) {
    try {
      const { data: row } = await supabase
        .from('app_config')
        .select('value')
        .eq('key', `calcom_config_${workspaceId}`)
        .maybeSingle();

      const val = (row?.value || {}) as Record<string, unknown>;
      if (typeof val.encryptedApiKey === 'string' && val.encryptedApiKey) {
        try {
          storedKey = decryptToken(val.encryptedApiKey);
        } catch {
          storedKey = '';
        }
      }
      if (typeof val.bookingUrl === 'string') storedUrl = val.bookingUrl.trim();
      if (typeof val.username === 'string') storedUsername = val.username.trim();
    } catch {
      // non-blocking
    }
  }

  const activeKey = envKey || storedKey;
  const source: 'env' | 'workspace' | 'none' = envKey ? 'env' : storedKey || storedUrl ? 'workspace' : 'none';

  if (activeKey) {
    const profile = await fetchCalComProfile(activeKey);
    const username = profile.username || storedUsername;
    const eventTypes = await listCalComEventTypes(activeKey, username);
    const defaultBookingUrl =
      storedUrl ||
      envUrl ||
      eventTypes[0]?.bookingUrl ||
      (username ? `https://cal.com/${username}` : '');

    return {
      configured: Boolean(defaultBookingUrl || eventTypes.length > 0),
      source,
      username,
      name: profile.name,
      email: profile.email,
      bookingUrl: defaultBookingUrl,
      eventTypes,
      ...(profile.ok ? {} : { error: profile.error }),
    };
  }

  const fallbackUrl = storedUrl || envUrl;
  return {
    configured: Boolean(fallbackUrl),
    source: fallbackUrl ? (envUrl ? 'env' : 'workspace') : 'none',
    username: storedUsername || undefined,
    bookingUrl: fallbackUrl,
    eventTypes: fallbackUrl
      ? [{ id: 0, title: 'Rendez-vous 15 min', slug: 'rdv-15min', lengthInMinutes: 15, bookingUrl: fallbackUrl }]
      : [],
  };
}

export async function saveWorkspaceCalComConfig(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any,
  workspaceId: string,
  params: {
    apiKey?: string;
    bookingUrl?: string;
    username?: string;
  }
): Promise<void> {
  if (!supabase || !workspaceId) return;

  const { data: existing } = await supabase
    .from('app_config')
    .select('value')
    .eq('key', `calcom_config_${workspaceId}`)
    .maybeSingle();

  const prev = (existing?.value || {}) as Record<string, unknown>;
  const nextVal: Record<string, unknown> = {
    ...prev,
    updatedAt: new Date().toISOString(),
  };

  if (params.apiKey && params.apiKey.trim()) {
    nextVal.encryptedApiKey = encryptToken(params.apiKey.trim());
  }
  if (typeof params.bookingUrl === 'string') {
    nextVal.bookingUrl = params.bookingUrl.trim();
  }
  if (typeof params.username === 'string' && params.username.trim()) {
    nextVal.username = params.username.trim();
  }

  await supabase.from('app_config').upsert({
    key: `calcom_config_${workspaceId}`,
    value: nextVal,
  });
}
