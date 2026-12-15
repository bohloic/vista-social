import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { ApiError, handleApiError } from '@/lib/security/guards';
import { getClientIp } from '@/lib/security/rate-limit';
import { sendResendEmail } from '@/lib/resend';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import {
  VAULT_ABSOLUTE_TTL_MS,
  VAULT_CLIENT_GATE_HEADER,
  VAULT_COOKIE_NAME,
  VAULT_IDLE_TIMEOUT_MS,
  VAULT_STEP_UP_TTL_MS,
  getVaultOwnerEmail,
  getVaultRouteSlug,
  isIpAllowedForVault,
  verifyVaultGateSlug,
} from './config';
import {
  VaultCookiePayload,
  RecoveryCodeEntry,
  hashOpaqueToken,
  computeUaHash,
  computeIpSubnetHash,
  signVaultCookie,
  verifyVaultCookie,
  signInternalGateHeader,
  verifyInternalGateHeader,
  validateMasterPassphraseStrength,
  generateRecoveryCodes,
  verifyAndConsumeRecoveryCode,
} from './crypto-core';

export type { VaultCookiePayload, RecoveryCodeEntry };
export {
  hashOpaqueToken,
  computeUaHash,
  computeIpSubnetHash,
  signVaultCookie,
  verifyVaultCookie,
  signInternalGateHeader,
  verifyInternalGateHeader,
  validateMasterPassphraseStrength,
  generateRecoveryCodes,
  verifyAndConsumeRecoveryCode,
};

export interface VaultSessionContext {
  sessionId: string;
  ownerEmail: string;
  ownerUserId: string | null;
  ipAddress: string;
  lastStepUpAt: string;
  requireBothMfa: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: NonNullable<ReturnType<typeof getAdminSupabase>>;
}

export class VaultStealthNotFoundError extends Error {
  constructor() {
    super('Not Found');
    this.name = 'VaultStealthNotFoundError';
  }
}

export class VaultStepUpRequiredError extends Error {
  code = 'STEP_UP_REQUIRED';
  constructor(message = 'Re-authentification MFA requise pour cette action critique.') {
    super(message);
    this.name = 'VaultStepUpRequiredError';
  }
}

/**
 * Verifies the stealth route gate header (x-sa-gate) and IP allowlist for unauthenticated vault routes.
 * Throws VaultStealthNotFoundError (404) on any mismatch so existence is never leaked.
 */
export function requireVaultGate(req: NextRequest): { slug: string; ip: string } {
  const slug = getVaultRouteSlug();
  if (!slug) {
    throw new VaultStealthNotFoundError();
  }
  const ip = getClientIp(req);
  if (!isIpAllowedForVault(ip)) {
    throw new VaultStealthNotFoundError();
  }
  const headerSlug = req.headers.get(VAULT_CLIENT_GATE_HEADER);
  if (!verifyVaultGateSlug(headerSlug)) {
    throw new VaultStealthNotFoundError();
  }
  return { slug, ip };
}

/**
 * Attaches the isolated HttpOnly Strict vault session cookie.
 */
export function attachVaultCookie(res: NextResponse, payload: VaultCookiePayload): void {
  const signed = signVaultCookie(payload);
  res.cookies.set(VAULT_COOKIE_NAME, signed, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: Math.floor(VAULT_ABSOLUTE_TTL_MS / 1000),
  });
}

export function clearVaultCookie(res: NextResponse): void {
  res.cookies.set(VAULT_COOKIE_NAME, '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
    maxAge: 0,
  });
}

