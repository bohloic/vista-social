import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getAdminSupabase } from '@/lib/supabase';
import {
  requireUser,
  requireWorkspaceRole,
  ApiError,
  handleApiError,
  escapeHtml,
  safeJsonForScript,
} from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { resolveAppOrigin } from '@/lib/composio';
import {
  BillingCurrency,
  PaidPlanId,
  getServerPlanPrice,
  isPaidPlanId,
  normalizePlanId,
  recordSubscriptionPayment,
} from '@/lib/plans';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const isUuid = (val?: string) =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

const verifyPostSchema = z
  .object({
    reference: z.string().min(3).max(128),
    plan: z.enum(['starter', 'pro', 'agency', 'enterprise']).default('pro'),
    amount: z.number().positive().max(100_000_000).optional(),
    currency: z.enum(['XOF', 'EUR', 'USD']).default('XOF'),
    provider: z.enum(['orange_money', 'mtn_momo', 'wave', 'moov', 'card']).default('wave'),
    phoneNumber: z.string().max(32).optional(),
    workspaceId: z.string().uuid(),
  })
  .strict();

async function verifyPaystackReference(reference: string): Promise<{
  ok: boolean;
  amountMajor?: number;
  currency?: BillingCurrency;
  channel?: string;
  plan?: string;
  providerRef?: string;
  error?: string;
}> {
  const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
  if (!secretKey || !secretKey.startsWith('sk_')) {
    return { ok: false, error: 'PAYSTACK_SECRET_KEY non configurée' };
  }

  try {
    const res = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        headers: { Authorization: `Bearer ${secretKey}` },
        signal: AbortSignal.timeout(10000),
      }
    );
    const json = (await res.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: {
        id?: number | string;
        status?: string;
        amount?: number;
        currency?: string;
        channel?: string;
        metadata?: Record<string, unknown>;
      };
    };

    if (!res.ok || !json.status || json.data?.status !== 'success') {
      return {
        ok: false,
        error: json.message || `Statut Paystack non confirmé (${json.data?.status || 'failed'})`,
      };
    }

    const rawCur = String(json.data.currency || 'XOF').toUpperCase();
    const cur: BillingCurrency = rawCur === 'EUR' || rawCur === 'USD' ? rawCur : 'XOF';
    const metaPlan =
      typeof json.data.metadata?.plan === 'string' ? json.data.metadata.plan : undefined;

    return {
      ok: true,
      amountMajor: Math.round(Number(json.data.amount || 0)) / 100,
      currency: cur,
      channel: json.data.channel,
      plan: metaPlan,
      providerRef: json.data.id ? `PAYSTACK-${String(json.data.id)}` : `PAYSTACK-${reference}`,
    };
  } catch {
    return { ok: false, error: 'Impossible de contacter Paystack pour vérifier la transaction' };
  }
}

