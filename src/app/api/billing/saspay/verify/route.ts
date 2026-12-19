import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { createSignedSession, verifySignedSession } from '@/lib/auth-crypto';
import { buildUserSessionPayload, getUserSessionCookieOptions } from '@/lib/session-policy';
import {
  requireUser,
  requireWorkspaceRole,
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
  normalizePlanId,
  recordSubscriptionPayment,
} from '@/lib/plans';
import {
  SasPayPaymentVerification,
  getSasPayCheckoutSessionStatus,
  verifySasPayPayment,
} from '@/lib/saspay';

export const dynamic = 'force-dynamic';

const isUuid = (val?: string) =>
  typeof val === 'string' &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);

const verifyPostSchema = z
  .object({
    reference: z.string().min(3).max(128).optional(),
    paymentId: z.string().min(3).max(128).optional(),
    sessionId: z.string().min(3).max(128).optional(),
    plan: z.enum(['starter', 'pro', 'agency', 'enterprise']).default('pro'),
    currency: z.enum(['XOF', 'EUR', 'USD']).default('XOF'),
    provider: z.enum(['orange_money', 'mtn_momo', 'wave', 'moov', 'card']).default('wave'),
    phoneNumber: z.string().max(32).optional(),
    workspaceId: z.string().uuid().optional(),
  })
  .strict();

async function resolveSasPayVerification(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  reference?: string;
  paymentId?: string;
  sessionId?: string;
}): Promise<SasPayPaymentVerification & { dbTx: Record<string, unknown> | null }> {
  let paymentId = params.paymentId?.trim();
  let sessionId = params.sessionId?.trim();
  let dbTx: Record<string, unknown> | null = null;

  if (params.supabase && params.reference) {
    const { data } = await params.supabase
      .from('mobile_money_transactions')
      .select('id, workspace_id, provider, phone_number, currency, amount, plan, status, provider_ref, transaction_ref')
      .eq('transaction_ref', params.reference)
      .maybeSingle();

    if (data) {
      dbTx = data as Record<string, unknown>;
      const pref = typeof data.provider_ref === 'string' ? data.provider_ref : '';
      if (!paymentId && pref.startsWith('SASPAY_PAYMENT:')) {
        paymentId = pref.slice('SASPAY_PAYMENT:'.length);
      } else if (!sessionId && pref.startsWith('SASPAY_SESSION:')) {
        sessionId = pref.slice('SASPAY_SESSION:'.length);
      } else if (!paymentId && pref.startsWith('SASPAY-') && pref.length > 'SASPAY-'.length) {
        paymentId = pref.slice('SASPAY-'.length);
      }
    }
  }

  let sessionStatus: string | undefined;
  let sessionMeta: Record<string, unknown> | undefined;
  if (!paymentId && sessionId) {
    const sessionRes = await getSasPayCheckoutSessionStatus(sessionId);
    sessionStatus = sessionRes.status;
    sessionMeta = sessionRes.metadata;
    if (sessionRes.paymentId) {
      paymentId = sessionRes.paymentId;
    } else {
      const normalizedStatus = String(sessionStatus || 'PENDING').toUpperCase();
      // Without a verified paymentId we only know the checkout session status; never treat PENDING/CANCELLED as SUCCESS.
      return {
        dbTx,
        paymentId: sessionId,
        ok: false,
        status: normalizedStatus === 'SUCCESS' || normalizedStatus === 'PAID' || normalizedStatus === 'COMPLETED'
          ? 'PENDING'
          : normalizedStatus,
        amount: sessionRes.amount,
        charged: sessionRes.charged,
        netAmount: sessionRes.netAmount,
        currency: sessionRes.currency,
        metadata: sessionMeta,
        error: sessionRes.error || `Session SasPay: ${normalizedStatus}`,
      };
    }
  }

  if (!paymentId) {
    return {
      dbTx,
      paymentId: params.reference || '',
      ok: false,
      status: 'FAILED',
      error: 'Identifiant de paiement SasPay introuvable pour cette référence.',
    };
  }

  const verification = await verifySasPayPayment(paymentId);
  return {
    dbTx,
    ...verification,
    metadata: verification.metadata || sessionMeta,
  };
}

