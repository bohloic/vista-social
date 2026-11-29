// Multi-Gateway-Ready SasPay Server Client for PulseSocial PRO
// Strictly server-side: never import into client components or expose SASPAY_API_KEY / SASPAY_WEBHOOK_SECRET.

import crypto from 'node:crypto';

export const SASPAY_LIVE_API_BASE = 'https://api.saspay.me/api/v1';
export const SASPAY_SANDBOX_API_BASE = 'https://sandbox-api.saspay.me/api/v1';
export const SASPAY_API_BASE = SASPAY_LIVE_API_BASE;

/**
 * Resolves the SasPay API base URL dynamically from the API key prefix:
 * - sk_test_... -> https://sandbox-api.saspay.me/api/v1
 * - sk_live_... -> https://api.saspay.me/api/v1
 */
export function getSasPayApiBase(apiKey?: string): string {
  const override = (process.env.SASPAY_API_BASE_URL || '').trim();
  if (override && /^https:\/\/[^/\s]+/i.test(override)) {
    return override.replace(/\/+$/, '');
  }
  const key = (apiKey ?? getSasPayApiKey()).trim();
  return key.startsWith('sk_test_') ? SASPAY_SANDBOX_API_BASE : SASPAY_LIVE_API_BASE;
}

export type SasPayStatus = 'PENDING' | 'SUCCESS' | 'FAILED' | 'CANCELLED' | string;

export class SasPayApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(message: string, status = 502, code = 'SASPAY_API_ERROR', details?: unknown) {
    super(message);
    this.name = 'SasPayApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getSasPayApiKey(): string {
  return (process.env.SASPAY_API_KEY || '').trim();
}

export function getSasPayWebhookSecret(): string {
  return (process.env.SASPAY_WEBHOOK_SECRET || '').trim();
}

export function isSasPayConfigured(): boolean {
  const key = getSasPayApiKey();
  return key.startsWith('sk_test_') || key.startsWith('sk_live_');
}

/**
 * Formats an amount into SasPay's required decimal string (e.g. "2500.00").
 * Never passes floats directly to the wire payload.
 */
export function formatSasPayAmount(amount: number | string): string {
  const num = typeof amount === 'number' ? amount : Number(String(amount).trim());
  if (!Number.isFinite(num) || num <= 0) {
    throw new SasPayApiError('Montant SasPay invalide (doit être > 0).', 400, 'INVALID_AMOUNT');
  }
  return num.toFixed(2);
}

