import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { decryptToken } from '@/lib/security/encryption';
import { verifyTotpCodeStrict } from '@/lib/totp';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import {
  handleVaultError,
  requireVaultSession,
} from '@/lib/super-admin/vault-auth';
import {
  resolveWebAuthnRpConfig,
  verifyWebAuthnAssertion,
} from '@/lib/super-admin/webauthn';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const stepUpSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('challenge'),
    })
    .strict(),
  z
    .object({
      action: z.literal('verify'),
      totpCode: z.string().regex(/^\d{6}$/).optional(),
      challengeId: z.string().min(16).max(128).optional(),
      webauthn: z
        .object({
          credentialId: z.string().min(8).max(512),
          authenticatorData: z.string().min(8),
          clientDataJSON: z.string().min(8),
          signature: z.string().min(8),
        })
        .strict()
        .optional(),
    })
    .strict(),
]);

export async function POST(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req);
    const rl = checkRateLimit(`sa_vault_stepup:${ctx.sessionId}:${ctx.ipAddress}`, {
      maxTokens: 15,
      refillRate: 1,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de tentatives de confirmation.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = stepUpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Requête de confirmation invalide' },
        { status: 422 }
      );
    }

    if (parsed.data.action === 'challenge') {
      const { data: passkeys } = await ctx.supabase
        .from('super_admin_webauthn_credentials')
        .select('credential_id, transports');

      const hasPasskey = Array.isArray(passkeys) && passkeys.length > 0;
      if (!hasPasskey) {
        return NextResponse.json({
          success: true,
          hasPasskey: false,
          webauthnOptions: null,
        });
      }

      const challengeStr = crypto.randomBytes(32).toString('base64url');
      const challengeId = crypto.randomUUID();
      await ctx.supabase.from('super_admin_challenges').insert({
        id: challengeId,
        purpose: 'webauthn_stepup',
        challenge: challengeStr,
        metadata: { sessionId: ctx.sessionId },
        expires_at: new Date(Date.now() + 3 * 60 * 1000).toISOString(),
      });

      const rpConfig = resolveWebAuthnRpConfig(req);
      return NextResponse.json({
        success: true,
        hasPasskey: true,
        challengeId,
        webauthnOptions: {
          challenge: challengeStr,
          rpId: rpConfig.rpId,
          timeout: 60000,
          userVerification: 'preferred',
          allowCredentials: passkeys.map((pk) => ({
            id: pk.credential_id,
            type: 'public-key',
            transports: Array.isArray(pk.transports) ? pk.transports : [],
          })),
        },
      });
    }

    // Verify Step-Up
    const { totpCode, challengeId, webauthn } = parsed.data;
    if (!totpCode && !webauthn) {
      throw new ApiError(
        422,
        'MISSING_MFA',
        'Fournissez un code d’authentification à 6 chiffres ou votre clé biométrique.'
      );
    }

    let verified = false;
    let method = '';
    let totpReason: 'INVALID_FORMAT' | 'REPLAYED' | 'EXPIRED_OR_INVALID' | undefined;

    if (totpCode) {
      const { data: cfg } = await ctx.supabase
        .from('super_admin_vault_config')
        .select('totp_secret_encrypted, totp_last_used_step')
        .eq('singleton_key', 'primary')
        .maybeSingle();

      if (cfg?.totp_secret_encrypted) {
        const secret = decryptToken(cfg.totp_secret_encrypted);
        const check = verifyTotpCodeStrict(
          secret,
          totpCode,
          Number(cfg.totp_last_used_step || 0)
        );
        if (check.valid) {
          verified = true;
          method = 'totp';
          await ctx.supabase
            .from('super_admin_vault_config')
            .update({ totp_last_used_step: check.step })
            .eq('singleton_key', 'primary');
        } else {
          totpReason = check.reason;
        }
      }
    }

    if (!verified && webauthn && challengeId) {
      const { data: ch } = await ctx.supabase
        .from('super_admin_challenges')
        .select('*')
        .eq('id', challengeId)
        .eq('purpose', 'webauthn_stepup')
        .maybeSingle();

      if (ch && !ch.consumed_at && new Date(ch.expires_at).getTime() > Date.now()) {
        const { data: cred } = await ctx.supabase
          .from('super_admin_webauthn_credentials')
          .select('*')
          .eq('credential_id', webauthn.credentialId)
          .maybeSingle();

        if (cred) {
          const rpConfig = resolveWebAuthnRpConfig(req);
          const assertion = verifyWebAuthnAssertion({
            authenticatorDataB64Url: webauthn.authenticatorData,
            clientDataJsonB64Url: webauthn.clientDataJSON,
            signatureB64Url: webauthn.signature,
            expectedChallenge: ch.challenge,
            expectedOrigins: rpConfig.expectedOrigins,
            expectedRpId: rpConfig.rpId,
            publicKeyJwk: cred.public_key_jwk,
            algorithm: Number(cred.algorithm || -7),
            previousCounter: Number(cred.counter || 0),
          });
          if (assertion.valid) {
            verified = true;
            method = 'passkey';
            await ctx.supabase
              .from('super_admin_challenges')
              .update({ consumed_at: new Date().toISOString() })
              .eq('id', ch.id);
            await ctx.supabase
              .from('super_admin_webauthn_credentials')
              .update({ counter: assertion.newCounter, last_used_at: new Date().toISOString() })
              .eq('id', cred.id);
          }
        }
      }
    }

    if (!verified) {
      if (totpReason === 'REPLAYED') {
        throw new ApiError(
          401,
          'STEP_UP_TOTP_REPLAYED',
          'Ce code vient déjà d’être utilisé. Attendez le prochain code à 6 chiffres (renouvelé toutes les 30 secondes).'
        );
      }
      throw new ApiError(401, 'STEP_UP_FAILED', 'Re-authentification invalide ou expirée.');
    }

    const nowIso = new Date().toISOString();
    await ctx.supabase
      .from('super_admin_sessions')
      .update({ last_step_up_at: nowIso, last_activity_at: nowIso })
      .eq('id', ctx.sessionId);

    await recordSuperAdminAudit({
      supabase: ctx.supabase,
      adminUserId: ctx.ownerUserId || ctx.sessionId,
      adminEmail: ctx.ownerEmail,
      adminIp: ctx.ipAddress,
      action: 'vault_step_up_verified',
      targetId: ctx.sessionId,
      details: { method },
    });

    return NextResponse.json(
      {
        success: true,
        lastStepUpAt: nowIso,
        method,
      },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (err) {
    return handleVaultError(err);
  }
}
