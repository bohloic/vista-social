import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { ApiError, handleApiError } from '@/lib/security/guards';
import {
  BillingCurrency,
  getServerPlanPrice,
  isPaidPlanId,
  recordSubscriptionPayment,
} from '@/lib/plans';
import { parseSasPayDecimal, verifySasPayWebhookSignature } from '@/lib/saspay';

export const dynamic = 'force-dynamic';

const isUuid = (val?: string) =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

export async function POST(req: NextRequest) {
  try {
    // Verify signature on the EXACT raw request body (never re-serialized)
    const rawBody = await req.text();
    const signature = req.headers.get('x-webhook-signature');
    const timestamp = req.headers.get('x-webhook-timestamp');
    const headerEvent = req.headers.get('x-webhook-event');

    const sigCheck = verifySasPayWebhookSignature({
      rawBody,
      signature,
      timestamp,
    });

    if (!sigCheck.valid) {
      if (sigCheck.reason === 'missing_secret') {
        throw new ApiError(500, 'CONFIGURATION_ERROR', 'SASPAY_WEBHOOK_SECRET manquante côté serveur');
      }
      throw new ApiError(
        401,
        'UNAUTHORIZED',
        `Signature webhook SasPay invalide (${sigCheck.reason || 'unauthorized'})`
      );
    }

    let payload: { event?: string; data?: Record<string, unknown> } = {};
    try {
      payload = JSON.parse(rawBody) as { event?: string; data?: Record<string, unknown> };
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'Corps webhook JSON invalide');
    }

    const eventName = (payload.event || headerEvent || '').trim();
    const data = (payload.data || {}) as Record<string, unknown>;

    if (eventName === 'webhook.test') {
      return NextResponse.json({ received: true, event: 'webhook.test', verified: true });
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      return NextResponse.json({ received: true, warning: 'database_unavailable' });
    }

    const metadata =
      data.metadata && typeof data.metadata === 'object'
        ? (data.metadata as Record<string, unknown>)
        : {};
    const saspayPaymentId = String(data.transaction_id || data.id || data.payment_id || '');
    let reference = String(metadata.reference || data.reference || saspayPaymentId || '');
    let workspaceId = String(metadata.workspace_id || metadata.workspaceId || '');
    let rawPlan = String(metadata.plan || '').toLowerCase();
    let txProvider = String(metadata.provider || data.network || data.channel || 'card');

    // Recover reference / workspace / plan from pending DB transaction if omitted from webhook metadata
    if ((!isUuid(workspaceId) || !rawPlan || !reference) && saspayPaymentId) {
      const { data: dbRow } = await supabase
        .from('mobile_money_transactions')
        .select('workspace_id, plan, provider, transaction_ref')
        .in('provider_ref', [`SASPAY_PAYMENT:${saspayPaymentId}`, `SASPAY-${saspayPaymentId}`])
        .maybeSingle();

      if (dbRow) {
        if (!isUuid(workspaceId) && dbRow.workspace_id) workspaceId = String(dbRow.workspace_id);
        if (!rawPlan && dbRow.plan) rawPlan = String(dbRow.plan).toLowerCase();
        if (dbRow.transaction_ref) reference = String(dbRow.transaction_ref);
        if (dbRow.provider) txProvider = String(dbRow.provider);
      }
    }

    if (eventName === 'transaction.success' && isUuid(workspaceId)) {
      const planToApply = rawPlan || 'pro';
      const rawCurrency = String(data.currency || 'XOF').toUpperCase();
      const currency: BillingCurrency =
        rawCurrency === 'EUR' || rawCurrency === 'USD' ? rawCurrency : 'XOF';

      const chargedAmount = parseSasPayDecimal(data.debited_amount ?? data.charged);
      const nominalAmount = parseSasPayDecimal(data.requested_amount ?? data.amount);
      const netAmount = parseSasPayDecimal(data.net_amount);
      const payerTotal = chargedAmount ?? nominalAmount ?? netAmount ?? 0;
      const netAccounting = netAmount ?? nominalAmount ?? payerTotal;

      if (reference && isPaidPlanId(planToApply)) {
        const expectedAmount = getServerPlanPrice(planToApply, currency);
        if (payerTotal >= expectedAmount) {
          const customer = (data.customer || {}) as Record<string, unknown>;
          const payerUserId =
            typeof metadata.user_id === 'string' && isUuid(metadata.user_id)
              ? metadata.user_id
              : undefined;
          await recordSubscriptionPayment({
            supabase,
            reference,
            plan: planToApply,
            amount: netAccounting,
            currency,
            provider: txProvider,
            phoneNumber:
              typeof metadata.phone_number === 'string'
                ? metadata.phone_number
                : typeof customer.phone === 'string'
                  ? customer.phone
                  : undefined,
            workspaceId,
            providerRef: saspayPaymentId ? `SASPAY-${saspayPaymentId}` : `SASPAY-${reference}`,
            customerEmail:
              typeof customer.email === 'string'
                ? customer.email
                : typeof metadata.payer_email === 'string'
                  ? metadata.payer_email
                  : typeof metadata.email === 'string'
                    ? metadata.email
                    : undefined,
            customerName:
              typeof customer.name === 'string'
                ? customer.name
                : typeof metadata.payer_name === 'string'
                  ? metadata.payer_name
                  : typeof metadata.customerName === 'string'
                    ? metadata.customerName
                    : undefined,
            payerUserId,
          });
        }
      }
    } else if (
      (eventName === 'transaction.failed' || eventName === 'transaction.cancelled') &&
      reference
    ) {
      await supabase
        .from('mobile_money_transactions')
        .update({ status: 'failed' })
        .eq('transaction_ref', reference)
        .eq('status', 'pending');
    }

    return NextResponse.json({ received: true, event: eventName });
  } catch (err: unknown) {
    return handleApiError(err);
  }
}
