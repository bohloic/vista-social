import { NextRequest, NextResponse } from 'next/server';
import { writeFile, mkdir } from 'fs/promises';
import path from 'path';
import { getAdminSupabase } from '@/lib/supabase';
import { normalizeImageBufferForSocial } from '@/lib/media-normalize';
import { requireUser, ApiError, handleApiError } from '@/lib/security/guards';
import { checkRateLimit, getClientIp } from '@/lib/security/rate-limit';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const STORAGE_BUCKET = 'post-media';

export async function POST(req: NextRequest) {
  try {
    const { user } = await requireUser(req);
    const ip = getClientIp(req);
    const rateLimit = checkRateLimit(`upload:${user.id}:${ip}`, { maxTokens: 20, refillRate: 2 });
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Rate limit exceeded', retryAfter: rateLimit.retryAfter },
        { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfter) } }
      );
    }

    const formData = await req.formData();
    const file = formData.get('file') as File | null;

    if (!file) {
      throw new ApiError('BAD_REQUEST', 'Aucun fichier fourni', 400);
    }

    const validMimes = [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/gif',
      'video/mp4',
      'video/webm',
      'video/quicktime',
    ];

    if (!validMimes.includes(file.type)) {
      throw new ApiError(
        'BAD_REQUEST',
        'Format non supporté. Utilisez JPG, PNG, WEBP, GIF, MP4 ou WebM.',
        400
      );
    }

    const maxSize = file.type.startsWith('video/') ? 50 * 1024 * 1024 : 15 * 1024 * 1024;
    if (file.size > maxSize) {
      throw new ApiError(
        'BAD_REQUEST',
        `Fichier trop volumineux (max ${file.type.startsWith('video/') ? '50Mo' : '15Mo'})`,
        400
      );
    }

    const bytes = await file.arrayBuffer();
    let buffer: Buffer = Buffer.from(bytes);
    let finalMime = file.type;
    let safeExt = (path.extname(file.name) || (file.type.startsWith('video/') ? '.mp4' : '.jpg'))
      .replace(/[^a-zA-Z0-9.]/g, '')
      .toLowerCase() || '.bin';
    let convertedFormat = false;

    // Normalize WebP/mislabeled/oversized images to genuine LinkedIn/Meta/X-compatible JPEG/PNG/GIF
    if (file.type.startsWith('image/')) {
      try {
        const normalized = await normalizeImageBufferForSocial(buffer, file.type);
        buffer = normalized.buffer;
        finalMime = normalized.mimeType;
        safeExt = normalized.ext;
        convertedFormat = normalized.converted;
      } catch {
        // Keep original bytes if sharp cannot decode an unusual format
      }
    }

    const safeName = `${Date.now()}-${Math.random().toString(36).substring(2, 8)}${safeExt}`;
    const ownerFolder = (user.workspaceId || user.workspace_id || user.id || 'shared').replace(/[^a-zA-Z0-9_-]/g, '');

    // 1. Primary on Vercel & Production: Supabase Storage public bucket
    const supabase = getAdminSupabase();
    if (supabase) {
      try {
        try {
          await supabase.storage.createBucket(STORAGE_BUCKET, {
            public: true,
            fileSizeLimit: 50 * 1024 * 1024,
          });
        } catch {
          // Bucket may already exist
        }

        const storagePath = `${ownerFolder}/${safeName}`;
        const { error: uploadErr } = await supabase.storage
          .from(STORAGE_BUCKET)
          .upload(storagePath, buffer, {
            contentType: finalMime,
            upsert: false,
          });

        if (!uploadErr) {
          const { data: pub } = supabase.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);
          if (pub?.publicUrl) {
            return NextResponse.json({
              success: true,
              url: pub.publicUrl,
              storageMode: 'supabase_storage',
              fileName: file.name,
              fileType: finalMime,
              fileSize: buffer.length,
              convertedFormat,
            });
          }
        }
      } catch {
        // Fallback below if Storage is unavailable
      }
    }

    // 2. Local filesystem fallback (development / writable server only, never on read-only Vercel)
    if (!process.env.VERCEL) {
      try {
        const uploadsDir = path.join(process.cwd(), 'public', 'uploads');
        await mkdir(uploadsDir, { recursive: true });
        const filePath = path.join(uploadsDir, safeName);
        await writeFile(filePath, buffer);
        return NextResponse.json({
          success: true,
          url: `/uploads/${safeName}`,
          storageMode: 'local_fs',
          fileName: file.name,
          fileType: finalMime,
          fileSize: buffer.length,
          convertedFormat,
        });
      } catch {
        // Continue to data URL fallback
      }
    }

    // 3. Safe Base64 Data URL fallback for images <= 4MB so Vercel never throws 500
    if (finalMime.startsWith('image/') && buffer.length <= 4 * 1024 * 1024) {
      const dataUrl = `data:${finalMime};base64,${buffer.toString('base64')}`;
      return NextResponse.json({
        success: true,
        url: dataUrl,
        storageMode: 'data_url',
        fileName: file.name,
        fileType: finalMime,
        fileSize: buffer.length,
        convertedFormat,
      });
    }

    throw new ApiError(
      'STORAGE_UNAVAILABLE',
      'Stockage distant indisponible pour ce fichier volumineux. Vérifiez le bucket Supabase Storage "post-media".',
      503
    );
  } catch (err) {
    return handleApiError(err);
  }
}
