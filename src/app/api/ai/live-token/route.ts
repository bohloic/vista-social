import { NextRequest, NextResponse } from 'next/server';
import { ApiError, handleApiError, requireUser } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import {
  buildPulseVoiceSystemInstruction,
  liveTokenRequestSchema,
} from '@/lib/gemini-live';
import {
  GeminiLiveError,
  mintGeminiLiveEphemeralToken,
} from '@/lib/gemini-live-server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const NO_STORE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, private',
  Pragma: 'no-cache',
  Expires: '0',
};

function cleanMemoryText(val: string | undefined, maxLen: number): string | undefined {
  if (!val) return undefined;
  const cleaned = val
    .replace(/[\r\n]+/g, ' ')
    .replace(/---/g, '-')
    .replace(/```/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned || undefined;
}

export async function POST(req: NextRequest) {
  try {
    const { user, supabase } = await requireUser(req);

    const rl = checkRateLimit(`ai-live:${user.id}:${getClientIp(req)}`, 6, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          error: 'Trop de sessions vocales ouvertes. Veuillez patienter quelques secondes.',
          code: 'RATE_LIMITED',
          retryAfter: rl.retryAfter,
        },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            'Retry-After': String(rl.retryAfter),
          },
        }
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await req.json();
    } catch {
      throw new ApiError(400, 'INVALID_JSON', 'Corps JSON invalide');
    }

    const parsed = liveTokenRequestSchema.parse(rawBody ?? {});

    // Derive tenant workspaceId strictly from authenticated session / DB profile (Anti-BOLA)
    let workspaceId: string | undefined = user.workspaceId || user.workspace_id;
    if (!workspaceId && supabase) {
      const { data: prof } = await supabase
        .from('user_profiles')
        .select('workspace_id')
        .eq('id', user.id)
        .maybeSingle();
      if (prof?.workspace_id) {
        workspaceId = prof.workspace_id;
      }
    }

    let workspaceName = 'PulseSocial';
    let workspacePlan = 'free';
    let postsCount = 0;
    let accountsCount = 0;
    let crmCount = 0;
    let pulsePagesCount = 0;
    let teamMembersCount = 0;

    if (supabase && workspaceId) {
      try {
        const [wsRes, membersRes, postsRes, accsRes, leadsRes, pagesRes] = await Promise.all([
          supabase.from('workspaces').select('name, plan').eq('id', workspaceId).maybeSingle(),
          supabase
            .from('workspace_members')
            .select('id', { count: 'exact', head: true })
            .eq('workspace_id', workspaceId),
          supabase
            .from('posts')
            .select('id', { count: 'exact', head: true })
            .eq('workspace_id', workspaceId),
          supabase
            .from('social_accounts')
            .select('id', { count: 'exact', head: true })
            .eq('workspace_id', workspaceId)
            .eq('is_connected', true),
          supabase
            .from('leads')
            .select('id', { count: 'exact', head: true })
            .eq('workspace_id', workspaceId),
          supabase
            .from('pulse_pages')
            .select('id', { count: 'exact', head: true })
            .eq('workspace_id', workspaceId),
        ]);

        if (wsRes.data?.name) workspaceName = String(wsRes.data.name).slice(0, 80);
        if (wsRes.data?.plan) workspacePlan = String(wsRes.data.plan).slice(0, 32);
        teamMembersCount = membersRes.count || 0;
        postsCount = postsRes.count || 0;
        accountsCount = accsRes.count || 0;
        crmCount = leadsRes.count || 0;
        pulsePagesCount = pagesRes.count || 0;
      } catch {
        // Non-blocking fallback to default workspace metadata
      }
    }

    const sanitizedMemory = parsed.memory
      ? {
          brandSummary: cleanMemoryText(parsed.memory.brandSummary, 240),
          userPreferences: parsed.memory.userPreferences
            ?.map((p) => cleanMemoryText(p, 120))
            .filter((p): p is string => Boolean(p))
            .slice(0, 8),
          keyEntities: parsed.memory.keyEntities
            ? Object.fromEntries(
                Object.entries(parsed.memory.keyEntities)
                  .slice(0, 8)
                  .map(([k, v]) => [
                    cleanMemoryText(k, 40) || 'item',
                    cleanMemoryText(v, 120) || '',
                  ])
                  .filter(([, v]) => Boolean(v))
              )
            : undefined,
        }
      : undefined;

    const systemInstruction = buildPulseVoiceSystemInstruction({
      workspaceName,
      workspacePlan,
      postsCount,
      accountsCount,
      crmCount,
      pulsePagesCount,
      teamMembersCount,
      currentPath: cleanMemoryText(parsed.currentPath, 160) || '/chat',
      memory: sanitizedMemory,
    });

    const minted = await mintGeminiLiveEphemeralToken({
      systemInstruction,
      voiceName: parsed.voiceName,
      vadSensitivity: parsed.vadSensitivity,
      sessionHandle: parsed.sessionHandle,
    });

    return NextResponse.json(
      {
        success: true,
        token: minted.token,
        model: minted.model,
        apiVersion: minted.apiVersion,
        expiresAt: minted.expiresAt,
        newSessionExpiresAt: minted.newSessionExpiresAt,
        voiceName: parsed.voiceName,
        vadConfig: minted.vadConfig,
        workspaceName,
      },
      { status: 200, headers: NO_STORE_HEADERS }
    );
  } catch (err: unknown) {
    if (err instanceof GeminiLiveError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.status, headers: NO_STORE_HEADERS }
      );
    }
    const res = handleApiError(err);
    for (const [k, v] of Object.entries(NO_STORE_HEADERS)) {
      res.headers.set(k, v);
    }
    return res;
  }
}
