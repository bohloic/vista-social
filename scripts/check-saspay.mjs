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

let warnings = 0;
let failures = 0;

console.log('🔍 Vérification de la configuration SasPay (https://api.saspay.me/api/v1)...');

if (!apiKey) {
  console.warn('⚠️  SASPAY_API_KEY absente (mode test non configuré localement).');
  warnings++;
} else if (apiKey.startsWith('sk_test_')) {
  console.log('✅ SASPAY_API_KEY présente (environnement sandbox sk_test_***).');
} else if (apiKey.startsWith('sk_live_')) {
  console.log('✅ SASPAY_API_KEY présente (environnement production sk_live_***).');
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

try {
  const countriesRes = await fetch('https://api.saspay.me/api/v1/countries/', {
    signal: AbortSignal.timeout(10000),
  });
  const countriesJson = await countriesRes.json().catch(() => ({}));
  if (countriesRes.ok && countriesJson?.success && Array.isArray(countriesJson.data)) {
    const activeCount = countriesJson.data.filter((c) => c.is_active).length;
    console.log(`✅ Connectivité API SasPay OK (/countries/ : ${activeCount} pays actifs).`);
  } else {
    console.warn(`⚠️  /countries/ a répondu HTTP ${countriesRes.status}.`);
    warnings++;
  }
} catch (err) {
  console.warn(
    `⚠️  Impossible de joindre https://api.saspay.me/api/v1/countries/ (${err instanceof Error ? err.message : 'erreur réseau'}).`
  );
  warnings++;
}

if (apiKey.startsWith('sk_test_') || apiKey.startsWith('sk_live_')) {
  try {
    const ratesRes = await fetch('https://api.saspay.me/api/v1/pricing/my-rates/', {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000),
    });
    if (ratesRes.ok) {
      console.log('✅ Authentification SASPAY_API_KEY validée via /pricing/my-rates/.');
    } else if (ratesRes.status === 401 || ratesRes.status === 403) {
      console.error(`❌ Clé SASPAY_API_KEY rejetée par /pricing/my-rates/ (HTTP ${ratesRes.status}).`);
      failures++;
    } else {
      console.warn(`⚠️  /pricing/my-rates/ a répondu HTTP ${ratesRes.status}.`);
      warnings++;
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