export async function GET(req: NextRequest) {
  const origin = resolveAppOrigin(req);
  const url = new URL(req.url);
  const popup = url.searchParams.get('popup') === '1';
  const reference = (url.searchParams.get('reference') || url.searchParams.get('trxref') || '').trim();
  const rawPlan = (url.searchParams.get('plan') || 'pro').toLowerCase();
  const normalizedUrlPlan = normalizePlanId(rawPlan);
  const plan: PaidPlanId = normalizedUrlPlan === 'free' ? 'pro' : normalizedUrlPlan;
  const rawCurrency = (url.searchParams.get('currency') || 'XOF').toUpperCase();
  const currency: BillingCurrency =
    rawCurrency === 'EUR' || rawCurrency === 'USD' ? rawCurrency : 'XOF';
  const rawProvider = url.searchParams.get('provider') || 'wave';
  const provider = ['orange_money', 'mtn_momo', 'wave', 'moov', 'card'].includes(rawProvider)
    ? rawProvider
    : 'wave';
  const prospectId = url.searchParams.get('prospectId') || undefined;

  let user;
  try {
    user = await requireUser(req);
  } catch {
    return NextResponse.redirect(`${origin}/login?redirect=${encodeURIComponent('/billing')}`, {
      status: 302,
    });
  }

  try {
    const ip = getClientIp(req);
    const rateLimitResult = checkRateLimit(`paystack_verify_get:${user.id}:${ip}`, {
      maxTokens: 20,
      refillRate: 1,
    });
    if (!rateLimitResult.allowed) {
      return NextResponse.redirect(`${origin}/billing?payment=failed&reason=rate_limit`, {
        status: 302,
      });
    }

    const workspaceId = url.searchParams.get('workspaceId') || user.workspaceId || user.workspace_id || '';
    if (!reference || reference.length > 128 || !isUuid(workspaceId)) {
      return NextResponse.redirect(`${origin}/billing?payment=failed&reason=invalid_reference`, {
        status: 302,
      });
    }

    await requireWorkspaceRole(user.id, workspaceId, ['super_admin', 'admin'], user.role);

    const verification = await verifyPaystackReference(reference);
    if (!verification.ok) {
      return NextResponse.redirect(
        `${origin}/billing?payment=failed&reason=${encodeURIComponent(verification.error || 'verification_failed')}`,
        { status: 302 }
      );
    }

    const normalizedMetaPlan = verification.plan ? normalizePlanId(verification.plan) : plan;
    const effectivePlan: PaidPlanId = normalizedMetaPlan === 'free' ? plan : normalizedMetaPlan;
    const effectiveCurrency = verification.currency || currency;
    const expectedPrice = getServerPlanPrice(effectivePlan, effectiveCurrency);
    const paidAmount = verification.amountMajor || 0;

    if (paidAmount < expectedPrice) {
      return NextResponse.redirect(`${origin}/billing?payment=failed&reason=amount_mismatch`, {
        status: 302,
      });
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      return NextResponse.redirect(`${origin}/billing?payment=failed&reason=database_unavailable`, {
        status: 302,
      });
    }

    await recordSubscriptionPayment({
      supabase,
      reference,
      plan: effectivePlan,
      amount: paidAmount,
      currency: effectiveCurrency,
      provider,
      workspaceId,
      providerRef: verification.providerRef,
    });

    if (popup) {
      const safeAmountText = escapeHtml(`${paidAmount.toLocaleString()} ${effectiveCurrency}`);
      const safeRefText = escapeHtml(reference);
      const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><title>Paiement Paystack Confirmé</title></head>
<body style="background:#07090E;color:#fff;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;padding:24px;">
    <p style="font-size:16px;color:#34d399;font-weight:bold;">✓ Paiement Paystack (${safeAmountText}) validé avec succès !</p>
    <p style="font-size:12px;color:#94a3b8;">Référence : ${safeRefText}</p>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage({
          type: 'PAYSTACK_PAYMENT_SUCCESS',
          reference: ${safeJsonForScript(reference)},
          plan: ${safeJsonForScript(effectivePlan)},
          amount: ${safeJsonForScript(paidAmount)},
          currency: ${safeJsonForScript(effectiveCurrency)},
          provider: ${safeJsonForScript(provider)},
          prospectId: ${safeJsonForScript(prospectId || '')}
        }, window.location.origin);
      }
    } catch (e) {}
    setTimeout(() => window.close(), 450);
  </script>
</body>
</html>`;
      return new NextResponse(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
    }

    return NextResponse.redirect(
      `${origin}/billing?payment=success&plan=${encodeURIComponent(effectivePlan)}&ref=${encodeURIComponent(reference)}&amount=${encodeURIComponent(String(paidAmount))}&currency=${encodeURIComponent(effectiveCurrency)}`,
      { status: 302 }
    );
  } catch {
    return NextResponse.redirect(`${origin}/billing?payment=failed&reason=server_error`, {
      status: 302,
    });
  }
}

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-paystack-signature');
    const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();

    // Webhook Mode with HMAC SHA-512 signature verification
    if (signature) {
      if (!secretKey) {
        throw new ApiError('CONFIGURATION_ERROR', 'Paystack secret key is missing', 500);
      }

      const expectedSignature = crypto
        .createHmac('sha512', secretKey)
        .update(rawBody)
        .digest('hex');

      let isValid = false;
      try {
        const sigBuf = Buffer.from(signature, 'hex');
        const expBuf = Buffer.from(expectedSignature, 'hex');
        isValid = sigBuf.length === expBuf.length && crypto.timingSafeEqual(sigBuf, expBuf);
      } catch {
        isValid = false;
      }

      if (!isValid) {
        throw new ApiError('UNAUTHORIZED', 'Invalid Paystack webhook signature', 401);
      }

      const event = JSON.parse(rawBody);
      const supabase = getAdminSupabase();
      if (event.event === 'charge.success' && supabase) {
        const data = event.data;
        const reference = data.reference;
        const amount = Math.round(Number(data.amount || 0)) / 100;
        const rawCur = String(data.currency || 'XOF').toUpperCase();
        const currency: BillingCurrency = rawCur === 'EUR' || rawCur === 'USD' ? rawCur : 'XOF';
        const workspaceId = data.metadata?.workspace_id || data.metadata?.workspaceId;
        const rawPlan = String(data.metadata?.plan || 'pro').toLowerCase();

        if (isUuid(workspaceId) && isPaidPlanId(rawPlan)) {
          const expectedPrice = getServerPlanPrice(rawPlan, currency);
          if (amount >= expectedPrice) {
            await recordSubscriptionPayment({
              supabase,
              reference,
              plan: rawPlan,
              amount,
              currency,
              provider: data.metadata?.provider || data.channel || 'card',
              phoneNumber: data.customer?.phone,
              workspaceId,
            });
          }
        }
      }

      return NextResponse.json({ received: true });
    }

    // Direct Authenticated Verification Mode
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`paystack_verify_post:${user.id}:${ip}`, {
      maxTokens: 10,
      refillRate: 1,
    });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    let parsedBody;
    try {
      parsedBody = JSON.parse(rawBody);
    } catch {
      throw new ApiError('BAD_REQUEST', 'Corps JSON invalide', 400);
    }

    const parsed = verifyPostSchema.safeParse(parsedBody);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: parsed.error.issues[0]?.message || 'Données invalides' },
        { status: 422 }
      );
    }

    await requireWorkspaceRole(user.id, parsed.data.workspaceId, ['super_admin', 'admin'], user.role);

    const verification = await verifyPaystackReference(parsed.data.reference);
    if (!verification.ok) {
      return NextResponse.json(
        { success: false, error: verification.error || 'Transaction Paystack non confirmée.' },
        { status: 400 }
      );
    }

    const effectiveCurrency = verification.currency || parsed.data.currency;
    const expectedPrice = getServerPlanPrice(parsed.data.plan, effectiveCurrency);
    const paidAmount = verification.amountMajor || 0;
    if (paidAmount < expectedPrice) {
      return NextResponse.json(
        { success: false, error: 'Montant payé inférieur au tarif de la formule sélectionnée.' },
        { status: 400 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError('DATABASE_UNAVAILABLE', 'Database unreachable', 503);
    }

    await recordSubscriptionPayment({
      supabase,
      reference: parsed.data.reference,
      plan: parsed.data.plan,
      amount: paidAmount,
      currency: effectiveCurrency,
      provider: parsed.data.provider,
      phoneNumber: parsed.data.phoneNumber,
      workspaceId: parsed.data.workspaceId,
      providerRef: verification.providerRef,
    });

    return NextResponse.json({
      success: true,
      reference: parsed.data.reference,
      status: 'successful',
      plan: parsed.data.plan,
      message: `Paiement Paystack (${paidAmount.toLocaleString()} ${effectiveCurrency}) confirmé !`,
    });
  } catch (err) {
    return handleApiError(err);
  }
}
