const DEFAULT_EMAIL_FROM = 'PulseSocial <onboarding@resend.dev>';
export { DEFAULT_EMAIL_FROM };

function escapeHtml(input: string): string {
  return String(input)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
const RESEND_API_URL = 'https://api.resend.com/emails';
const MAX_SEND_ATTEMPTS = 3;

export function isResendConfigured(): boolean {
  return Boolean((process.env.RESEND_API_KEY || '').trim());
}

export function getResendFromAddress(): string {
  return (process.env.EMAIL_FROM || DEFAULT_EMAIL_FROM).trim() || DEFAULT_EMAIL_FROM;
}

export interface SendResendEmailParams {
  to: string | string[];
  subject: string;
  html: string;
  text: string;
  idempotencyKey?: string;
  replyTo?: string;
  tags?: Array<{ name: string; value: string }>;
}

export interface SendResendEmailResult {
  ok: boolean;
  id?: string;
  status?: number;
  error?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getRetryDelayMs(res: Response | null, attempt: number): number {
  const retryAfterRaw = res?.headers.get('retry-after');
  if (retryAfterRaw) {
    const seconds = Number(retryAfterRaw);
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.max(seconds * 1000, 100), 5000);
    }
  }
  return Math.min(300 * Math.pow(2, attempt), 2500);
}

/**
 * Sends a transactional email via Resend REST API with Idempotency-Key support
 * and exponential backoff retries on network errors, 429 (respecting retry-after), and 5xx.
 */
export async function sendResendEmail(params: SendResendEmailParams): Promise<SendResendEmailResult> {
  const apiKey = (process.env.RESEND_API_KEY || '').trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: "Clé API Resend (RESEND_API_KEY) non configurée côté serveur.",
    };
  }

  const recipients = (Array.isArray(params.to) ? params.to : [params.to])
    .map((addr) => addr.trim().toLowerCase())
    .filter(Boolean);

  if (recipients.length === 0) {
    return { ok: false, status: 400, error: 'Destinataire e-mail manquant.' };
  }

  const payload: Record<string, unknown> = {
    from: getResendFromAddress(),
    to: recipients,
    subject: params.subject,
    html: params.html,
    text: params.text,
  };
  if (params.replyTo) payload.reply_to = params.replyTo;
  if (params.tags?.length) payload.tags = params.tags;

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
  if (params.idempotencyKey) {
    headers['Idempotency-Key'] = params.idempotencyKey;
  }

  const serializedBody = JSON.stringify(payload);

  for (let attempt = 0; attempt < MAX_SEND_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(RESEND_API_URL, {
        method: 'POST',
        headers,
        body: serializedBody,
        signal: AbortSignal.timeout(10000),
      });

      const bodyJson = (await res.json().catch(() => ({}))) as {
        id?: string;
        message?: string;
        name?: string;
      };

      if (res.ok) {
        return {
          ok: true,
          id: bodyJson.id,
          status: res.status,
        };
      }

      const shouldRetry = res.status === 429 || res.status >= 500;
      if (shouldRetry && attempt < MAX_SEND_ATTEMPTS - 1) {
        await sleep(getRetryDelayMs(res, attempt));
        continue;
      }

      return {
        ok: false,
        status: res.status || 502,
        error: bodyJson.message || `Échec d'envoi Resend (HTTP ${res.status}).`,
      };
    } catch (err) {
      if (attempt < MAX_SEND_ATTEMPTS - 1) {
        await sleep(getRetryDelayMs(null, attempt));
        continue;
      }
      return {
        ok: false,
        status: 502,
        error:
          err instanceof Error
            ? `Erreur réseau Resend : ${err.message}`
            : "Impossible de contacter l'API Resend.",
      };
    }
  }

  return {
    ok: false,
    status: 502,
    error: "Échec d'envoi Resend après plusieurs tentatives.",
  };
}

function wrapPulseEmailHtml(title: string, bodyHtml: string): string {
  const safeTitle = escapeHtml(title);
  return `<!DOCTYPE html>
<html lang="fr">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:24px 12px;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#0f172a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:16px;overflow:hidden;">
    <div style="background:#4f46e5;padding:20px 24px;">
      <span style="color:#ffffff;font-size:18px;font-weight:700;letter-spacing:-0.01em;">PulseSocial</span>
      <p style="margin:4px 0 0;color:#e0e7ff;font-size:13px;">${safeTitle}</p>
    </div>
    <div style="padding:24px;font-size:14px;line-height:1.6;color:#1e293b;">
      ${bodyHtml}
    </div>
    <div style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
      PulseSocial — Gestion Social Media &amp; Facturation Mobile Money
    </div>
  </div>
</body>
</html>`;
}

