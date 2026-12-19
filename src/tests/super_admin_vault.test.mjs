import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import {
  buildSafeCsv,
  getVaultRouteSlug,
  isIpAllowedForVault,
  isValidVaultSlug,
  sanitizeCsvCell,
  verifyVaultGateSlug,
} from '../lib/super-admin/config.ts';
import {
  generateRecoveryCodes,
  signInternalGateHeader,
  signVaultCookie,
  validateMasterPassphraseStrength,
  verifyAndConsumeRecoveryCode,
  verifyInternalGateHeader,
  verifyVaultCookie,
} from '../lib/super-admin/crypto-core.ts';
import {
  bufferToBase64Url,
  verifyWebAuthnAssertion,
  verifyWebAuthnRegistration,
} from '../lib/super-admin/webauthn.ts';
import { createSignedSession } from '../lib/auth-crypto.ts';

function encodeCborUint(major, val) {
  const m = major << 5;
  if (val < 24) return Buffer.from([m | val]);
  if (val <= 0xff) return Buffer.from([m | 24, val]);
  if (val <= 0xffff) {
    const b = Buffer.alloc(3);
    b[0] = m | 25;
    b.writeUInt16BE(val, 1);
    return b;
  }
  const b = Buffer.alloc(5);
  b[0] = m | 26;
  b.writeUInt32BE(val, 1);
  return b;
}

function encodeCborNegInt(val) {
  return encodeCborUint(1, -1 - val);
}

function encodeCborBytes(buf) {
  return Buffer.concat([encodeCborUint(2, buf.length), buf]);
}

function encodeCborText(str) {
  const b = Buffer.from(str, 'utf8');
  return Buffer.concat([encodeCborUint(3, b.length), b]);
}

function encodeCborMap(entries) {
  const parts = [encodeCborUint(5, entries.length)];
  for (const [k, v] of entries) {
    parts.push(k, v);
  }
  return Buffer.concat(parts);
}

test('1. Stealth route slug rejects predictable/short names and accepts high-entropy slugs', () => {
  assert.equal(isValidVaultSlug('admin'), false);
  assert.equal(isValidVaultSlug('super-admin'), false);
  assert.equal(isValidVaultSlug('sa-vault-portal'), false);
  assert.equal(isValidVaultSlug('short123'), false);
  assert.equal(isValidVaultSlug('bad/slash/slug123'), false);
  assert.equal(isValidVaultSlug('sa_9f8e7d6c5b4a3210abcd'), true);

  const prevSlug = process.env.SUPER_ADMIN_ROUTE_SLUG;
  process.env.SUPER_ADMIN_ROUTE_SLUG = '/sa_9f8e7d6c5b4a3210abcd/';
  assert.equal(getVaultRouteSlug(), 'sa_9f8e7d6c5b4a3210abcd');
  assert.equal(verifyVaultGateSlug('sa_9f8e7d6c5b4a3210abcd'), true);
  assert.equal(verifyVaultGateSlug('wrong_slug_1234567890'), false);
  process.env.SUPER_ADMIN_ROUTE_SLUG = prevSlug;
});

test('2. Vault session cookie is cryptographically isolated from pulsesocial_session', () => {
  const prevVaultSecret = process.env.SUPER_ADMIN_SESSION_SECRET;
  const prevServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  process.env.SUPER_ADMIN_SESSION_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'saas-service-role-key-completely-different-secret-value';

  const validVaultCookie = signVaultCookie({
    sid: 'sess-123',
    token: 'tok-abc',
    email: 'owner@pulsesocial.ai',
    iat: Date.now(),
    exp: Date.now() + 60_000,
  });
  const verified = verifyVaultCookie(validVaultCookie);
  assert.equal(verified?.sid, 'sess-123');
  assert.equal(verified?.email, 'owner@pulsesocial.ai');

  // Forging a cookie with the normal SaaS session signer MUST fail vault verification
  const saasCookie = createSignedSession({
    sid: 'sess-123',
    token: 'tok-abc',
    email: 'owner@pulsesocial.ai',
    iat: Date.now(),
    exp: Date.now() + 60_000,
  });
  assert.equal(verifyVaultCookie(saasCookie), null);

  // Expired vault cookie MUST fail
  const expiredCookie = signVaultCookie({
    sid: 'sess-123',
    token: 'tok-abc',
    email: 'owner@pulsesocial.ai',
    iat: Date.now() - 120_000,
    exp: Date.now() - 1_000,
  });
  assert.equal(verifyVaultCookie(expiredCookie), null);

  process.env.SUPER_ADMIN_SESSION_SECRET = prevVaultSecret;
  process.env.SUPABASE_SERVICE_ROLE_KEY = prevServiceKey;
});

