import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, requireWorkspaceRoleOrOwner, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { resolveAppOrigin } from '@/lib/composio';
import { createSasPayCheckoutSession, isSasPayConfigured } from '@/lib/saspay';
import { requireFeatureEntitlement } from '@/lib/entitlements';

export const dynamic = 'force-dynamic';

const paymentLinkSchema = z
  .object({
    amount: z.number().positive('Le montant doit être supérieur à 0').max(50_000_000),
    currency: z.enum(['XOF', 'EUR', 'USD']).default('XOF'),
    operator: z
      .enum(['wave', 'orange_money', 'orange', 'mtn_momo', 'moov', 'saspay', 'card'])
      .default('wave'),
    customerName: z.string().trim().min(1).max(120),
    customerEmail: z.string().trim().email().max(255).optional().or(z.literal('')),
    customerPhone: z.string().trim().max(40).optional().or(z.literal('')),
    description: z.string().trim().max(250).optional(),
    conversationId: z.string().trim().max(120).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rl = checkRateLimit(`inbox_payment_link:${user.id}:${ip}`, {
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
    const parsed = paymentLinkSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Paramètres de paiement invalides' },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    const wsId = user.workspaceId || user.workspace_id;
    if (wsId && /^[0-9a-f-]{36}$/i.test(wsId)) {
      await requireWorkspaceRoleOrOwner({
        supabase,
        userId: user.id,
        workspaceId: wsId,
        allowedRoles: ['super_admin', 'admin', 'manager', 'editor'],
        currentUserRole: user.role,
      });
    }

    await requireFeatureEntitlement({
      supabase,
      user,
      workspaceId: wsId,
      feature: 'inbox',
    });

    if (!isSasPayConfigured()) {
      throw new ApiError(
        503,
        'SASPAY_NOT_CONFIGURED',
        'SasPay n’est pas configuré côté serveur (SASPAY_API_KEY manquante).'
      );
    }

    const { amount, currency, operator, customerName, customerEmail, customerPhone, description, conversationId } =
      parsed.data;

    const safeSlug =
      customerName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '')
        .slice(0, 24) || 'client';
    const resolvedEmail = customerEmail || `prospect.${safeSlug}@pulsesocial.app`;
    const origin = resolveAppOrigin(req);

    const session = await createSasPayCheckoutSession({
      amount,
      currency,
      customerEmail: resolvedEmail,
      customerName,
      customerPhone: customerPhone || undefined,
      country: 'CI',
      description: description || `Commande Social Selling (${operator.toUpperCase()}) - ${customerName}`,
      returnUrl: `${origin}/inbox?payment=success`,
      metadata: {
        source: 'inbox_social_selling',
        workspaceId: wsId || 'default',
        operator,
        conversationId: conversationId || '',
      },
    });

    return NextResponse.json({
      success: true,
      checkoutUrl: session.checkoutUrl,
      paymentId: session.id,
      status: session.status,
      mode: (process.env.SASPAY_API_KEY || '').trim().startsWith('sk_test_') ? 'sandbox' : 'live',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
