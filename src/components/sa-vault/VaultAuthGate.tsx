'use client';

import React, { useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Fingerprint,
  KeyRound,
  Loader2,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  ServerRequestOptions,
  getPasskeyAssertion,
  isWebAuthnSupported,
} from './webauthn-browser';

export interface VaultStatusInfo {
  initialized: boolean;
  authenticated: boolean;
  hasPasskey: boolean;
  requireBothMfa: boolean;
  pinnedOwnerConfigured: boolean;
  bootstrapTokenConfigured: boolean;
  lockedUntil: string | null;
}

interface VaultAuthGateProps {
  vaultSlug: string;
  status: VaultStatusInfo;
  onAuthenticated: () => void;
}

function collectDeviceSignals() {
  if (typeof window === 'undefined') return undefined;
  let installId = '';
  try {
    installId = localStorage.getItem('pulsesocial_sa_device_id') || '';
    if (!installId) {
      installId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
      localStorage.setItem('pulsesocial_sa_device_id', installId);
    }
  } catch {
    // ignore storage errors
  }
  return {
    screenResolution: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || '',
    language: navigator.language || '',
    platform: navigator.platform || '',
    hardwareConcurrency: navigator.hardwareConcurrency || undefined,
    touchPoints: navigator.maxTouchPoints ?? 0,
    ...(installId ? { clientInstallId: installId } : {}),
  };
}