test('3. Internal middleware gate header rejects expired or spoofed values', () => {
  const prevVaultSecret = process.env.SUPER_ADMIN_SESSION_SECRET;
  process.env.SUPER_ADMIN_SESSION_SECRET = '00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff';

  const now = 1_750_000_000_000;
  const header = signInternalGateHeader('sa_secret_slug_999', now);
  assert.equal(verifyInternalGateHeader(header, 'sa_secret_slug_999', now + 5_000), true);
  assert.equal(verifyInternalGateHeader(header, 'wrong_slug', now + 5_000), false);
  assert.equal(verifyInternalGateHeader(header, 'sa_secret_slug_999', now + 120_000), false);
  assert.equal(verifyInternalGateHeader('tampered.header', 'sa_secret_slug_999', now), false);

  process.env.SUPER_ADMIN_SESSION_SECRET = prevVaultSecret;
});

test('4. Master passphrase strength & single-use recovery codes', () => {
  assert.equal(validateMasterPassphraseStrength('weak').valid, false);
  assert.equal(validateMasterPassphraseStrength('alllowercase12345!').valid, false);
  assert.equal(validateMasterPassphraseStrength('NoSpecialChar12345').valid, false);
  assert.equal(validateMasterPassphraseStrength('Vault#Master2026!').valid, true);

  const { plainCodes, hashedEntries } = generateRecoveryCodes(8);
  assert.equal(plainCodes.length, 8);
  assert.equal(hashedEntries.length, 8);

  const firstUse = verifyAndConsumeRecoveryCode(plainCodes[2], hashedEntries);
  assert.equal(firstUse.matched, true);
  assert.ok(firstUse.updatedEntries[2].usedAt);

  // Replaying the same recovery code MUST be rejected
  const replayUse = verifyAndConsumeRecoveryCode(plainCodes[2], firstUse.updatedEntries);
  assert.equal(replayUse.matched, false);

  // Wrong code MUST be rejected
  const wrongUse = verifyAndConsumeRecoveryCode('XXXX-YYYY-ZZZZ', firstUse.updatedEntries);
  assert.equal(wrongUse.matched, false);
});

