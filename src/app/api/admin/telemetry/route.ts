import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import { sweepExpiredSubscriptionsAndTrials, TRIAL_DURATION_DAYS } from '@/lib/entitlements';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const telemetryPostSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('reset_trial_eligibility'),
      emailHash: z.string().min(8).max(128).optional(),
      deviceFingerprintHash: z.string().min(8).max(128).optional(),
      workspaceId: z.string().regex(UUID_REGEX).optional(),
      grantFreshTrial: z.boolean().optional().default(true),
    })
    .strict(),
  z
    .object({
      action: z.literal('sync_expirations'),
    })
    .strict(),
]);

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    if (user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Accès réservé exclusivement au Super-Admin.');
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin_telemetry_get:${user.id}:${ip}`, {
      maxTokens: 30,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const { searchParams } = new URL(req.url);
    const q = (searchParams.get('q') || '').trim().toLowerCase();
    const riskOnly = searchParams.get('riskOnly') === '1';

    await recordSuperAdminAudit({
      supabase,
      adminUserId: user.id,
      adminEmail: user.email,
      adminIp: ip,
      action: 'view_device_telemetry',
      details: { q: q || null, riskOnly },
    });

    const [telemetryRes, ledgerRes, subEventsRes, auditRes, wsRes] = await Promise.all([
      supabase
        .from('user_device_telemetry')
        .select(
          'id, user_id, user_email, email_hash, workspace_id, event_type, device_fingerprint_hash, ip_address, ip_hash, geo_country, geo_city, geo_region, user_agent, os_name, browser_name, device_type, screen_resolution, timezone, language, hardware_concurrency, device_memory_gb, risk_score, risk_flags, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(120),
      supabase
        .from('trial_consumption_ledger')
        .select(
          'id, email_hash, email_masked, device_fingerprint_hash, ip_hash, first_user_id, first_workspace_id, trial_started_at, trial_ends_at, revoked_by_super_admin, notes, created_at'
        )
        .order('created_at', { ascending: false })
        .limit(100),
      supabase
        .from('subscription_events')
        .select('id, workspace_id, user_id, event_type, from_plan, to_plan, metadata, created_at')
        .order('created_at', { ascending: false })
        .limit(80),
      supabase
        .from('super_admin_audit_logs')
        .select('id, admin_user_id, admin_email, admin_ip, action, target_id, details, created_at')
        .order('created_at', { ascending: false })
        .limit(50),
      supabase
        .from('workspaces')
        .select('id, name, plan, trial_status, trial_ends_at')
        .limit(200),
    ]);

    const migrationPending = Boolean(telemetryRes.error || ledgerRes.error);
    const rawTelemetry = (telemetryRes.data || []) as Array<Record<string, any>>;
    const rawLedger = (ledgerRes.data || []) as Array<Record<string, any>>;
    const rawSubEvents = (subEventsRes.data || []) as Array<Record<string, any>>;
    const rawAudit = (auditRes.data || []) as Array<Record<string, any>>;
    const rawWorkspaces = (wsRes.data || []) as Array<Record<string, any>>;

    const wsNameMap = new Map<string, string>();
    for (const w of rawWorkspaces) {
      if (w.id) wsNameMap.set(w.id, w.name || 'Workspace');
    }

    const filteredTelemetry = rawTelemetry.filter((ev) => {
      if (riskOnly && Number(ev.risk_score || 0) < 25) return false;
      if (!q) return true;
      return (
        String(ev.user_email || '').toLowerCase().includes(q) ||
        String(ev.ip_address || '').toLowerCase().includes(q) ||
        String(ev.device_fingerprint_hash || '').toLowerCase().includes(q) ||
        String(ev.geo_city || '').toLowerCase().includes(q) ||
        String(ev.geo_country || '').toLowerCase().includes(q) ||
        String(ev.os_name || '').toLowerCase().includes(q) ||
        String(ev.browser_name || '').toLowerCase().includes(q)
      );
    });

    const filteredLedger = rawLedger.filter((entry) => {
      if (!q) return true;
      return (
        String(entry.email_masked || '').toLowerCase().includes(q) ||
        String(entry.email_hash || '').toLowerCase().includes(q) ||
        String(entry.device_fingerprint_hash || '').toLowerCase().includes(q)
      );
    });

    const uniqueDevices = new Set(
      rawTelemetry.map((ev) => ev.device_fingerprint_hash).filter(Boolean)
    ).size;
    const flaggedEvents = rawTelemetry.filter((ev) => Number(ev.risk_score || 0) >= 25).length;
    const blockedTrialAbuses = rawTelemetry.filter(
      (ev) => ev.event_type === 'trial_blocked'
    ).length;
    const now = Date.now();
    const activeTrials = rawWorkspaces.filter(
      (w) =>
        w.trial_status === 'active' &&
        w.trial_ends_at &&
        new Date(w.trial_ends_at).getTime() > now
    ).length;
    const expiredWorkspaces = rawWorkspaces.filter(
      (w) =>
        w.trial_status === 'expired' ||
        (w.trial_status === 'active' &&
          w.trial_ends_at &&
          new Date(w.trial_ends_at).getTime() <= now)
    ).length;

    return NextResponse.json({
      success: true,
      migrationPending,
      stats: {
        totalTelemetryEvents: rawTelemetry.length,
        uniqueDevices,
        flaggedEvents,
        blockedTrialAbuses,
        activeTrials,
        expiredWorkspaces,
      },
      telemetryEvents: filteredTelemetry.map((ev) => ({
        ...ev,
        workspace_name: ev.workspace_id ? wsNameMap.get(ev.workspace_id) || 'Workspace' : null,
      })),
      trialLedger: filteredLedger,
      subscriptionEvents: rawSubEvents.map((ev) => ({
        ...ev,
        workspace_name: ev.workspace_id ? wsNameMap.get(ev.workspace_id) || 'Workspace' : 'Workspace',
      })),
      auditLogs: rawAudit,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    if (user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Accès réservé exclusivement au Super-Admin.');
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin_telemetry_post:${user.id}:${ip}`, {
      maxTokens: 20,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const body = await req.json();
    const parsed = telemetryPostSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Payload invalide' },
        { status: 422 }
      );
    }

    const payload = parsed.data;

    if (payload.action === 'sync_expirations') {
      const result = await sweepExpiredSubscriptionsAndTrials(supabase);
      await recordSuperAdminAudit({
        supabase,
        adminUserId: user.id,
        adminEmail: user.email,
        adminIp: ip,
        action: 'sync_expirations',
        details: result,
      });
      return NextResponse.json({
        success: true,
        ...result,
        message: `Synchronisation terminée : ${result.checked} espaces vérifiés, ${result.expiredCount} rétrogradé(s) en Plan Gratuit.`,
      });
    }

    if (payload.action === 'reset_trial_eligibility') {
      const { emailHash, deviceFingerprintHash, workspaceId, grantFreshTrial } = payload;
      if (!emailHash && !deviceFingerprintHash && !workspaceId) {
        throw new ApiError(
          422,
          'MISSING_TARGET',
          'Fournissez emailHash, deviceFingerprintHash ou workspaceId.'
        );
      }

      const noteText = `Réinitialisé par Super-Admin (${user.email}) le ${new Date().toISOString()}`;

      if (emailHash) {
        await supabase
          .from('trial_consumption_ledger')
          .update({ revoked_by_super_admin: true, notes: noteText })
          .eq('email_hash', emailHash);
      }
      if (deviceFingerprintHash) {
        await supabase
          .from('trial_consumption_ledger')
          .update({ revoked_by_super_admin: true, notes: noteText })
          .eq('device_fingerprint_hash', deviceFingerprintHash);
      }
      if (workspaceId) {
        await supabase
          .from('trial_consumption_ledger')
          .update({ revoked_by_super_admin: true, notes: noteText })
          .eq('first_workspace_id', workspaceId);

        if (grantFreshTrial) {
          const nowIso = new Date().toISOString();
          const trialEndsIso = new Date(
            Date.now() + TRIAL_DURATION_DAYS * 24 * 60 * 60 * 1000
          ).toISOString();
          await supabase
            .from('workspaces')
            .update({
              trial_plan: 'pro',
              trial_status: 'active',
              trial_started_at: nowIso,
              trial_ends_at: trialEndsIso,
            })
            .eq('id', workspaceId);
        }
      }

      await recordSuperAdminAudit({
        supabase,
        adminUserId: user.id,
        adminEmail: user.email,
        adminIp: ip,
        action: 'reset_trial_eligibility',
        targetId: workspaceId || emailHash || deviceFingerprintHash || '',
        details: { emailHash, deviceFingerprintHash, workspaceId, grantFreshTrial },
      });

      return NextResponse.json({
        success: true,
        message: 'Éligibilité à l’essai 7 jours réinitialisée avec succès.',
      });
    }

    throw new ApiError(400, 'BAD_REQUEST', 'Action non supportée.');
  } catch (err) {
    return handleApiError(err);
  }
}
