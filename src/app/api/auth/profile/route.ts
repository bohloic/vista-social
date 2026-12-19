import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getAdminSupabase } from '@/lib/supabase';
import { requireUser, ApiError, handleApiError } from '@/lib/security/guards';
import { createSignedSession, hashPassword, verifyPassword, verifySignedSession } from '@/lib/auth-crypto';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';
import { buildUserSessionPayload, getUserSessionCookieOptions } from '@/lib/session-policy';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const profilePatchSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Le nom complet doit contenir au moins 2 caractères.').max(100),
    avatarUrl: z
      .string()
      .trim()
      .max(500)
      .refine(
        (val) => !val || val.startsWith('/') || /^https?:\/\//i.test(val),
        'URL avatar invalide'
      )
      .optional()
      .default(''),
    phone: z.string().trim().max(40).optional().default(''),
    jobTitle: z.string().trim().max(100).optional().default(''),
    bio: z.string().trim().max(500).optional().default(''),
    country: z.string().trim().max(80).optional().default("Côte d'Ivoire"),
    timezone: z.string().trim().max(80).optional().default('Africa/Abidjan'),
    language: z.enum(['fr', 'en']).optional().default('fr'),
    workspaceName: z.string().trim().min(2).max(100).optional(),
    currentPassword: z.string().max(128).optional(),
    newPassword: z.string().min(8, 'Le nouveau mot de passe doit contenir au moins 8 caractères.').max(128).optional(),
  })
  .strict();