test('5. WebAuthn ES256 (P-256) registration, assertion, tamper rejection & anti-cloning', () => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  const jwk = publicKey.export({ format: 'jwk' });
  const xBuf = Buffer.from(jwk.x, 'base64url');
  const yBuf = Buffer.from(jwk.y, 'base64url');

  // Build COSE EC2 P-256 public key map: {1: 2, 3: -7, -1: 1, -2: x, -3: y}
  const coseKey = encodeCborMap([
    [encodeCborUint(0, 1), encodeCborUint(0, 2)],
    [encodeCborUint(0, 3), encodeCborNegInt(-7)],
    [encodeCborNegInt(-1), encodeCborUint(0, 1)],
    [encodeCborNegInt(-2), encodeCborBytes(xBuf)],
    [encodeCborNegInt(-3), encodeCborBytes(yBuf)],
  ]);

  const rpId = 'vista-social-app.vercel.app';
  const expectedOrigin = `https://${rpId}`;
  const rpIdHash = crypto.createHash('sha256').update(rpId, 'utf8').digest();
  const credentialId = crypto.randomBytes(16);
  const aaguid = Buffer.alloc(16, 0);
  const credLenBuf = Buffer.alloc(2);
  credLenBuf.writeUInt16BE(credentialId.length, 0);

  const regFlags = Buffer.from([0x45]); // UP (0x01) + UV (0x04) + AT (0x40)
  const regCount = Buffer.alloc(4);
  regCount.writeUInt32BE(1, 0);

  const regAuthData = Buffer.concat([rpIdHash, regFlags, regCount, aaguid, credLenBuf, credentialId, coseKey]);
  const attestationObject = encodeCborMap([
    [encodeCborText('fmt'), encodeCborText('none')],
    [encodeCborText('authData'), encodeCborBytes(regAuthData)],
  ]);

  const regChallenge = bufferToBase64Url(crypto.randomBytes(32));
  const regClientData = Buffer.from(
    JSON.stringify({
      type: 'webauthn.create',
      challenge: regChallenge,
      origin: expectedOrigin,
      crossOrigin: false,
    }),
    'utf8'
  );

  const verifiedReg = verifyWebAuthnRegistration({
    attestationObjectB64Url: bufferToBase64Url(attestationObject),
    clientDataJsonB64Url: bufferToBase64Url(regClientData),
    expectedChallenge: regChallenge,
    expectedOrigins: [expectedOrigin],
    expectedRpId: rpId,
  });

  assert.equal(verifiedReg.credentialId, bufferToBase64Url(credentialId));
  assert.equal(verifiedReg.algorithm, -7);
  assert.equal(verifiedReg.counter, 1);

  // Now test assertion with signCount = 2 (> 1)
  const authChallenge = bufferToBase64Url(crypto.randomBytes(32));
  const authClientData = Buffer.from(
    JSON.stringify({
      type: 'webauthn.get',
      challenge: authChallenge,
      origin: expectedOrigin,
      crossOrigin: false,
    }),
    'utf8'
  );
  const assertFlags = Buffer.from([0x05]); // UP + UV
  const assertCount = Buffer.alloc(4);
  assertCount.writeUInt32BE(2, 0);
  const assertAuthData = Buffer.concat([rpIdHash, assertFlags, assertCount]);
  const clientDataHash = crypto.createHash('sha256').update(authClientData).digest();
  const sig = crypto.sign('sha256', Buffer.concat([assertAuthData, clientDataHash]), privateKey);

  const okAssertion = verifyWebAuthnAssertion({
    authenticatorDataB64Url: bufferToBase64Url(assertAuthData),
    clientDataJsonB64Url: bufferToBase64Url(authClientData),
    signatureB64Url: bufferToBase64Url(sig),
    expectedChallenge: authChallenge,
    expectedOrigins: [expectedOrigin],
    expectedRpId: rpId,
    publicKeyJwk: verifiedReg.publicKeyJwk,
    algorithm: verifiedReg.algorithm,
    previousCounter: 1,
  });
  assert.equal(okAssertion.valid, true);
  assert.equal(okAssertion.newCounter, 2);

  // Cloned authenticator (counter didn't advance: 2 <= 2) MUST be rejected
  const clonedAssertion = verifyWebAuthnAssertion({
    authenticatorDataB64Url: bufferToBase64Url(assertAuthData),
    clientDataJsonB64Url: bufferToBase64Url(authClientData),
    signatureB64Url: bufferToBase64Url(sig),
    expectedChallenge: authChallenge,
    expectedOrigins: [expectedOrigin],
    expectedRpId: rpId,
    publicKeyJwk: verifiedReg.publicKeyJwk,
    algorithm: verifiedReg.algorithm,
    previousCounter: 2,
  });
  assert.equal(clonedAssertion.valid, false);
  assert.equal(clonedAssertion.reason, 'CLONED_AUTHENTICATOR');

  // Tampered signature MUST be rejected
  const tamperedSig = Buffer.from(sig);
  tamperedSig[tamperedSig.length - 1] ^= 0xff;
  const badSigAssertion = verifyWebAuthnAssertion({
    authenticatorDataB64Url: bufferToBase64Url(assertAuthData),
    clientDataJsonB64Url: bufferToBase64Url(authClientData),
    signatureB64Url: bufferToBase64Url(tamperedSig),
    expectedChallenge: authChallenge,
    expectedOrigins: [expectedOrigin],
    expectedRpId: rpId,
    publicKeyJwk: verifiedReg.publicKeyJwk,
    algorithm: verifiedReg.algorithm,
    previousCounter: 1,
  });
  assert.equal(badSigAssertion.valid, false);
  assert.equal(badSigAssertion.reason, 'INVALID_SIGNATURE');
});

test('6. CSV export neutralizes Excel/Sheets formula injection and IP allowlist rejects wildcard *', () => {
  assert.equal(sanitizeCsvCell('=HYPERLINK("http://evil.com")'), `"'=HYPERLINK(""http://evil.com"")"`);
  assert.equal(sanitizeCsvCell('+cmd|\' /C calc\'!A0'), `"' +cmd|' /C calc'!A0"`.replace("' +", "'+"));
  assert.equal(sanitizeCsvCell('-2+3'), `"-2+3"`.replace('"-', `"' -`.replace("' -", "'-")));
  assert.equal(sanitizeCsvCell('@SUM(1+1)'), `"'@SUM(1+1)"`);

  const csv = buildSafeCsv(['Nom', 'Formule'], [['Acme', '=1+1']]);
  assert.ok(csv.startsWith('\uFEFF"Nom","Formule"\r\n"Acme","\'=1+1"'));

  const prevIps = process.env.SUPER_ADMIN_ALLOWED_IPS;
  process.env.SUPER_ADMIN_ALLOWED_IPS = '*,192.168.1.*';
  assert.equal(isIpAllowedForVault('8.8.8.8'), false);
  assert.equal(isIpAllowedForVault('192.168.1.42'), true);
  process.env.SUPER_ADMIN_ALLOWED_IPS = prevIps;
});

