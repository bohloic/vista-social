import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { ApiError } from '@/lib/security/guards';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import { handleVaultError, requireVaultSession } from '@/lib/super-admin/vault-auth';
import {
  resolveWebAuthnRpConfig,
  verifyWebAuthnRegistration,
} from '@/lib/super-admin/webauthn';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const passkeyPostSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('challenge'),
    })
    .strict(),
  z
    .object({
      action: z.literal('register'),
      challengeId: z.string().min(16).max(128),
      friendlyName: z.string().trim().min(2).max(80),
      attestationObject: z.string().min(16),
      clientDataJSON: z.string().min(16),
      transports: z.array(z.string().max(32)).max(8).optional().default([]),
    })
    .strict(),
]);

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req);
    const { data: passkeys, error } = await ctx.supabase
      .from('super_admin_webauthn_credentials')
      .select('id, credential_id, friendly_name, algorithm, transports, device_type, last_used_at, created_at')
      .order('created_at', { ascending: false });

    if (error) {
      throw new ApiError(500, 'PASSKEYS_LIST_ERROR', error.message);
    }

    return NextResponse.json({
      success: true,
      passkeys: passkeys || [],
    });
  } catch (err) {
    return handleVaultError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = passkeyPostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Payload Passkey invalide' },
        { status: 422 }
      );
    }

    const ctx = await requireVaultSession(req, {
      requireStepUp: parsed.data.action === 'register',
    });

    if (parsed.data.action === 'challenge') {
      const { data: existing } = await ctx.supabase
        .from('super_admin_webauthn_credentials')
        .select('credential_id');

      const challengeStr = crypto.randomBytes(32).toString('base64url');
      const challengeId = crypto.randomUUID();
      await ctx.supabase.from('super_admin_challenges').insert({
        id: challengeId,
        purpose: 'webauthn_register',
        challenge: challengeStr,
        metadata: { sessionId: ctx.sessionId },
        expires_at: new Date(Date.now() + 5 * 60 * 1000).toISOString(),
      });

      const rpConfig = resolveWebAuthnRpConfig(req);
      return NextResponse.json({
        success: true,
        challengeId,
        creationOptions: {
          challenge: challengeStr,
          rp: {
            name: 'PulseSocial Super-Admin Vault',
            id: rpConfig.rpId,
          },
          user: {
            id: Buffer.from(ctx.ownerEmail, 'utf8').toString('base64url'),
            name: ctx.ownerEmail,
            displayName: 'Super-Admin Propriétaire',
          },
          pubKeyCredParams: [
            { type: 'public-key', alg: -7 },
            { type: 'public-key', alg: -257 },
          ],
          timeout: 60000,
          attestation: 'none',
          authenticatorSelection: {
            residentKey: 'preferred',
            userVerification: 'preferred',
          },
          excludeCredentials: (existing || []).map((c) => ({
            id: c.credential_id,
            type: 'public-key',
          })),
        },
      });
    }

    // Register new Passkey
    const { challengeId, friendlyName, attestationObject, clientDataJSON, transports } = parsed.data;
    const { data: ch } = await ctx.supabase
      .from('super_admin_challenges')
      .select('*')
      .eq('id', challengeId)
      .eq('purpose', 'webauthn_register')
      .maybeSingle();

    if (!ch || ch.consumed_at || new Date(ch.expires_at).getTime() <= Date.now()) {
      throw new ApiError(400, 'EXPIRED_CHALLENGE', 'Challenge d’enregistrement expiré.');
    }

    const rpConfig = resolveWebAuthnRpConfig(req);
    const verifiedCred = verifyWebAuthnRegistration({
      attestationObjectB64Url: attestationObject,
      clientDataJsonB64Url: clientDataJSON,
      expectedChallenge: ch.challenge,
      expectedOrigins: rpConfig.expectedOrigins,
      expectedRpId: rpConfig.rpId,
    });

    await ctx.supabase
      .from('super_admin_challenges')
      .update({ consumed_at: new Date().toISOString() })
      .eq('id', ch.id);

    const { data: inserted, error: insErr } = await ctx.supabase
      .from('super_admin_webauthn_credentials')
      .insert({
        credential_id: verifiedCred.credentialId,
        friendly_name: friendlyName,
        public_key_jwk: verifiedCred.publicKeyJwk,
        algorithm: verifiedCred.algorithm,
        counter: verifiedCred.counter,
        transports,
        device_type: transports.includes('internal') ? 'platform' : 'roaming',
      })
      .select('id, credential_id, friendly_name, algorithm, transports, device_type, created_at')
      .single();

    if (insErr) {
      throw new ApiError(500, 'PASSKEY_SAVE_ERROR', insErr.message);
    }

    await recordSuperAdminAudit({
      supabase: ctx.supabase,
      adminUserId: ctx.ownerUserId || ctx.sessionId,
      adminEmail: ctx.ownerEmail,
      adminIp: ctx.ipAddress,
      action: 'passkey_registered',
      targetId: inserted.id,
      details: { friendlyName, algorithm: verifiedCred.algorithm },
    });

    return NextResponse.json({
      success: true,
      passkey: inserted,
      message: `Passkey « ${friendlyName} » enregistrée avec succès.`,
    });
  } catch (err) {
    return handleVaultError(err);
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req, { requireStepUp: true });
    const { searchParams } = new URL(req.url);
    const id = (searchParams.get('id') || '').trim();
    if (!id) {
      throw new ApiError(422, 'MISSING_ID', 'Identifiant Passkey requis.');
    }

    const { error } = await ctx.supabase
      .from('super_admin_webauthn_credentials')
      .delete()
      .eq('id', id);

    if (error) {
      throw new ApiError(500, 'PASSKEY_DELETE_ERROR', error.message);
    }

    await recordSuperAdminAudit({
      supabase: ctx.supabase,
      adminUserId: ctx.ownerUserId || ctx.sessionId,
      adminEmail: ctx.ownerEmail,
      adminIp: ctx.ipAddress,
      action: 'passkey_deleted',
      targetId: id,
    });

    return NextResponse.json({
      success: true,
      message: 'Passkey supprimée.',
    });
  } catch (err) {
    return handleVaultError(err);
  }
}
