import sharp from 'sharp';

export interface NormalizedSocialImage {
  buffer: Buffer;
  mimeType: 'image/jpeg' | 'image/png' | 'image/gif';
  ext: '.jpg' | '.png' | '.gif';
  converted: boolean;
}

const MAX_PASSTHROUGH_BYTES = 8 * 1024 * 1024;
const MAX_DIMENSION_PX = 2048;

/**
 * Inspects true binary image format via sharp (never trusting filename or Data URL prefix)
 * and guarantees LinkedIn/Meta/X compatibility by transcoding WebP/AVIF/oversized images to JPEG.
 */
export async function normalizeImageBufferForSocial(
  buffer: Buffer,
  declaredMime?: string,
  options?: { forceJpeg?: boolean }
): Promise<NormalizedSocialImage> {
  if (!buffer || buffer.length === 0) {
    throw new Error('Buffer image vide');
  }

  let format: string | undefined;
  try {
    const meta = await sharp(buffer, { failOn: 'none' }).metadata();
    format = meta.format?.toLowerCase();
  } catch {
    format = undefined;
  }

  const normalizedDeclared = String(declaredMime || '').toLowerCase().trim();
  const forceJpeg = Boolean(options?.forceJpeg);

  // Keep valid native formats untouched if under 8 MB (unless JPEG is strictly required)
  if (buffer.length <= MAX_PASSTHROUGH_BYTES) {
    if (format === 'jpeg' || format === 'jpg') {
      return {
        buffer,
        mimeType: 'image/jpeg',
        ext: '.jpg',
        converted: normalizedDeclared !== 'image/jpeg' && normalizedDeclared !== 'image/jpg',
      };
    }
    if (!forceJpeg && format === 'png') {
      return {
        buffer,
        mimeType: 'image/png',
        ext: '.png',
        converted: normalizedDeclared !== 'image/png',
      };
    }
    if (!forceJpeg && format === 'gif') {
      return {
        buffer,
        mimeType: 'image/gif',
        ext: '.gif',
        converted: normalizedDeclared !== 'image/gif',
      };
    }
  }

  // Transcode WebP, AVIF, TIFF, mislabeled buffers, or oversized images into clean RGB JPEG
  const convertedBuffer = await sharp(buffer, { failOn: 'none' })
    .rotate()
    .resize({
      width: MAX_DIMENSION_PX,
      height: MAX_DIMENSION_PX,
      fit: 'inside',
      withoutEnlargement: true,
    })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .jpeg({ quality: 90, mozjpeg: true })
    .toBuffer();

  return {
    buffer: convertedBuffer,
    mimeType: 'image/jpeg',
    ext: '.jpg',
    converted: true,
  };
}