export async function GET(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const supabase = getAdminSupabase();

    let dbProfile: Record<string, any> | null = null;
    let authMetadata: Record<string, any> = {};

    if (supabase) {
      const { data: prof } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('id', user.id)
        .maybeSingle();
      if (prof) {
        dbProfile = prof;
      }

      try {
        const { data: authRes } = await supabase.auth.admin.getUserById(user.id);
        if (authRes?.user?.user_metadata) {
          authMetadata = authRes.user.user_metadata as Record<string, any>;
        }
      } catch {
        // user may exist only in user_profiles
      }

      let workspaceName = 'PulseSocial Studio';
      const wsId = dbProfile?.workspace_id || user.workspaceId || user.workspace_id;
      if (wsId) {
        const { data: ws } = await supabase
          .from('workspaces')
          .select('name')
          .eq('id', wsId)
          .maybeSingle();
        if (ws?.name) workspaceName = ws.name;
      }

      return NextResponse.json({
        success: true,
        profile: {
          id: user.id,
          email: dbProfile?.email || user.email,
          role: dbProfile?.role || user.role,
          isLifetimeFree: Boolean(dbProfile?.is_lifetime_free ?? user.isLifetimeFree),
          workspaceId: wsId || null,
          workspaceName,
          fullName: dbProfile?.full_name || authMetadata.full_name || authMetadata.name || 'Utilisateur',
          avatarUrl: dbProfile?.avatar_url || authMetadata.avatar_url || '',
          phone: dbProfile?.phone || authMetadata.phone || '',
          jobTitle: dbProfile?.job_title || authMetadata.job_title || '',
          bio: dbProfile?.bio || authMetadata.bio || '',
          country: dbProfile?.country || authMetadata.country || "Côte d'Ivoire",
          timezone: dbProfile?.timezone || authMetadata.timezone || 'Africa/Abidjan',
          language: dbProfile?.language === 'en' || authMetadata.language === 'en' ? 'en' : 'fr',
          hasPassword: Boolean(dbProfile?.password_hash),
        },
      });
    }

    return NextResponse.json({
      success: true,
      profile: {
        id: user.id,
        email: user.email,
        role: user.role,
        isLifetimeFree: Boolean(user.isLifetimeFree),
        workspaceId: user.workspaceId || null,
        workspaceName: 'PulseSocial Studio',
        fullName: 'Utilisateur',
        avatarUrl: '',
        phone: '',
        jobTitle: '',
        bio: '',
        country: "Côte d'Ivoire",
        timezone: 'Africa/Abidjan',
        language: 'fr',
        hasPassword: false,
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const user = await requireUser(req);
    const ip = getClientIp(req);
    const rl = checkRateLimit(`profile_patch:${user.id}:${ip}`, {
      maxTokens: 20,
      refillRate: 2,
    });
    if (!rl.allowed) {
      return NextResponse.json(
        { error: 'Trop de requêtes', retryAfter: rl.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rl.retryAfter) } }
      );
    }

    const body = await req.json();
    const parsed = profilePatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Données de profil invalides' },
        { status: 422 }
      );
    }

    const supabase = getAdminSupabase();
    if (!supabase) {
      throw new ApiError(503, 'DATABASE_UNAVAILABLE', 'Base de données indisponible.');
    }

    const {
      fullName,
      avatarUrl,
      phone,
      jobTitle,
      bio,
      country,
      timezone,
      language,
      workspaceName,
      currentPassword,
      newPassword,
    } = parsed.data;

    const { data: existingProfile } = await supabase
      .from('user_profiles')
      .select('id, password_hash, salt, workspace_id, role, is_lifetime_free')
      .eq('id', user.id)
      .maybeSingle();

    const updateFields: Record<string, unknown> = {
      full_name: fullName,
      avatar_url: avatarUrl || null,
      phone,
      job_title: jobTitle,
      bio,
      country,
      timezone,
      language,
    };

    if (newPassword) {
      if (existingProfile?.password_hash && existingProfile?.salt) {
        if (!currentPassword || !verifyPassword(currentPassword, existingProfile.password_hash, existingProfile.salt)) {
          return NextResponse.json(
            { error: 'Mot de passe actuel incorrect.' },
            { status: 400 }
          );
        }
      }
      const { hash, salt } = hashPassword(newPassword);
      updateFields.password_hash = hash;
      updateFields.salt = salt;

      try {
        await supabase.auth.admin.updateUserById(user.id, { password: newPassword });
      } catch {
        // non-blocking if user does not use Supabase Auth record
      }
    }

    // Save to user_profiles (fallback gracefully if optional extended columns aren't created yet)
    const { error: profErr } = await supabase
      .from('user_profiles')
      .update(updateFields)
      .eq('id', user.id);

    if (profErr) {
      const minimalUpdate: Record<string, unknown> = {
        full_name: fullName,
        avatar_url: avatarUrl || null,
      };
      if (updateFields.password_hash && updateFields.salt) {
        minimalUpdate.password_hash = updateFields.password_hash;
        minimalUpdate.salt = updateFields.salt;
      }
      const { error: minErr } = await supabase
        .from('user_profiles')
        .update(minimalUpdate)
        .eq('id', user.id);
      if (minErr) {
        throw new ApiError(500, 'PROFILE_UPDATE_FAILED', minErr.message);
      }
    }

    // Mirror extended profile metadata in Supabase Auth user_metadata
    try {
      await supabase.auth.admin.updateUserById(user.id, {
        user_metadata: {
          full_name: fullName,
          avatar_url: avatarUrl || null,
          phone,
          job_title: jobTitle,
          bio,
          country,
          timezone,
          language,
        },
      });
    } catch {
      // ignore if not a Supabase Auth user
    }

    // Update workspace name if admin / super_admin and requested
    const activeWorkspaceId = existingProfile?.workspace_id || user.workspaceId || user.workspace_id;
    let updatedWorkspaceName: string | undefined;
    if (
      workspaceName &&
      activeWorkspaceId &&
      (user.role === 'admin' || user.role === 'super_admin')
    ) {
      const { error: wsErr } = await supabase
        .from('workspaces')
        .update({ name: workspaceName })
        .eq('id', activeWorkspaceId);
      if (!wsErr) {
        updatedWorkspaceName = workspaceName;
      }
    }

    const existingCookieVal = req.cookies.get('pulsesocial_session')?.value;
    const existingDecoded = existingCookieVal ? verifySignedSession(existingCookieVal) : null;

    const { payload: sessionPayload, cookieMaxAgeSec } = buildUserSessionPayload(
      {
        id: user.id,
        userId: user.id,
        email: user.email,
        fullName,
        role: existingProfile?.role || user.role,
        workspaceId: activeWorkspaceId,
        isLifetimeFree: Boolean(existingProfile?.is_lifetime_free ?? user.isLifetimeFree),
        ...(existingDecoded?.authProvider ? { authProvider: existingDecoded.authProvider } : {}),
        ...(existingDecoded?.aal ? { aal: existingDecoded.aal } : {}),
        ...(existingDecoded?.mfaVerified ? { mfaVerified: existingDecoded.mfaVerified } : {}),
      },
      existingDecoded
    );
    const sessionToken = createSignedSession(sessionPayload);

    const res = NextResponse.json({
      success: true,
      profile: {
        id: user.id,
        email: user.email,
        fullName,
        avatarUrl,
        phone,
        jobTitle,
        bio,
        country,
        timezone,
        language,
        workspaceName: updatedWorkspaceName,
        role: existingProfile?.role || user.role,
      },
      message: newPassword
        ? 'Profil et mot de passe mis à jour avec succès.'
        : 'Profil enregistré avec succès.',
    });

    res.cookies.set('pulsesocial_session', sessionToken, getUserSessionCookieOptions(cookieMaxAgeSec));

    return res;
  } catch (err) {
    return handleApiError(err);
  }
}
