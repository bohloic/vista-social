'use client';

import React, { useEffect, useState } from 'react';
import { Fingerprint, KeyRound, Loader2, ShieldAlert, X } from 'lucide-react';
import {
  ServerRequestOptions,
  getPasskeyAssertion,
  isWebAuthnSupported,
} from './webauthn-browser';

interface StepUpModalProps {
  open: boolean;
  vaultSlug: string;
  onClose: () => void;
  onVerified: (lastStepUpAt?: string) => void;
}

export function StepUpModal({ open, vaultSlug, onClose, onVerified }: StepUpModalProps) {
  const [loadingChallenge, setLoadingChallenge] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [hasPasskey, setHasPasskey] = useState(false);
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [webauthnOptions, setWebauthnOptions] = useState<ServerRequestOptions | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTotpCode('');
    setError(null);
    setLoadingChallenge(true);
    fetch('/api/sa-vault/auth/step-up', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-sa-gate': vaultSlug,
      },
      body: JSON.stringify({ action: 'challenge' }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (d?.success) {
          setHasPasskey(Boolean(d.hasPasskey));
          setChallengeId(d.challengeId || null);
          setWebauthnOptions(d.webauthnOptions || null);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingChallenge(false));
  }, [open, vaultSlug]);

  if (!open) return null;

  const handleVerifyTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!/^\d{6}$/.test(totpCode.trim())) {
      setError('Saisissez un code d’authentification à 6 chiffres.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch('/api/sa-vault/auth/step-up', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sa-gate': vaultSlug,
        },
        body: JSON.stringify({
          action: 'verify',
          totpCode: totpCode.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onVerified(data.lastStepUpAt);
      } else {
        setError(data?.error || 'Code d’authentification refusé.');
      }
    } catch {
      setError('Erreur réseau lors de la vérification.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyPasskey = async () => {
    if (!webauthnOptions || !challengeId) return;
    setSubmitting(true);
    setError(null);
    try {
      const assertion = await getPasskeyAssertion(webauthnOptions);
      const res = await fetch('/api/sa-vault/auth/step-up', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sa-gate': vaultSlug,
        },
        body: JSON.stringify({
          action: 'verify',
          challengeId,
          webauthn: assertion,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onVerified(data.lastStepUpAt);
      } else {
        setError(data?.error || 'Clé biométrique refusée.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Échec de la vérification biométrique.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-3xl bg-[#0F172A] border border-amber-500/40 shadow-2xl overflow-hidden">
        <div className="px-6 py-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Confirmation de sécurité renforcée</h3>
              <p className="text-[11px] text-slate-400">Validation valable 5 minutes pour les actions sensibles</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white p-1.5 rounded-lg cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 font-medium">
              {error}
            </div>
          )}

          {loadingChallenge ? (
            <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
              <span>Préparation du défi cryptographique...</span>
            </div>
          ) : (
            <>
              {hasPasskey && webauthnOptions && isWebAuthnSupported() && (
                <button
                  type="button"
                  onClick={handleVerifyPasskey}
                  disabled={submitting}
                  className="w-full flex items-center justify-center gap-2.5 py-3 px-4 rounded-2xl bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg shadow-violet-600/20 cursor-pointer disabled:opacity-50"
                >
                  <Fingerprint className="w-4 h-4" />
                  <span>Confirmer par empreinte ou reconnaissance faciale</span>
                </button>
              )}

              <form onSubmit={handleVerifyTotp} className="space-y-3">
                <label className="block text-xs font-semibold text-slate-300">
                  Ou saisissez votre code d’authentification (6 chiffres) :
                </label>
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      inputMode="numeric"
                      autoFocus
                      maxLength={6}
                      placeholder="000000"
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white font-mono tracking-[0.25em] text-sm focus:outline-none focus:border-violet-500"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={submitting || totpCode.length !== 6}
                    className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                  >
                    {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Valider'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