export async function GET(req: NextRequest) {
  const origin = resolveAppOrigin(req);
  const url = new URL(req.url);
  const popup = url.searchParams.get('popup') === '1';
  const reference = (url.searchParams.get('reference') || '').trim();
  const queryPaymentId = (url.searchParams.get('payment_id') || url.searchParams.get('paymentId') || '').trim();
  const querySessionId = (url.searchParams.get('session_id') || url.searchParams.get('sessionId') || '').trim();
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
    const rateLimitResult = checkRateLimit(`saspay_verify_get:${user.id}:${ip}`, {
      maxTokens: 20,
      refillRate: 1,
    });
    if (!rateLimitResult.allowed) {
      return NextResponse.redirect(`${origin}/billing?payment=failed&reason=rate_limit`, {
        status: 302,
      });
    }

    const workspaceId = url.searchParams.get('workspaceId') || user.workspaceId || user.workspace_id || '';
    if ((!reference && !queryPaymentId && !querySessionId) || reference.length > 128 || !isUuid(workspaceId)) {
      return NextResponse.redirect(`${origin}/billing?payment=failed&reason=invalid_reference`, {
        status: 302,
      });
    }

    await requireWorkspaceRole(user.id, workspaceId, ['super_admin', 'admin', 'client'], user.role);

    const supabase = getAdminSupabase();
    if (!supabase) {
      return NextResponse.redirect(`${origin}/billing?payment=failed&reason=database_unavailable`, {
        status: 302,
      });
    }

    const verification = await resolveSasPayVerification({
      supabase,
      reference,
      paymentId: queryPaymentId,
      sessionId: querySessionId,
    });

    if (verification.status === 'PENDING') {
      return NextResponse.redirect(
        `${origin}/billing?payment=pending&ref=${encodeURIComponent(reference || verification.paymentId)}&plan=${encodeURIComponent(plan)}`,
        { status: 302 }
      );
    }

    if (!verification.ok || verification.status !== 'SUCCESS') {
      return NextResponse.redirect(
        `${origin}/billing?payment=failed&reason=${encodeURIComponent(verification.error || verification.status || 'verification_failed')}`,
        { status: 302 }
      );
    }

    const dbPlanRaw = typeof verification.dbTx?.plan === 'string' ? verification.dbTx.plan : undefined;
    const metaPlanRaw = typeof verification.metadata?.plan === 'string' ? verification.metadata.plan : undefined;
    const normalizedMetaPlan = metaPlanRaw || dbPlanRaw ? normalizePlanId(metaPlanRaw || dbPlanRaw || plan) : plan;
    const effectivePlan: PaidPlanId = normalizedMetaPlan === 'free' ? plan : normalizedMetaPlan;
    const dbCurrencyRaw =
      typeof verification.dbTx?.currency === 'string' ? verification.dbTx.currency.toUpperCase() : undefined;
    const effectiveCurrency: BillingCurrency =
      verification.currency === 'EUR' || verification.currency === 'USD' || verification.currency === 'XOF'
        ? (verification.currency as BillingCurrency)
        : dbCurrencyRaw === 'EUR' || dbCurrencyRaw === 'USD' || dbCurrencyRaw === 'XOF'
          ? (dbCurrencyRaw as BillingCurrency)
          : currency;
    const expectedPrice = getServerPlanPrice(effectivePlan, effectiveCurrency);
    // Use debited/charged amount or nominal/net amount for verification threshold, net_amount for accounting metadata
    const paidAmount = verification.charged ?? verification.amount ?? verification.netAmount ?? 0;

    if (paidAmount < expectedPrice) {
      return NextResponse.redirect(`${origin}/billing?payment=failed&reason=amount_mismatch`, {
        status: 302,
      });
    }

    const { data: payerProfile } = await supabase
      .from('user_profiles')
      .select('full_name')
      .eq('id', user.id)
      .maybeSingle();
    const customerName = payerProfile?.full_name || user.email?.split('@')[0] || undefined;

    const finalRef = reference || verification.paymentId;
    const subRes = await recordSubscriptionPayment({
      supabase,
      reference: finalRef,
      plan: effectivePlan,
      amount: verification.netAmount ?? paidAmount,
      currency: effectiveCurrency,
      provider,
      phoneNumber:
        typeof verification.dbTx?.phone_number === 'string' ? verification.dbTx.phone_number : undefined,
      workspaceId,
      providerRef: `SASPAY-${verification.paymentId}`,
      customerEmail: user.email,
      customerName,
      appOrigin: origin,
      payerUserId: user.id,
    });

    const promotedToAdmin =
      user.role !== 'super_admin' && (subRes.upgradedRole === 'admin' || user.role === 'client');
    const existingCookieVal = req.cookies.get('pulsesocial_session')?.value;
    const existingDecoded = existingCookieVal ? verifySignedSession(existingCookieVal) : null;
    const refreshedBuilt = promotedToAdmin
      ? buildUserSessionPayload(
          {
            id: user.id,
            userId: user.id,
            email: user.email,
            role: 'admin',
            workspaceId,
            isLifetimeFree: Boolean(user.isLifetimeFree),
            ...(existingDecoded?.authProvider ? { authProvider: existingDecoded.authProvider } : {}),
            ...(existingDecoded?.aal ? { aal: existingDecoded.aal } : {}),
            ...(existingDecoded?.mfaVerified ? { mfaVerified: existingDecoded.mfaVerified } : {}),
          },
          existingDecoded
        )
      : null;
    const refreshedCookieToken = refreshedBuilt
      ? createSignedSession(refreshedBuilt.payload)
      : null;

    if (popup) {
      const safeAmountText = escapeHtml(`${paidAmount.toLocaleString()} ${effectiveCurrency}`);
      const safeRefText = escapeHtml(finalRef);
      const html = `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><title>Paiement SasPay Confirmé</title></head>
<body style="background:#07090E;color:#fff;font-family:system-ui;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;padding:24px;">
    <p style="font-size:16px;color:#34d399;font-weight:bold;">✓ Paiement SasPay (${safeAmountText}) validé avec succès !</p>
    <p style="font-size:12px;color:#94a3b8;">Référence : ${safeRefText}</p>
  </div>
  <script>
    try {
      if (window.opener) {
        window.opener.postMessage({
          type: 'SASPAY_PAYMENT_SUCCESS',
          reference: ${safeJsonForScript(finalRef)},
          plan: ${safeJsonForScript(effectivePlan)},
          amount: ${safeJsonForScript(paidAmount)},
          currency: ${safeJsonForScript(effectiveCurrency)},
          provider: ${safeJsonForScript(provider)},
          prospectId: ${safeJsonForScript(prospectId || '')},
          upgradedRole: ${safeJsonForScript(promotedToAdmin ? 'admin' : user.role)}
        }, window.location.origin);
      }
    } catch (e) {}
    setTimeout(() => window.close(), 450);
  </script>
</body>
</html>`;
      const res = new NextResponse(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      });
      if (refreshedCookieToken && refreshedBuilt) {
        res.cookies.set('pulsesocial_session', refreshedCookieToken, getUserSessionCookieOptions(refreshedBuilt.cookieMaxAgeSec));
      }
      return res;
    }

    const redirectRes = NextResponse.redirect(
      `${origin}/billing?payment=success&plan=${encodeURIComponent(effectivePlan)}&ref=${encodeURIComponent(finalRef)}&amount=${encodeURIComponent(String(paidAmount))}&currency=${encodeURIComponent(effectiveCurrency)}`,
      { status: 302 }
    );
    if (refreshedCookieToken && refreshedBuilt) {
      redirectRes.cookies.set('pulsesocial_session', refreshedCookieToken, getUserSessionCookieOptions(refreshedBuilt.cookieMaxAgeSec));
    }
    return redirectRes;
  } catch {
    return NextResponse.redirect(`${origin}/billing?payment=failed&reason=server_error`, {
      status: 302,
    });
  }
}

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);
    const rl = checkRateLimit(`saspay_verify_post:${user.id}`, 15, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes de vérification.', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const validated = verifyPostSchema.parse(body);

    const workspaceId = validated.workspaceId || user.workspaceId || user.workspace_id || '';
    if (isUuid(workspaceId)) {
      await requireWorkspaceRole(supabase, user.id, workspaceId, ['super_admin', 'admin', 'client'], user.role);
    }

    if (!validated.reference && !validated.paymentId && !validated.sessionId) {
      return NextResponse.json(
        { success: false, error: 'reference, paymentId ou sessionId requis.' },
        { status: 400 }
      );
    }

    const verification = await resolveSasPayVerification({
      supabase,
      reference: validated.reference,
      paymentId: validated.paymentId,
      sessionId: validated.sessionId,
    });

    if (!verification.ok || verification.status !== 'SUCCESS') {
      return NextResponse.json({
        success: false,
        verified: false,
        status: verification.status,
        reference: validated.reference || verification.paymentId,
        error: verification.error || `Statut SasPay: ${verification.status}`,
      });
    }

    const dbPlanRaw = typeof verification.dbTx?.plan === 'string' ? verification.dbTx.plan : undefined;
    const metaPlanRaw = typeof verification.metadata?.plan === 'string' ? verification.metadata.plan : undefined;
    const normalizedPlan = normalizePlanId(metaPlanRaw || dbPlanRaw || validated.plan);
    const effectivePlan: PaidPlanId = normalizedPlan === 'free' ? 'pro' : normalizedPlan;
    const dbCurrencyRaw =
      typeof verification.dbTx?.currency === 'string' ? verification.dbTx.currency.toUpperCase() : undefined;
    const effectiveCurrency: BillingCurrency =
      verification.currency === 'EUR' || verification.currency === 'USD' || verification.currency === 'XOF'
        ? (verification.currency as BillingCurrency)
        : dbCurrencyRaw === 'EUR' || dbCurrencyRaw === 'USD' || dbCurrencyRaw === 'XOF'
          ? (dbCurrencyRaw as BillingCurrency)
          : validated.currency;
    const expectedPrice = getServerPlanPrice(effectivePlan, effectiveCurrency);
    const paidAmount = verification.charged ?? verification.amount ?? verification.netAmount ?? 0;

    if (paidAmount < expectedPrice) {
      return NextResponse.json(
        {
          success: false,
          verified: false,
          status: 'AMOUNT_MISMATCH',
          error: 'Montant vérifié inférieur au tarif du plan.',
        },
        { status: 422 }
      );
    }

    const finalRef = validated.reference || verification.paymentId;
    let upgradedRole: 'admin' | undefined;
    if (supabase && isUuid(workspaceId)) {
      const { data: payerProfile } = await supabase
        .from('user_profiles')
        .select('full_name')
        .eq('id', user.id)
        .maybeSingle();
      const customerName = payerProfile?.full_name || user.email?.split('@')[0] || undefined;

      const subRes = await recordSubscriptionPayment({
        supabase,
        reference: finalRef,
        plan: effectivePlan,
        amount: verification.netAmount ?? paidAmount,
        currency: effectiveCurrency,
        provider: validated.provider,
        phoneNumber:
          validated.phoneNumber ||
          (typeof verification.dbTx?.phone_number === 'string' ? verification.dbTx.phone_number : undefined),
        workspaceId,
        providerRef: `SASPAY-${verification.paymentId}`,
        customerEmail: user.email,
        customerName,
        appOrigin: resolveAppOrigin(req),
        payerUserId: user.id,
      });
      upgradedRole = subRes.upgradedRole;
    }

    const promotedToAdmin =
      user.role !== 'super_admin' && (upgradedRole === 'admin' || user.role === 'client');
    const jsonRes = NextResponse.json({
      success: true,
      verified: true,
      status: 'SUCCESS',
      reference: finalRef,
      paymentId: verification.paymentId,
      plan: effectivePlan,
      charged: paidAmount,
      net_amount: verification.netAmount ?? paidAmount,
      currency: effectiveCurrency,
      role: promotedToAdmin ? 'admin' : user.role,
    });
    if (promotedToAdmin) {
      const existingCookieVal = req.cookies.get('pulsesocial_session')?.value;
      const existingDecoded = existingCookieVal ? verifySignedSession(existingCookieVal) : null;
      const refreshedBuilt = buildUserSessionPayload(
        {
          id: user.id,
          userId: user.id,
          email: user.email,
          role: 'admin',
          workspaceId,
          isLifetimeFree: Boolean(user.isLifetimeFree),
          ...(existingDecoded?.authProvider ? { authProvider: existingDecoded.authProvider } : {}),
          ...(existingDecoded?.aal ? { aal: existingDecoded.aal } : {}),
          ...(existingDecoded?.mfaVerified ? { mfaVerified: existingDecoded.mfaVerified } : {}),
        },
        existingDecoded
      );
      const refreshedToken = createSignedSession(refreshedBuilt.payload);
      jsonRes.cookies.set('pulsesocial_session', refreshedToken, getUserSessionCookieOptions(refreshedBuilt.cookieMaxAgeSec));
    }
    return jsonRes;
  } catch (err) {
    return handleApiError(err);
  }
}
