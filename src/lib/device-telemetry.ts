import crypto from 'node:crypto';
import { z } from 'zod';

export const clientDeviceSignalsSchema = z
  .object({
    screenResolution: z.string().max(48).optional(),
    timezone: z.string().max(64).optional(),
    language: z.string().max(32).optional(),
    platform: z.string().max(64).optional(),
    hardwareConcurrency: z.number().int().min(1).max(256).optional(),
    deviceMemoryGb: z.number().min(0.25).max(1024).optional(),
    touchPoints: z.number().int().min(0).max(64).optional(),
    canvasHash: z.string().max(64).optional(),
    clientInstallId: z.string().max(64).optional(),
  })
  .strict();

export type ClientDeviceSignalsInput = z.infer<typeof clientDeviceSignalsSchema>;

const DISPOSABLE_EMAIL_DOMAINS = new Set([
  'yopmail.com',
  'yopmail.fr',
  'yopmail.net',
  'mailinator.com',
  'guerrillamail.com',
  'guerrillamail.org',
  '10minutemail.com',
  '10minutemail.net',
  'temp-mail.org',
  'tempmail.com',
  'tempmail.net',
  'sharklasers.com',
  'trashmail.com',
  'trashmail.net',
  'getnada.com',
  'dispostable.com',
  'maildrop.cc',
  'throwawaymail.com',
  'fakeinbox.com',
  'mohmal.com',
  'emailondeck.com',
  'mintemail.com',
]);

function getTelemetrySecret(): string {
  return (
    process.env.SESSION_SECRET ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    'pulsesocial-telemetry-fallback-key'
  );
}

/**
 * Normalizes an email address for anti-abuse comparison:
 * - lowercases & trims
 * - strips "+alias" sub-addressing
 * - removes dots in local part for gmail.com / googlemail.com
 */
export function normalizeEmailForAntiAbuse(email: string): string {
  const clean = String(email || '').toLowerCase().trim();
  const atIndex = clean.lastIndexOf('@');
  if (atIndex <= 0) return clean;
  let local = clean.slice(0, atIndex);
  let domain = clean.slice(atIndex + 1);
  if (domain === 'googlemail.com') domain = 'gmail.com';
  const plusIndex = local.indexOf('+');
  if (plusIndex !== -1) {
    local = local.slice(0, plusIndex);
  }
  if (domain === 'gmail.com') {
    local = local.replace(/\./g, '');
  }
  return `${local}@${domain}`;
}

export function isDisposableEmailDomain(email: string): boolean {
  const clean = String(email || '').toLowerCase().trim();
  const atIndex = clean.lastIndexOf('@');
  if (atIndex === -1) return false;
  const domain = clean.slice(atIndex + 1);
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return true;
  for (const blocked of DISPOSABLE_EMAIL_DOMAINS) {
    if (domain.endsWith(`.${blocked}`)) return true;
  }
  return false;
}

export function computeSaltedHash(value: string, namespace: string): string {
  return crypto
    .createHmac('sha256', getTelemetrySecret())
    .update(`${namespace}:${String(value || '').trim()}`)
    .digest('hex');
}

