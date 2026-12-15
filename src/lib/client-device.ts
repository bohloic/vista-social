'use client';

export interface ClientDeviceSignals {
  screenResolution?: string;
  timezone?: string;
  language?: string;
  platform?: string;
  hardwareConcurrency?: number;
  deviceMemoryGb?: number;
  touchPoints?: number;
  canvasHash?: string;
  clientInstallId?: string;
}

const INSTALL_ID_KEY = 'pulsesocial_device_install_id';

function hashStringSimple(input: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < input.length; i++) {
    const ch = input.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16);
}

function getOrCreateInstallId(): string | undefined {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return undefined;
    let existing = window.localStorage.getItem(INSTALL_ID_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
      return existing;
    }
    const randomPart =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID().replace(/-/g, '')
        : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
    existing = `ps_${randomPart.slice(0, 32)}`;
    window.localStorage.setItem(INSTALL_ID_KEY, existing);
    return existing;
  } catch {
    return undefined;
  }
}

function computeLightweightCanvasHash(): string | undefined {
  try {
    if (typeof document === 'undefined') return undefined;
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 40;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;
    ctx.textBaseline = 'top';
    ctx.font = '14px sans-serif';
    ctx.fillStyle = '#7C3AED';
    ctx.fillRect(4, 4, 40, 20);
    ctx.fillStyle = '#1E1B4B';
    ctx.fillText('PulseSocial-FP-v1', 8, 10);
    const dataUrl = canvas.toDataURL();
    return hashStringSimple(dataUrl);
  } catch {
    return undefined;
  }
}

export function collectClientDeviceSignals(): ClientDeviceSignals {
  if (typeof window === 'undefined') return {};
  try {
    const nav = window.navigator as Navigator & {
      deviceMemory?: number;
      userAgentData?: { platform?: string };
    };
    const screenRes =
      typeof window.screen !== 'undefined'
        ? `${window.screen.width}x${window.screen.height}@${window.devicePixelRatio || 1}`
        : undefined;
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    const language = nav.language || undefined;
    const platform = nav.userAgentData?.platform || nav.platform || undefined;
    const hardwareConcurrency =
      typeof nav.hardwareConcurrency === 'number' && Number.isFinite(nav.hardwareConcurrency)
        ? Math.min(256, Math.max(1, Math.round(nav.hardwareConcurrency)))
        : undefined;
    const deviceMemoryGb =
      typeof nav.deviceMemory === 'number' && Number.isFinite(nav.deviceMemory)
        ? Math.min(1024, Math.max(0.25, nav.deviceMemory))
        : undefined;
    const touchPoints =
      typeof nav.maxTouchPoints === 'number' && Number.isFinite(nav.maxTouchPoints)
        ? Math.min(64, Math.max(0, Math.round(nav.maxTouchPoints)))
        : undefined;

    return {
      ...(screenRes ? { screenResolution: screenRes.slice(0, 48) } : {}),
      ...(timezone ? { timezone: timezone.slice(0, 64) } : {}),
      ...(language ? { language: language.slice(0, 32) } : {}),
      ...(platform ? { platform: platform.slice(0, 64) } : {}),
      ...(hardwareConcurrency !== undefined ? { hardwareConcurrency } : {}),
      ...(deviceMemoryGb !== undefined ? { deviceMemoryGb } : {}),
      ...(touchPoints !== undefined ? { touchPoints } : {}),
      ...(computeLightweightCanvasHash() ? { canvasHash: computeLightweightCanvasHash() } : {}),
      ...(getOrCreateInstallId() ? { clientInstallId: getOrCreateInstallId() } : {}),
    };
  } catch {
    return {};
  }
}
