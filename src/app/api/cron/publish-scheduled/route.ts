import { NextRequest, NextResponse } from 'next/server';
import { getAdminSupabase } from '@/lib/supabase';
import { verifyCronBearerToken } from '@/lib/social-publish-helpers';
import { dispatchDueScheduledPosts } from '@/lib/scheduled-dispatcher';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

async function handleCronDispatch(req: NextRequest) {
  const configuredSecret = (process.env.CRON_SECRET || '').trim();
  if (configuredSecret.length < 16) {
    return NextResponse.json(
      { ok: false, error: 'CRON_SECRET non configuré côté serveur.' },
      { status: 503 }
    );
  }

  const authHeader = req.headers.get('authorization');
  if (!verifyCronBearerToken(authHeader, configuredSecret)) {
    return NextResponse.json({ ok: false, error: 'Non autorisé.' }, { status: 401 });
  }

  const supabase = getAdminSupabase();
  if (!supabase) {
    return NextResponse.json(
      { ok: false, error: 'Base de données Supabase indisponible.' },
      { status: 503 }
    );
  }

  const summary = await dispatchDueScheduledPosts({ supabase, limit: 10 });
  return NextResponse.json({
    ok: true,
    executedAt: new Date().toISOString(),
    ...summary,
  });
}

export async function GET(req: NextRequest) {
  return handleCronDispatch(req);
}

export async function POST(req: NextRequest) {
  return handleCronDispatch(req);
}