export function VaultAuthGate({ vaultSlug, status, onAuthenticated }: VaultAuthGateProps) {
  // Bootstrap state
  const [bootStep, setBootStep] = useState<'form' | 'totp' | 'codes'>('form');
  const [bootstrapToken, setBootstrapToken] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [masterPassphrase, setMasterPassphrase] = useState('');
  const [qrSvg, setQrSvg] = useState('');
  const [manualSecret, setManualSecret] = useState('');
  const [bootTotp, setBootTotp] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [copiedCodes, setCopiedCodes] = useState(false);

  // Login state
  const [loginStage, setLoginStage] = useState<'password' | 'mfa'>('password');
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassphrase, setLoginPassphrase] = useState('');
  const [challengeId, setChallengeId] = useState('');
  const [webauthnOptions, setWebauthnOptions] = useState<ServerRequestOptions | null>(null);
  const [requireBothMfa, setRequireBothMfa] = useState(false);
  const [hasPasskeyChallenge, setHasPasskeyChallenge] = useState(false);
  const [useRecoveryMode, setUseRecoveryMode] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryInput, setRecoveryInput] = useState('');
  const [passkeyDonePayload, setPasskeyDonePayload] = useState<{
    credentialId: string;
    authenticatorData: string;
    clientDataJSON: string;
    signature: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passphraseRules = [
    { label: '14+ caractères', ok: masterPassphrase.length >= 14 },
    { label: 'Majuscule (A-Z)', ok: /[A-Z]/.test(masterPassphrase) },
    { label: 'Minuscule (a-z)', ok: /[a-z]/.test(masterPassphrase) },
    { label: 'Chiffre (0-9)', ok: /[0-9]/.test(masterPassphrase) },
    { label: 'Symbole (!@#...)', ok: /[^a-zA-Z0-9]/.test(masterPassphrase) },
  ];

  // BOOTSTRAP STEP 1
  const handleBootstrapInit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/sa-vault/auth/bootstrap', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sa-gate': vaultSlug,
        },
        body: JSON.stringify({
          step: 'init',
          bootstrapToken: bootstrapToken.trim(),
          ownerEmail: ownerEmail.trim().toLowerCase(),
          masterPassphrase,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setQrSvg(data.qrSvg || '');
        setManualSecret(data.manualSecret || '');
        setBootStep('totp');
      } else {
        setError(data?.error || 'Échec lors de l’initialisation.');
      }
    } catch {
      setError('Erreur réseau.');
    } finally {
      setBusy(false);
    }
  };

  // BOOTSTRAP STEP 2
  const handleBootstrapConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/sa-vault/auth/bootstrap', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sa-gate': vaultSlug,
        },
        body: JSON.stringify({
          step: 'confirm',
          bootstrapToken: bootstrapToken.trim(),
          totpCode: bootTotp.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setRecoveryCodes(data.recoveryCodes || []);
        setBootStep('codes');
      } else {
        setError(data?.error || 'Code Authenticator invalide.');
      }
    } catch {
      setError('Erreur réseau.');
    } finally {
      setBusy(false);
    }
  };

  // LOGIN STAGE 1
  const handlePasswordStage = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/sa-vault/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sa-gate': vaultSlug,
        },
        body: JSON.stringify({
          stage: 'password',
          email: loginEmail.trim().toLowerCase(),
          masterPassphrase: loginPassphrase,
          deviceSignals: collectDeviceSignals(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setChallengeId(data.challengeId);
        setHasPasskeyChallenge(Boolean(data.hasPasskey));
        setRequireBothMfa(Boolean(data.requireBothMfa));
        setWebauthnOptions(data.webauthnOptions || null);
        setPasskeyDonePayload(null);
        setLoginStage('mfa');
      } else {
        setError(data?.error || 'Identifiants refusés.');
      }
    } catch {
      setError('Erreur réseau.');
    } finally {
      setBusy(false);
    }
  };

  // LOGIN STAGE 2: Passkey click
  const handlePasskeyAuth = async () => {
    if (!webauthnOptions) return;
    setBusy(true);
    setError(null);
    try {
      const assertion = await getPasskeyAssertion(webauthnOptions);
      if (requireBothMfa && totpCode.trim().length !== 6) {
        setPasskeyDonePayload(assertion);
        setBusy(false);
        return;
      }
      await submitMfaVerify({ webauthn: assertion, totpCode: totpCode.trim() || undefined });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec de la vérification biométrique.');
      setBusy(false);
    }
  };

  const submitMfaVerify = async (opts: {
    totpCode?: string;
    recoveryCode?: string;
    webauthn?: {
      credentialId: string;
      authenticatorData: string;
      clientDataJSON: string;
      signature: string;
    };
  }) => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch('/api/sa-vault/auth/login', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sa-gate': vaultSlug,
        },
        body: JSON.stringify({
          stage: 'verify_mfa',
          challengeId,
          ...(opts.totpCode ? { totpCode: opts.totpCode } : {}),
          ...(opts.recoveryCode ? { recoveryCode: opts.recoveryCode } : {}),
          ...(opts.webauthn ? { webauthn: opts.webauthn } : {}),
          deviceSignals: collectDeviceSignals(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onAuthenticated();
      } else {
        setError(data?.error || 'Validation MFA refusée.');
      }
    } catch {
      setError('Erreur réseau lors de la vérification MFA.');
    } finally {
      setBusy(false);
    }
  };

  const handleMfaFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (useRecoveryMode) {
      await submitMfaVerify({
        recoveryCode: recoveryInput.trim(),
        ...(passkeyDonePayload ? { webauthn: passkeyDonePayload } : {}),
      });
      return;
    }
    await submitMfaVerify({
      totpCode: totpCode.trim(),
      ...(passkeyDonePayload ? { webauthn: passkeyDonePayload } : {}),
    });
  };

  return (
    <div className="min-h-screen bg-[#070B14] flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-lg rounded-3xl bg-[#0F172A] border border-slate-800 shadow-2xl shadow-violet-950/30 overflow-hidden">
        {/* Top Security Banner */}
        <div className="px-6 py-5 bg-slate-950/90 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-violet-600/20 border border-violet-500/40 flex items-center justify-center text-violet-400">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold font-fredoka text-white tracking-tight">
                Coffre Super-Administrateur Sécurisé
              </h1>
              <p className="text-[11px] text-slate-400">
                Périmètre isolé • Aucun accès membre / équipe
              </p>
            </div>
          </div>
          <span className="px-2.5 py-1 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30">
            ISOLÉ
          </span>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
              <span>{error}</span>
            </div>
          )}

          {/* CASE A: INITIAL BOOTSTRAP */}
          {!status.initialized && (
            <>
              {!status.bootstrapTokenConfigured && (
                <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200 space-y-1">
                  <p className="font-bold">Configuration serveur requise</p>
                  <p className="text-amber-200/80">
                    Définissez <code className="font-mono">SUPER_ADMIN_BOOTSTRAP_TOKEN</code> dans les variables d’environnement pour sceller le coffre pour la première fois.
                  </p>
                </div>
              )}

              {bootStep === 'form' && (
                <form onSubmit={handleBootstrapInit} className="space-y-4">
                  <div className="p-3.5 rounded-2xl bg-violet-500/10 border border-violet-500/25 text-xs text-violet-200">
                    <strong>Scellement initial (usage unique)</strong> — Créez votre phrase secrète maître dédiée, totalement distincte de votre mot de passe PulseSocial.
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Jeton d’initialisation (SUPER_ADMIN_BOOTSTRAP_TOKEN)
                    </label>
                    <input
                      type="password"
                      required
                      value={bootstrapToken}
                      onChange={(e) => setBootstrapToken(e.target.value)}
                      placeholder="Collez le jeton serveur..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs font-mono focus:outline-none focus:border-violet-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      E-mail propriétaire verrouillé
                    </label>
                    <input
                      type="email"
                      required
                      value={ownerEmail}
                      onChange={(e) => setOwnerEmail(e.target.value)}
                      placeholder="proprietaire@domaine.com"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Phrase secrète maître dédiée
                    </label>
                    <input
                      type="password"
                      required
                      value={masterPassphrase}
                      onChange={(e) => setMasterPassphrase(e.target.value)}
                      placeholder="Min. 14 caractères complexes..."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
                    />
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5 mt-2">
                      {passphraseRules.map((r) => (
                        <span
                          key={r.label}
                          className={`text-[10px] px-2 py-1 rounded-lg border ${
                            r.ok
                              ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                              : 'bg-slate-900 border-slate-800 text-slate-500'
                          }`}
                        >
                          {r.ok ? '✓ ' : '• '}
                          {r.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={busy || passphraseRules.some((r) => !r.ok)}
                    className="w-full py-3 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow-lg shadow-violet-600/25 cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                    <span>Générer la clé d’authentification</span>
                  </button>
                </form>
              )}

              {bootStep === 'totp' && (
                <form onSubmit={handleBootstrapConfirm} className="space-y-4">
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Scannez ce code QR avec votre <strong>application d’authentification</strong> (Google Authenticator ou Authy), puis saisissez le code à 6 chiffres pour sceller définitivement le coffre.
                  </p>
                  <div className="flex flex-col items-center gap-3 p-4 rounded-2xl bg-white">
                    <div
                      className="w-44 h-44 flex items-center justify-center"
                      dangerouslySetInnerHTML={{ __html: qrSvg }}
                    />
                    <code className="text-[11px] font-mono text-slate-800 bg-slate-100 px-3 py-1 rounded-lg select-all">
                      {manualSecret}
                    </code>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Code Authenticator à 6 chiffres
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      required
                      maxLength={6}
                      value={bootTotp}
                      onChange={(e) => setBootTotp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="000000"
                      className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono text-center tracking-[0.35em] text-base focus:outline-none focus:border-violet-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy || bootTotp.length !== 6}
                    className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                    <span>Valider et Sceller le Coffre</span>
                  </button>
                </form>
              )}

              {bootStep === 'codes' && (
                <div className="space-y-4">
                  <div className="p-4 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 space-y-1">
                    <p className="font-bold">Coffre scellé avec succès !</p>
                    <p>
                      Sauvegardez ces <strong>8 codes de secours à usage unique</strong> hors-ligne. Ils ne seront plus jamais affichés. Pensez aussi à retirer <code className="font-mono">SUPER_ADMIN_BOOTSTRAP_TOKEN</code> de Vercel.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2 p-4 rounded-2xl bg-slate-950 border border-slate-800 font-mono text-xs text-amber-300">
                    {recoveryCodes.map((c) => (
                      <div key={c} className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-center">
                        {c}
                      </div>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(recoveryCodes.join('\n'));
                      setCopiedCodes(true);
                    }}
                    className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>{copiedCodes ? 'Codes copiés !' : 'Copier tous les codes'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.location.reload()}
                    className="w-full py-3 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer"
                  >
                    Passer à la connexion sécurisée
                  </button>
                </div>
              )}
            </>
          )}

          {/* CASE B: NORMAL ZERO-TRUST LOGIN */}
          {status.initialized && (
            <>
              {status.lockedUntil && (
                <div className="p-3.5 rounded-2xl bg-rose-500/15 border border-rose-500/40 text-xs text-rose-200">
                  Verrouillage actif jusqu’à{' '}
                  <strong>{new Date(status.lockedUntil).toLocaleTimeString('fr-FR')}</strong> suite à des tentatives échouées.
                </div>
              )}

              {loginStage === 'password' && (
                <form onSubmit={handlePasswordStage} className="space-y-4">
                  <div className="flex items-center gap-2 text-[11px] text-slate-400">
                    <span className="px-2 py-0.5 rounded-full bg-violet-500/20 text-violet-300 font-bold">
                      Étape 1/2
                    </span>
                    <span>Identité propriétaire &amp; Phrase secrète maître</span>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      E-mail propriétaire
                    </label>
                    <input
                      type="email"
                      required
                      autoComplete="username"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      placeholder="proprietaire@domaine.com"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Phrase secrète maître du coffre
                    </label>
                    <input
                      type="password"
                      required
                      autoComplete="current-password"
                      value={loginPassphrase}
                      onChange={(e) => setLoginPassphrase(e.target.value)}
                      placeholder="••••••••••••••"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy || Boolean(status.lockedUntil)}
                    className="w-full py-3 rounded-2xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow-lg shadow-violet-600/25 cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Lock className="w-4 h-4" />}
                    <span>Continuer vers la double vérification</span>
                  </button>
                </form>
              )}

              {loginStage === 'mfa' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between text-[11px] text-slate-400">
                    <div className="flex items-center gap-2">
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 font-bold">
                        Étape 2/2
                      </span>
                      <span>
                        {requireBothMfa
                          ? 'Double vérification obligatoire : Biométrie + Application'
                          : 'Vérification biométrique ou par application'}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setLoginStage('password');
                        setError(null);
                      }}
                      className="text-slate-400 hover:text-white underline cursor-pointer"
                    >
                      Retour
                    </button>
                  </div>

                  {hasPasskeyChallenge && webauthnOptions && isWebAuthnSupported() && (
                    <button
                      type="button"
                      onClick={handlePasskeyAuth}
                      disabled={busy || Boolean(passkeyDonePayload)}
                      className={`w-full py-3 px-4 rounded-2xl text-xs font-bold flex items-center justify-center gap-2.5 cursor-pointer transition-all ${
                        passkeyDonePayload
                          ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                          : 'bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white shadow-lg shadow-violet-600/25'
                      }`}
                    >
                      <Fingerprint className="w-4 h-4" />
                      <span>
                        {passkeyDonePayload
                          ? '✓ Clé biométrique validée — Saisissez le code ci-dessous'
                          : 'Déverrouiller par empreinte ou reconnaissance faciale'}
                      </span>
                    </button>
                  )}

                  <form onSubmit={handleMfaFormSubmit} className="space-y-3">
                    {!useRecoveryMode ? (
                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                          Code de l’application d’authentification (6 chiffres)
                        </label>
                        <div className="relative">
                          <KeyRound className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            required
                            value={totpCode}
                            onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="000000"
                            className="w-full pl-10 pr-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono text-center tracking-[0.35em] text-base focus:outline-none focus:border-violet-500"
                          />
                        </div>
                      </div>
                    ) : (
                      <div>
                        <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                          Code de secours à usage unique
                        </label>
                        <input
                          type="text"
                          required
                          value={recoveryInput}
                          onChange={(e) => setRecoveryInput(e.target.value.toUpperCase())}
                          placeholder="XXXX-XXXX-XXXX"
                          className="w-full px-4 py-3 rounded-xl bg-slate-950 border border-slate-700 text-amber-300 font-mono text-center tracking-widest text-sm focus:outline-none focus:border-violet-500"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={
                        busy ||
                        (requireBothMfa && !passkeyDonePayload) ||
                        (!useRecoveryMode && totpCode.length !== 6) ||
                        (useRecoveryMode && recoveryInput.trim().length < 10)
                      }
                      className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50 flex items-center justify-center gap-2"
                    >
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                      <span>Ouvrir le Coffre Super-Admin</span>
                    </button>

                    <div className="text-center">
                      <button
                        type="button"
                        onClick={() => {
                          setUseRecoveryMode((p) => !p);
                          setError(null);
                        }}
                        className="text-[11px] text-slate-400 hover:text-violet-300 underline cursor-pointer"
                      >
                        {useRecoveryMode
                          ? 'Utiliser l’application d’authentification'
                          : 'Téléphone perdu ? Utiliser un code de secours'}
                      </button>
                    </div>
                  </form>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
