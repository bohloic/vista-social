import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { hashPassword, verifyPassword } from '@/lib/auth-crypto';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import {
  clearVaultCookie,
  generateRecoveryCodes,
  handleVaultError,
  requireVaultSession,
  sendVaultSecurityAlert,
  validateMasterPassphraseStrength,
} from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const securityPostSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('kill_switch_all_sessions'),
      includeCurrent: z.boolean().optional().default(true),
    })
    .strict(),
  z
    .object({
      action: z.literal('revoke_session'),
      sessionId: z.string().regex(UUID_REGEX),
    })
    .strict(),
  z
    .object({
      action: z.literal('revoke_device'),
      deviceId: z.string().regex(UUID_REGEX),
    })
    .strict(),
  z
    .object({
      action: z.literal('toggle_require_both_mfa'),
      enabled: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal('regenerate_recovery_codes'),
    })
    .strict(),
  z
    .object({
      action: z.literal('rotate_passphrase'),
      currentPassphrase: z.string().min(1).max(128),
      newPassphrase: z.string().min(14).max(128),
    })
    .strict(),
]);

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req);

    const [sessionsRes, devicesRes, passkeysRes, auditRes, cfgRes] = await Promise.all([
      ctx.supabase
        .from('super_admin_sessions')
        .select(
          'id, owner_email, ip_address, device_label, geo_summary, mfa_methods, last_step_up_at, last_activity_at, expires_at, revoked_at, revoked_reason, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(40),
      ctx.supabase
        .from('super_admin_trusted_devices')
        .select('id, device_fingerprint_hash, label, os_name, browser_name, last_ip, last_seen_at, is_revoked, created_at')
        .order('last_seen_at', { ascending: false })
        .limit(30),
      ctx.supabase
        .from('super_admin_webauthn_credentials')
        .select('id, credential_id, friendly_name, algorithm, transports, device_type, last_used_at, created_at')
        .order('created_at', { ascending: false }),
      ctx.supabase
        .from('super_admin_audit_logs')
        .select('id, admin_user_id, admin_email, admin_ip, action, target_id, details, created_at')
        .order('created_at', { ascending: false })
        .limit(120),
      ctx.supabase
        .from('super_admin_vault_config')
        .select('owner_email, require_both_mfa, recovery_codes_hashes, last_login_at, last_login_ip, updated_at')
        .eq('singleton_key', 'primary')
        .maybeSingle(),
    ]);

    const recoveryRemaining = Array.isArray(cfgRes.data?.recovery_codes_hashes)
      ? cfgRes.data.recovery_codes_hashes.filter((c: { usedAt?: string | null }) => !c?.usedAt).length
      : 0;

    return NextResponse.json(
      {
        success: true,
        currentSessionId: ctx.sessionId,
        config: {
          ownerEmail: cfgRes.data?.owner_email || ctx.ownerEmail,
          requireBothMfa: Boolean(cfgRes.data?.require_both_mfa),
          recoveryCodesRemaining: recoveryRemaining,
          lastLoginAt: cfgRes.data?.last_login_at || null,
          lastLoginIp: cfgRes.data?.last_login_ip || '',
          updatedAt: cfgRes.data?.updated_at || null,
        },
        sessions: sessionsRes.data || [],
        trustedDevices: devicesRes.data || [],
        passkeys: passkeysRes.data || [],
        auditLogs: auditRes.data || [],
      },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (err) {
    return handleVaultError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req, { requireStepUp: true });
    const rl = checkRateLimit(`sa_vault_security_post:${ctx.sessionId}:${ctx.ipAddress}`, {
      maxTokens: 20,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = securityPostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Requête sécurité invalide' },
        { status: 422 }
      );
    }

    const payload = parsed.data;
    const nowIso = new Date().toISOString();

    if (payload.action === 'kill_switch_all_sessions') {
      const q = ctx.supabase
        .from('super_admin_sessions')
        .update({ revoked_at: nowIso, revoked_reason: 'kill_switch' })
        .is('revoked_at', null);

      if (!payload.includeCurrent) {
        q.neq('id', ctx.sessionId);
      }
      await q;

      await recordSuperAdminAudit({
        supabase: ctx.supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_kill_switch_activated',
        details: { includeCurrent: payload.includeCurrent },
      });

      await sendVaultSecurityAlert({
        ownerEmail: ctx.ownerEmail,
        eventType: 'Arrêt d’urgence activé — Toutes les sessions révoquées',
        ip: ctx.ipAddress,
        ua: req.headers.get('user-agent') || '',
      });

      const res = NextResponse.json({
        success: true,
        loggedOut: payload.includeCurrent,
        message: 'Arrêt d’urgence activé : toutes les sessions du coffre ont été révoquées.',
      });
      if (payload.includeCurrent) {
        clearVaultCookie(res);
      }
      return res;
    }

    if (payload.action === 'revoke_session') {
      await ctx.supabase
        .from('super_admin_sessions')
        .update({ revoked_at: nowIso, revoked_reason: 'manual_revoke' })
        .eq('id', payload.sessionId);

      await recordSuperAdminAudit({
        supabase: ctx.supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_session_revoked',
        targetId: payload.sessionId,
      });

      const res = NextResponse.json({
        success: true,
        revokedCurrent: payload.sessionId === ctx.sessionId,
        message: 'Session révoquée.',
      });
      if (payload.sessionId === ctx.sessionId) {
        clearVaultCookie(res);
      }
      return res;
    }

    if (payload.action === 'revoke_device') {
      await ctx.supabase
        .from('super_admin_trusted_devices')
        .update({ is_revoked: true })
        .eq('id', payload.deviceId);

      await recordSuperAdminAudit({
        supabase: ctx.supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_device_revoked',
        targetId: payload.deviceId,
      });

      return NextResponse.json({
        success: true,
        message: 'Appareil révoqué.',
      });
    }

    if (payload.action === 'toggle_require_both_mfa') {
      if (payload.enabled) {
        const { count } = await ctx.supabase
          .from('super_admin_webauthn_credentials')
          .select('id', { count: 'exact', head: true });
        if (!count || count < 1) {
          throw new ApiError(
            422,
            'NO_PASSKEY_ENROLLED',
            'Enregistrez d’abord au moins une clé biométrique avant d’imposer Biométrie + Application.'
          );
        }
      }

      await ctx.supabase
        .from('super_admin_vault_config')
        .update({ require_both_mfa: payload.enabled, updated_at: nowIso })
        .eq('singleton_key', 'primary');

      await recordSuperAdminAudit({
        supabase: ctx.supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_require_both_mfa_updated',
        details: { enabled: payload.enabled },
      });

      return NextResponse.json({
        success: true,
        requireBothMfa: payload.enabled,
        message: payload.enabled
          ? 'Protection maximale activée : Biométrie + Code application obligatoires à chaque connexion.'
          : 'Double vérification souple rétablie (Biométrie OU Application).',
      });
    }

    if (payload.action === 'regenerate_recovery_codes') {
      const { plainCodes, hashedEntries } = generateRecoveryCodes(8);
      await ctx.supabase
        .from('super_admin_vault_config')
        .update({ recovery_codes_hashes: hashedEntries, updated_at: nowIso })
        .eq('singleton_key', 'primary');

      await recordSuperAdminAudit({
        supabase: ctx.supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_recovery_codes_regenerated',
      });

      return NextResponse.json({
        success: true,
        recoveryCodes: plainCodes,
        message: '8 nouveaux codes de secours générés (les anciens sont invalidés).',
      });
    }

    if (payload.action === 'rotate_passphrase') {
      const { data: cfg } = await ctx.supabase
        .from('super_admin_vault_config')
        .select('passphrase_hash, passphrase_salt')
        .eq('singleton_key', 'primary')
        .maybeSingle();

      if (!cfg || !verifyPassword(payload.currentPassphrase, cfg.passphrase_hash, cfg.passphrase_salt)) {
        throw new ApiError(401, 'INVALID_PASSPHRASE', 'Phrase secrète actuelle incorrecte.');
      }

      const strength = validateMasterPassphraseStrength(payload.newPassphrase);
      if (!strength.valid) {
        throw new ApiError(422, 'WEAK_PASSPHRASE', strength.error || 'Nouvelle phrase secrète trop faible.');
      }

      const { hash, salt } = hashPassword(payload.newPassphrase);
      await ctx.supabase
        .from('super_admin_vault_config')
        .update({ passphrase_hash: hash, passphrase_salt: salt, updated_at: nowIso })
        .eq('singleton_key', 'primary');

      await recordSuperAdminAudit({
        supabase: ctx.supabase,
        adminUserId: ctx.ownerUserId || ctx.sessionId,
        adminEmail: ctx.ownerEmail,
        adminIp: ctx.ipAddress,
        action: 'vault_passphrase_rotated',
      });

      await sendVaultSecurityAlert({
        ownerEmail: ctx.ownerEmail,
        eventType: 'Phrase secrète maître modifiée',
        ip: ctx.ipAddress,
        ua: req.headers.get('user-agent') || '',
      });

      return NextResponse.json({
        success: true,
        message: 'Phrase secrète maître mise à jour avec succès.',
      });
    }

    throw new ApiError(400, 'BAD_REQUEST', 'Action non supportée.');
  } catch (err) {
    return handleVaultError(err);
  }
}
