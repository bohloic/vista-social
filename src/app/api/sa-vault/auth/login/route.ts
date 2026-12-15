import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { ApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { verifyPassword } from '@/lib/auth-crypto';
import { decryptToken } from '@/lib/security/encryption';
import { verifyTotpCodeStrict } from '@/lib/totp';
import {
  clientDeviceSignalsSchema,
  extractServerRequestTelemetry,
  recordSuperAdminAudit,
} from '@/lib/device-telemetry';
import {
  VAULT_ABSOLUTE_TTL_MS,
  VAULT_LOCKOUT_MS,
  VAULT_MAX_FAILED_ATTEMPTS,
  getVaultOwnerEmail,
} from '@/lib/super-admin/config';
import {
  RecoveryCodeEntry,
  attachVaultCookie,
  computeIpSubnetHash,
  computeUaHash,
  handleVaultError,
  hashOpaqueToken,
  requireVaultGate,
  sendVaultSecurityAlert,
  verifyAndConsumeRecoveryCode,
} from '@/lib/super-admin/vault-auth';
import {
  resolveWebAuthnRpConfig,
  verifyWebAuthnAssertion,
} from '@/lib/super-admin/webauthn';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const loginSchema = z.discriminatedUnion('stage', [
  z
    .object({
      stage: z.literal('password'),
      email: z.string().email().max(255),
      masterPassphrase: z.string().min(1).max(128),
      deviceSignals: clientDeviceSignalsSchema.optional(),
    })
    .strict(),
  z
    .object({
      stage: z.literal('verify_mfa'),
      challengeId: z.string().min(16).max(128),
      totpCode: z.string().regex(/^\d{6}$/).optional(),
      recoveryCode: z.string().min(10).max(32).optional(),
      webauthn: z
        .object({
          credentialId: z.string().min(8).max(512),
          authenticatorData: z.string().min(8),
          clientDataJSON: z.string().min(8),
          signature: z.string().min(8),
        })
        .strict()
        .optional(),
      deviceSignals: clientDeviceSignalsSchema.optional(),
    })
    .strict(),
]);

export async function POST(req: NextRequest) {
  try {
    const { ip } = requireVaultGate(req);
    const rl = checkRateLimit(`sa_vault_login:${ip}`, { maxTokens: 12, refillRate: 1 });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de tentatives. Veuillez patienter.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Requête d’authentification invalide' },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const { data: configRow } = await supabase
      .from('super_admin_vault_config')
      .select('*')
      .eq('singleton_key', 'primary')
      .maybeSingle();

    if (!configRow || !configRow.is_initialized) {
      throw new ApiError(409, 'VAULT_NOT_INITIALIZED', 'Coffre non encore initialisé.');
    }

    const nowMs = Date.now();
    if (configRow.locked_until && new Date(configRow.locked_until).getTime() > nowMs) {
      const minsLeft = Math.ceil((new Date(configRow.locked_until).getTime() - nowMs) / 60000);
      return NextResponse.json(
        {
          error: `Coffre temporairement verrouillé suite à plusieurs tentatives erronées. Réessayez dans ${minsLeft} min.`,
          code: 'VAULT_LOCKED',
          lockedUntil: configRow.locked_until,
        },
        { status: 423 }
      );
    }

    const ua = req.headers.get('user-agent') || '';
    const ownerEmail = String(configRow.owner_email || '').toLowerCase();

    async function registerFailedAttempt(reason: string) {
      const nextCount = Number(configRow.failed_attempts || 0) + 1;
      const shouldLock = nextCount >= VAULT_MAX_FAILED_ATTEMPTS;
      const lockedUntil = shouldLock ? new Date(Date.now() + VAULT_LOCKOUT_MS).toISOString() : null;

      await supabase!
        .from('super_admin_vault_config')
        .update({
          failed_attempts: nextCount,
          locked_until: lockedUntil,
          updated_at: new Date().toISOString(),
        })
        .eq('singleton_key', 'primary');

      await recordSuperAdminAudit({
        supabase,
        adminUserId: configRow.owner_user_id || '00000000-0000-0000-0000-000000000000',
        adminEmail: ownerEmail,
        adminIp: ip,
        action: shouldLock ? 'vault_lockout_triggered' : 'vault_auth_failed',
        details: { reason, failedAttempts: nextCount },
      });

      if (shouldLock) {
        await sendVaultSecurityAlert({
          ownerEmail,
          eventType: 'VERROUILLAGE BRUTE-FORCE (5 tentatives échouées)',
          ip,
          ua,
          details: `Motif dernier échec : ${reason}. Le coffre est bloqué pour 30 minutes.`,
        });
      }
    }

    // STAGE 1: Verify Owner Identity + Dedicated Master Passphrase
    if (parsed.data.stage === 'password') {
      const candidateEmail = parsed.data.email.trim().toLowerCase();
      const pinnedOwner = getVaultOwnerEmail();

      const emailMatches =
        candidateEmail === ownerEmail && (!pinnedOwner || candidateEmail === pinnedOwner);
      const passphraseValid =
        emailMatches &&
        verifyPassword(
          parsed.data.masterPassphrase,
          configRow.passphrase_hash,
          configRow.passphrase_salt
        );

      if (!passphraseValid) {
        await registerFailedAttempt('invalid_email_or_passphrase');
        return NextResponse.json(
          { error: 'Identifiants du coffre invalides.' },
          { status: 401 }
        );
      }

      const { data: passkeys } = await supabase
        .from('super_admin_webauthn_credentials')
        .select('credential_id, transports');

      const challengeStr = crypto.randomBytes(32).toString('base64url');
      const challengeId = crypto.randomUUID();
      const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();

      const { error: chErr } = await supabase.from('super_admin_challenges').insert({
        id: challengeId,
        purpose: 'login_mfa',
        challenge: challengeStr,
        metadata: {
          ip,
          uaHash: computeUaHash(ua),
        },
        expires_at: expiresAt,
      });

      if (chErr) {
        throw new ApiError(500, 'CHALLENGE_ERROR', chErr.message);
      }

      const rpConfig = resolveWebAuthnRpConfig(req);
      const hasPasskey = Array.isArray(passkeys) && passkeys.length > 0;

      return NextResponse.json(
        {
          success: true,
          challengeId,
          hasPasskey,
          requireBothMfa: Boolean(configRow.require_both_mfa) && hasPasskey,
          webauthnOptions: hasPasskey
            ? {
                challenge: challengeStr,
                rpId: rpConfig.rpId,
                timeout: 60000,
                userVerification: 'preferred',
                allowCredentials: passkeys.map((pk) => ({
                  id: pk.credential_id,
                  type: 'public-key',
                  transports: Array.isArray(pk.transports) ? pk.transports : [],
                })),
              }
            : null,
        },
        { headers: { 'Cache-Control': 'no-store, private' } }
      );
    }

    // STAGE 2: Verify WebAuthn Passkey / TOTP / Recovery Code
    const { challengeId, totpCode, recoveryCode, webauthn, deviceSignals } = parsed.data;
    const { data: challengeRow } = await supabase
      .from('super_admin_challenges')
      .select('*')
      .eq('id', challengeId)
      .eq('purpose', 'login_mfa')
      .maybeSingle();

    if (
      !challengeRow ||
      challengeRow.consumed_at ||
      new Date(challengeRow.expires_at).getTime() <= nowMs
    ) {
      return NextResponse.json(
        { error: 'Session de challenge expirée ou déjà utilisée. Recommencez.' },
        { status: 401 }
      );
    }

    const { data: passkeys } = await supabase
      .from('super_admin_webauthn_credentials')
      .select('*');
    const hasPasskey = Array.isArray(passkeys) && passkeys.length > 0;
    const requireBoth = Boolean(configRow.require_both_mfa) && hasPasskey;

    let totpVerified = false;
    let totpStep = Number(configRow.totp_last_used_step || 0);
    let recoveryVerified = false;
    let updatedRecoveryCodes: RecoveryCodeEntry[] | null = null;
    let webauthnVerified = false;
    let verifiedCredId: string | null = null;
    let verifiedCredNewCounter = 0;

    if (totpCode) {
      const secret = decryptToken(configRow.totp_secret_encrypted);
      const check = verifyTotpCodeStrict(secret, totpCode, totpStep);
      if (check.valid) {
        totpVerified = true;
        totpStep = check.step;
      }
    }

    if (recoveryCode && !totpVerified) {
      const entries = Array.isArray(configRow.recovery_codes_hashes)
        ? (configRow.recovery_codes_hashes as RecoveryCodeEntry[])
        : [];
      const recCheck = verifyAndConsumeRecoveryCode(recoveryCode, entries);
      if (recCheck.matched) {
        recoveryVerified = true;
        updatedRecoveryCodes = recCheck.updatedEntries;
      }
    }

    if (webauthn) {
      const matchingCred = (passkeys || []).find(
        (pk) => pk.credential_id === webauthn.credentialId
      );
      if (matchingCred) {
        const rpConfig = resolveWebAuthnRpConfig(req);
        const assertion = verifyWebAuthnAssertion({
          authenticatorDataB64Url: webauthn.authenticatorData,
          clientDataJsonB64Url: webauthn.clientDataJSON,
          signatureB64Url: webauthn.signature,
          expectedChallenge: challengeRow.challenge,
          expectedOrigins: rpConfig.expectedOrigins,
          expectedRpId: rpConfig.rpId,
          publicKeyJwk: matchingCred.public_key_jwk,
          algorithm: Number(matchingCred.algorithm || -7),
          previousCounter: Number(matchingCred.counter || 0),
        });
        if (assertion.valid) {
          webauthnVerified = true;
          verifiedCredId = matchingCred.id;
          verifiedCredNewCounter = assertion.newCounter;
        }
      }
    }

    const mfaPassed = requireBoth
      ? webauthnVerified && (totpVerified || recoveryVerified)
      : webauthnVerified || totpVerified || recoveryVerified;

    if (!mfaPassed) {
      await registerFailedAttempt(
        requireBoth ? 'double_mfa_incomplete_or_invalid' : 'invalid_mfa_factor'
      );
      return NextResponse.json(
        {
          error: requireBoth
            ? 'Double facteur requis : validez votre Passkey biométrique ET votre code Authenticator.'
            : 'Code MFA ou Passkey invalide.',
        },
        { status: 401 }
      );
    }

    // Mark challenge consumed atomically
    await supabase
      .from('super_admin_challenges')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', challengeId);

    // Update config & credential counters
    const configUpdate: Record<string, unknown> = {
      failed_attempts: 0,
      locked_until: null,
      last_login_at: new Date().toISOString(),
      last_login_ip: ip,
      updated_at: new Date().toISOString(),
    };
    if (totpVerified) configUpdate.totp_last_used_step = totpStep;
    if (updatedRecoveryCodes) configUpdate.recovery_codes_hashes = updatedRecoveryCodes;

    await supabase
      .from('super_admin_vault_config')
      .update(configUpdate)
      .eq('singleton_key', 'primary');

    if (verifiedCredId) {
      await supabase
        .from('super_admin_webauthn_credentials')
        .update({
          counter: verifiedCredNewCounter,
          last_used_at: new Date().toISOString(),
        })
        .eq('id', verifiedCredId);
    }

    // Device fingerprinting & new-device alert
    const telemetry = extractServerRequestTelemetry(req, deviceSignals || null);
    const deviceLabel = `${telemetry.osName} • ${telemetry.browserName} (${telemetry.deviceType})`;
    const geoSummary = [telemetry.geoCity, telemetry.geoCountry].filter(Boolean).join(', ') || 'Inconnu';

    const { data: existingDevice } = await supabase
      .from('super_admin_trusted_devices')
      .select('id, is_revoked')
      .eq('device_fingerprint_hash', telemetry.deviceFingerprintHash)
      .maybeSingle();

    const isNewOrRevokedDevice = !existingDevice || existingDevice.is_revoked;
    await supabase.from('super_admin_trusted_devices').upsert(
      {
        device_fingerprint_hash: telemetry.deviceFingerprintHash,
        label: deviceLabel,
        os_name: telemetry.osName,
        browser_name: telemetry.browserName,
        last_ip: ip,
        last_seen_at: new Date().toISOString(),
        is_revoked: false,
      },
      { onConflict: 'device_fingerprint_hash' }
    );

    // Issue revocable DB session
    const sessionId = crypto.randomUUID();
    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashOpaqueToken(rawToken);
    const expiresAtMs = Date.now() + VAULT_ABSOLUTE_TTL_MS;
    const nowIso = new Date().toISOString();

    const mfaMethods: string[] = [];
    if (webauthnVerified) mfaMethods.push('passkey');
    if (totpVerified) mfaMethods.push('totp');
    if (recoveryVerified) mfaMethods.push('recovery_code');

    const { error: sessInsertErr } = await supabase.from('super_admin_sessions').insert({
      id: sessionId,
      token_hash: tokenHash,
      owner_email: ownerEmail,
      ip_address: ip,
      ip_subnet_hash: computeIpSubnetHash(ip),
      ua_hash: computeUaHash(ua),
      device_fingerprint_hash: telemetry.deviceFingerprintHash,
      device_label: deviceLabel,
      geo_summary: geoSummary,
      mfa_methods: mfaMethods,
      last_step_up_at: nowIso,
      last_activity_at: nowIso,
      expires_at: new Date(expiresAtMs).toISOString(),
    });

    if (sessInsertErr) {
      throw new ApiError(500, 'SESSION_CREATE_ERROR', sessInsertErr.message);
    }

    await recordSuperAdminAudit({
      supabase,
      adminUserId: configRow.owner_user_id || sessionId,
      adminEmail: ownerEmail,
      adminIp: ip,
      action: 'vault_login_success',
      targetId: sessionId,
      details: {
        mfaMethods,
        deviceLabel,
        geoSummary,
        newDevice: isNewOrRevokedDevice,
      },
    });

    if (isNewOrRevokedDevice || recoveryVerified) {
      await sendVaultSecurityAlert({
        ownerEmail,
        eventType: recoveryVerified
          ? 'Connexion au coffre via Code de Secours'
          : 'Nouvel appareil connecté au Coffre Super-Admin',
        ip,
        ua,
        details: `Appareil: ${deviceLabel} | Localisation: ${geoSummary} | Facteurs: ${mfaMethods.join(' + ')}`,
      });
    }

    const res = NextResponse.json(
      {
        success: true,
        ownerEmail,
        mfaMethods,
        sessionExpiresAt: new Date(expiresAtMs).toISOString(),
      },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );

    attachVaultCookie(res, {
      sid: sessionId,
      token: rawToken,
      email: ownerEmail,
      iat: Date.now(),
      exp: expiresAtMs,
    });

    return res;
  } catch (err) {
    return handleVaultError(err);
  }
}
