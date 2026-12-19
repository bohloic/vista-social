# PulseSocial — Checklist des Éléments Repoussés (Coûts / Domaine)

Cette liste regroupe les améliorations volontairement différées pour le lancement à moindre coût (2 premiers mois), à rappeler périodiquement lors des revues projet ou étapes de mise en production.

## 1. Nom de domaine personnalisé (~10–15 $/an) — PRIORITAIRE AVANT OUVERTURE PUBLIQUE
- **Situation actuelle :** L'application tourne sur le domaine gratuit `https://vista-social-app.vercel.app` et les e-mails utilisent l'expéditeur de test `PulseSocial <onboarding@resend.dev>`.
- **Impact actuel :** `onboarding@resend.dev` est limité par Resend à l'envoi vers votre **propre adresse e-mail du compte Resend** (les utilisateurs externes ne recevront pas leurs codes OTP/reçus tant qu'un domaine n'est pas vérifié).
- **Ce que l'achat d'un domaine (ex. `pulsesocial.app` / sous-domaine `mail.pulsesocial.app`) débloque immédiatement :**
  1. Vérification du domaine sur Resend + enregistrements **SPF / DKIM / DMARC** (envoi autorisé vers **tous** les utilisateurs).
  2. Passage de `EMAIL_FROM` à `PulseSocial <no-reply@mail.votredomaine.com>`.
  3. Activation de la **boîte de réception entrante `support@...`** (jusqu'à **3 inboxes gratuites** sur Resend Free dès que le domaine est vérifié).
  4. Envoi de **campagnes Marketing / Broadcasts** sur le segment `PulseSocial Utilisateurs` (gratuit jusqu'à **1 000 contacts/mois** sur Resend Free dès domaine vérifié).
  5. Configuration optionnelle du **SMTP Supabase Auth** (`smtp.resend.com`, port `465`) si vous souhaitez aussi utiliser les e-mails natifs de Supabase.

### Écran Google OAuth (« PulseSocial » au lieu de `vista-social-app.vercel.app`)
- **Pourquoi l'URL s'affiche actuellement :** sur `accounts.google.com`, Google ignore les balises HTML du site et affiche le nom configuré dans **Google Cloud Console → Google Auth Platform → Branding**. Tant que l'application est en mode test ou sur un domaine partagé `*.vercel.app` non vérifié dans Google Search Console, Google affiche l'URL `vista-social-app.vercel.app` par sécurité.
- **Configuration à effectuer (hors code) :**
  1. Ouvrir **Google Cloud Console** → **Google Auth Platform** → **Branding** → définir **Nom de l'application** = `PulseSocial`, importer le logo, et renseigner l'e-mail d'assistance.
  2. Renseigner **Page d'accueil**, **Politique de confidentialité** (`/confidentialite`) et **Conditions d'utilisation** (`/cgu`).
  3. Ajouter votre domaine personnalisé (une fois acheté) dans **Domaines autorisés** et valider sa propriété dans **Google Search Console**.
  4. Passer l'écran de consentement en **En production** (et soumettre la validation de marque Google si nécessaire).

## 2. Passage de SasPay en mode Live (`sk_live_...`)
- **Situation actuelle :** Clé Sandbox `sk_test_...` (`https://sandbox-api.saspay.me/api/v1`). Aucun coût fixe mensuel (commissions à la transaction uniquement).
- **Action au lancement commercial :** Remplacer `SASPAY_API_KEY` et `SASPAY_WEBHOOK_SECRET` dans Vercel Production par les clés Live issues de `app.saspay.me`.

## 3. Seuils des plans gratuits à surveiller après lancement
- **Resend Free (0 $/mois) :** 100 e-mails/jour, 3 000 e-mails/mois (envoyés + reçus), 1 000 contacts Marketing/mois, 3 domaines vérifiés, 3 inboxes.
- **Vercel Hobby (0 $/mois) :** Vérifier les limites de bande passante et d'usage commercial selon les conditions Vercel en vigueur avant monétisation à grande échelle.
- **Supabase Free (0 $/mois) :** Pause possible après 7 jours d'inactivité totale ; 500 Mo de base de données et 50 000 MAU.
