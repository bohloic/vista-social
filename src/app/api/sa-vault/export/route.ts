import { NextRequest, NextResponse } from 'next/server';
import { ApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import { buildSafeCsv } from '@/lib/super-admin/config';
import { handleVaultError, requireVaultSession } from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req, { requireStepUp: true });
    const rl = checkRateLimit(`sa_vault_export:${ctx.sessionId}:${ctx.ipAddress}`, {
      maxTokens: 10,
      refillRate: 1,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop d’exports demandés.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const { searchParams } = new URL(req.url);
    const type = (searchParams.get('type') || 'workspaces').trim();
    const supabase = ctx.supabase;
    let csvContent = '';
    let filename = `pulsesocial-${type}-${new Date().toISOString().slice(0, 10)}.csv`;

    if (type === 'workspaces') {
      const { data } = await supabase
        .from('workspaces')
        .select('id, name, slug, plan, trial_status, trial_ends_at, is_suspended, suspended_reason, created_at')
        .order('created_at', { ascending: false })
        .limit(1000);
      const rows = (data || []).map((w) => [
        w.id,
        w.name,
        w.slug,
        w.plan,
        w.trial_status,
        w.trial_ends_at || '',
        w.is_suspended ? 'SUSPENDU' : 'ACTIF',
        w.suspended_reason || '',
        w.created_at,
      ]);
      csvContent = buildSafeCsv(
        ['ID', 'Nom', 'Slug', 'Plan', 'Statut Essai', 'Fin Essai', 'État', 'Motif Suspension', 'Créé le'],
        rows
      );
    } else if (type === 'payments') {
      const { data } = await supabase
        .from('mobile_money_transactions')
        .select('id, workspace_id, provider, phone_number, currency, amount, plan, status, transaction_ref, created_at, verified_at')
        .order('created_at', { ascending: false })
        .limit(1000);
      const rows = (data || []).map((p) => [
        p.id,
        p.workspace_id || '',
        p.provider || '',
        p.phone_number || '',
        p.amount,
        p.currency || 'XOF',
        p.plan || '',
        p.status || '',
        p.transaction_ref || '',
        p.created_at,
        p.verified_at || '',
      ]);
      csvContent = buildSafeCsv(
        ['Identifiant', 'Identifiant espace', 'Opérateur', 'Téléphone', 'Montant', 'Devise', 'Forfait', 'Statut', 'Référence', 'Créé le', 'Vérifié le'],
        rows
      );
    } else if (type === 'users') {
      const { data } = await supabase
        .from('user_profiles')
        .select('id, full_name, email, role, workspace_id, is_lifetime_free, created_at')
        .order('created_at', { ascending: false })
        .limit(1000);
      const rows = (data || []).map((u) => [
        u.id,
        u.full_name || '',
        u.email || '',
        u.role || '',
        u.workspace_id || '',
        u.is_lifetime_free ? 'OUI' : 'NON',
        u.created_at,
      ]);
      csvContent = buildSafeCsv(
        ['Identifiant', 'Nom', 'Courriel', 'Rôle', 'Identifiant espace', 'Gratuit à vie', 'Créé le'],
        rows
      );
    } else if (type === 'audit') {
      const { data } = await supabase
        .from('super_admin_audit_logs')
        .select('id, admin_email, admin_ip, action, target_id, details, created_at')
        .order('created_at', { ascending: false })
        .limit(1000);
      const rows = (data || []).map((a) => [
        a.id,
        a.created_at,
        a.admin_email,
        a.admin_ip,
        a.action,
        a.target_id || '',
        JSON.stringify(a.details || {}),
      ]);
      csvContent = buildSafeCsv(
        ['ID', 'Date', 'Admin', 'IP', 'Action', 'Cible', 'Détails'],
        rows
      );
    } else {
      throw new ApiError(422, 'INVALID_EXPORT_TYPE', 'Type d’export non supporté.');
    }

    await recordSuperAdminAudit({
      supabase,
      adminUserId: ctx.ownerUserId || ctx.sessionId,
      adminEmail: ctx.ownerEmail,
      adminIp: ctx.ipAddress,
      action: 'vault_csv_export',
      targetId: type,
    });

    return new NextResponse(csvContent, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store, private',
        'X-Robots-Tag': 'noindex, nofollow, noarchive',
      },
    });
  } catch (err) {
    return handleVaultError(err);
  }
}
