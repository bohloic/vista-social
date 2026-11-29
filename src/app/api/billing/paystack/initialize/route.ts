import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, requireWorkspaceRole, handleApiError } from '@/lib/security/guards';
import { checkRateLimit } from '@/lib/security/rate-limit';
import { resolveAppOrigin } from '@/lib/composio';
import { BillingCurrency, getServerPlanPrice, isPaidPlanId } from '@/lib/plans';

export const dynamic = 'force-dynamic';

const paystackInitSchema = z
  .object({
    email: z.string().email('Email client invalide').optional(),
    amount: z.number().positive('Montant invalide').optional(),
    currency: z.enum(['XOF', 'EUR', 'USD', 'NGN', 'GHS']).default('XOF'),
    plan: z.enum(['starter', 'pro', 'agency', 'enterprise']).default('pro'),
    provider: z.enum(['orange_money', 'mtn_momo', 'wave', 'moov', 'card']).default('wave'),
    phoneNumber: z.string().max(32).optional(),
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
    const validated = paystackInitSchema.parse(body);

    const targetWorkspaceId = validated.workspaceId || user.workspaceId || user.workspace_id;
    if (targetWorkspaceId) {
      await requireWorkspaceRole(
        supabase,
        user.id,
        targetWorkspaceId,
        ['super_admin', 'admin'],
        user.role
      );
    }

    const secretKey = process.env.PAYSTACK_SECRET_KEY?.trim();
    if (!secretKey || !secretKey.startsWith('sk_')) {
      return NextResponse.json(
        {
          success: false,
          code: 'PAYSTACK_NOT_CONFIGURED',
          error:
            'La passerelle Paystack (PAYSTACK_SECRET_KEY) n’est pas configurée côté serveur. Ajoutez votre clé secrète Paystack dans Vercel.',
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

    const origin = resolveAppOrigin(req);
    const reference = `PSTK-${Date.now()}-${Math.random().toString(36).substring(2, 7).toUpperCase()}`;
    const callbackUrl = `${origin}/api/billing/paystack/verify?reference=${encodeURIComponent(reference)}&plan=${encodeURIComponent(validated.plan)}&currency=${encodeURIComponent(billingCurrency)}&provider=${encodeURIComponent(validated.provider)}&workspaceId=${encodeURIComponent(targetWorkspaceId || '')}${validated.prospectId ? `&prospectId=${encodeURIComponent(validated.prospectId)}` : ''}`;

    const customerEmail = validated.email || user.email || 'billing@pulsesocial.app';
    const channels = validated.provider === 'card' ? ['card'] : ['mobile_money'];

    // Record pending transaction before redirecting user to Paystack
    if (supabase && targetWorkspaceId) {
      try {
        await supabase.from('mobile_money_transactions').insert({
          workspace_id: targetWorkspaceId,
          provider: validated.provider,
          phone_number: validated.phoneNumber || '+2250700000000',
          country_code: 'CI',
          currency: billingCurrency,
          amount: authoritativeAmount,
          plan: validated.plan === 'enterprise' ? 'agency' : validated.plan,
          status: 'pending',
          transaction_ref: reference,
        });
      } catch {
        // non-blocking
      }
    }

    const paystackRes = await fetch('https://api.paystack.co/transaction/initialize', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        email: customerEmail,
        // Paystack requires all amounts in subunits (including XOF: amount * 100)
        amount: Math.round(authoritativeAmount * 100),
        currency: billingCurrency,
        channels,
        reference,
        callback_url: callbackUrl,
        metadata: {
          plan: validated.plan === 'enterprise' ? 'agency' : validated.plan,
          provider: validated.provider,
          workspace_id: targetWorkspaceId,
          workspaceId: targetWorkspaceId,
          user_id: user.id,
          phone_number: validated.phoneNumber || undefined,
          customerName: validated.customerName || undefined,
          prospectId: validated.prospectId || undefined,
          custom_fields: validated.phoneNumber
            ? [
                {
                  display_name: 'Mobile Number',
                  variable_name: 'mobile_number',
                  value: validated.phoneNumber,
                },
              ]
            : undefined,
        },
      }),
      signal: AbortSignal.timeout(10000),
    });

    const paystackData = (await paystackRes.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: { authorization_url?: string; access_code?: string };
    };

    if (!paystackRes.ok || !paystackData.status || !paystackData.data?.authorization_url) {
      return NextResponse.json(
        {
          success: false,
          code: 'PAYSTACK_INIT_ERROR',
          error:
            paystackData.message ||
            `Paystack a refusé l'initialisation en ${billingCurrency} (HTTP ${paystackRes.status}). Vérifiez que la devise ${billingCurrency} et la clé Paystack sont actives sur votre compte marchand.`,
        },
        { status: paystackRes.status >= 400 && paystackRes.status < 500 ? 400 : 502 }
      );
    }

    return NextResponse.json({
      success: true,
      reference,
      amount: authoritativeAmount,
      currency: billingCurrency,
      authorization_url: paystackData.data.authorization_url,
      access_code: paystackData.data.access_code,
      mode: 'live_paystack_official',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
