'use client';

import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Loader2,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import {
  ACQUISITION_SOURCE_OPTIONS,
  AcquisitionSource,
  BUSINESS_TYPE_OPTIONS,
  BusinessType,
  PRIMARY_GOAL_OPTIONS,
  PrimaryGoal,
} from '@/lib/onboarding';

interface OnboardingModalProps {
  open: boolean;
  onClose: () => void;
  onCompleted: () => void;
  initialFirstName?: string;
  initialLastName?: string;
  initialWorkspaceName?: string;
  initialBusinessType?: string;
  initialAcquisitionSource?: string;
  initialPrimaryGoal?: string;
  isSharedWorkspace?: boolean;
  canRenameWorkspace?: boolean;
}

export function OnboardingModal({
  open,
  onClose,
  onCompleted,
  initialFirstName = '',
  initialLastName = '',
  initialWorkspaceName = '',
  initialBusinessType = '',
  initialAcquisitionSource = '',
  initialPrimaryGoal = 'schedule_content',
  isSharedWorkspace = false,
  canRenameWorkspace = true,
}: OnboardingModalProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [firstName, setFirstName] = useState(initialFirstName);
  const [lastName, setLastName] = useState(initialLastName);
  const [workspaceName, setWorkspaceName] = useState(initialWorkspaceName);
  const [businessType, setBusinessType] = useState<BusinessType | ''>(
    (initialBusinessType as BusinessType) || ''
  );
  const [acquisitionSource, setAcquisitionSource] = useState<AcquisitionSource | ''>(
    (initialAcquisitionSource as AcquisitionSource) || ''
  );
  const [primaryGoal, setPrimaryGoal] = useState<PrimaryGoal>(
    (initialPrimaryGoal as PrimaryGoal) || 'schedule_content'
  );
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setStep(1);
      setError(null);
      setFirstName(initialFirstName);
      setLastName(initialLastName);
      setWorkspaceName(initialWorkspaceName);
      setBusinessType((initialBusinessType as BusinessType) || '');
      setAcquisitionSource((initialAcquisitionSource as AcquisitionSource) || '');
      setPrimaryGoal((initialPrimaryGoal as PrimaryGoal) || 'schedule_content');
    }
  }, [
    open,
    initialFirstName,
    initialLastName,
    initialWorkspaceName,
    initialBusinessType,
    initialAcquisitionSource,
    initialPrimaryGoal,
  ]);

  if (!open) return null;

  const handleNext = () => {
    setError(null);
    if (firstName.trim().length < 2) {
      setError('Veuillez renseigner votre prénom (2 caractères min.).');
      return;
    }
    if (lastName.trim().length < 2) {
      setError('Veuillez renseigner votre nom (2 caractères min.).');
      return;
    }
    if (canRenameWorkspace && !isSharedWorkspace && workspaceName.trim().length < 2) {
      setError("Veuillez nommer votre espace de travail (ex: Boutique Awa ou Agence Studio).");
      return;
    }
    setStep(2);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!businessType) {
      setError('Veuillez sélectionner votre profil.');
      return;
    }
    if (!acquisitionSource) {
      setError('Veuillez indiquer où vous avez connu PulseSocial.');
      return;
    }

    setSaving(true);
    try {
      const payload: Record<string, string> = {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        businessType,
        acquisitionSource,
        primaryGoal,
      };
      if (canRenameWorkspace && !isSharedWorkspace && workspaceName.trim().length >= 2) {
        payload.workspaceName = workspaceName.trim();
      }

      const res = await fetch('/api/auth/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        setError(data?.error || 'Impossible d’enregistrer vos informations.');
        return;
      }

      try {
        const cached = localStorage.getItem('pulsesocial_user');
        if (cached) {
          const parsed = JSON.parse(cached);
          const updated = {
            ...parsed,
            firstName: data.profile?.firstName || firstName.trim(),
            lastName: data.profile?.lastName || lastName.trim(),
            fullName: data.profile?.fullName || `${firstName.trim()} ${lastName.trim()}`.trim(),
            businessType: data.profile?.businessType || businessType,
            acquisitionSource: data.profile?.acquisitionSource || acquisitionSource,
            primaryGoal: data.profile?.primaryGoal || primaryGoal,
            onboardingCompleted: true,
            workspace: parsed.workspace
              ? {
                  ...parsed.workspace,
                  name: data.profile?.workspaceName || parsed.workspace.name,
                }
              : parsed.workspace,
          };
          localStorage.setItem('pulsesocial_user', JSON.stringify(updated));
        }
        if (data.profile?.workspaceName) {
          const activeWsRaw = localStorage.getItem('pulsesocial_active_workspace');
          if (activeWsRaw) {
            const activeWs = JSON.parse(activeWsRaw);
            localStorage.setItem(
              'pulsesocial_active_workspace',
              JSON.stringify({ ...activeWs, name: data.profile.workspaceName })
            );
          }
        }
        window.dispatchEvent(new Event('pulsesocial-user-updated'));
      } catch {
        // ignore storage errors
      }

      onCompleted();
    } catch {
      setError('Erreur réseau lors de la sauvegarde.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="onboarding-modal-title"
      data-testid="onboarding-modal"
    >
      <div className="w-full max-w-lg rounded-3xl bg-white border border-violet-200 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-6 pt-5 pb-4 bg-gradient-to-r from-[#7C3AED] to-[#4F46E5] text-white flex items-start justify-between gap-3">
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/20 text-[10px] font-bold uppercase tracking-wider mb-2">
              <Sparkles className="w-3 h-3" />
              <span>Étape {step} sur 2</span>
            </div>
            <h2 id="onboarding-modal-title" className="text-lg font-black tracking-tight">
              Bienvenue sur PulseSocial !
            </h2>
            <p className="text-xs text-violet-100 mt-0.5">
              {step === 1
                ? 'Personnalisons votre profil et votre espace en 30 secondes.'
                : 'Aidez-nous à adapter vos outils et recommandations.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Compléter plus tard"
            className="p-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Progress Bar */}
        <div className="h-1.5 bg-violet-100 w-full">
          <div
            className="h-full bg-gradient-to-r from-[#7C3AED] to-[#EC4899] transition-all duration-300"
            style={{ width: step === 1 ? '50%' : '100%' }}
          />
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4 text-slate-800">
          {error && (
            <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium">
              {error}
            </div>
          )}

          {step === 1 ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                    Prénom *
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={firstName}
                      onChange={(e) => setFirstName(e.target.value)}
                      placeholder="Ex: Awa"
                      className="w-full pl-9 pr-3 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#7C3AED] focus:outline-none"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                    Nom *
                  </label>
                  <input
                    type="text"
                    value={lastName}
                    onChange={(e) => setLastName(e.target.value)}
                    placeholder="Ex: Koné"
                    className="w-full px-3 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#7C3AED] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  Nom de votre espace / entreprise {isSharedWorkspace ? '' : '*'}
                </label>
                {isSharedWorkspace ? (
                  <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-900 text-xs">
                    Vous êtes rattaché à l&apos;espace partagé <strong>« {initialWorkspaceName || 'Espace partagé'} »</strong>. Seul son propriétaire peut le renommer.
                  </div>
                ) : (
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={workspaceName}
                      onChange={(e) => setWorkspaceName(e.target.value)}
                      placeholder="Ex: Boutique Awa, Agence Nova..."
                      disabled={!canRenameWorkspace}
                      className="w-full pl-9 pr-3 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#7C3AED] focus:outline-none disabled:opacity-60"
                    />
                  </div>
                )}
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="text-xs font-semibold text-slate-500 hover:text-slate-700 cursor-pointer"
                >
                  Compléter plus tard
                </button>
                <button
                  type="button"
                  onClick={handleNext}
                  className="px-5 py-2.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-md shadow-violet-500/20 cursor-pointer"
                >
                  <span>Continuer</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-2">
                  Votre profil *
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {BUSINESS_TYPE_OPTIONS.map((opt) => {
                    const selected = businessType === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setBusinessType(opt.value)}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          selected
                            ? 'border-[#7C3AED] bg-violet-50 ring-1 ring-[#7C3AED]/30'
                            : 'border-slate-200 hover:border-violet-300 bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-bold text-slate-900">{opt.label}</span>
                          {selected && <CheckCircle2 className="w-3.5 h-3.5 text-[#7C3AED]" />}
                        </div>
                        <p className="text-[10px] text-slate-500 mt-0.5 leading-snug">
                          {opt.description}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  Votre objectif principal
                </label>
                <select
                  value={primaryGoal}
                  onChange={(e) => setPrimaryGoal(e.target.value as PrimaryGoal)}
                  className="w-full px-3 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#7C3AED] focus:outline-none"
                >
                  {PRIMARY_GOAL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label} — {opt.description}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1.5">
                  Comment avez-vous connu PulseSocial ? *
                </label>
                <select
                  value={acquisitionSource}
                  onChange={(e) => setAcquisitionSource(e.target.value as AcquisitionSource)}
                  className="w-full px-3 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50 focus:bg-white focus:border-[#7C3AED] focus:outline-none"
                >
                  <option value="">Sélectionnez une source...</option>
                  {ACQUISITION_SOURCE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between pt-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Retour</span>
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#7C3AED] to-[#4F46E5] hover:opacity-95 text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-md shadow-violet-500/25 disabled:opacity-60 cursor-pointer"
                >
                  {saving ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Enregistrement...</span>
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Terminer la configuration</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
