import crypto from 'node:crypto';
import type { NextRequest } from 'next/server';

export interface ParsedAuthenticatorData {
  rpIdHash: Buffer;
  flagsByte: number;
  userPresent: boolean;
  userVerified: boolean;
  hasAttestedCredentialData: boolean;
  hasExtensions: boolean;
  signCount: number;
  aaguid?: string;
  credentialId?: Buffer;
  cosePublicKey?: Map<number, unknown>;
}

export interface VerifiedWebAuthnRegistration {
  credentialId: string;
  publicKeyJwk: Record<string, unknown>;
  algorithm: number;
  counter: number;
}

export interface VerifiedWebAuthnAssertion {
  valid: boolean;
  newCounter: number;
  reason?: string;
}

/**
 * Decodes Base64URL string into a Buffer.
 */
export function base64UrlToBuffer(input: string): Buffer {
  const normalized = String(input || '').replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (normalized.length % 4)) % 4;
  return Buffer.from(normalized + '='.repeat(padLen), 'base64');
}

/**
 * Encodes a Buffer into Base64URL without padding.
 */
export function bufferToBase64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

/**
 * Minimal strict CBOR decoder (RFC 8949 subset for WebAuthn attestation & COSE keys).
 */
export function decodeCbor(buf: Buffer): unknown {
  let offset = 0;

  function readUint(addl: number): number {
    if (addl < 24) return addl;
    if (addl === 24) {
      if (offset + 1 > buf.length) throw new Error('CBOR EOF uint8');
      const v = buf.readUInt8(offset);
      offset += 1;
      return v;
    }
    if (addl === 25) {
      if (offset + 2 > buf.length) throw new Error('CBOR EOF uint16');
      const v = buf.readUInt16BE(offset);
      offset += 2;
      return v;
    }
    if (addl === 26) {
      if (offset + 4 > buf.length) throw new Error('CBOR EOF uint32');
      const v = buf.readUInt32BE(offset);
      offset += 4;
      return v;
    }
    if (addl === 27) {
      if (offset + 8 > buf.length) throw new Error('CBOR EOF uint64');
      const hi = buf.readUInt32BE(offset);
      const lo = buf.readUInt32BE(offset + 4);
      offset += 8;
      return hi * 0x100000000 + lo;
    }
    throw new Error(`CBOR unsupported length/indefinite addl=${addl}`);
  }

  function readItem(): unknown {
    if (offset >= buf.length) throw new Error('CBOR unexpected EOF');
    const initial = buf.readUInt8(offset);
    offset += 1;
    const major = initial >> 5;
    const addl = initial & 0x1f;

    switch (major) {
      case 0:
        return readUint(addl);
      case 1:
        return -1 - readUint(addl);
      case 2: {
        const len = readUint(addl);
        if (offset + len > buf.length) throw new Error('CBOR EOF bytes');
        const slice = buf.subarray(offset, offset + len);
        offset += len;
        return Buffer.from(slice);
      }
      case 3: {
        const len = readUint(addl);
        if (offset + len > buf.length) throw new Error('CBOR EOF text');
        const text = buf.subarray(offset, offset + len).toString('utf8');
        offset += len;
        return text;
      }
      case 4: {
        const len = readUint(addl);
        const arr: unknown[] = [];
        for (let i = 0; i < len; i++) {
          arr.push(readItem());
        }
        return arr;
      }
      case 5: {
        const len = readUint(addl);
        const map = new Map<unknown, unknown>();
        for (let i = 0; i < len; i++) {
          const k = readItem();
          const v = readItem();
          map.set(k, v);
        }
        return map;
      }
      case 6: {
        readUint(addl); // tag number
        return readItem();
      }
      case 7: {
        if (addl === 20) return false;
        if (addl === 21) return true;
        if (addl === 22) return null;
        if (addl === 23) return undefined;
        return readUint(addl);
      }
      default:
        throw new Error(`CBOR unsupported major type=${major}`);
    }
  }

  return readItem();
}

/**
 * Parses raw WebAuthn authenticatorData bytes.
 */
