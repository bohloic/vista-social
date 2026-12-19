'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, HelpCircle, ShieldAlert, X } from 'lucide-react';

export type VaultActionModalTone = 'danger' | 'warning' | 'primary';

export interface VaultActionModalConfig {
  mode: 'confirm' | 'prompt';
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: VaultActionModalTone;
  inputLabel?: string;
  placeholder?: string;
  defaultValue?: string;
  required?: boolean;
  onConfirm: (value: string) => void | Promise<void>;
}

interface VaultActionModalProps {
  config: VaultActionModalConfig | null;
  onClose: () => void;
}

export function VaultActionModal({ config, onClose }: VaultActionModalProps) {
  const [inputValue, setInputValue] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const confirmBtnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!config) return;
    setInputValue(config.defaultValue ?? '');
    setError(null);
    setSubmitting(false);

    const timer = window.setTimeout(() => {
      if (config.mode === 'prompt') {
        inputRef.current?.focus();
        inputRef.current?.select();
      } else {
        confirmBtnRef.current?.focus();
      }
    }, 30);

    return () => window.clearTimeout(timer);
  }, [config]);

  useEffect(() => {
    if (!config) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [config, submitting, onClose]);

  if (!config) return null;

  const tone: VaultActionModalTone = config.tone || 'danger';
  const Icon =
    tone === 'danger' ? ShieldAlert : tone === 'warning' ? AlertTriangle : HelpCircle;

  const borderTone =
    tone === 'danger'
      ? 'border-rose-500/40'
      : tone === 'warning'
        ? 'border-amber-500/40'
        : 'border-violet-500/40';

  const iconBgTone =
    tone === 'danger'
      ? 'bg-rose-500/15 border-rose-500/30 text-rose-400'
      : tone === 'warning'
        ? 'bg-amber-500/15 border-amber-500/30 text-amber-400'
        : 'bg-violet-500/15 border-violet-500/30 text-violet-300';

  const submitBtnTone =
    tone === 'danger'
      ? 'bg-rose-600 hover:bg-rose-500 text-white'
      : tone === 'warning'
        ? 'bg-amber-600 hover:bg-amber-500 text-white'
        : 'bg-violet-600 hover:bg-violet-500 text-white';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (config.mode === 'prompt' && config.required && !trimmed) {
      setError('Veuillez saisir une valeur pour continuer.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await config.onConfirm(config.mode === 'prompt' ? trimmed : '');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action impossible.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vault-action-modal-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className={`w-full max-w-md rounded-3xl bg-[#0F172A] border ${borderTone} shadow-2xl overflow-hidden`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 bg-slate-950/80 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className={`p-2 rounded-xl border shrink-0 ${iconBgTone}`}>
              <Icon className="w-4 h-4" />
            </div>
            <h3
              id="vault-action-modal-title"
              className="text-sm font-bold text-white truncate"
            >
              {config.title}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Fermer"
            className="text-slate-400 hover:text-white p-1.5 rounded-lg cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed">{config.description}</p>

          {config.mode === 'prompt' && (
            <div className="space-y-1.5">
              {config.inputLabel && (
                <label
                  htmlFor="vault-action-modal-input"
                  className="block text-[11px] font-semibold text-slate-300"
                >
                  {config.inputLabel}
                </label>
              )}
              <input
                ref={inputRef}
                id="vault-action-modal-input"
                type="text"
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={config.placeholder || ''}
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white focus:outline-none focus:border-violet-500"
              />
            </div>
          )}

          {error && (
            <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300 font-medium">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer disabled:opacity-50"
            >
              {config.cancelLabel || 'Annuler'}
            </button>
            <button
              ref={confirmBtnRef}
              type="submit"
              disabled={submitting}
              className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer disabled:opacity-50 ${submitBtnTone}`}
            >
              {submitting ? 'Traitement...' : config.confirmLabel || 'Confirmer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
