import { normalizeImageBufferForSocial } from './media-normalize';

const STORAGE_BUCKET = 'post-media';

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function unwrapProxyData(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const dataObj =
    obj.data && typeof obj.data === 'object' ? (obj.data as Record<string, unknown>) : undefined;
  const nested =
    (dataObj?.response_data as Record<string, unknown> | undefined) ||
    (dataObj?.body as Record<string, unknown> | undefined) ||
    dataObj ||
    (obj.response_data as Record<string, unknown> | undefined) ||
    (obj.body as Record<string, unknown> | undefined) ||
    obj;
  return nested && typeof nested === 'object' ? nested : null;
}

export function isRemoteHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

export function isVideoMediaUrl(url: string): boolean {
  const lower = String(url || '').toLowerCase().trim();
  return lower.startsWith('data:video/') || /\.(mp4|webm|mov)(\?.*)?$/i.test(lower);
}

export function extractPostIdFromResponse(
  headers?: Record<string, string>,
  payload?: Record<string, unknown> | null
): string {
  const fromHeader = headers?.['x-restli-id'] || headers?.['x-linkedin-id'] || '';
  if (fromHeader.trim()) return fromHeader.trim();
  const dataObj =
    payload?.data && typeof payload.data === 'object'
      ? (payload.data as Record<string, unknown>)
      : undefined;
  const fromBody =
    (typeof payload?.id === 'string' && payload.id.trim()) ||
    (typeof dataObj?.id === 'string' && dataObj.id.trim()) ||
    (typeof dataObj?.publish_id === 'string' && dataObj.publish_id.trim()) ||
    '';
  return fromBody;
}

export interface ResolvedImageBinary {
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/gif';
  ext: '.jpg' | '.png' | '.gif';
}

export async function resolveImageBinary(
  mediaUrl: string,
  opts?: { forceJpeg?: boolean }
): Promise<ResolvedImageBinary | null> {
  try {
    const trimmed = String(mediaUrl || '').trim();
    if (!trimmed) return null;

    let rawBuffer: Buffer | null = null;
    let declaredMime = 'image/jpeg';

    const dataMatch = trimmed.match(
      /^data:(image\/(?:png|jpeg|jpg|webp|gif|avif));base64,([A-Za-z0-9+/=]+)$/i
    );
    if (dataMatch) {
      declaredMime = dataMatch[1].toLowerCase();
      rawBuffer = Buffer.from(dataMatch[2], 'base64');
    } else if (isRemoteHttpUrl(trimmed)) {
      const res = await fetch(trimmed, { signal: AbortSignal.timeout(15000) });
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || 'image/jpeg')
        .split(';')[0]
        .trim()
        .toLowerCase();
      if (!ct.startsWith('image/')) return null;
      declaredMime = ct;
      rawBuffer = Buffer.from(await res.arrayBuffer());
    }

    if (!rawBuffer || rawBuffer.length === 0) return null;
    const normalized = await normalizeImageBufferForSocial(rawBuffer, declaredMime, {
      forceJpeg: opts?.forceJpeg,
    });
    return {
      buffer: normalized.buffer,
      mimeType: normalized.mimeType,
      ext: normalized.ext,
    };
  } catch {
    return null;
  }
}

export interface ResolvedVideoBinary {
  buffer: Buffer;
  mimeType: 'video/mp4' | 'video/webm' | 'video/quicktime';
  ext: '.mp4' | '.webm' | '.mov';
  sizeBytes: number;
}

function normalizeVideoMime(rawMime: string): {
  mimeType: 'video/mp4' | 'video/webm' | 'video/quicktime';
  ext: '.mp4' | '.webm' | '.mov';
} {
  const lower = rawMime.toLowerCase().trim();
  if (lower.includes('webm')) return { mimeType: 'video/webm', ext: '.webm' };
  if (lower.includes('quicktime') || lower.includes('mov')) {
    return { mimeType: 'video/quicktime', ext: '.mov' };
  }
  return { mimeType: 'video/mp4', ext: '.mp4' };
}

export async function resolveVideoBinary(mediaUrl: string): Promise<ResolvedVideoBinary | null> {
  try {
    const trimmed = String(mediaUrl || '').trim();
    if (!trimmed) return null;

    const dataMatch = trimmed.match(
      /^data:(video\/(?:mp4|webm|quicktime))(?:;codecs=[^;]+)?;base64,([A-Za-z0-9+/=]+)$/i
    );
    if (dataMatch) {
      const info = normalizeVideoMime(dataMatch[1]);
      const buffer = Buffer.from(dataMatch[2], 'base64');
      if (buffer.length === 0) return null;
      return { buffer, mimeType: info.mimeType, ext: info.ext, sizeBytes: buffer.length };
    }

    if (isRemoteHttpUrl(trimmed)) {
      const res = await fetch(trimmed, { signal: AbortSignal.timeout(25000) });
      if (!res.ok) return null;
      const ct = (res.headers.get('content-type') || 'video/mp4').split(';')[0].trim().toLowerCase();
      const info = normalizeVideoMime(ct || trimmed);
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.length === 0) return null;
      return { buffer, mimeType: info.mimeType, ext: info.ext, sizeBytes: buffer.length };
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Guarantees a publicly reachable HTTPS URL for Meta/Instagram/Threads/TikTok/Pinterest/WhatsApp.
 * Automatically stages Data URLs (or non-JPEG images when `forceJpeg: true`) to Supabase Storage `post-media`.
 */
export async function ensurePublicHttpsMediaUrl(params: {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: any;
  workspaceId: string;
  mediaUrl: string;
  kind: 'image' | 'video';
  forceJpeg?: boolean;
}): Promise<string | null> {
  const trimmed = String(params.mediaUrl || '').trim();
  if (!trimmed) return null;

  const isHttps = /^https:\/\//i.test(trimmed);
  const looksJpeg = /\.(jpe?g)(\?.*)?$/i.test(trimmed);

  // Fast-path: already HTTPS and matches requirements
  if (isHttps && (params.kind === 'video' || !params.forceJpeg || looksJpeg)) {
    return trimmed;
  }

  if (!params.supabase) {
    return isHttps ? trimmed : null;
  }

  try {
    let buffer: Buffer;
    let contentType: string;
    let ext: string;

    if (params.kind === 'video') {
      const vid = await resolveVideoBinary(trimmed);
      if (!vid) return isHttps ? trimmed : null;
      buffer = vid.buffer;
      contentType = vid.mimeType;
      ext = vid.ext;
    } else {
      const img = await resolveImageBinary(trimmed, { forceJpeg: params.forceJpeg });
      if (!img) return isHttps ? trimmed : null;
      buffer = img.buffer;
      contentType = img.mimeType;
      ext = img.ext;
    }

    try {
      await params.supabase.storage.createBucket(STORAGE_BUCKET, {
        public: true,
        fileSizeLimit: 50 * 1024 * 1024,
      });
    } catch {
      // Bucket already exists
    }

    const safeWs = String(params.workspaceId || 'shared').replace(/[^a-zA-Z0-9_-]/g, '');
    const storagePath = `staged/${safeWs}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
    const { error: uploadErr } = await params.supabase.storage
      .from(STORAGE_BUCKET)
      .upload(storagePath, buffer, {
        contentType,
        upsert: false,
      });

    if (uploadErr) {
      return isHttps ? trimmed : null;
    }

    const { data: pub } = params.supabase.storage.from(STORAGE_BUCKET).getPublicUrl(storagePath);
    return pub?.publicUrl || (isHttps ? trimmed : null);
  } catch {
    return isHttps ? trimmed : null;
  }
}