function escapeAlertHtml(v: string): string {
  return String(v || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Sends a non-blocking security alert email to the Vault owner via Resend.
 */
export async function sendVaultSecurityAlert(params: {
  ownerEmail: string;
  eventType: string;
  ip: string;
  ua?: string;
  details?: string;
}): Promise<void> {
  try {
    if (!params.ownerEmail || !params.ownerEmail.includes('@')) return;
    const nowIso = new Date().toISOString();
    const subject = `[PulseSocial VAULT ALERTE] ${params.eventType}`;
    const html = `
      <div style="font-family:Arial,sans-serif;background:#090d16;color:#f8fafc;padding:24px;border-radius:12px;">
        <h2 style="color:#f43f5e;margin:0 0 12px;">Alerte Sécurité — Coffre Super-Admin</h2>
        <p style="color:#cbd5e1;font-size:14px;">Un événement critique vient d'être détecté sur votre espace Super-Admin isolé :</p>
        <table style="width:100%;border-collapse:collapse;margin:16px 0;font-size:13px;">
          <tr><td style="padding:6px 0;color:#94a3b8;">Événement</td><td style="color:#fff;font-weight:bold;">${escapeAlertHtml(params.eventType)}</td></tr>
          <tr><td style="padding:6px 0;color:#94a3b8;">Horodatage (UTC)</td><td style="color:#fff;">${escapeAlertHtml(nowIso)}</td></tr>
          <tr><td style="padding:6px 0;color:#94a3b8;">Adresse IP</td><td style="color:#fff;">${escapeAlertHtml(params.ip)}</td></tr>
          <tr><td style="padding:6px 0;color:#94a3b8;">Navigateur / UA</td><td style="color:#cbd5e1;">${escapeAlertHtml((params.ua || 'Inconnu').slice(0, 180))}</td></tr>
          ${params.details ? `<tr><td style="padding:6px 0;color:#94a3b8;">Détails</td><td style="color:#fde047;">${escapeAlertHtml(params.details)}</td></tr>` : ''}
        </table>
        <p style="color:#94a3b8;font-size:12px;">Si vous n'êtes pas à l'origine de cette action, connectez-vous immédiatement au coffre et déclenchez le Kill Switch des sessions.</p>
      </div>
    `;
    const text = `ALERTE SÉCURITÉ VAULT PULSESOCIAL\nÉvénement: ${params.eventType}\nDate: ${nowIso}\nIP: ${params.ip}\nUA: ${params.ua || 'Inconnu'}\n${params.details || ''}`;
    await sendResendEmail({
      to: params.ownerEmail,
      subject,
      html,
      text,
    });
  } catch {
    // Non-blocking security alert
  }
}

/**
 * Full Zero-Trust validation for authenticated Super-Admin Vault endpoints:
 * 1. Stealth slug & IP allowlist check (404 if invalid)
 * 2. Isolated vault cookie HMAC check (404 if absent/invalid)
 * 3. DB active session check (not revoked, not expired, idle timeout <= 30 min)
 * 4. User-Agent binding check (revokes session + sends alert on hijack attempt)
 * 5. Owner identity pinning check against SUPER_ADMIN_OWNER_EMAIL & vault_config
 * 6. Optional Step-Up check (< 5 min) -> 428 STEP_UP_REQUIRED
 */
export async function requireVaultSession(
  req: NextRequest,
  options: { requireStepUp?: boolean } = {}
): Promise<VaultSessionContext> {
  const { ip } = requireVaultGate(req);

  const cookieVal = req.cookies.get(VAULT_COOKIE_NAME)?.value;
  const cookiePayload = verifyVaultCookie(cookieVal);
  if (!cookiePayload) {
    throw new VaultStealthNotFoundError();
  }

  const supabase = getAdminSupabase();
  if (!supabase) {
    throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
  }

  const tokenHash = hashOpaqueToken(cookiePayload.token);

  const [{ data: sessionRow, error: sessErr }, { data: configRow, error: cfgErr }] =
    await Promise.all([
      supabase
        .from('super_admin_sessions')
        .select('*')
        .eq('id', cookiePayload.sid)
        .eq('token_hash', tokenHash)
        .maybeSingle(),
      supabase
        .from('super_admin_vault_config')
        .select('owner_user_id, owner_email, require_both_mfa, is_initialized')
        .eq('singleton_key', 'primary')
        .maybeSingle(),
    ]);

  if (sessErr || cfgErr || !sessionRow || !configRow || !configRow.is_initialized) {
    throw new VaultStealthNotFoundError();
  }

  if (sessionRow.revoked_at) {
    throw new VaultStealthNotFoundError();
  }

  const nowMs = Date.now();
  const expiresMs = new Date(sessionRow.expires_at).getTime();
  const lastActMs = new Date(sessionRow.last_activity_at || sessionRow.created_at).getTime();
  if (!Number.isFinite(expiresMs) || expiresMs <= nowMs) {
    await supabase
      .from('super_admin_sessions')
      .update({ revoked_at: new Date().toISOString(), revoked_reason: 'expired' })
      .eq('id', sessionRow.id);
    throw new VaultStealthNotFoundError();
  }

  if (Number.isFinite(lastActMs) && nowMs - lastActMs > VAULT_IDLE_TIMEOUT_MS) {
    await supabase
      .from('super_admin_sessions')
      .update({ revoked_at: new Date().toISOString(), revoked_reason: 'idle_timeout' })
      .eq('id', sessionRow.id);
    throw new VaultStealthNotFoundError();
  }

  // Owner pinning check
  const envOwner = getVaultOwnerEmail();
  const configEmail = String(configRow.owner_email || '').toLowerCase();
  if (
    cookiePayload.email.toLowerCase() !== configEmail ||
    sessionRow.owner_email.toLowerCase() !== configEmail ||
    (envOwner && envOwner !== configEmail)
  ) {
    throw new VaultStealthNotFoundError();
  }

  // User-Agent binding check (prevents cookie theft across browsers/devices)
  const currentUa = req.headers.get('user-agent') || '';
  const currentUaHash = computeUaHash(currentUa);
  if (sessionRow.ua_hash && sessionRow.ua_hash !== currentUaHash) {
    await supabase
      .from('super_admin_sessions')
      .update({ revoked_at: new Date().toISOString(), revoked_reason: 'ua_mismatch_hijack_blocked' })
      .eq('id', sessionRow.id);

    await recordSuperAdminAudit({
      supabase,
      adminUserId: configRow.owner_user_id || sessionRow.id,
      adminEmail: configEmail,
      adminIp: ip,
      action: 'vault_session_hijack_blocked',
      targetId: sessionRow.id,
      details: { reason: 'user_agent_mismatch' },
    });

    await sendVaultSecurityAlert({
      ownerEmail: configEmail,
      eventType: 'Tentative de réutilisation de cookie sur un autre navigateur bloquée',
      ip,
      ua: currentUa,
      details: `Session ${sessionRow.id} révoquée automatiquement.`,
    });

    throw new VaultStealthNotFoundError();
  }

  // Step-Up check (< 5 min) for critical mutations
  const lastStepUpIso = sessionRow.last_step_up_at || sessionRow.created_at;
  if (options.requireStepUp) {
    const stepUpMs = new Date(lastStepUpIso).getTime();
    if (!Number.isFinite(stepUpMs) || nowMs - stepUpMs > VAULT_STEP_UP_TTL_MS) {
      throw new VaultStepUpRequiredError();
    }
  }

  // Sliding activity update (at most once per 60s to minimize DB writes)
  if (!Number.isFinite(lastActMs) || nowMs - lastActMs > 60_000) {
    await supabase
      .from('super_admin_sessions')
      .update({ last_activity_at: new Date(nowMs).toISOString(), ip_address: ip })
      .eq('id', sessionRow.id);
  }

  return {
    sessionId: sessionRow.id,
    ownerEmail: configEmail,
    ownerUserId: configRow.owner_user_id || null,
    ipAddress: ip,
    lastStepUpAt: lastStepUpIso,
    requireBothMfa: Boolean(configRow.require_both_mfa),
    supabase,
  };
}

/**
 * Uniform error mapper for all /api/sa-vault/* endpoints.
 */
export function handleVaultError(err: unknown): NextResponse {
  if (err instanceof VaultStealthNotFoundError) {
    return NextResponse.json(
      { error: 'Not Found' },
      {
        status: 404,
        headers: {
          'Cache-Control': 'no-store, private',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      }
    );
  }

  if (err instanceof VaultStepUpRequiredError) {
    return NextResponse.json(
      {
        error: err.message,
        code: err.code,
        requiresStepUp: true,
      },
      {
        status: 428,
        headers: {
          'Cache-Control': 'no-store, private',
          'X-Robots-Tag': 'noindex, nofollow',
        },
      }
    );
  }

  return handleApiError(err);
}
