import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, requireWorkspaceRoleOrOwner, ApiError, handleApiError } from '@/lib/security/guards';
import { requireFeatureEntitlement } from '@/lib/entitlements';
import {
  createCalComEventType,
  fetchCalComProfile,
  listCalComEventTypes,
  loadWorkspaceCalComConfig,
  saveWorkspaceCalComConfig,
} from '@/lib/calcom';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const calComSaveSchema = z
  .object({
    apiKey: z.string().trim().min(8).max(200).optional(),
    bookingUrl: z
      .string()
      .trim()
      .url('Lien Cal.com invalide (ex: https://cal.com/votre-nom/15min)')
      .max(300)
      .optional()
      .or(z.literal('')),
    autoCreateDefaultEvent: z.boolean().optional().default(true),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const supabase = getAdminSupabase();
    const wsId = user.workspaceId || user.workspace_id;

    await requireFeatureEntitlement({
      supabase,
      user,
      workspaceId: wsId,
      feature: 'inbox',
    });

    const config = await loadWorkspaceCalComConfig(supabase, wsId);
    return NextResponse.json({
      success: true,
      configured: config.configured,
      source: config.source,
      username: config.username || null,
      bookingUrl: config.bookingUrl,
      eventTypes: config.eventTypes,
      ...(config.error ? { warning: config.error } : {}),
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const supabase = getAdminSupabase();
    const wsId = user.workspaceId || user.workspace_id || 'default';
    if (wsId && /^[0-9a-f-]{36}$/i.test(wsId)) {
      await requireWorkspaceRoleOrOwner({
        supabase,
        userId: user.id,
        workspaceId: wsId,
        allowedRoles: ['super_admin', 'admin'],
        currentUserRole: user.role,
      });
    } else if (user.role !== 'super_admin' && user.role !== 'admin') {
      throw new ApiError(403, 'FORBIDDEN', 'Configuration réservée aux administrateurs.');
    }

    await requireFeatureEntitlement({
      supabase,
      user,
      workspaceId: wsId,
      feature: 'inbox',
    });

    const body = await req.json();
    const parsed = calComSaveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Configuration Cal.com invalide' },
        { status: 422 }
      );
    }

    const { apiKey, bookingUrl, autoCreateDefaultEvent } = parsed.data;
    if (!apiKey && !bookingUrl) {
      return NextResponse.json(
        { error: 'Renseignez une clé API Cal.com v2 (cal_live_...) ou un lien de réservation.' },
        { status: 422 }
      );
    }

    let username: string | undefined;
    let resolvedBookingUrl = bookingUrl || '';

    if (apiKey) {
      const profile = await fetchCalComProfile(apiKey);
      if (!profile.ok) {
        return NextResponse.json(
          { error: `Clé API Cal.com refusée : ${profile.error || 'Vérifiez la clé cal_live_...'}` },
          { status: 400 }
        );
      }
      username = profile.username;
      let events = await listCalComEventTypes(apiKey, username);
      if (events.length === 0 && autoCreateDefaultEvent) {
        const created = await createCalComEventType(apiKey, {
          title: 'Appel Découverte (15 min)',
          slug: 'appel-decouverte-15min',
          lengthInMinutes: 15,
          username,
        });
        if (created) events = [created];
      }
      if (!resolvedBookingUrl && events[0]?.bookingUrl) {
        resolvedBookingUrl = events[0].bookingUrl;
      } else if (!resolvedBookingUrl && username) {
        resolvedBookingUrl = `https://cal.com/${username}`;
      }
    }

    await saveWorkspaceCalComConfig(supabase, wsId, {
      apiKey,
      bookingUrl: resolvedBookingUrl,
      username,
    });

    const latest = await loadWorkspaceCalComConfig(supabase, wsId);
    return NextResponse.json({
      success: true,
      configured: latest.configured,
      username: latest.username || null,
      bookingUrl: latest.bookingUrl,
      eventTypes: latest.eventTypes,
      message: apiKey
        ? 'Cal.com API v2 connecté et événements synchronisés !'
        : 'Lien Cal.com enregistré côté serveur.',
    });
  } catch (err) {
    return handleApiError(err);
  }
}
