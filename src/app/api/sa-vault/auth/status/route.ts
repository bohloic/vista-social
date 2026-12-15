import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import {
  VAULT_COOKIE_NAME,
  getVaultOwnerEmail,
  VAULT_STEP_UP_TTL_MS,
} from '@/lib/super-admin/config';
import {
  computeUaHash,
  handleVaultError,
  hashOpaqueToken,
  requireVaultGate,
  verifyVaultCookie,
} from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    requireVaultGate(req);
    const supabase = getAdminSupabase();
    if (!supabase) {
      return NextResponse.json(
        { error: 'Base de données indisponible' },
        { status: 503 }
      );
    }

    const [{ data: configRow }, { count: passkeysCount }] = await Promise.all([
      supabase
        .from('super_admin_vault_config')
        .select(
          'owner_email, is_initialized, totp_verified, require_both_mfa, failed_attempts, locked_until, last_login_at, recovery_codes_hashes'
        )
        .eq('singleton_key', 'primary')
        .maybeSingle(),
      supabase
        .from('super_admin_webauthn_credentials')
        .select('id', { count: 'exact', head: true }),
    ]);

    const initialized = Boolean(configRow?.is_initialized);
    let authenticated = false;
    let stepUpValid = false;
    let sessionExpiresAt: string | null = null;
    let lastStepUpAt: string | null = null;

    if (initialized) {
      const cookieVal = req.cookies.get(VAULT_COOKIE_NAME)?.value;
      const cookiePayload = verifyVaultCookie(cookieVal);
      if (cookiePayload) {
        const tokenHash = hashOpaqueToken(cookiePayload.token);
        const { data: sess } = await supabase
          .from('super_admin_sessions')
          .select('id, owner_email, ua_hash, expires_at, last_activity_at, last_step_up_at, revoked_at')
          .eq('id', cookiePayload.sid)
          .eq('token_hash', tokenHash)
          .maybeSingle();

        const currentUaHash = computeUaHash(req.headers.get('user-agent') || '');
        if (
          sess &&
          !sess.revoked_at &&
          new Date(sess.expires_at).getTime() > Date.now() &&
          (!sess.ua_hash || sess.ua_hash === currentUaHash) &&
          sess.owner_email?.toLowerCase() === String(configRow?.owner_email || '').toLowerCase()
        ) {
          authenticated = true;
          sessionExpiresAt = sess.expires_at;
          lastStepUpAt = sess.last_step_up_at || null;
          if (sess.last_step_up_at) {
            stepUpValid = Date.now() - new Date(sess.last_step_up_at).getTime() <= VAULT_STEP_UP_TTL_MS;
          }
        }
      }
    }

    const recoveryRemaining = Array.isArray(configRow?.recovery_codes_hashes)
      ? configRow.recovery_codes_hashes.filter((e: { usedAt?: string | null }) => !e?.usedAt).length
      : 0;

    return NextResponse.json(
      {
        success: true,
        initialized,
        authenticated,
        stepUpValid,
        hasPasskey: (passkeysCount || 0) > 0,
        passkeysCount: passkeysCount || 0,
        requireBothMfa: Boolean(configRow?.require_both_mfa),
        pinnedOwnerConfigured: Boolean(getVaultOwnerEmail()),
        bootstrapTokenConfigured: Boolean((process.env.SUPER_ADMIN_BOOTSTRAP_TOKEN || '').trim()),
        lockedUntil:
          configRow?.locked_until && new Date(configRow.locked_until).getTime() > Date.now()
            ? configRow.locked_until
            : null,
        ownerEmailMasked: authenticated
          ? configRow?.owner_email
          : undefined,
        sessionExpiresAt,
        lastStepUpAt,
        recoveryCodesRemaining: authenticated ? recoveryRemaining : undefined,
      },
      {
        headers: {
          'Cache-Control': 'no-store, private',
          'X-Robots-Tag': 'noindex, nofollow, noarchive',
        },
      }
    );
  } catch (err) {
    return handleVaultError(err);
  }
}
