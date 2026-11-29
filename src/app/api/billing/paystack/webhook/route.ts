import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { ApiError, handleApiError } from '@/lib/security/guards';
import {
  BillingCurrency,
  getServerPlanPrice,
  isPaidPlanId,
  recordSubscriptionPayment,
} from '@/lib/plans';

export const dynamic = 'force-dynamic';

const isUuid = (val?: string) =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get('x-paystack-signature')?.trim() || '';
    const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();

    if (!secretKey) {
      throw new ApiError('CONFIGURATION_ERROR', 'PAYSTACK_SECRET_KEY manquante côté serveur', 500);
    }

    if (!signature) {
      throw new ApiError('UNAUTHORIZED', 'Signature Paystack manquante', 401);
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
      throw new ApiError('UNAUTHORIZED', 'Signature Paystack invalide', 401);
    }

    const event = JSON.parse(rawBody) as {
      event?: string;
      data?: Record<string, unknown>;
    };

    const supabase = getAdminSupabase();
    if (!supabase) {
      return NextResponse.json({ received: true, warning: 'database_unavailable' });
    }

    const data = event.data || {};
    const metadata = (data.metadata || {}) as Record<string, unknown>;
    const workspaceId = String(metadata.workspace_id || metadata.workspaceId || '');

    if (event.event === 'charge.success' && isUuid(workspaceId)) {
      const reference = String(data.reference || '');
      const rawPlan = String(metadata.plan || 'pro').toLowerCase();
      const rawCurrency = String(data.currency || 'XOF').toUpperCase();
      const currency: BillingCurrency =
        rawCurrency === 'EUR' || rawCurrency === 'USD' ? rawCurrency : 'XOF';
      const paidMajorAmount = Math.round(Number(data.amount || 0)) / 100;

      if (reference && isPaidPlanId(rawPlan)) {
        const expectedAmount = getServerPlanPrice(rawPlan, currency);
        if (paidMajorAmount >= expectedAmount) {
          const customer = (data.customer || {}) as Record<string, unknown>;
          await recordSubscriptionPayment({
            supabase,
            reference,
            plan: rawPlan,
            amount: paidMajorAmount,
            currency,
            provider: String(metadata.provider || data.channel || 'card'),
            phoneNumber:
              typeof metadata.phone_number === 'string'
                ? metadata.phone_number
                : typeof customer.phone === 'string'
                  ? customer.phone
                  : undefined,
            workspaceId,
            providerRef: data.id ? `PAYSTACK-${String(data.id)}` : `PAYSTACK-${reference}`,
          });
        }
      }
    } else if (
      (event.event === 'subscription.disable' || event.event === 'invoice.payment_failed') &&
      isUuid(workspaceId)
    ) {
      const nextStatus = event.event === 'subscription.disable' ? 'cancelled' : 'past_due';
      await supabase
        .from('subscriptions')
        .update({ status: nextStatus })
        .eq('workspace_id', workspaceId)
        .eq('status', 'active');
    }

    return NextResponse.json({ received: true });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