export function parseAuthenticatorData(authData: Buffer): ParsedAuthenticatorData {
  if (authData.length < 37) {
    throw new Error('authenticatorData trop court');
  }
  const rpIdHash = authData.subarray(0, 32);
  const flagsByte = authData.readUInt8(32);
  const userPresent = Boolean(flagsByte & 0x01);
  const userVerified = Boolean(flagsByte & 0x04);
  const hasAttestedCredentialData = Boolean(flagsByte & 0x40);
  const hasExtensions = Boolean(flagsByte & 0x80);
  const signCount = authData.readUInt32BE(33);

  const result: ParsedAuthenticatorData = {
    rpIdHash,
    flagsByte,
    userPresent,
    userVerified,
    hasAttestedCredentialData,
    hasExtensions,
    signCount,
  };

  if (hasAttestedCredentialData) {
    if (authData.length < 55) {
      throw new Error('attestedCredentialData incomplet');
    }
    const aaguid = authData.subarray(37, 53).toString('hex');
    const credIdLen = authData.readUInt16BE(53);
    const credStart = 55;
    const credEnd = credStart + credIdLen;
    if (authData.length < credEnd) {
      throw new Error('credentialId tronqué');
    }
    const credentialId = authData.subarray(credStart, credEnd);
    const coseRaw = authData.subarray(credEnd);
    const decodedCose = decodeCbor(coseRaw);
    if (!(decodedCose instanceof Map)) {
      throw new Error('Clé publique COSE invalide');
    }
    const coseMap = new Map<number, unknown>();
    for (const [k, v] of decodedCose.entries()) {
      if (typeof k === 'number') coseMap.set(k, v);
    }
    result.aaguid = aaguid;
    result.credentialId = Buffer.from(credentialId);
    result.cosePublicKey = coseMap;
  }

  return result;
}

/**
 * Converts a WebAuthn COSE public key map into a standard Node.js JWK (supports ES256 & RS256).
 */
export function coseKeyToJwk(coseMap: Map<number, unknown>): {
  jwk: Record<string, unknown>;
  algorithm: number;
} {
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);

  // ES256 (EC2, P-256)
  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (crv !== 1 || !Buffer.isBuffer(x) || !Buffer.isBuffer(y)) {
      throw new Error('Paramètres COSE EC2/P-256 invalides');
    }
    return {
      algorithm: -7,
      jwk: {
        kty: 'EC',
        crv: 'P-256',
        x: bufferToBase64Url(x),
        y: bufferToBase64Url(y),
      },
    };
  }

  // RS256 (RSA)
  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!Buffer.isBuffer(n) || !Buffer.isBuffer(e)) {
      throw new Error('Paramètres COSE RSA invalides');
    }
    return {
      algorithm: -257,
      jwk: {
        kty: 'RSA',
        n: bufferToBase64Url(n),
        e: bufferToBase64Url(e),
      },
    };
  }

  throw new Error(`Algorithme WebAuthn non supporté (kty=${String(kty)}, alg=${String(alg)})`);
}

function validateClientDataJson(
  clientDataJsonB64Url: string,
  expectedType: 'webauthn.create' | 'webauthn.get',
  expectedChallenge: string,
  expectedOrigins: string[]
): { clientDataBuf: Buffer; origin: string } {
  const clientDataBuf = base64UrlToBuffer(clientDataJsonB64Url);
  const parsed = JSON.parse(clientDataBuf.toString('utf8')) as {
    type?: string;
    challenge?: string;
    origin?: string;
    crossOrigin?: boolean;
  };

  if (parsed.type !== expectedType) {
    throw new Error(`Type clientDataJSON invalide (${parsed.type || 'absent'})`);
  }
  if (!parsed.challenge) {
    throw new Error('Challenge WebAuthn manquant');
  }
  const expBuf = Buffer.from(expectedChallenge, 'utf8');
  const gotBuf = Buffer.from(parsed.challenge, 'utf8');
  if (expBuf.length !== gotBuf.length || !crypto.timingSafeEqual(expBuf, gotBuf)) {
    throw new Error('Challenge WebAuthn invalide ou expiré');
  }
  if (!parsed.origin || !expectedOrigins.includes(parsed.origin)) {
    throw new Error(`Origine WebAuthn non autorisée (${parsed.origin || 'inconnue'})`);
  }
  if (parsed.crossOrigin === true) {
    throw new Error('Requêtes WebAuthn cross-origin interdites');
  }

  return { clientDataBuf, origin: parsed.origin };
}

/**
 * Verifies a WebAuthn registration (attestation) ceremony response.
 */
export function verifyWebAuthnRegistration(params: {
  attestationObjectB64Url: string;
  clientDataJsonB64Url: string;
  expectedChallenge: string;
  expectedOrigins: string[];
  expectedRpId: string;
}): VerifiedWebAuthnRegistration {
  validateClientDataJson(
    params.clientDataJsonB64Url,
    'webauthn.create',
    params.expectedChallenge,
    params.expectedOrigins
  );

  const attestationBuf = base64UrlToBuffer(params.attestationObjectB64Url);
  const decoded = decodeCbor(attestationBuf);
  if (!(decoded instanceof Map)) {
    throw new Error('attestationObject CBOR invalide');
  }

  const authDataRaw = decoded.get('authData');
  if (!Buffer.isBuffer(authDataRaw)) {
    throw new Error('authData absent de attestationObject');
  }

  const authData = parseAuthenticatorData(authDataRaw);
  const expectedRpIdHash = crypto.createHash('sha256').update(params.expectedRpId, 'utf8').digest();
  if (!crypto.timingSafeEqual(authData.rpIdHash, expectedRpIdHash)) {
    throw new Error('rpIdHash WebAuthn invalide');
  }
  if (!authData.userPresent) {
    throw new Error('Présence utilisateur (UP) non confirmée par la clé');
  }
  if (!authData.hasAttestedCredentialData || !authData.credentialId || !authData.cosePublicKey) {
    throw new Error('Données d’attestation Passkey absentes');
  }

  const { jwk, algorithm } = coseKeyToJwk(authData.cosePublicKey);

  return {
    credentialId: bufferToBase64Url(authData.credentialId),
    publicKeyJwk: jwk,
    algorithm,
    counter: authData.signCount,
  };
}