export async function sendOtpEmail(params: {
  to: string;
  otpCode: string;
  flow: 'login' | 'register';
  idempotencyKey?: string;
}): Promise<SendResendEmailResult> {
  const cleanCode = params.otpCode.trim();
  const safeCode = escapeHtml(cleanCode);
  const actionLabel =
    params.flow === 'register' ? 'confirmer votre inscription' : 'valider votre connexion';
  const subject =
    params.flow === 'register'
      ? `PulseSocial — Code de confirmation (${cleanCode})`
      : `PulseSocial — Votre code de connexion (${cleanCode})`;

  const html = wrapPulseEmailHtml(
    'Vérification en un clic',
    `<p style="margin:0 0 12px;">Utilisez ce code à 6 chiffres pour ${escapeHtml(actionLabel)} :</p>
     <div style="margin:20px 0;padding:16px;border-radius:12px;background:#f1f5f9;text-align:center;font-size:30px;font-weight:800;letter-spacing:8px;font-family:monospace;color:#0f172a;">${safeCode}</div>
     <p style="margin:0;font-size:12px;color:#64748b;">Ce code expire dans 10 minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.</p>`
  );

  return sendResendEmail({
    to: params.to,
    subject,
    html,
    text: `Votre code de confirmation PulseSocial pour ${actionLabel} est : ${cleanCode} (valable 10 minutes).`,
    idempotencyKey: params.idempotencyKey,
    tags: [{ name: 'category', value: `auth_otp_${params.flow}` }],
  });
}

export async function sendPasswordResetEmail(params: {
  to: string;
  fullName?: string;
  resetCode: string;
  origin: string;
  resetUrl?: string;
  idempotencyKey?: string;
}): Promise<SendResendEmailResult> {
  const cleanCode = params.resetCode.trim();
  const safeCode = escapeHtml(cleanCode);
  const safeGreeting = params.fullName ? `Bonjour ${escapeHtml(params.fullName)},` : 'Bonjour,';
  const resetUrl =
    params.resetUrl ||
    `${params.origin.replace(/\/$/, '')}/login?reset=1&email=${encodeURIComponent(params.to)}`;
  const safeResetUrl = escapeHtml(resetUrl);

  const html = wrapPulseEmailHtml(
    'Réinitialisation de mot de passe',
    `<p style="margin:0 0 12px;">${safeGreeting}</p>
     <p style="margin:0 0 12px;">Vous avez demandé à réinitialiser votre mot de passe PulseSocial. Cliquez sur le bouton ci-dessous puis saisissez ce code à 6 chiffres pour vérifier votre identité avant de choisir un nouveau mot de passe :</p>
     <div style="margin:20px 0;padding:16px;border-radius:12px;background:#f1f5f9;text-align:center;font-size:30px;font-weight:800;letter-spacing:8px;font-family:monospace;color:#0f172a;">${safeCode}</div>
     <p style="margin:0 0 16px;">
       <a href="${safeResetUrl}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#4f46e5;color:#ffffff;font-weight:600;text-decoration:none;">Vérifier mon code &amp; réinitialiser</a>
     </p>
     <p style="margin:0;font-size:12px;color:#64748b;">Ce code expire dans 10 minutes. Si vous n'avez pas demandé ce changement, ignorez cet e-mail.</p>`
  );

  return sendResendEmail({
    to: params.to,
    subject: `PulseSocial — Code de réinitialisation (${cleanCode})`,
    html,
    text: `${safeGreeting}\n\nVotre code de réinitialisation PulseSocial est : ${cleanCode} (valable 10 minutes).\nLien : ${resetUrl}`,
    idempotencyKey: params.idempotencyKey,
    tags: [{ name: 'category', value: 'auth_password_reset' }],
  });
}

