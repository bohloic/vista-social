import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import {
  clearMaintenanceCache,
  getMaintenanceStatus,
  setMaintenanceStatus,
} from '@/lib/maintenance';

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
    const user = await requireUser(req);
    if (user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Accès réservé au Super-Admin.');
    }

    const status = await getMaintenanceStatus(true);
    return NextResponse.json({ success: true, maintenance: status });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PUT(req: NextRequest) {
  try {
    const user = await requireUser(req);
    if (user.role !== 'super_admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Accès réservé au Super-Admin.');
    }

    const ip = getClientIp(req);
    const rl = checkRateLimit(`admin_maintenance:${user.id}:${ip}`, {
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
      updatedBy: user.email || user.id,
    });

    return NextResponse.json({
      success: true,
      maintenance: saved,
      message: saved.enabled
        ? 'Mode maintenance activé sur toute la plateforme.'
        : 'Mode maintenance désactivé : plateforme de nouveau accessible.',
    });
  } catch (err) {
    return handleApiError(err);
  }
}