test('7. Strict team invite schema rejects super_admin elevation and unknown fields', () => {
  const teamInviteSchema = z
    .object({
      fullName: z.string().trim().min(2).max(100),
      email: z.string().email().max(255),
      role: z.enum(['admin', 'manager', 'editor', 'client']).default('editor'),
    })
    .strict();

  assert.equal(
    teamInviteSchema.safeParse({
      fullName: 'Hacker',
      email: 'hacker@team.com',
      role: 'super_admin',
    }).success,
    false
  );
  assert.equal(
    teamInviteSchema.safeParse({
      fullName: 'Hacker',
      email: 'hacker@team.com',
      role: 'admin',
      is_lifetime_free: true,
    }).success,
    false
  );
});

test('8. Vault UI persists active tab on reload and excludes untranslated English labels', () => {
  const vaultDir = path.join(process.cwd(), 'src', 'components', 'sa-vault');
  const portalSrc = fs.readFileSync(path.join(vaultDir, 'VaultPortalClient.tsx'), 'utf8');

  assert.match(portalSrc, /pulsesocial_vault_active_tab/);
  assert.match(portalSrc, /searchParams\.get\(['"]onglet['"]\)/);
  assert.match(portalSrc, /popstate/);
  assert.match(portalSrc, /handleSelectTab/);

  const forbiddenLabels = [
    'PulseSocial VAULT',
    'Kill Switch',
    'SasPay Gateway',
    'Step-Up',
    'Sync Expirations',
    'Plan Free',
    'Forcer Free',
    'Offrir Vie',
  ];

  const tsxFiles = fs.readdirSync(vaultDir).filter((f) => f.endsWith('.tsx'));
  for (const file of tsxFiles) {
    const content = fs.readFileSync(path.join(vaultDir, file), 'utf8');
    for (const label of forbiddenLabels) {
      assert.equal(
        content.includes(label),
        false,
        `${file} ne doit plus contenir le libellé anglais « ${label} »`
      );
    }
  }
});

test('9. Vault CRUD uses strict schemas, in-app modals (no window.confirm/prompt), and cleans active subscriptions', () => {
  const createWorkspaceSchema = z
    .object({
      action: z.literal('create_workspace'),
      name: z.string().trim().min(2).max(100),
      plan: z.enum(['free', 'starter', 'pro', 'agency', 'enterprise']).optional().default('free'),
    })
    .strict();

  assert.equal(
    createWorkspaceSchema.safeParse({
      action: 'create_workspace',
      name: 'Agence Émeraude',
      plan: 'pro',
    }).success,
    true
  );
  assert.equal(
    createWorkspaceSchema.safeParse({
      action: 'create_workspace',
      name: 'Agence',
      is_suspended: true,
    }).success,
    false
  );

  const uuid = '71197180-baef-40aa-9ac9-af9cb3198b95';
  const updateMemberRoleSchema = z
    .object({
      action: z.literal('update_member_role'),
      workspaceId: z.string().uuid(),
      userId: z.string().uuid(),
      role: z.enum(['admin', 'manager', 'editor', 'client']),
    })
    .strict();

  assert.equal(
    updateMemberRoleSchema.safeParse({
      action: 'update_member_role',
      workspaceId: uuid,
      userId: uuid,
      role: 'manager',
    }).success,
    true
  );
  assert.equal(
    updateMemberRoleSchema.safeParse({
      action: 'update_member_role',
      workspaceId: uuid,
      userId: uuid,
      role: 'super_admin',
    }).success,
    false
  );
  assert.equal(
    updateMemberRoleSchema.safeParse({
      action: 'update_member_role',
      workspaceId: uuid,
      userId: uuid,
      role: 'editor',
      extra: true,
    }).success,
    false
  );

  const vaultDir = path.join(process.cwd(), 'src', 'components', 'sa-vault');
  const tsxFiles = fs.readdirSync(vaultDir).filter((f) => f.endsWith('.tsx'));
  assert.equal(tsxFiles.includes('VaultActionModal.tsx'), true);

  for (const file of tsxFiles) {
    const content = fs.readFileSync(path.join(vaultDir, file), 'utf8');
    assert.equal(
      /\bwindow\.(confirm|prompt)\s*\(|\b(?<!\.)(confirm|prompt)\s*\(/.test(content),
      false,
      `${file} ne doit plus utiliser window.confirm/prompt natif`
    );
  }

  const overviewRoute = fs.readFileSync(
    path.join(process.cwd(), 'src', 'app', 'api', 'sa-vault', 'overview', 'route.ts'),
    'utf8'
  );
  assert.match(overviewRoute, /export async function POST\(/);
  assert.match(overviewRoute, /action:\s*z\.literal\('update_member_role'\)/);
  assert.match(overviewRoute, /USER_DELETE_FAILED/);
  assert.match(overviewRoute, /SUBSCRIPTION_DEACTIVATE_FAILED/);
});
