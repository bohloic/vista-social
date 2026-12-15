# PulseSocial — Guide Agent & Règles d'Architecture

Plateforme SaaS B2B de Community Management, Social Selling & Facturation Mobile Money (Afrique de l'Ouest / XOF).

## 1. Principes d'Architecture & Sécurité

- **Auth & Session** : Cookie HttpOnly `pulsesocial_session` signé HMAC-SHA256 (Web Crypto à l'Edge) + Supabase Auth.
- **Défense en profondeur** : `requireUser` + `requireWorkspaceRole` sur 100 % des routes `/api/*` protégées. Dériver toujours `workspace_id` de la session (anti-BOLA/IDOR).
- **Base de données & RLS** : RLS obligatoire sur toutes les tables via `supabase/migrations/`. Chiffrement AES-256-GCM des tokens sociaux au repos.
- **Paiements** : SasPay (`https://api.saspay.me/api/v1` — Checkout Sessions & Softpay avec `Idempotency-Key`, vérification `GET /payments/{id}/verify/` uniquement `SUCCESS`) + Webhooks SasPay HMAC-SHA256 (`X-Webhook-Signature` sur `${timestamp}.${rawBody}`, fenêtre 300s, `timingSafeEqual`).
- **Copilote IA (Gemini 2.0 Flash)** : Clé injectée via header `x-goog-api-key` (jamais d'URL param), validation Zod stricte des sorties.

## 2. PWA & Optimisations Mobiles

- **Service Worker (`public/sw.js`)** :
  - `NetworkFirst` avec fallback `/offline.html` pour la navigation.
  - `NetworkOnly` pour `/api/*`, mutations et RSC (`_next/data`, `*.rsc`).
  - `CacheFirst` pour les assets statiques hashés (`/_next/static/*`).
- **Responsive Strict** : 320px à 1440px+, zéro débordement horizontal, zones tactiles ≥ 44×44px, safe-area insets.
- **Ressources & Raccourcis** : `Alt + M` (Microphone / Vocal), `Alt + P` (Nouveau Post), `Alt + K` (Recherche).

## 3. Commandes de Validation (CI / Pré-Déploiement)

```bash
npm run check:secrets   # Contrôle fuite de secrets (.env / clés)
npm test                # 43 tests unitaires et d'intégration
npm run test:security   # 16 tests de sécurité RLS & API
npx tsc --noEmit        # Vérification TypeScript stricte
npm run build           # Compilation de production Next.js
```

## 4. Règle Anti-Gaspillage de Tokens

- Ne jamais lire `node_modules/`, `pnpm-lock.yaml`, `.next/` ni les fichiers générés.
- Utiliser des recherches ciblées (`grep`, `find`) et des lectures partielles de lignes.
- Privilégier les exécutions groupées et des rapports de synthèse concis.
- **Aucune vérification navigateur post-déploiement automatique** : ne jamais lancer de sous-agent navigateur Chrome ni d'enregistrement vidéo après un déploiement sauf demande explicite de l'utilisateur (seule une sonde légère `/api/health` reste autorisée).

## 5. Rappels Lancement & Coûts Repoussés

- Consulter [docs/DEFERRED_LAUNCH_CHECKLIST.md](docs/DEFERRED_LAUNCH_CHECKLIST.md) lors des revues ou jalons majeurs pour rappeler proactivement à l'utilisateur les éléments différés (achat d'un nom de domaine pour débloquer l'envoi Resend vers des tiers + `support@` + Broadcasts, bascule SasPay `sk_live_...`, et seuils des plans gratuits).

## 6. Déploiement Automatique Post-Vérification (CLI)

- **Pipeline systématique en fin de tâche** : une fois les modifications terminées et 100 % des validations de la section 3 réussies (`check:secrets`, `npm test`, `npm run test:security`, `npx tsc --noEmit`, `npm run build`), exécuter automatiquement via CLI sans attendre de relance :
  1. **Migrations Supabase** (si de nouvelles migrations existent dans `supabase/migrations/`) : `npx supabase db push --linked --include-all`.
  2. **GitHub** : vérifier `git status -s` (aucun `.env` / secret), puis `git add -A`, `git commit -m "..."` et `git -c http.sslBackend=openssl push` (le backend `openssl` évite `schannel: SEC_E_UNTRUSTED_ROOT` sur Windows tout en gardant TLS strict).
  3. **Vercel Production** : `vercel --prod --yes`.
  4. **Sonde santé (Gate 7)** : vérifier `https://vista-social-app.vercel.app/api/health` en HTTP 200 via `node` `fetch(...)` (sans lancer de sous-agent navigateur Chrome).

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
