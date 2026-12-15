import { NextRequest, NextResponse } from 'next/server';
import { getResendFromAddress, isResendConfigured } from '@/lib/resend';
import { getVaultAllowedIps, getVaultOwnerEmail, getVaultRouteSlug } from '@/lib/super-admin/config';
import { handleVaultError, requireVaultSession } from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req);
    const supabase = ctx.supabase;

    // 1. Supabase live latency & table readiness
    const dbStart = Date.now();
    const [wsCountRes, userCountRes, vaultCfgRes, passkeyCountRes, activeSessRes] =
      await Promise.all([
        supabase.from('workspaces').select('id', { count: 'exact', head: true }),
        supabase.from('user_profiles').select('id', { count: 'exact', head: true }),
        supabase
          .from('super_admin_vault_config')
          .select('is_initialized, totp_verified, require_both_mfa')
          .eq('singleton_key', 'primary')
          .maybeSingle(),
        supabase
          .from('super_admin_webauthn_credentials')
          .select('id', { count: 'exact', head: true }),
        supabase
          .from('super_admin_sessions')
          .select('id', { count: 'exact', head: true })
          .is('revoked_at', null)
          .gt('expires_at', new Date().toISOString()),
      ]);
    const dbLatencyMs = Math.max(1, Date.now() - dbStart);

    // 2. SasPay configuration & live/sandbox status
    const saspayKey = (process.env.SASPAY_API_KEY || '').trim();
    const saspayMode = saspayKey.startsWith('sk_live_')
      ? 'live'
      : saspayKey.startsWith('sk_test_')
      ? 'sandbox'
      : 'unconfigured';
    const saspayWebhookConfigured = Boolean((process.env.SASPAY_WEBHOOK_SECRET || '').trim());

    // 3. Resend configuration & domain status
    const resendOk = isResendConfigured();
    const emailFrom = getResendFromAddress();
    const usingSandboxSender = emailFrom.includes('onboarding@resend.dev');

    // 4. AI, Media Studio & Integrations readiness
    const geminiConfigured = Boolean((process.env.GEMINI_API_KEY || '').trim());
    const cloudflareConfigured = Boolean(
      (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim() &&
        (process.env.CLOUDFLARE_API_TOKEN || '').trim()
    );
    const huggingfaceConfigured = Boolean((process.env.HUGGINGFACE_API_KEY || '').trim());
    const composioConfigured = Boolean((process.env.COMPOSIO_API_KEY || '').trim());
    const calcomConfigured = Boolean((process.env.CAL_API_KEY || '').trim());

    // 5. Vault Security Posture Checklist
    const slugConfigured = Boolean(getVaultRouteSlug());
    const explicitVaultSecret = (process.env.SUPER_ADMIN_SESSION_SECRET || '').trim().length >= 32;
    const ownerPinned = Boolean(getVaultOwnerEmail());
    const bootstrapRemoved = !(process.env.SUPER_ADMIN_BOOTSTRAP_TOKEN || '').trim();
    const passkeyEnrolled = (passkeyCountRes.count || 0) > 0;
    const ipAllowlistActive = getVaultAllowedIps().length > 0;
    const doubleMfaEnforced = Boolean(vaultCfgRes.data?.require_both_mfa);

    const checks = [
      { id: 'slug', label: 'Adresse secrète furtive (SUPER_ADMIN_ROUTE_SLUG)', ok: slugConfigured },
      { id: 'secret', label: 'Clé de signature isolée (SUPER_ADMIN_SESSION_SECRET)', ok: explicitVaultSecret },
      { id: 'owner', label: 'Identité propriétaire verrouillée (SUPER_ADMIN_OWNER_EMAIL)', ok: ownerPinned },
      { id: 'totp', label: 'Application d’authentification (code 6 chiffres) active', ok: Boolean(vaultCfgRes.data?.totp_verified) },
      { id: 'passkey', label: 'Clé biométrique ou clé de sécurité enregistrée', ok: passkeyEnrolled },
      { id: 'bootstrap', label: 'Jeton d’initialisation (SUPER_ADMIN_BOOTSTRAP_TOKEN) supprimé après activation', ok: bootstrapRemoved },
      { id: 'double_mfa', label: 'Protection maximale (Biométrie + Application obligatoires)', ok: doubleMfaEnforced },
      { id: 'ip_allowlist', label: 'Liste blanche d’adresses IP active (optionnelle)', ok: ipAllowlistActive },
    ];

    const passedMandatory = checks.slice(0, 6).filter((c) => c.ok).length;
    const securityScore = Math.round((checks.filter((c) => c.ok).length / checks.length) * 100);

    return NextResponse.json(
      {
        success: true,
        timestamp: new Date().toISOString(),
        runtime: {
          nodeEnv: process.env.NODE_ENV || 'development',
          uptimeSeconds: Math.round(process.uptime()),
          appUrl: process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '',
        },
        services: {
          supabase: {
            status: wsCountRes.error ? 'degraded' : 'healthy',
            latencyMs: dbLatencyMs,
            workspacesCount: wsCountRes.count || 0,
            usersCount: userCountRes.count || 0,
          },
          saspay: {
            status: saspayMode === 'unconfigured' ? 'unconfigured' : saspayWebhookConfigured ? 'healthy' : 'warning',
            mode: saspayMode,
            webhookSecretConfigured: saspayWebhookConfigured,
          },
          resend: {
            status: !resendOk ? 'unconfigured' : usingSandboxSender ? 'sandbox' : 'healthy',
            configured: resendOk,
            fromAddress: emailFrom,
            usingSandboxSender,
          },
          ai: {
            geminiConfigured,
            geminiModel: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
            cloudflareWorkersAi: cloudflareConfigured,
            huggingfaceFlux: huggingfaceConfigured,
            composioOauth: composioConfigured,
            calcom: calcomConfigured,
          },
        },
        vaultPosture: {
          score: securityScore,
          mandatoryPassed: passedMandatory,
          mandatoryTotal: 6,
          activeSessionsCount: activeSessRes.count || 0,
          checks,
        },
      },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (err) {
    return handleVaultError(err);
  }
}
