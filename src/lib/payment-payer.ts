// Pure helpers for normalizing payment status and resolving payer identity on transactions

export interface PayerProfileCandidate {
  id?: string | null;
  full_name?: string | null;
  email?: string | null;
  role?: string | null;
}

export interface PayerResolutionResult {
  payer_user_id: string | null;
  payer_name: string;
  payer_email: string;
  payer_phone: string;
  payer_source: 'user' | 'metadata' | 'workspace_owner' | 'unknown';
}

/**
 * Checks whether a transaction status represents a confirmed/paid transaction.
 */
export function isSuccessfulPaymentStatus(status?: string | null): boolean {
  const s = String(status || '').trim().toUpperCase();
  return s === 'SUCCESS' || s === 'SUCCESSFUL' || s === 'PAID' || s === 'COMPLETED';
}

function cleanPhone(raw?: string | null): string {
  const s = String(raw || '').trim();
  if (!s || s === '+2250700000000' || s === '+225 07 00 00 00 00') return '';
  return s;
}

/**
 * Resolves the human payer for a mobile_money_transactions record using:
 * 1. Explicit tx.user_id -> profile
 * 2. tx.metadata (payer_name / customerName / payer_email)
 * 3. Workspace owner / admin fallback for legacy rows created before user_id tracking
 * 4. Unknown fallback
 */
export function resolvePaymentPayer(params: {
  tx: {
    user_id?: string | null;
    phone_number?: string | null;
    metadata?: Record<string, unknown> | null;
  };
  profileById?: Map<string, PayerProfileCandidate>;
  workspaceOwner?: PayerProfileCandidate | null;
}): PayerResolutionResult {
  const { tx, profileById, workspaceOwner } = params;
  const meta = (tx.metadata && typeof tx.metadata === 'object' ? tx.metadata : {}) as Record<string, unknown>;
  const metaPhone =
    typeof meta.payer_phone === 'string'
      ? cleanPhone(meta.payer_phone)
      : typeof meta.phone_number === 'string'
        ? cleanPhone(meta.phone_number)
        : '';
  const txPhone = cleanPhone(tx.phone_number) || metaPhone;

  // 1. Direct user_id link
  if (tx.user_id && profileById) {
    const prof = profileById.get(tx.user_id);
    if (prof) {
      const name = String(prof.full_name || '').trim() || String(prof.email || '').split('@')[0] || 'Utilisateur';
      return {
        payer_user_id: tx.user_id,
        payer_name: name,
        payer_email: String(prof.email || '').trim(),
        payer_phone: txPhone,
        payer_source: 'user',
      };
    }
  }

  // 2. Metadata snapshot
  const metaName =
    (typeof meta.payer_name === 'string' && meta.payer_name.trim()) ||
    (typeof meta.customerName === 'string' && meta.customerName.trim()) ||
    '';
  const metaEmail =
    (typeof meta.payer_email === 'string' && meta.payer_email.trim()) ||
    (typeof meta.email === 'string' && meta.email.trim()) ||
    '';

  if (metaName || metaEmail) {
    return {
      payer_user_id: tx.user_id || null,
      payer_name: metaName || metaEmail.split('@')[0] || 'Client',
      payer_email: metaEmail,
      payer_phone: txPhone,
      payer_source: 'metadata',
    };
  }

  // 3. Workspace owner fallback for legacy transactions
  if (workspaceOwner && (workspaceOwner.full_name || workspaceOwner.email)) {
    const ownerName =
      String(workspaceOwner.full_name || '').trim() ||
      String(workspaceOwner.email || '').split('@')[0] ||
      'Titulaire Workspace';
    return {
      payer_user_id: workspaceOwner.id || null,
      payer_name: ownerName,
      payer_email: String(workspaceOwner.email || '').trim(),
      payer_phone: txPhone,
      payer_source: 'workspace_owner',
    };
  }

  return {
    payer_user_id: tx.user_id || null,
    payer_name: 'Client Workspace',
    payer_email: '',
    payer_phone: txPhone,
    payer_source: 'unknown',
  };
}
