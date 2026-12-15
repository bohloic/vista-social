'use client';

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.credentials)
  );
}

export function base64UrlToUint8Array(base64url: string): Uint8Array {
  const base64 = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob(base64 + pad);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  return bytes;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function arrayBufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export interface ServerCreationOptions {
  challenge: string;
  rp: { name: string; id: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: 'public-key'; alg: number }>;
  timeout?: number;
  attestation?: AttestationConveyancePreference;
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  excludeCredentials?: Array<{ id: string; type: 'public-key' }>;
}

export interface ServerRequestOptions {
  challenge: string;
  rpId?: string;
  timeout?: number;
  userVerification?: UserVerificationRequirement;
  allowCredentials?: Array<{ id: string; type: 'public-key'; transports?: string[] }>;
}

export async function createPasskeyCredential(options: ServerCreationOptions): Promise<{
  attestationObject: string;
  clientDataJSON: string;
  transports: string[];
}> {
  if (!isWebAuthnSupported()) {
    throw new Error('WebAuthn / Passkey non supporté par ce navigateur.');
  }

  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge: toArrayBuffer(base64UrlToUint8Array(options.challenge)),
    rp: options.rp,
    user: {
      id: toArrayBuffer(base64UrlToUint8Array(options.user.id)),
      name: options.user.name,
      displayName: options.user.displayName,
    },
    pubKeyCredParams: options.pubKeyCredParams,
    timeout: options.timeout ?? 60000,
    attestation: options.attestation ?? 'none',
    authenticatorSelection: options.authenticatorSelection,
    excludeCredentials: (options.excludeCredentials || []).map((c) => ({
      id: toArrayBuffer(base64UrlToUint8Array(c.id)),
      type: 'public-key',
    })),
  };

  const credential = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!credential) {
    throw new Error('Création de Passkey annulée.');
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === 'function' ? response.getTransports() : [];

  return {
    attestationObject: arrayBufferToBase64Url(response.attestationObject),
    clientDataJSON: arrayBufferToBase64Url(response.clientDataJSON),
    transports,
  };
}

export async function getPasskeyAssertion(options: ServerRequestOptions): Promise<{
  credentialId: string;
  authenticatorData: string;
  clientDataJSON: string;
  signature: string;
}> {
  if (!isWebAuthnSupported()) {
    throw new Error('WebAuthn / Passkey non supporté par ce navigateur.');
  }

  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: toArrayBuffer(base64UrlToUint8Array(options.challenge)),
    rpId: options.rpId,
    timeout: options.timeout ?? 60000,
    userVerification: options.userVerification ?? 'preferred',
    allowCredentials: (options.allowCredentials || []).map((c) => ({
      id: toArrayBuffer(base64UrlToUint8Array(c.id)),
      type: 'public-key',
      ...(c.transports?.length
        ? { transports: c.transports as AuthenticatorTransport[] }
        : {}),
    })),
  };

  const credential = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!credential) {
    throw new Error('Vérification biométrique annulée.');
  }

  const response = credential.response as AuthenticatorAssertionResponse;
  return {
    credentialId: arrayBufferToBase64Url(credential.rawId),
    authenticatorData: arrayBufferToBase64Url(response.authenticatorData),
    clientDataJSON: arrayBufferToBase64Url(response.clientDataJSON),
    signature: arrayBufferToBase64Url(response.signature),
  };
}
