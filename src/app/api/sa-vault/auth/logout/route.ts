import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { VAULT_COOKIE_NAME } from '@/lib/super-admin/config';
import {
  clearVaultCookie,
  handleVaultError,
  hashOpaqueToken,
  requireVaultGate,
  verifyVaultCookie,
} from '@/lib/super-admin/vault-auth';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function POST(req: NextRequest) {
  try {
    requireVaultGate(req);
    const cookieVal = req.cookies.get(VAULT_COOKIE_NAME)?.value;
    const payload = verifyVaultCookie(cookieVal);

    if (payload) {
      const supabase = getAdminSupabase();
      if (supabase) {
        await supabase
          .from('super_admin_sessions')
          .update({ revoked_at: new Date().toISOString(), revoked_reason: 'manual_logout' })
          .eq('id', payload.sid)
          .eq('token_hash', hashOpaqueToken(payload.token));
      }
    }

    const res = NextResponse.json(
      { success: true, message: 'Coffre verrouillé.' },
      { headers: { 'Cache-Control': 'no-store, private' } }
    );
    clearVaultCookie(res);
    return res;
  } catch (err) {
    return handleVaultError(err);
  }
}