export async function sendSasPayReceiptEmail(params: {
  to: string;
  fullName?: string;
  reference: string;
  planName: string;
  amount: number;
  currency: string;
  provider: string;
  paidAtIso: string;
  billingUrl: string;
  idempotencyKey?: string;
}): Promise<SendResendEmailResult> {
  const safeGreeting = params.fullName ? `Bonjour ${escapeHtml(params.fullName)},` : 'Bonjour,';
  const safePlan = escapeHtml(params.planName);
  const safeRef = escapeHtml(params.reference);
  const safeProvider = escapeHtml(params.provider.replace(/_/g, ' ').toUpperCase());
  const formattedAmount = `${params.amount.toLocaleString('fr-FR')} ${params.currency}`;
  const safeAmount = escapeHtml(formattedAmount);
  const paidDate = new Date(params.paidAtIso).toLocaleString('fr-FR', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const safeDate = escapeHtml(paidDate);
  const safeBillingUrl = escapeHtml(params.billingUrl);

  const html = wrapPulseEmailHtml(
    'Reçu de paiement SasPay',
    `<p style="margin:0 0 12px;">${safeGreeting}</p>
     <p style="margin:0 0 16px;">Merci ! Votre abonnement <strong>${safePlan}</strong> a bien été activé via SasPay.</p>
     <table style="width:100%;border-collapse:collapse;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;margin:0 0 18px;">
       <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;">Formule</td><td style="padding:10px 14px;text-align:right;font-weight:600;">${safePlan}</td></tr>
       <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Montant</td><td style="padding:10px 14px;text-align:right;font-weight:700;color:#059669;border-top:1px solid #e2e8f0;">${safeAmount}</td></tr>
       <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Moyen de paiement</td><td style="padding:10px 14px;text-align:right;border-top:1px solid #e2e8f0;">${safeProvider}</td></tr>
       <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Référence</td><td style="padding:10px 14px;text-align:right;font-family:monospace;font-size:12px;border-top:1px solid #e2e8f0;">${safeRef}</td></tr>
       <tr><td style="padding:10px 14px;color:#64748b;font-size:13px;border-top:1px solid #e2e8f0;">Date</td><td style="padding:10px 14px;text-align:right;border-top:1px solid #e2e8f0;">${safeDate}</td></tr>
     </table>
     <p style="margin:0;">
       <a href="${safeBillingUrl}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#4f46e5;color:#ffffff;font-weight:600;text-decoration:none;">Voir mon abonnement</a>
     </p>`
  );

  return sendResendEmail({
    to: params.to,
    subject: `PulseSocial — Reçu SasPay (${formattedAmount} • ${params.planName})`,
    html,
    text: `Merci ! Votre paiement de ${formattedAmount} pour la formule ${params.planName} (réf. ${params.reference}) est confirmé.\nGérez votre abonnement : ${params.billingUrl}`,
    idempotencyKey: params.idempotencyKey,
    tags: [{ name: 'category', value: 'billing_saspay_receipt' }],
  });
}

export async function sendTeamInviteEmail(params: {
  to: string;
  inviteeName: string;
  inviterName?: string;
  workspaceName?: string;
  role: string;
  loginUrl: string;
  idempotencyKey?: string;
}): Promise<SendResendEmailResult> {
  const safeInvitee = escapeHtml(params.inviteeName);
  const safeInviter = escapeHtml(params.inviterName || "L'administrateur");
  const safeWorkspace = escapeHtml(params.workspaceName || 'PulseSocial');
  const safeRole = escapeHtml(params.role.toUpperCase());
  const safeLoginUrl = escapeHtml(params.loginUrl);

  const html = wrapPulseEmailHtml(
    "Invitation à rejoindre l'équipe",
    `<p style="margin:0 0 12px;">Bonjour ${safeInvitee},</p>
     <p style="margin:0 0 14px;"><strong>${safeInviter}</strong> vous invite à rejoindre l'espace de travail <strong>${safeWorkspace}</strong> sur PulseSocial avec le rôle <strong>${safeRole}</strong>.</p>
     <p style="margin:0 0 18px;">Connectez-vous avec cette adresse e-mail (${escapeHtml(params.to)}) pour accéder à vos publications, messages et campagnes :</p>
     <p style="margin:0 0 16px;">
       <a href="${safeLoginUrl}" style="display:inline-block;padding:10px 18px;border-radius:10px;background:#4f46e5;color:#ffffff;font-weight:600;text-decoration:none;">Accepter l'invitation</a>
     </p>
     <p style="margin:0;font-size:12px;color:#64748b;">Si vous ne vous attendiez pas à cette invitation, vous pouvez ignorer cet e-mail.</p>`
  );

  return sendResendEmail({
    to: params.to,
    subject: `Invitation PulseSocial — Rejoignez ${params.workspaceName || 'votre équipe'}`,
    html,
    text: `Bonjour ${params.inviteeName},\n\n${params.inviterName || "L'administrateur"} vous invite à rejoindre ${params.workspaceName || 'PulseSocial'} (rôle : ${params.role}).\nConnexion : ${params.loginUrl}`,
    idempotencyKey: params.idempotencyKey,
    tags: [{ name: 'category', value: 'team_invite' }],
  });
}
