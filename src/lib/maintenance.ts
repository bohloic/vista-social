export interface MaintenanceConfig {
  enabled: boolean;
  message: string;
  estimatedReturn: string;
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_MAINTENANCE_CONFIG: MaintenanceConfig = {
  enabled: false,
  message: 'PulseSocial est actuellement en maintenance planifiée. Nos équipes rétablissent le service très rapidement.',
  estimatedReturn: '',
};

const CACHE_TTL_MS = 3000;

interface CacheStore {
  config: MaintenanceConfig;
  expiresAt: number;
}

const globalForMaintenance = globalThis as typeof globalThis & {
  __pulseMaintenanceCache?: CacheStore;
};

function getSupabaseRestConfig(): { url: string; key: string } | null {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://ljpslbcouvyyzzvxxfme.supabase.co').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) return null;
  return { url: url.replace(/\/+$/, ''), key };
}

export function clearMaintenanceCache(): void {
  delete globalForMaintenance.__pulseMaintenanceCache;
}

export function normalizeMaintenanceConfig(raw: unknown): MaintenanceConfig {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_MAINTENANCE_CONFIG };
  }
  const obj = raw as Record<string, unknown>;
  return {
    enabled: Boolean(obj.enabled),
    message:
      typeof obj.message === 'string' && obj.message.trim().length > 0
        ? obj.message.trim().slice(0, 400)
        : DEFAULT_MAINTENANCE_CONFIG.message,
    estimatedReturn:
      typeof obj.estimatedReturn === 'string' ? obj.estimatedReturn.trim().slice(0, 120) : '',
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : undefined,
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : undefined,
  };
}

/**
 * Edge & Node compatible reader for global site maintenance state in `app_config`.
 * Uses a 3s in-memory cache and fails open (enabled: false) if Supabase is unreachable.
 */
export async function getMaintenanceStatus(bypassCache = false): Promise<MaintenanceConfig> {
  const now = Date.now();
  const cached = globalForMaintenance.__pulseMaintenanceCache;
  if (!bypassCache && cached && cached.expiresAt > now) {
    return cached.config;
  }

  const rest = getSupabaseRestConfig();
  if (!rest) {
    return { ...DEFAULT_MAINTENANCE_CONFIG };
  }

  try {
    const res = await fetch(
      `${rest.url}/rest/v1/app_config?key=eq.site_maintenance&select=value&limit=1`,
      {
        method: 'GET',
        headers: {
          apikey: rest.key,
          Authorization: `Bearer ${rest.key}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(1500),
      }
    );

    if (!res.ok) {
      return cached?.config || { ...DEFAULT_MAINTENANCE_CONFIG };
    }

    const rows = (await res.json()) as Array<{ value?: unknown }>;
    const config =
      Array.isArray(rows) && rows.length > 0
        ? normalizeMaintenanceConfig(rows[0]?.value)
        : { ...DEFAULT_MAINTENANCE_CONFIG };

    globalForMaintenance.__pulseMaintenanceCache = {
      config,
      expiresAt: now + CACHE_TTL_MS,
    };
    return config;
  } catch {
    return cached?.config || { ...DEFAULT_MAINTENANCE_CONFIG };
  }
}

export async function setMaintenanceStatus(
  input: MaintenanceConfig
): Promise<MaintenanceConfig> {
  const normalized = normalizeMaintenanceConfig({
    ...input,
    updatedAt: new Date().toISOString(),
  });

  const rest = getSupabaseRestConfig();
  if (!rest) {
    throw new Error('Configuration Supabase serveur manquante.');
  }

  const res = await fetch(`${rest.url}/rest/v1/app_config?on_conflict=key`, {
    method: 'POST',
    headers: {
      apikey: rest.key,
      Authorization: `Bearer ${rest.key}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    body: JSON.stringify({
      key: 'site_maintenance',
      value: normalized,
    }),
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(errText || `Erreur Supabase (${res.status}) lors de la mise à jour maintenance.`);
  }

  globalForMaintenance.__pulseMaintenanceCache = {
    config: normalized,
    expiresAt: Date.now() + CACHE_TTL_MS,
  };

  return normalized;
}