/**
 * Verifies a WebAuthn authentication (assertion) ceremony response with anti-cloning counter check.
 */
export function verifyWebAuthnAssertion(params: {
  authenticatorDataB64Url: string;
  clientDataJsonB64Url: string;
  signatureB64Url: string;
  expectedChallenge: string;
  expectedOrigins: string[];
  expectedRpId: string;
  publicKeyJwk: Record<string, unknown>;
  algorithm: number;
  previousCounter: number;
}): VerifiedWebAuthnAssertion {
  try {
    const { clientDataBuf } = validateClientDataJson(
      params.clientDataJsonB64Url,
      'webauthn.get',
      params.expectedChallenge,
      params.expectedOrigins
    );

    const authDataRaw = base64UrlToBuffer(params.authenticatorDataB64Url);
    const authData = parseAuthenticatorData(authDataRaw);

    const expectedRpIdHash = crypto.createHash('sha256').update(params.expectedRpId, 'utf8').digest();
    if (!crypto.timingSafeEqual(authData.rpIdHash, expectedRpIdHash)) {
      return { valid: false, newCounter: params.previousCounter, reason: 'RP_ID_MISMATCH' };
    }

    if (!authData.userPresent) {
      return { valid: false, newCounter: params.previousCounter, reason: 'USER_NOT_PRESENT' };
    }

    // Anti-cloning monotonic counter check (RFC / WebAuthn Level 2 §7.2 step 21)
    if (
      (authData.signCount > 0 || params.previousCounter > 0) &&
      authData.signCount <= params.previousCounter
    ) {
      return { valid: false, newCounter: params.previousCounter, reason: 'CLONED_AUTHENTICATOR' };
    }

    const clientDataHash = crypto.createHash('sha256').update(clientDataBuf).digest();
    const signedPayload = Buffer.concat([authDataRaw, clientDataHash]);
    const signatureBuf = base64UrlToBuffer(params.signatureB64Url);

    const keyObj = crypto.createPublicKey({
      key: params.publicKeyJwk as crypto.JsonWebKey,
      format: 'jwk',
    });

    const isValid =
      params.algorithm === -7 || params.algorithm === -257
        ? crypto.verify('sha256', signedPayload, keyObj, signatureBuf)
        : false;

    if (!isValid) {
      return { valid: false, newCounter: params.previousCounter, reason: 'INVALID_SIGNATURE' };
    }

    return { valid: true, newCounter: authData.signCount };
  } catch (err) {
    return {
      valid: false,
      newCounter: params.previousCounter,
      reason: err instanceof Error ? err.message : 'WEBAUTHN_ASSERTION_ERROR',
    };
  }
}

/**
 * Resolves WebAuthn RP ID & allowed origins from the incoming request and APP_URL.
 */
export function resolveWebAuthnRpConfig(req: NextRequest): {
  rpId: string;
  expectedOrigins: string[];
} {
  const origins = new Set<string>();
  const appUrlRaw = (process.env.APP_URL || '').trim();
  if (appUrlRaw) {
    try {
      origins.add(new URL(appUrlRaw).origin);
    } catch {
      // ignore invalid APP_URL
    }
  }

  const reqOrigin = req.headers.get('origin');
  if (reqOrigin) {
    try {
      const parsed = new URL(reqOrigin);
      if (
        parsed.hostname === 'vista-social-app.vercel.app' ||
        (parsed.hostname.endsWith('.vercel.app') &&
          (parsed.hostname.startsWith('vista-social-') || parsed.hostname.includes('bohloic'))) ||
        parsed.hostname === 'localhost' ||
        parsed.hostname === '127.0.0.1'
      ) {
        origins.add(parsed.origin);
      }
    } catch {
      // ignore
    }
  }

  const hostHeader = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').split(',')[0].trim();
  const protoHeader = (req.headers.get('x-forwarded-proto') || 'https').split(',')[0].trim();
  const hostnameOnly = hostHeader.split(':')[0] || 'localhost';

  if (hostHeader) {
    origins.add(`${protoHeader}://${hostHeader}`);
  }

  return {
    rpId: hostnameOnly,
    expectedOrigins: Array.from(origins),
  };
}
