import crypto from 'crypto';
import QRCode from 'qrcode';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';

  for (let i = 0; i < buffer.length; i++) {
    value = (value << 8) | buffer[i];
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }

  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }

  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];

  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }

  return Buffer.from(bytes);
}

/**
 * Generates a cryptographically random 160-bit (20-byte) Base32 TOTP secret (RFC 6238 / Google Authenticator standard).
 */
export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

/**
 * Generates a 6-digit RFC 6238 TOTP code for a given Base32 secret and timestamp (default: now, 30s step, HMAC-SHA1).
 */
export function generateTotpCode(secretBase32: string, timestampMs = Date.now(), stepSeconds = 30): string {
  const key = base32Decode(secretBase32);
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);

  const counterBuf = Buffer.alloc(8);
  let tmp = counter;
  for (let i = 7; i >= 0; i--) {
    counterBuf[i] = tmp & 0xff;
    tmp = Math.floor(tmp / 256);
  }

  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);

  const otp = binary % 1_000_000;
  return String(otp).padStart(6, '0');
}

/**
 * Verifies a 6-digit RFC 6238 TOTP code in constant time.
 * Defaults to strict current-window validation (windowSteps = 0) so expired codes are rejected.
 */
export function verifyTotpCode(
  secretBase32: string,
  token: string,
  windowSteps = 0,
  timestampMs = Date.now()
): boolean {
  const cleanToken = String(token || '').trim();
  if (!/^\d{6}$/.test(cleanToken) || !secretBase32) return false;

  const tokenBuf = Buffer.from(cleanToken, 'utf8');
  for (let w = -windowSteps; w <= windowSteps; w++) {
    const candidate = generateTotpCode(secretBase32, timestampMs + w * 30_000);
    const candidateBuf = Buffer.from(candidate, 'utf8');
    if (tokenBuf.length === candidateBuf.length && crypto.timingSafeEqual(tokenBuf, candidateBuf)) {
      return true;
    }
  }
  return false;
}

/**
 * Strict TOTP verification with anti-replay (single use per 30s time step) and zero expired-window grace.
 */
export function verifyTotpCodeStrict(
  secretBase32: string,
  token: string,
  lastUsedStep?: number,
  timestampMs = Date.now()
): { valid: boolean; step: number; reason?: 'INVALID_FORMAT' | 'REPLAYED' | 'EXPIRED_OR_INVALID' } {
  const step = Math.floor(timestampMs / 1000 / 30);
  const cleanToken = String(token || '').trim();
  if (!/^\d{6}$/.test(cleanToken) || !secretBase32) {
    return { valid: false, step, reason: 'INVALID_FORMAT' };
  }

  if (typeof lastUsedStep === 'number' && step <= lastUsedStep) {
    return { valid: false, step, reason: 'REPLAYED' };
  }

  const candidate = generateTotpCode(secretBase32, timestampMs);
  const tokenBuf = Buffer.from(cleanToken, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');

  if (tokenBuf.length === candidateBuf.length && crypto.timingSafeEqual(tokenBuf, candidateBuf)) {
    return { valid: true, step };
  }

  return { valid: false, step, reason: 'EXPIRED_OR_INVALID' };
}

/**
 * Builds a genuine ISO/IEC 18004 scannable SVG QR code for TOTP enrollment (zero external network leak).
 */
export function buildTotpQrSvg(otpauthUri: string, secretBase32: string): string {
  const qr = QRCode.create(otpauthUri, { errorCorrectionLevel: 'M' });
  const moduleCount = qr.modules.size;
  const quietZone = 4;
  const totalModules = moduleCount + quietZone * 2;
  const paths: string[] = [];

  for (let row = 0; row < moduleCount; row++) {
    for (let col = 0; col < moduleCount; col++) {
      if (qr.modules.get(row, col)) {
        paths.push(
          `<rect x="${col + quietZone}" y="${row + quietZone}" width="1" height="1" fill="#0F172A"/>`
        );
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${totalModules}" width="220" height="220" shape-rendering="crispEdges" role="img" aria-label="QR Code TOTP PulseSocial (${secretBase32.slice(0, 6)}...)">
  <rect width="${totalModules}" height="${totalModules}" fill="#FFFFFF"/>
  ${paths.join('\n  ')}
</svg>`;
}
