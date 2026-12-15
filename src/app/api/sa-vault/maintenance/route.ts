import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { checkRateLimit } from '@/lib/security/rate-limit';
import {
  clearMaintenanceCache,
  getMaintenanceStatus,
  setMaintenanceStatus,
} from '@/lib/maintenance';
import { recordSuperAdminAudit } from '@/lib/device-telemetry';
import { handleVaultError, requireVaultSession } from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const maintenanceSchema = z
  .object({
    enabled: z.boolean(),
    message: z
      .string()
      .trim()
      .min(4, 'Le message de maintenance doit contenir au moins 4 caractères.')
      .max(400),
    estimatedReturn: z.string().trim().max(120).optional().default(''),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    await requireVaultSession(req);
    const status = await getMaintenanceStatus(true);
    return NextResponse.json(
      { success: true, maintenance: status },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
  } catch (err) {
    return handleVaultError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const ctx = await requireVaultSession(req, { requireStepUp: true });
    const rl = checkRateLimit(`sa_vault_maintenance:${ctx.sessionId}:${ctx.ipAddress}`, {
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
    const parsed = maintenanceSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Données de maintenance invalides' },
        { status: 422 }
      );
    }

    clearMaintenanceCache();
    const saved = await setMaintenanceStatus({
      enabled: parsed.data.enabled,
      message: parsed.data.message,
      estimatedReturn: parsed.data.estimatedReturn || '',
      updatedBy: ctx.ownerEmail,
    });

    await recordSuperAdminAudit({
      supabase: ctx.supabase,
      adminUserId: ctx.ownerUserId || ctx.sessionId,
      adminEmail: ctx.ownerEmail,
      adminIp: ctx.ipAddress,
      action: saved.enabled ? 'maintenance_enabled' : 'maintenance_disabled',
      details: { message: saved.message, estimatedReturn: saved.estimatedReturn },
    });

    return NextResponse.json({
      success: true,
      maintenance: saved,
      message: saved.enabled
        ? 'Mode maintenance activé sur toute la plateforme.'
        : 'Mode maintenance désactivé : plateforme de nouveau accessible.',
    });
  } catch (err) {
    return handleVaultError(err);
  }
}