export function maskEmail(email: string): string {
  const clean = String(email || '').trim().toLowerCase();
  const atIndex = clean.indexOf('@');
  if (atIndex <= 1) return '***';
  const local = clean.slice(0, atIndex);
  const domain = clean.slice(atIndex + 1);
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

export function maskIpAddress(ip: string): string {
  const clean = String(ip || '').trim();
  if (!clean) return 'unknown';
  if (clean.includes('.')) {
    const parts = clean.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.${parts[2]}.xxx`;
    }
  }
  if (clean.includes(':')) {
    const parts = clean.split(':').filter(Boolean);
    return `${parts.slice(0, 3).join(':')}:xxxx`;
  }
  return clean;
}

export function parseUserAgentSummary(ua: string): {
  osName: string;
  browserName: string;
  deviceType: 'mobile' | 'tablet' | 'desktop' | 'bot';
} {
  const raw = String(ua || '');
  const lower = raw.toLowerCase();

  let deviceType: 'mobile' | 'tablet' | 'desktop' | 'bot' = 'desktop';
  if (/bot|crawler|spider|curl|wget|headless/i.test(lower)) {
    deviceType = 'bot';
  } else if (/ipad|tablet|playbook|silk/i.test(lower)) {
    deviceType = 'tablet';
  } else if (/mobi|android|iphone|ipod|blackberry|opera mini/i.test(lower)) {
    deviceType = 'mobile';
  }

  let osName = 'Inconnu';
  if (lower.includes('windows nt 10') || lower.includes('windows nt 11')) osName = 'Windows 10/11';
  else if (lower.includes('windows')) osName = 'Windows';
  else if (lower.includes('android')) osName = 'Android';
  else if (lower.includes('iphone') || lower.includes('ipad') || lower.includes('ios')) osName = 'iOS';
  else if (lower.includes('mac os x') || lower.includes('macintosh')) osName = 'macOS';
  else if (lower.includes('linux')) osName = 'Linux';

  let browserName = 'Inconnu';
  if (lower.includes('edg/')) browserName = 'Edge';
  else if (lower.includes('opr/') || lower.includes('opera')) browserName = 'Opera';
  else if (lower.includes('chrome/') && !lower.includes('edg/')) browserName = 'Chrome';
  else if (lower.includes('firefox/')) browserName = 'Firefox';
  else if (lower.includes('safari/') && !lower.includes('chrome/')) browserName = 'Safari';
  else if (lower.includes('curl')) browserName = 'cURL';

  return { osName, browserName, deviceType };
}

function readHeader(req: { headers?: Headers | Record<string, string | string[] | undefined> }, name: string): string {
  try {
    if (!req?.headers) return '';
    if (typeof (req.headers as Headers).get === 'function') {
      return ((req.headers as Headers).get(name) || '').trim();
    }
    const rec = req.headers as Record<string, string | string[] | undefined>;
    const val = rec[name] ?? rec[name.toLowerCase()];
    if (Array.isArray(val)) return String(val[0] || '').trim();
    return typeof val === 'string' ? val.trim() : '';
  } catch {
    return '';
  }
}

export interface ExtractedTelemetry {
  ipAddress: string;
  ipMasked: string;
  ipHash: string;
  geoCountry: string;
  geoCity: string;
  geoRegion: string;
  userAgent: string;
  osName: string;
  browserName: string;
  deviceType: string;
  screenResolution: string;
  timezone: string;
  language: string;
  hardwareConcurrency: number | null;
  deviceMemoryGb: number | null;
  deviceFingerprintHash: string;
}

export function extractServerRequestTelemetry(
  req: { headers?: Headers | Record<string, string | string[] | undefined> } | null | undefined,
  clientSignals?: ClientDeviceSignalsInput | null
): ExtractedTelemetry {
  const xff = req ? readHeader(req, 'x-forwarded-for') : '';
  const xRealIp = req ? readHeader(req, 'x-real-ip') : '';
  const cfIp = req ? readHeader(req, 'cf-connecting-ip') : '';
  const ipAddress = (xff.split(',')[0]?.trim() || xRealIp || cfIp || '127.0.0.1').slice(0, 64);

  const geoCountry =
    (req ? readHeader(req, 'x-vercel-ip-country') || readHeader(req, 'cf-ipcountry') : '') || '';
  const rawCity = req ? readHeader(req, 'x-vercel-ip-city') : '';
  let geoCity = rawCity;
  try {
    geoCity = rawCity ? decodeURIComponent(rawCity) : '';
  } catch {
    geoCity = rawCity;
  }
  const geoRegion = req ? readHeader(req, 'x-vercel-ip-country-region') : '';

  const userAgent = (req ? readHeader(req, 'user-agent') : '').slice(0, 512);
  const acceptLanguage = req ? readHeader(req, 'accept-language') : '';
  const chPlatform = req ? readHeader(req, 'sec-ch-ua-platform') : '';
  const parsedUa = parseUserAgentSummary(userAgent);

  const osName =
    parsedUa.osName !== 'Inconnu'
      ? parsedUa.osName
      : chPlatform.replace(/"/g, '') || clientSignals?.platform || 'Inconnu';
  const screenResolution = clientSignals?.screenResolution || '';
  const timezone = clientSignals?.timezone || '';
  const language = clientSignals?.language || acceptLanguage.split(',')[0]?.trim() || '';
  const hardwareConcurrency =
    typeof clientSignals?.hardwareConcurrency === 'number' ? clientSignals.hardwareConcurrency : null;
  const deviceMemoryGb =
    typeof clientSignals?.deviceMemoryGb === 'number' ? clientSignals.deviceMemoryGb : null;

  const fpComponents = [
    clientSignals?.clientInstallId || '',
    clientSignals?.canvasHash || '',
    screenResolution,
    timezone,
    String(hardwareConcurrency ?? ''),
    String(deviceMemoryGb ?? ''),
    parsedUa.osName,
    parsedUa.browserName,
    userAgent.slice(0, 120),
    ipAddress !== '127.0.0.1' && !clientSignals?.clientInstallId ? ipAddress : '',
  ].join('|');

  const deviceFingerprintHash = computeSaltedHash(fpComponents, 'device_fp');
  const ipHash = computeSaltedHash(ipAddress, 'ip');

  return {
    ipAddress,
    ipMasked: maskIpAddress(ipAddress),
    ipHash,
    geoCountry: geoCountry.slice(0, 32),
    geoCity: geoCity.slice(0, 64),
    geoRegion: geoRegion.slice(0, 32),
    userAgent,
    osName: osName.slice(0, 48),
    browserName: parsedUa.browserName.slice(0, 48),
    deviceType: parsedUa.deviceType,
    screenResolution: screenResolution.slice(0, 48),
    timezone: timezone.slice(0, 64),
    language: language.slice(0, 32),
    hardwareConcurrency,
    deviceMemoryGb,
    deviceFingerprintHash,
  };
}

export interface TrialEligibilityResult {
  eligible: boolean;
  reason?: string;
  riskScore: number;
  riskFlags: string[];
  emailHash: string;
}

export async function evaluateTrialEligibility(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  email: string;
  deviceFingerprintHash: string;
  ipHash: string;
  isAdminEmail?: boolean;
}): Promise<TrialEligibilityResult> {
  const { supabase, email, deviceFingerprintHash, ipHash, isAdminEmail } = params;
  const normalizedEmail = normalizeEmailForAntiAbuse(email);
  const emailHash = computeSaltedHash(normalizedEmail, 'email');
  const riskFlags: string[] = [];
  let riskScore = 0;

  if (isAdminEmail) {
    return { eligible: true, riskScore: 0, riskFlags: [], emailHash };
  }

  if (isDisposableEmailDomain(email)) {
    riskFlags.push('disposable_email_domain');
    riskScore += 80;
    return {
      eligible: false,
      reason: 'Domaine e-mail jetable non éligible à la période d’essai.',
      riskScore: Math.min(100, riskScore),
      riskFlags,
      emailHash,
    };
  }

  if (!supabase) {
    return { eligible: true, riskScore: 0, riskFlags: [], emailHash };
  }

  try {
    const [{ data: byEmail }, { data: byDevice }] = await Promise.all([
      supabase
        .from('trial_consumption_ledger')
        .select('id, email_hash, device_fingerprint_hash, revoked_by_super_admin')
        .eq('email_hash', emailHash)
        .eq('revoked_by_super_admin', false)
        .limit(1),
      supabase
        .from('trial_consumption_ledger')
        .select('id, email_hash, device_fingerprint_hash, revoked_by_super_admin')
        .eq('device_fingerprint_hash', deviceFingerprintHash)
        .eq('revoked_by_super_admin', false)
        .limit(3),
    ]);

    if (Array.isArray(byEmail) && byEmail.length > 0) {
      riskFlags.push('email_already_used_trial');
      riskScore += 75;
    }

    if (Array.isArray(byDevice) && byDevice.length > 0) {
      riskFlags.push('device_already_used_trial');
      riskScore += 65;
    }

    // Also inspect recent distinct emails seen on same device in telemetry
    const { data: recentDeviceEmails } = await supabase
      .from('user_device_telemetry')
      .select('email_hash')
      .eq('device_fingerprint_hash', deviceFingerprintHash)
      .neq('email_hash', emailHash)
      .limit(10);

    if (Array.isArray(recentDeviceEmails) && recentDeviceEmails.length > 0) {
      riskFlags.push('multi_account_same_device');
      riskScore += 25;
    }

    const { data: recentIpTrials } = await supabase
      .from('trial_consumption_ledger')
      .select('id')
      .eq('ip_hash', ipHash)
      .eq('revoked_by_super_admin', false)
      .limit(5);

    if (Array.isArray(recentIpTrials) && recentIpTrials.length >= 3) {
      riskFlags.push('high_trial_velocity_ip');
      riskScore += 20;
    }

    const blocked =
      riskFlags.includes('email_already_used_trial') ||
      riskFlags.includes('device_already_used_trial');

    return {
      eligible: !blocked,
      reason: blocked
        ? 'Une période d’essai a déjà été utilisée par cet e-mail ou cette machine. Passage direct au Plan Gratuit.'
        : undefined,
      riskScore: Math.min(100, riskScore),
      riskFlags,
      emailHash,
    };
  } catch {
    // Graceful fallback if migration tables are not yet created
    return { eligible: true, riskScore: 0, riskFlags: [], emailHash };
  }
}

export async function recordTrialConsumption(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  email: string;
  deviceFingerprintHash: string;
  ipHash: string;
  userId: string;
  workspaceId: string | null;
  trialStartedAt: string;
  trialEndsAt: string;
}): Promise<void> {
  if (!params.supabase) return;
  try {
    const emailHash = computeSaltedHash(normalizeEmailForAntiAbuse(params.email), 'email');
    await params.supabase.from('trial_consumption_ledger').insert({
      email_hash: emailHash,
      email_masked: maskEmail(params.email),
      device_fingerprint_hash: params.deviceFingerprintHash,
      ip_hash: params.ipHash,
      first_user_id: params.userId,
      first_workspace_id: params.workspaceId,
      trial_started_at: params.trialStartedAt,
      trial_ends_at: params.trialEndsAt,
      revoked_by_super_admin: false,
    });
  } catch {
    // non-blocking if migration not yet applied
  }
}

export async function recordDeviceTelemetryEvent(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  userId?: string | null;
  userEmail: string;
  workspaceId?: string | null;
  eventType:
    | 'register'
    | 'login'
    | 'oauth_login'
    | 'trial_started'
    | 'trial_blocked'
    | 'payment_verified';
  telemetry: ExtractedTelemetry;
  riskScore?: number;
  riskFlags?: string[];
}): Promise<void> {
  if (!params.supabase) return;
  try {
    const emailHash = computeSaltedHash(normalizeEmailForAntiAbuse(params.userEmail), 'email');
    await params.supabase.from('user_device_telemetry').insert({
      user_id: params.userId || null,
      user_email: params.userEmail.toLowerCase().trim(),
      email_hash: emailHash,
      workspace_id: params.workspaceId || null,
      event_type: params.eventType,
      device_fingerprint_hash: params.telemetry.deviceFingerprintHash,
      ip_address: params.telemetry.ipAddress,
      ip_hash: params.telemetry.ipHash,
      geo_country: params.telemetry.geoCountry,
      geo_city: params.telemetry.geoCity,
      geo_region: params.telemetry.geoRegion,
      user_agent: params.telemetry.userAgent,
      os_name: params.telemetry.osName,
      browser_name: params.telemetry.browserName,
      device_type: params.telemetry.deviceType,
      screen_resolution: params.telemetry.screenResolution,
      timezone: params.telemetry.timezone,
      language: params.telemetry.language,
      hardware_concurrency: params.telemetry.hardwareConcurrency,
      device_memory_gb: params.telemetry.deviceMemoryGb,
      risk_score: Math.min(100, Math.max(0, Math.round(params.riskScore ?? 0))),
      risk_flags: params.riskFlags || [],
    });
  } catch {
    // non-blocking if migration not yet applied
  }
}

export async function recordSuperAdminAudit(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  adminUserId: string;
  adminEmail: string;
  adminIp: string;
  action: string;
  targetId?: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  if (!params.supabase) return;
  try {
    await params.supabase.from('super_admin_audit_logs').insert({
      admin_user_id: params.adminUserId,
      admin_email: params.adminEmail,
      admin_ip: params.adminIp,
      action: params.action,
      target_id: params.targetId || '',
      details: params.details || {},
    });
  } catch {
    // non-blocking
  }
}
