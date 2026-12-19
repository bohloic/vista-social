'use client';

import React, { useState } from 'react';
import {
  AlertTriangle,
  Copy,
  Download,
  Fingerprint,
  KeyRound,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { createPasskeyCredential, isWebAuthnSupported } from './webauthn-browser';
import { VaultActionModal, VaultActionModalConfig } from './VaultActionModal';
import {
  AuditCategoryFilter,
  TrustedDeviceStatusFilter,
  VaultSessionStatusFilter,
  filterAuditLogs,
  filterTrustedDevices,
  filterVaultSessions,
} from '@/lib/super-admin/filters';

export interface SecuritySnapshot {
  currentSessionId: string;
  config: {
    ownerEmail: string;
    requireBothMfa: boolean;
    recoveryCodesRemaining: number;
    lastLoginAt: string | null;
    lastLoginIp: string;
    updatedAt: string | null;
  };
  sessions: Array<{
    id: string;
    owner_email: string;
    ip_address: string;
    device_label: string;
    geo_summary: string;
    mfa_methods: string[];
    last_activity_at: string;
    expires_at: string;
    revoked_at: string | null;
    revoked_reason: string;
    created_at: string;
  }>;
  trustedDevices: Array<{
    id: string;
    device_fingerprint_hash: string;
    label: string;
    os_name: string;
    browser_name: string;
    last_ip: string;
    last_seen_at: string;
    is_revoked: boolean;
  }>;
  passkeys: Array<{
    id: string;
    credential_id: string;
    friendly_name: string;
    algorithm: number;
    device_type: string;
    last_used_at: string | null;
    created_at: string;
  }>;
  auditLogs: Array<{
    id: string;
    admin_email: string;
    admin_ip: string;
    action: string;
    target_id: string;
    details: Record<string, unknown>;
    created_at: string;
  }>;
}

interface VaultSecurityPanelProps {
  vaultSlug: string;
  snapshot: SecuritySnapshot | null;
  loading: boolean;
  onRefresh: () => Promise<void>;
  vaultFetch: (url: string, init?: RequestInit) => Promise<Response>;
  onNotify: (msg: string) => void;
  onLoggedOut: () => void;
  onDownloadCsv: (type: 'audit') => void;
}

export function VaultSecurityPanel({
  vaultSlug,
  snapshot,
  loading,
  onRefresh,
  vaultFetch,
  onNotify,
  onLoggedOut,
  onDownloadCsv,
}: VaultSecurityPanelProps) {
  const [passkeyName, setPasskeyName] = useState('Ordinateur / Téléphone Propriétaire');
  const [registeringPasskey, setRegisteringPasskey] = useState(false);
  const [currentPassphrase, setCurrentPassphrase] = useState('');
  const [newPassphrase, setNewPassphrase] = useState('');
  const [rotatingPassphrase, setRotatingPassphrase] = useState(false);
  const [newRecoveryCodes, setNewRecoveryCodes] = useState<string[] | null>(null);
  const [auditSearch, setAuditSearch] = useState('');
  const [auditCategoryFilter, setAuditCategoryFilter] = useState<AuditCategoryFilter>('all');
  const [sessionStatusFilter, setSessionStatusFilter] = useState<VaultSessionStatusFilter>('all');
  const [deviceStatusFilter, setDeviceStatusFilter] = useState<TrustedDeviceStatusFilter>('all');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [modalConfig, setModalConfig] = useState<VaultActionModalConfig | null>(null);

  const handleRegisterPasskey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isWebAuthnSupported()) {
      onNotify('Erreur : l’authentification biométrique n’est pas prise en charge par ce navigateur.');
      return;
    }
    setRegisteringPasskey(true);
    try {
      const chRes = await vaultFetch('/api/sa-vault/auth/passkeys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'challenge' }),
      });
      const chData = await chRes.json();
      if (!chRes.ok || !chData.success) {
        onNotify(`Erreur : ${chData?.error || 'Demande de clé biométrique refusée.'}`);
        return;
      }

      const cred = await createPasskeyCredential(chData.creationOptions);

      const regRes = await vaultFetch('/api/sa-vault/auth/passkeys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'register',
          challengeId: chData.challengeId,
          friendlyName: passkeyName.trim() || 'Clé biométrique propriétaire',
          attestationObject: cred.attestationObject,
          clientDataJSON: cred.clientDataJSON,
          transports: cred.transports,
        }),
      });
      const regData = await regRes.json();
      if (regRes.ok && regData.success) {
        onNotify(`✓ ${regData.message}`);
        await onRefresh();
      } else {
        onNotify(`Erreur : ${regData?.error || 'Enregistrement de la clé biométrique impossible.'}`);
      }
    } catch (err) {
      onNotify(`Erreur clé biométrique : ${err instanceof Error ? err.message : 'Annulé'}`);
    } finally {
      setRegisteringPasskey(false);
    }
  };

  const executeDeletePasskey = async (id: string) => {
    setBusyAction(`del_pk_${id}`);
    try {
      const res = await vaultFetch(`/api/sa-vault/auth/passkeys?id=${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onNotify(`✓ ${data.message}`);
        await onRefresh();
      } else {
        onNotify(`Erreur : ${data?.error || 'Suppression refusée.'}`);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleDeletePasskey = (id: string, name: string) => {
    setModalConfig({
      mode: 'confirm',
      title: 'Supprimer la clé biométrique',
      description: `Supprimer définitivement la clé biométrique « ${name} » ?`,
      confirmLabel: 'Supprimer',
      tone: 'danger',
      onConfirm: () => executeDeletePasskey(id),
    });
  };

  const executeSecurityAction = async (key: string, payload: Record<string, unknown>) => {
    setBusyAction(key);
    try {
      const res = await vaultFetch('/api/sa-vault/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onNotify(`✓ ${data.message}`);
        if (data.recoveryCodes) {
          setNewRecoveryCodes(data.recoveryCodes);
        }
        if (data.loggedOut || data.revokedCurrent) {
          onLoggedOut();
          return;
        }
        await onRefresh();
      } else {
        onNotify(`Erreur : ${data?.error || 'Opération refusée.'}`);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const runSecurityAction = (
    key: string,
    payload: Record<string, unknown>,
    confirmOptions?: { title: string; description: string; confirmLabel?: string; tone?: 'danger' | 'warning' | 'primary' }
  ) => {
    if (confirmOptions) {
      setModalConfig({
        mode: 'confirm',
        title: confirmOptions.title,
        description: confirmOptions.description,
        confirmLabel: confirmOptions.confirmLabel || 'Confirmer',
        tone: confirmOptions.tone || 'danger',
        onConfirm: () => executeSecurityAction(key, payload),
      });
      return;
    }
    void executeSecurityAction(key, payload);
  };

  const handleRotatePassphrase = async (e: React.FormEvent) => {
    e.preventDefault();
    setRotatingPassphrase(true);
    try {
      const res = await vaultFetch('/api/sa-vault/security', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'rotate_passphrase',
          currentPassphrase,
          newPassphrase,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        onNotify(`✓ ${data.message}`);
        setCurrentPassphrase('');
        setNewPassphrase('');
      } else {
        onNotify(`Erreur : ${data?.error || 'Rotation refusée.'}`);
      }
    } finally {
      setRotatingPassphrase(false);
    }
  };

  const filteredSessions = filterVaultSessions(snapshot?.sessions || [], sessionStatusFilter);
  const filteredDevices = filterTrustedDevices(snapshot?.trustedDevices || [], deviceStatusFilter);
  const filteredLogs = filterAuditLogs(snapshot?.auditLogs || [], {
    search: auditSearch,
    categoryFilter: auditCategoryFilter,
  });
  const hasAuditFilters = Boolean(auditSearch.trim() || auditCategoryFilter !== 'all');

  if (loading && !snapshot) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
        <span>Chargement du Centre de Sécurité du Coffre...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Ligne arrêt d'urgence et politique de sécurité */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-rose-950/30 border border-rose-500/30 space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-xl bg-rose-500/20 text-rose-400">
                <ShieldAlert className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Arrêt d’urgence (Déconnexion globale)</h3>
                <p className="text-[11px] text-rose-200/70">
                  Révoque instantanément toutes les sessions du Coffre sur tous les appareils et envoie une alerte par courriel.
                </p>
              </div>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busyAction === 'kill_others'}
              onClick={() =>
                runSecurityAction(
                  'kill_others',
                  { action: 'kill_switch_all_sessions', includeCurrent: false },
                  {
                    title: 'Couper les autres sessions',
                    description: 'Révoquer immédiatement toutes les AUTRES sessions actives du coffre ?',
                    confirmLabel: 'Révoquer',
                    tone: 'warning',
                  }
                )
              }
              className="px-3.5 py-2 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border border-rose-500/40 text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Couper les autres sessions
            </button>
            <button
              type="button"
              disabled={busyAction === 'kill_all'}
              onClick={() =>
                runSecurityAction(
                  'kill_all',
                  { action: 'kill_switch_all_sessions', includeCurrent: true },
                  {
                    title: 'Arrêt d’urgence global',
                    description: 'ATTENTION : Verrouiller TOUTES les sessions du coffre, y compris votre session actuelle ?',
                    confirmLabel: 'Tout verrouiller',
                    tone: 'danger',
                  }
                )
              }
              className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              Tout verrouiller (Global)
            </button>
          </div>
        </div>

        {/* Paranoid Mode & Recovery Codes */}
        <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Double protection obligatoire (Biométrie + Application)</span>
              </h3>
              <p className="text-[11px] text-slate-400">
                Exige la clé biométrique ET le code de l’application d’authentification à chaque ouverture du coffre.
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction === 'toggle_both'}
              onClick={() =>
                runSecurityAction('toggle_both', {
                  action: 'toggle_require_both_mfa',
                  enabled: !snapshot?.config.requireBothMfa,
                })
              }
              className={`px-3.5 py-2 rounded-xl text-xs font-bold border cursor-pointer shrink-0 ${
                snapshot?.config.requireBothMfa
                  ? 'bg-emerald-500/20 border-emerald-500/40 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-slate-700'
              }`}
            >
              {snapshot?.config.requireBothMfa ? 'ACTIF (Biométrie + Code)' : 'Activer la double protection'}
            </button>
          </div>

          <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-200">
                Codes de secours restants :{' '}
                <span className="text-amber-300 font-bold">
                  {snapshot?.config.recoveryCodesRemaining ?? 0} / 8
                </span>
              </p>
              <p className="text-[11px] text-slate-400">
                Utilisables uniquement en cas de perte d’appareil.
              </p>
            </div>
            <button
              type="button"
              disabled={busyAction === 'regen_codes'}
              onClick={() =>
                runSecurityAction(
                  'regen_codes',
                  { action: 'regenerate_recovery_codes' },
                  {
                    title: 'Régénérer les codes de secours',
                    description: 'Générer 8 nouveaux codes de secours ? Les anciens codes seront définitivement annulés.',
                    confirmLabel: 'Régénérer',
                    tone: 'warning',
                  }
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/30 text-xs font-bold cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Régénérer</span>
            </button>
          </div>
        </div>
      </div>

      {newRecoveryCodes && (
        <div className="p-5 rounded-2xl bg-amber-950/30 border border-amber-500/40 space-y-3">
          <div className="flex items-center justify-between">
            <h4 className="text-xs font-bold text-amber-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4" />
              Nouveaux codes de secours (copiez-les maintenant, affichés une seule fois)
            </h4>
            <button
              type="button"
              onClick={() => navigator.clipboard?.writeText(newRecoveryCodes.join('\n'))}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-200 text-[11px] font-bold cursor-pointer"
            >
              <Copy className="w-3 h-3" /> Copier
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 font-mono text-xs text-amber-200">
            {newRecoveryCodes.map((c) => (
              <div key={c} className="px-2.5 py-1.5 rounded-lg bg-slate-950 border border-amber-500/20 text-center">
                {c}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Passkeys WebAuthn & Passphrase Rotation */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Fingerprint className="w-4 h-4 text-violet-400" />
              <span>Clés biométriques &amp; clés de sécurité ({snapshot?.passkeys.length || 0})</span>
            </h3>
          </div>

          <form onSubmit={handleRegisterPasskey} className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              required
              value={passkeyName}
              onChange={(e) => setPasskeyName(e.target.value)}
              placeholder="Nom de l'appareil (ex: iPhone / PC Bureau)"
              className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
            />
            <button
              type="submit"
              disabled={registeringPasskey}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {registeringPasskey ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              <span>Ajouter une clé biométrique</span>
            </button>
          </form>

          <div className="space-y-2 max-h-56 overflow-y-auto">
            {(snapshot?.passkeys || []).length === 0 ? (
              <p className="text-xs text-slate-500 italic">
                Aucune clé biométrique enregistrée. Ajoutez l’empreinte digitale, la reconnaissance faciale ou une clé physique pour une protection maximale.
              </p>
            ) : (
              snapshot?.passkeys.map((pk) => (
                <div
                  key={pk.id}
                  className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-white truncate">{pk.friendly_name}</p>
                    <p className="text-[10px] text-slate-400">
                      {pk.device_type === 'platform' ? 'Biométrie intégrée' : 'Clé physique'} •{' '}
                      Ajoutée le {new Date(pk.created_at).toLocaleDateString('fr-FR')}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction === `del_pk_${pk.id}`}
                    onClick={() => handleDeletePasskey(pk.id, pk.friendly_name)}
                    className="p-2 rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                    title="Supprimer cette clé biométrique"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Master Passphrase Rotation */}
        <form onSubmit={handleRotatePassphrase} className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-3">
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            <span>Rotation Phrase Secrète Maître</span>
          </h3>
          <p className="text-[11px] text-slate-400">
            Changez périodiquement votre phrase secrète dédiée (min. 14 caractères, majuscule, minuscule, chiffre, symbole).
          </p>
          <input
            type="password"
            required
            value={currentPassphrase}
            onChange={(e) => setCurrentPassphrase(e.target.value)}
            placeholder="Phrase secrète actuelle"
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
          />
          <input
            type="password"
            required
            value={newPassphrase}
            onChange={(e) => setNewPassphrase(e.target.value)}
            placeholder="Nouvelle phrase secrète maître (14+ car.)"
            className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
          />
          <button
            type="submit"
            disabled={rotatingPassphrase || newPassphrase.length < 14}
            className="w-full py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white border border-slate-700 text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {rotatingPassphrase ? 'Mise à jour...' : 'Mettre à jour la phrase maître'}
          </button>
        </form>
      </div>

      {/* Active Sessions & Trusted Devices */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white">
              Sessions du Coffre ({filteredSessions.length} / {snapshot?.sessions.length ?? 0})
            </h3>
            <div className="flex items-center gap-2">
              <select
                value={sessionStatusFilter}
                onChange={(e) => setSessionStatusFilter(e.target.value as VaultSessionStatusFilter)}
                className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-slate-200"
              >
                <option value="all">Toutes</option>
                <option value="active">Actives</option>
                <option value="revoked">Révoquées / Expirées</option>
              </select>
              <button
                type="button"
                onClick={onRefresh}
                className="text-[11px] text-slate-400 hover:text-white flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" /> Actualiser
              </button>
            </div>
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {filteredSessions.map((s) => {
              const isCurrent = s.id === snapshot?.currentSessionId;
              const isRevoked = Boolean(s.revoked_at) || new Date(s.expires_at).getTime() <= Date.now();
              return (
                <div
                  key={s.id}
                  className={`p-3 rounded-xl border text-xs flex items-center justify-between gap-2 ${
                    isRevoked
                      ? 'bg-slate-950/40 border-slate-800/60 opacity-60'
                      : isCurrent
                      ? 'bg-violet-950/30 border-violet-500/40'
                      : 'bg-slate-950 border-slate-800'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-white truncate">{s.device_label}</span>
                      {isCurrent && (
                        <span className="px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 text-[9px] font-bold">
                          SESSION ACTUELLE
                        </span>
                      )}
                      {isRevoked && (
                        <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[9px] font-bold">
                          RÉVOQUÉE ({s.revoked_reason || 'expirée'})
                        </span>
                      )}
                    </div>
                    <p className="text-[10px] text-slate-400 mt-0.5">
                      IP : {s.ip_address} • {s.geo_summary} • Vérification :{' '}
                      {(s.mfa_methods || [])
                        .map((m) =>
                          m === 'passkey'
                            ? 'Biométrie'
                            : m === 'totp'
                            ? 'Application'
                            : m === 'recovery_code'
                            ? 'Code de secours'
                            : m
                        )
                        .join(' + ')}
                    </p>
                  </div>
                  {!isRevoked && (
                    <button
                      type="button"
                      disabled={busyAction === 'rev_s_' + s.id}
                      onClick={() =>
                        runSecurityAction(
                          'rev_s_' + s.id,
                          {
                            action: 'revoke_session',
                            sessionId: s.id,
                          },
                          {
                            title: 'Révoquer la session',
                            description: isCurrent
                              ? 'Révoquer votre session actuelle ? Vous serez déconnecté immédiatement.'
                              : `Révoquer la session « ${s.device_label} » ?`,
                            confirmLabel: 'Révoquer',
                            tone: 'danger',
                          }
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-[10px] font-bold shrink-0 cursor-pointer disabled:opacity-50"
                    >
                      Révoquer
                    </button>
                  )}
                </div>
              );
            })}
            {filteredSessions.length === 0 && (
              <p className="py-4 text-center text-xs text-slate-400">
                Aucune session ne correspond au filtre sélectionné.
              </p>
            )}
          </div>
        </div>

        <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Laptop className="w-4 h-4 text-sky-400" />
              <span>Appareils Reconnus ({filteredDevices.length} / {snapshot?.trustedDevices.length ?? 0})</span>
            </h3>
            <select
              value={deviceStatusFilter}
              onChange={(e) => setDeviceStatusFilter(e.target.value as TrustedDeviceStatusFilter)}
              className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-slate-200"
            >
              <option value="all">Tous</option>
              <option value="trusted">Autorisés</option>
              <option value="revoked">Révoqués</option>
            </select>
          </div>
          <div className="space-y-2 max-h-64 overflow-y-auto">
            {filteredDevices.map((d) => (
              <div
                key={d.id}
                className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex items-center justify-between gap-2 text-xs"
              >
                <div className="min-w-0">
                  <p className="font-bold text-white truncate">{d.label}</p>
                  <p className="text-[10px] text-slate-400 font-mono">
                    Empreinte : {d.device_fingerprint_hash.slice(0, 12)}… • IP : {d.last_ip} •{' '}
                    {new Date(d.last_seen_at).toLocaleString('fr-FR')}
                  </p>
                </div>
                {d.is_revoked ? (
                  <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 text-[10px] font-bold">
                    Révoqué
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={busyAction === 'rev_d_' + d.id}
                    onClick={() =>
                      runSecurityAction(
                        'rev_d_' + d.id,
                        {
                          action: 'revoke_device',
                          deviceId: d.id,
                        },
                        {
                          title: 'Révoquer l’appareil reconnu',
                          description: `Retirer la confiance accordée à l’appareil « ${d.label} » ?`,
                          confirmLabel: 'Révoquer',
                          tone: 'warning',
                        }
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 text-[10px] font-bold cursor-pointer disabled:opacity-50"
                  >
                    Révoquer
                  </button>
                )}
              </div>
            ))}
            {filteredDevices.length === 0 && (
              <p className="py-4 text-center text-xs text-slate-400">
                Aucun appareil ne correspond au filtre sélectionné.
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Immutable Audit Log */}
      <div className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-white">
            Journal d’Audit Immuable ({filteredLogs.length} / {snapshot?.auditLogs.length ?? 0})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filtrer action, courriel, IP, cible..."
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-violet-500"
            />
            <select
              value={auditCategoryFilter}
              onChange={(e) => setAuditCategoryFilter(e.target.value as AuditCategoryFilter)}
              className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-slate-200 text-xs"
            >
              <option value="all">Toutes catégories</option>
              <option value="auth">Connexions &amp; Double vérif.</option>
              <option value="workspaces">Espaces &amp; Forfaits</option>
              <option value="users">Utilisateurs</option>
              <option value="security">Sécurité &amp; Sessions</option>
              <option value="system">Maintenance &amp; Exports</option>
            </select>
            {hasAuditFilters && (
              <button
                type="button"
                onClick={() => {
                  setAuditSearch('');
                  setAuditCategoryFilter('all');
                }}
                className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold cursor-pointer"
              >
                Réinitialiser
              </button>
            )}
            <button
              type="button"
              onClick={() => onDownloadCsv('audit')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Exporter (CSV)</span>
            </button>
          </div>
        </div>
        <div className="overflow-x-auto max-h-72 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="text-[10px] uppercase text-slate-400 border-b border-slate-800">
              <tr>
                <th className="py-2 pr-3">Date</th>
                <th className="py-2 pr-3">Action</th>
                <th className="py-2 pr-3">IP</th>
                <th className="py-2 pr-3">Cible</th>
                <th className="py-2">Détails</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-slate-950/60">
                  <td className="py-2 pr-3 text-[11px] text-slate-400 whitespace-nowrap">
                    {new Date(log.created_at).toLocaleString('fr-FR')}
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11px] font-bold text-violet-300">
                    {log.action}
                  </td>
                  <td className="py-2 pr-3 font-mono text-[11px] text-slate-300">{log.admin_ip}</td>
                  <td className="py-2 pr-3 font-mono text-[10px] text-slate-400">
                    {log.target_id ? `${log.target_id.slice(0, 14)}` : '—'}
                  </td>
                  <td className="py-2 text-[10px] text-slate-400 max-w-xs truncate">
                    {JSON.stringify(log.details || {})}
                  </td>
                </tr>
              ))}
              {filteredLogs.length === 0 && (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-xs text-slate-400">
                    Aucune entrée d’audit ne correspond aux filtres sélectionnés.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <VaultActionModal
        config={modalConfig}
        onClose={() => setModalConfig(null)}
      />
    </div>
  );
}
