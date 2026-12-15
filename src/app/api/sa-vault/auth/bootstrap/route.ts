import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { ApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { hashPassword } from '@/lib/auth-crypto';
import { encryptToken, decryptToken } from '@/lib/security/encryption';
import { buildTotpQrSvg, generateTotpSecret, verifyTotpCodeStrict } from '@/lib/totp';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import { getVaultOwnerEmail } from '@/lib/super-admin/config';
import {
  generateRecoveryCodes,
  handleVaultError,
  requireVaultGate,
  sendVaultSecurityAlert,
  validateMasterPassphraseStrength,
} from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const bootstrapSchema = z.discriminatedUnion('step', [
  z
    .object({
      step: z.literal('init'),
      bootstrapToken: z.string().min(8).max(256),
      ownerEmail: z.string().email('Format email invalide').max(255),
      masterPassphrase: z.string().min(14).max(128),
    })
    .strict(),
  z
    .object({
      step: z.literal('confirm'),
      bootstrapToken: z.string().min(8).max(256),
      totpCode: z.string().regex(/^\d{6}$/, 'Code TOTP à 6 chiffres requis'),
    })
    .strict(),
]);

function verifyBootstrapToken(candidate: string): boolean {
  const configured = (process.env.SUPER_ADMIN_BOOTSTRAP_TOKEN || '').trim();
  if (!configured || configured.length < 16) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(String(candidate || '').trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  try {
    const { ip } = requireVaultGate(req);
    const rl = checkRateLimit(`sa_vault_bootstrap:${ip}`, { maxTokens: 10, refillRate: 1 });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de tentatives. Patientez quelques instants.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = bootstrapSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Données d’initialisation invalides' },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    if (!verifyBootstrapToken(parsed.data.bootstrapToken)) {
      throw new ApiError(403, 'INVALID_BOOTSTRAP_TOKEN', 'Jeton d’initialisation invalide ou non configuré.');
    }

    const { data: existing } = await supabase
      .from('super_admin_vault_config')
      .select('*')
      .eq('singleton_key', 'primary')
      .maybeSingle();

    if (existing?.is_initialized) {
      throw new ApiError(
        409,
        'VAULT_ALREADY_INITIALIZED',
        'Le coffre Super-Admin est déjà scellé. Utilisez la connexion sécurisée.'
      );
    }

    if (parsed.data.step === 'init') {
      const cleanEmail = parsed.data.ownerEmail.trim().toLowerCase();
      const pinnedOwner = getVaultOwnerEmail();
      if (pinnedOwner && pinnedOwner !== cleanEmail) {
        throw new ApiError(
          403,
          'OWNER_EMAIL_MISMATCH',
          'Cet email ne correspond pas au propriétaire autorisé (SUPER_ADMIN_OWNER_EMAIL).'
        );
      }

      const strength = validateMasterPassphraseStrength(parsed.data.masterPassphrase);
      if (!strength.valid) {
        throw new ApiError(422, 'WEAK_PASSPHRASE', strength.error || 'Phrase secrète trop faible.');
      }

      const { data: ownerProfile } = await supabase
        .from('user_profiles')
        .select('id, email')
        .eq('email', cleanEmail)
        .maybeSingle();

      const { hash: passphraseHash, salt: passphraseSalt } = hashPassword(
        parsed.data.masterPassphrase
      );
      const totpSecret = generateTotpSecret();
      const encryptedTotp = encryptToken(totpSecret);
      const issuer = 'PulseSocial VAULT';
      const label = encodeURIComponent(`${issuer}:${cleanEmail}`);
      const otpauthUri = `otpauth://totp/${label}?secret=${totpSecret}&issuer=${encodeURIComponent(
        issuer
      )}&algorithm=SHA1&digits=6&period=30`;
      const qrSvg = buildTotpQrSvg(otpauthUri, totpSecret);

      const { error: upsertErr } = await supabase.from('super_admin_vault_config').upsert(
        {
          singleton_key: 'primary',
          owner_user_id: ownerProfile?.id || null,
          owner_email: cleanEmail,
          passphrase_hash: passphraseHash,
          passphrase_salt: passphraseSalt,
          totp_secret_encrypted: encryptedTotp,
          totp_verified: false,
          totp_last_used_step: 0,
          recovery_codes_hashes: [],
          require_both_mfa: false,
          failed_attempts: 0,
          locked_until: null,
          is_initialized: false,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'singleton_key' }
      );

      if (upsertErr) {
        throw new ApiError(500, 'VAULT_INIT_ERROR', upsertErr.message);
      }

      return NextResponse.json(
        {
          success: true,
          qrSvg,
          manualSecret: totpSecret,
          ownerEmail: cleanEmail,
        },
        { headers: { 'Cache-Control': 'no-store, private' } }
      );
    }

    // Step 2: confirm TOTP & seal vault
    if (!existing || !existing.totp_secret_encrypted) {
      throw new ApiError(400, 'BOOTSTRAP_NOT_STARTED', 'Commencez par l’étape 1 de scellement.');
    }

    const secret = decryptToken(existing.totp_secret_encrypted);
    const totpCheck = verifyTotpCodeStrict(
      secret,
      parsed.data.totpCode,
      Number(existing.totp_last_used_step || 0)
    );
    if (!totpCheck.valid) {
      throw new ApiError(
        401,
        'INVALID_TOTP',
        'Code Authenticator invalide ou déjà utilisé. Vérifiez l’heure de votre téléphone.'
      );
    }

    const { plainCodes, hashedEntries } = generateRecoveryCodes(8);
    const nowIso = new Date().toISOString();

    const { error: sealErr } = await supabase
      .from('super_admin_vault_config')
      .update({
        totp_verified: true,
        totp_last_used_step: totpCheck.step,
        recovery_codes_hashes: hashedEntries,
        is_initialized: true,
        updated_at: nowIso,
      })
      .eq('singleton_key', 'primary');

    if (sealErr) {
      throw new ApiError(500, 'VAULT_SEAL_ERROR', sealErr.message);
    }

    await recordSuperAdminAudit({
      supabase,
      adminUserId: existing.owner_user_id || '00000000-0000-0000-0000-000000000000',
      adminEmail: existing.owner_email,
      adminIp: ip,
      action: 'vault_initialized',
      details: { totpVerified: true, recoveryCodesGenerated: plainCodes.length },
    });

    await sendVaultSecurityAlert({
      ownerEmail: existing.owner_email,
      eventType: 'Coffre Super-Admin initialisé et scellé',
      ip,
      ua: req.headers.get('user-agent') || '',
      details:
        'Pensez à supprimer la variable SUPER_ADMIN_BOOTSTRAP_TOKEN de Vercel et à enregistrer une Passkey biométrique dès votre première connexion.',
    });

    return NextResponse.json(
      {
        success: true,
        recoveryCodes: plainCodes,
        message: 'Coffre Super-Admin scellé avec succès. Conservez vos 8 codes de secours hors-ligne.',
      },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (err) {
    return handleVaultError(err);
  }
}
