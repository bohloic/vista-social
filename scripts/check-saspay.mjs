import fs from 'node:fs';
import path from 'node:path';

function loadEnvLocal() {
  const envPath = path.join(process.cwd(), '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvLocal();

const apiKey = (process.env.SASPAY_API_KEY || '').trim();
const webhookSecret = (process.env.SASPAY_WEBHOOK_SECRET || '').trim();
const appUrl = (process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || '').trim();
const envOverride = (process.env.SASPAY_API_BASE_URL || '').trim();
const apiBase =
  envOverride && /^https:\/\/[^/\s]+/i.test(envOverride)
    ? envOverride.replace(/\/+$/, '')
    : apiKey.startsWith('sk_test_')
      ? 'https://sandbox-api.saspay.me/api/v1'
      : 'https://api.saspay.me/api/v1';

let warnings = 0;
let failures = 0;

console.log(`🔍 Vérification de la configuration SasPay (${apiBase})...`);

if (!apiKey) {
  console.warn('⚠️  SASPAY_API_KEY absente (mode test non configuré localement).');
  warnings++;
} else if (apiKey.startsWith('sk_test_')) {
  console.log('✅ SASPAY_API_KEY présente (environnement sandbox sk_test_*** -> sandbox-api.saspay.me).');
} else if (apiKey.startsWith('sk_live_')) {
  console.log('✅ SASPAY_API_KEY présente (environnement production sk_live_*** -> api.saspay.me).');
} else {
  console.error('❌ SASPAY_API_KEY invalide : doit commencer par sk_test_ ou sk_live_.');
  failures++;
}

if (!webhookSecret) {
  console.warn('⚠️  SASPAY_WEBHOOK_SECRET absent (requis pour vérifier X-Webhook-Signature).');
  warnings++;
} else {
  console.log(`✅ SASPAY_WEBHOOK_SECRET configuré (${webhookSecret.length} caractères).`);
}

if (!appUrl) {
  console.warn('⚠️  APP_URL / NEXT_PUBLIC_APP_URL absent.');
  warnings++;
} else {
  console.log(`✅ URL publique configurée : ${appUrl}`);
}

const countriesHeaders = apiKey.startsWith('sk_') ? { Authorization: `Bearer ${apiKey}` } : undefined;
try {
  const countriesRes = await fetch(`${apiBase}/countries/`, {
    headers: countriesHeaders,
    signal: AbortSignal.timeout(10000),
  });
  const countriesJson = await countriesRes.json().catch(() => ({}));
  if (countriesRes.ok && countriesJson?.success && Array.isArray(countriesJson.data)) {
    const activeCount = countriesJson.data.filter((c) => c.is_active).length;
    console.log(`✅ Connectivité API SasPay OK (/countries/ : ${activeCount} pays actifs).`);
  } else {
    console.warn(`⚠️  /countries/ sur ${apiBase} a répondu HTTP ${countriesRes.status}.`);
    warnings++;
  }
} catch (err) {
  console.warn(
    `⚠️  Impossible de joindre ${apiBase}/countries/ (${err instanceof Error ? err.message : 'erreur réseau'}).`
  );
  warnings++;
}

if (apiKey.startsWith('sk_test_') || apiKey.startsWith('sk_live_')) {
  try {
    const ratesRes = await fetch(`${apiBase}/pricing/my-rates/`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
    if (ratesRes.ok) {
      console.log('✅ Authentification SASPAY_API_KEY validée via /pricing/my-rates/.');
    } else {
      const errJson = await ratesRes.json().catch(() => ({}));
      const errMsg =
        errJson?.error?.message ||
        errJson?.error?.detail ||
        errJson?.detail ||
        errJson?.message ||
        '';
      const errCode = errJson?.error?.code ? ` [${errJson.error.code}]` : '';
      if (ratesRes.status === 401 || ratesRes.status === 403) {
        console.error(
          `❌ Clé SASPAY_API_KEY rejetée par /pricing/my-rates/ (HTTP ${ratesRes.status}${errCode})${errMsg ? ` : ${errMsg}` : '.'}`
        );
        failures++;
      } else {
        console.warn(
          `⚠️  /pricing/my-rates/ a répondu HTTP ${ratesRes.status}${errMsg ? ` (${errMsg})` : '.'}`
        );
        warnings++;
      }
    }
  } catch (err) {
    console.warn(
      `⚠️  Erreur réseau lors de /pricing/my-rates/ (${err instanceof Error ? err.message : 'erreur'}).`
    );
    warnings++;
  }
}

console.log(`\nRésumé SasPay : ${failures} erreur(s), ${warnings} avertissement(s).`);
if (failures > 0) process.exit(1);
