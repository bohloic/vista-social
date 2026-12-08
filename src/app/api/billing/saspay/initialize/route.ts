import crypto from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, requireWorkspaceRole, handleApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { resolveAppOrigin } from '@/lib/composio';
import { BillingCurrency, getServerPlanPrice, isPaidPlanId } from '@/lib/plans';
import {
  SasPayApiError,
  createSasPayCheckoutSession,
  createSasPaySoftpay,
  formatSasPayAmount,
  isSasPayConfigured,
  mapProviderToSasPayNetwork,
} from '@/lib/saspay';

export const dynamic = 'force-dynamic';

const saspayInitSchema = z
  .object({
    email: z.string().email('Email client invalide').optional(),
    amount: z.number().positive('Montant invalide').optional(),
    currency: z.enum(['XOF', 'EUR', 'USD', 'NGN', 'GHS']).default('XOF'),
    plan: z.enum(['starter', 'pro', 'agency', 'enterprise']).default('pro'),
    provider: z.enum(['orange_money', 'mtn_momo', 'wave', 'moov', 'card']).default('wave'),
    flow: z.enum(['checkout', 'softpay']).default('checkout'),
    country: z
      .string()
      .regex(/^[A-Za-z]{2}$/, 'Code pays ISO-2 invalide')
      .default('CI'),
    network: z.string().max(64).optional(),
    phoneNumber: z.string().max(32).optional(),
    otp: z.string().max(16).optional(),
    feeChargeMode: z.enum(['ADD_ON', 'DEDUCTED']).optional(),
    idempotencyKey: z.string().min(8).max(128).optional(),
    workspaceId: z.string().uuid('workspaceId doit être un UUID').optional(),
    customerName: z.string().max(120).optional(),
    prospectId: z.string().max(120).optional(),
  })
  .strict();

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);

    // Rate limiting: max 5 requests/min per user [M6]
    const rl = checkRateLimit(`billing:${user.id}`, 5, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de tentatives de paiement. Veuillez patienter.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const validated = saspayInitSchema.parse(body);

    const targetWorkspaceId = validated.workspaceId || user.workspaceId || user.workspace_id;
    if (targetWorkspaceId) {
      await requireWorkspaceRole(
        supabase,
        user.id,
        targetWorkspaceId,
        ['super_admin', 'admin', 'client'],
        user.role
      );
    }

    if (!isSasPayConfigured()) {
      return NextResponse.json(
        {
          success: false,
          code: 'SASPAY_NOT_CONFIGURED',
          error:
            'La passerelle SasPay (SASPAY_API_KEY) n’est pas configurée côté serveur. Ajoutez votre clé sk_test_... ou sk_live_... dans Vercel.',
        },
        { status: 503 }
      );
    }

    // Authoritative server-side pricing (never trust client-supplied amount for subscriptions)
    const billingCurrency: BillingCurrency =
      validated.currency === 'EUR' || validated.currency === 'USD' ? validated.currency : 'XOF';
    const authoritativeAmount = isPaidPlanId(validated.plan)
      ? getServerPlanPrice(validated.plan, billingCurrency)
      : validated.amount || 15000;
    const normalizedPlan = validated.plan === 'enterprise' ? 'agency' : validated.plan;

    const origin = resolveAppOrigin(req);
    const reference = `SASP-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const returnUrl = `${origin}/api/billing/saspay/verify?reference=${encodeURIComponent(reference)}&plan=${encodeURIComponent(normalizedPlan)}&currency=${encodeURIComponent(billingCurrency)}&provider=${encodeURIComponent(validated.provider)}&workspaceId=${encodeURIComponent(targetWorkspaceId || '')}${validated.prospectId ? `&prospectId=${encodeURIComponent(validated.prospectId)}` : ''}`;

    let resolvedFullName = validated.customerName || '';
    if (!resolvedFullName && supabase) {
      try {
        const { data: payerProf } = await supabase
          .from('user_profiles')
          .select('full_name')
          .eq('id', user.id)
          .maybeSingle();
        if (payerProf?.full_name) resolvedFullName = String(payerProf.full_name).trim();
      } catch {
        // non-blocking
      }
    }

    const customerEmail = validated.email || user.email || 'billing@pulsesocial.app';
    const customerName = resolvedFullName || user.email?.split('@')[0] || 'Client PulseSocial';
    const country = validated.country.toUpperCase();
    const amountDecimal = formatSasPayAmount(authoritativeAmount);

    const metadata: Record<string, unknown> = {
      reference,
      plan: normalizedPlan,
      provider: validated.provider,
      workspace_id: targetWorkspaceId,
      workspaceId: targetWorkspaceId,
      user_id: user.id,
      phone_number: validated.phoneNumber || undefined,
      customerName,
      payer_name: customerName,
      payer_email: customerEmail,
      payer_phone: validated.phoneNumber || undefined,
      prospectId: validated.prospectId || undefined,
    };

    const softpayNetwork =
      validated.network?.trim() || mapProviderToSasPayNetwork(validated.provider, country);

    let saspayId = '';
    let providerRefValue = '';
    let checkoutUrl = '';
    let paymentStatus = 'PENDING';
    let instructions = '';
    let flowUsed: 'checkout' | 'softpay' = validated.flow;

    try {
      if (validated.flow === 'softpay' && softpayNetwork && validated.provider !== 'card' && validated.phoneNumber) {
        const softpay = await createSasPaySoftpay({
          amount: authoritativeAmount,
          currency: billingCurrency,
          country,
          network: softpayNetwork,
          customerEmail,
          customerName,
          customerPhone: validated.phoneNumber,
          description: `Abonnement PulseSocial ${normalizedPlan.toUpperCase()}`,
          otp: validated.otp,
          feeChargeMode: validated.feeChargeMode,
          metadata,
          idempotencyKey: validated.idempotencyKey || crypto.randomUUID(),
        });
        saspayId = softpay.id;
        providerRefValue = `SASPAY_PAYMENT:${softpay.id}`;
        checkoutUrl = softpay.checkoutUrl;
        paymentStatus = softpay.status;
        instructions = softpay.instructions;
        flowUsed = 'softpay';
      } else {
        const session = await createSasPayCheckoutSession({
          amount: authoritativeAmount,
          currency: billingCurrency,
          country,
          customerEmail,
          customerName,
          customerPhone: validated.phoneNumber || undefined,
          description: `Abonnement PulseSocial ${normalizedPlan.toUpperCase()}`,
          returnUrl,
          feeChargeMode: validated.feeChargeMode,
          metadata,
        });
        saspayId = session.id;
        providerRefValue = `SASPAY_SESSION:${session.id}`;
        checkoutUrl = session.checkoutUrl;
        paymentStatus = session.status;
        flowUsed = 'checkout';
      }
    } catch (err) {
      if (err instanceof SasPayApiError) {
        const mappedStatus =
          err.status === 401 || err.status === 403 || err.status === 429 || (err.status >= 400 && err.status < 500)
            ? err.status
            : 502;
        return NextResponse.json(
          {
            success: false,
            code: err.code,
            error: err.message,
          },
          { status: mappedStatus }
        );
      }
      throw err;
    }

    // Record pending transaction with authoritative SasPay identifier & payer tracking
    if (supabase && targetWorkspaceId) {
      const txInsertPayload = {
        workspace_id: targetWorkspaceId,
        user_id: user.id,
        provider: validated.provider,
        phone_number: validated.phoneNumber || '+2250700000000',
        country_code: country,
        currency: billingCurrency,
        amount: authoritativeAmount,
        plan: normalizedPlan,
        status: 'pending',
        transaction_ref: reference,
        provider_ref: providerRefValue,
      };
      try {
        const { error: insertTxErr } = await supabase.from('mobile_money_transactions').insert({
          ...txInsertPayload,
          metadata: {
            payer_name: customerName,
            payer_email: customerEmail,
            payer_phone: validated.phoneNumber || '',
            plan: normalizedPlan,
            provider: validated.provider,
          },
        });
        if (insertTxErr) {
          await supabase.from('mobile_money_transactions').insert(txInsertPayload);
        }
      } catch {
        // non-blocking
      }
    }

    return NextResponse.json({
      success: true,
      reference,
      saspay_id: saspayId,
      flow: flowUsed,
      status: paymentStatus,
      amount: authoritativeAmount,
      amount_decimal: amountDecimal,
      currency: billingCurrency,
      checkout_url: checkoutUrl,
      authorization_url: checkoutUrl,
      instructions,
      mode: 'live_saspay',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