export function parseSasPayDecimal(val: unknown): number | undefined {
  if (typeof val === 'number') return Number.isFinite(val) ? val : undefined;
  if (typeof val === 'string') {
    const cleaned = val.trim();
    if (!cleaned) return undefined;
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

/**
 * Maps PulseSocial's UI operator selection + country to a SasPay softpay network slug.
 */
export function mapProviderToSasPayNetwork(provider: string, country = 'CI'): string | undefined {
  const cc = country.toLowerCase().trim() || 'ci';
  switch (provider) {
    case 'orange_money':
      return `orange_${cc}`;
    case 'mtn_momo':
      return `mtn_${cc}`;
    case 'wave':
      return `wave_${cc}`;
    case 'moov':
      return `moov_${cc}`;
    default:
      return undefined;
  }
}

function splitCustomerName(fullName?: string): { firstName: string; lastName: string } {
  const parts = String(fullName || 'Client PulseSocial')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return { firstName: 'Client', lastName: 'PulseSocial' };
  if (parts.length === 1) return { firstName: parts[0], lastName: 'PulseSocial' };
  return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
}

async function requestSasPay<T = Record<string, unknown>>(
  path: string,
  options: {
    method?: 'GET' | 'POST';
    body?: Record<string, unknown>;
    idempotencyKey?: string;
    apiKey?: string;
  } = {}
): Promise<T> {
  const apiKey = (options.apiKey || getSasPayApiKey()).trim();
  if (!apiKey || (!apiKey.startsWith('sk_test_') && !apiKey.startsWith('sk_live_'))) {
    throw new SasPayApiError(
      'Passerelle SasPay non configurée côté serveur (SASPAY_API_KEY manquante ou invalide).',
      503,
      'SASPAY_NOT_CONFIGURED'
    );
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (options.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }

  let res: Response;
  const apiBase = getSasPayApiBase(apiKey);
  try {
    res = await fetch(`${apiBase}${path}`, {
      method: options.method || 'GET',
      headers,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(12000),
    });
  } catch (err) {
    throw new SasPayApiError(
      err instanceof Error ? `Erreur réseau SasPay: ${err.message}` : 'Impossible de joindre SasPay',
      502,
      'SASPAY_NETWORK_ERROR'
    );
  }

  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  const isSuccessEnvelope = res.ok && json.success !== false;

  if (!isSuccessEnvelope) {
    const errObj =
      json.error && typeof json.error === 'object' && !Array.isArray(json.error)
        ? (json.error as Record<string, unknown>)
        : null;

    let message = '';
    let code = 'SASPAY_API_ERROR';

    if (errObj && (typeof errObj.message === 'string' || typeof errObj.detail === 'string')) {
      message = String(errObj.message || errObj.detail);
      if (typeof errObj.code === 'string') code = errObj.code;
      else if (res.status === 401) code = 'unauthorized';
      else if (res.status === 403) code = 'forbidden';
    } else {
      // Field validation error shape: { "field": ["message"] } or { "success": false, "error": { "field": ["msg"] } }
      const source = errObj || json;
      const fieldMessages: string[] = [];
      for (const [key, val] of Object.entries(source)) {
        if (key === 'success' || key === 'code') continue;
        if (Array.isArray(val) && val.length > 0) {
          fieldMessages.push(`${key}: ${String(val[0])}`);
        } else if (typeof val === 'string') {
          fieldMessages.push(`${key}: ${val}`);
        }
      }
      message = fieldMessages.join(' | ') || `SasPay HTTP ${res.status}`;
      if (res.status === 401) code = 'unauthorized';
      else if (res.status === 403) code = 'forbidden';
      else if (res.status === 409) code = 'idempotency_conflict';
      else if (res.status === 422) code = 'unprocessable_entity';
      else if (res.status === 429) code = 'rate_limited';
    }

    throw new SasPayApiError(message, res.status || 502, code, json);
  }

  return ((json.data as T) ?? (json as T));
}

export async function createSasPayCheckoutSession(params: {
  amount: number | string;
  currency: string;
  customerEmail: string;
  customerName?: string;
  customerPhone?: string;
  country?: string;
  description?: string;
  returnUrl?: string;
  metadata?: Record<string, unknown>;
  feeChargeMode?: 'ADD_ON' | 'DEDUCTED';
  expiresAt?: string;
}): Promise<{
  id: string;
  slug?: string;
  checkoutUrl: string;
  status: string;
}> {
  const payload: Record<string, unknown> = {
    amount: formatSasPayAmount(params.amount),
    currency: params.currency.toUpperCase(),
    customer_email: params.customerEmail,
    customer_name: params.customerName || 'Client PulseSocial',
  };
  if (params.description) payload.description = params.description;
  if (params.country) payload.country = params.country.toUpperCase();
  if (params.customerPhone) payload.customer_phone = params.customerPhone;
  if (params.returnUrl) payload.return_url = params.returnUrl;
  if (params.metadata) payload.metadata = params.metadata;
  if (params.feeChargeMode) payload.fee_charge_mode = params.feeChargeMode;
  if (params.expiresAt) payload.expires_at = params.expiresAt;

  const data = await requestSasPay<Record<string, unknown>>('/checkout-sessions/', {
    method: 'POST',
    body: payload,
  });

  const checkoutUrl = typeof data.checkout_url === 'string' ? data.checkout_url.trim() : '';
  const id = String(data.id || '');
  if (!id || !checkoutUrl) {
    throw new SasPayApiError(
      'Réponse SasPay Checkout incomplète (id ou checkout_url manquant).',
      502,
      'SASPAY_INVALID_RESPONSE',
      data
    );
  }

  return {
    id,
    slug: typeof data.slug === 'string' ? data.slug : undefined,
    checkoutUrl,
    status: typeof data.status === 'string' ? data.status : 'PENDING',
  };
}

export async function createSasPaySoftpay(params: {
  amount: number | string;
  currency: string;
  country: string;
  network: string;
  customerEmail: string;
  customerName?: string;
  customerPhone: string;
  description?: string;
  otp?: string;
  feeChargeMode?: 'ADD_ON' | 'DEDUCTED';
  preferredGateway?: string;
  metadata?: Record<string, unknown>;
  idempotencyKey?: string;
}): Promise<{
  id: string;
  status: SasPayStatus;
  checkoutUrl: string;
  instructions: string;
  message: string;
  idempotencyKey: string;
}> {
  const idempotencyKey = (params.idempotencyKey || crypto.randomUUID()).trim();
  const { firstName, lastName } = splitCustomerName(params.customerName);

  const payload: Record<string, unknown> = {
    amount: formatSasPayAmount(params.amount),
    currency: params.currency.toUpperCase(),
    country: params.country.toUpperCase(),
    network: params.network.trim(),
    customer: {
      email: params.customerEmail,
      first_name: firstName,
      last_name: lastName,
      phone: params.customerPhone.replace(/\s+/g, ''),
    },
  };
  if (params.description) payload.description = params.description;
  if (params.otp) payload.otp = params.otp;
  if (params.feeChargeMode) payload.fee_charge_mode = params.feeChargeMode;
  if (params.preferredGateway) payload.preferred_gateway = params.preferredGateway;
  if (params.metadata) payload.metadata = params.metadata;

  const data = await requestSasPay<Record<string, unknown>>('/payments/softpay/', {
    method: 'POST',
    body: payload,
    idempotencyKey,
  });

  const id = String(data.id || '');
  if (!id) {
    throw new SasPayApiError(
      'Réponse SasPay Softpay incomplète (id manquant).',
      502,
      'SASPAY_INVALID_RESPONSE',
      data
    );
  }

  return {
    id,
    status: String(data.status || 'PENDING').toUpperCase(),
    checkoutUrl: typeof data.checkout_url === 'string' ? data.checkout_url.trim() : '',
    instructions: typeof data.instructions === 'string' ? data.instructions.trim() : '',
    message: typeof data.message === 'string' ? data.message : 'Paiement initié via SasPay',
    idempotencyKey,
  };
}

export async function confirmSasPayOtp(paymentId: string, otp: string) {
  return requestSasPay<Record<string, unknown>>(
    `/payments/${encodeURIComponent(paymentId)}/confirm-otp/`,
    {
      method: 'POST',
      body: { otp },
    }
  );
}

export async function retrySasPayPayment(paymentId: string, idempotencyKey: string) {
  return requestSasPay<Record<string, unknown>>(
    `/payments/${encodeURIComponent(paymentId)}/retry/`,
    {
      method: 'POST',
      idempotencyKey: idempotencyKey || crypto.randomUUID(),
    }
  );
}

export interface SasPayPaymentVerification {
  ok: boolean;
  paymentId: string;
  status: SasPayStatus;
  amount?: number;
  charged?: number;
  netAmount?: number;
  fee?: number;
  currency?: string;
  metadata?: Record<string, unknown>;
  error?: string;
}

export async function verifySasPayPayment(paymentId: string): Promise<SasPayPaymentVerification> {
  try {
    const data = await requestSasPay<Record<string, unknown>>(
      `/payments/${encodeURIComponent(paymentId)}/verify/`,
      { method: 'GET' }
    );
    const status = String(data.status || 'PENDING').toUpperCase();
    // Only SUCCESS proves payment completion; PENDING, FAILED and CANCELLED never deliver.
    const ok = status === 'SUCCESS';
    const requestedAmount = parseSasPayDecimal(data.requested_amount ?? data.amount);
    const debitedAmount = parseSasPayDecimal(data.debited_amount ?? data.charged);
    const netAmount = parseSasPayDecimal(data.net_amount);
    const fee = parseSasPayDecimal(data.client_fee ?? data.fee);

    return {
      ok,
      paymentId: String(data.id || paymentId),
      status,
      amount: requestedAmount ?? debitedAmount ?? netAmount,
      charged: debitedAmount ?? requestedAmount ?? netAmount,
      netAmount: netAmount ?? requestedAmount ?? debitedAmount,
      fee,
      currency: typeof data.currency === 'string' ? data.currency.toUpperCase() : undefined,
      metadata:
        data.metadata && typeof data.metadata === 'object'
          ? (data.metadata as Record<string, unknown>)
          : undefined,
      error: ok ? undefined : `Statut SasPay: ${status}`,
    };
  } catch (err) {
    return {
      ok: false,
      paymentId,
      status: 'FAILED',
      error: err instanceof Error ? err.message : 'Impossible de vérifier le paiement SasPay',
    };
  }
}

export async function getSasPayCheckoutSessionStatus(sessionId: string): Promise<{
  ok: boolean;
  sessionId: string;
  paymentId?: string;
  status: SasPayStatus;
  amount?: number;
  charged?: number;
  netAmount?: number;
  currency?: string;
  metadata?: Record<string, unknown>;
  error?: string;
}> {
  try {
    const data = await requestSasPay<Record<string, unknown>>(
      `/checkout-sessions/${encodeURIComponent(sessionId)}/status/`,
      { method: 'GET' }
    );
    const status = String(data.status || 'PENDING').toUpperCase();
    const txStatus = typeof data.transaction_status === 'string' ? data.transaction_status.toUpperCase() : '';
    const paymentObj =
      data.payment && typeof data.payment === 'object'
        ? (data.payment as Record<string, unknown>)
        : null;
    const rawPaymentId = data.transaction_id || data.payment_id || paymentObj?.id;
    const paymentId = typeof rawPaymentId === 'string' && rawPaymentId.trim() ? rawPaymentId.trim() : undefined;

    return {
      ok: status === 'SUCCESS' || status === 'COMPLETED' || status === 'PAID' || txStatus === 'SUCCESS',
      sessionId: String(data.id || sessionId),
      paymentId,
      status,
      amount: parseSasPayDecimal(paymentObj?.requested_amount ?? paymentObj?.amount ?? data.requested_amount ?? data.amount),
      charged: parseSasPayDecimal(paymentObj?.debited_amount ?? paymentObj?.charged ?? data.debited_amount ?? data.charged),
      netAmount: parseSasPayDecimal(paymentObj?.net_amount ?? data.net_amount),
      currency: typeof data.currency === 'string' ? data.currency.toUpperCase() : undefined,
      metadata:
        data.metadata && typeof data.metadata === 'object'
          ? (data.metadata as Record<string, unknown>)
          : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      sessionId,
      status: 'FAILED',
      error: err instanceof Error ? err.message : 'Impossible de lire la session SasPay',
    };
  }
}

/**
 * Verifies SasPay webhook authenticity per spec section 6:
 * 1. Reject if |now - X-Webhook-Timestamp| > 300s
 * 2. HMAC-SHA256 hex lowercase over `${timestamp}.${rawBody}` using signing_secret
 * 3. Constant-time comparison with X-Webhook-Signature
 */
export function verifySasPayWebhookSignature(params: {
  rawBody: string;
  signature: string | null | undefined;
  timestamp: string | null | undefined;
  secret?: string | null;
  nowSeconds?: number;
}): { valid: boolean; reason?: string } {
  const secret = (params.secret ?? getSasPayWebhookSecret()).trim();
  const signature = (params.signature || '').trim();
  const timestamp = (params.timestamp || '').trim();

  if (!secret) {
    return { valid: false, reason: 'missing_secret' };
  }
  if (!signature || !timestamp) {
    return { valid: false, reason: 'missing_headers' };
  }

  const tsNum = Number(timestamp);
  const nowSec = params.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isFinite(tsNum) || !/^\d+$/.test(timestamp) || Math.abs(nowSec - tsNum) > 300) {
    return { valid: false, reason: 'timestamp_expired' };
  }

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${params.rawBody}`)
    .digest('hex');

  // SasPay sends lowercase hexadecimal SHA-256 HMAC
  if (!/^[0-9a-f]{64}$/.test(signature)) {
    return { valid: false, reason: 'invalid_signature_format' };
  }

  try {
    const sigBuf = Buffer.from(signature, 'hex');
    const expBuf = Buffer.from(expectedHex, 'hex');
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return { valid: false, reason: 'signature_mismatch' };
    }
    return { valid: true };
  } catch {
    return { valid: false, reason: 'signature_error' };
  }
}
