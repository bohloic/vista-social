'use client';

import React from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  CreditCard,
  Database,
  Loader2,
  Mail,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';

export interface InfraSnapshot {
  timestamp: string;
  runtime: {
    nodeEnv: string;
    uptimeSeconds: number;
    appUrl: string;
  };
  services: {
    supabase: {
      status: string;
      latencyMs: number;
      workspacesCount: number;
      usersCount: number;
    };
    saspay: {
      status: string;
      mode: string;
      webhookSecretConfigured: boolean;
    };
    resend: {
      status: string;
      configured: boolean;
      fromAddress: string;
      usingSandboxSender: boolean;
    };
    ai: {
      geminiConfigured: boolean;
      geminiModel: string;
      cloudflareWorkersAi: boolean;
      huggingfaceFlux: boolean;
      composioOauth: boolean;
      calcom: boolean;
    };
  };
  vaultPosture: {
    score: number;
    mandatoryPassed: number;
    mandatoryTotal: number;
    activeSessionsCount: number;
    checks: Array<{ id: string; label: string; ok: boolean }>;
  };
}

export function VaultInfraPanel({
  infra,
  loading,
  onRefresh,
}: {
  infra: InfraSnapshot | null;
  loading: boolean;
  onRefresh: () => void;
}) {
  if (loading && !infra) {
    return (
      <div className="py-12 flex items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="w-4 h-4 animate-spin text-violet-400" />
        <span>Audit temps réel de l’infrastructure...</span>
      </div>
    );
  }

  if (!infra) return null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-sm font-bold text-white flex items-center gap-2">
            <Activity className="w-4 h-4 text-emerald-400" />
            <span>Santé Temps Réel des Services</span>
          </h3>
          <p className="text-[11px] text-slate-400">
            Environnement : <span className="font-mono text-slate-300">{infra.runtime.nodeEnv}</span> •
            Dernier relevé : {new Date(infra.timestamp).toLocaleTimeString('fr-FR')}
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Sonder</span>
        </button>
      </div>

      {/* 4 Service Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Database className="w-4 h-4 text-emerald-400" /> Base de données Supabase
            </span>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                infra.services.supabase.status === 'healthy'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-rose-500/15 text-rose-300'
              }`}
            >
              {infra.services.supabase.status === 'healthy' ? 'OK' : 'DÉGRADÉ'}
            </span>
          </div>
          <p className="text-xl font-black text-white font-mono">
            {infra.services.supabase.latencyMs} ms
          </p>
          <p className="text-[11px] text-slate-400">
            {infra.services.supabase.workspacesCount} espaces de travail • {infra.services.supabase.usersCount} utilisateurs
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-violet-400" /> Passerelle SasPay
            </span>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                infra.services.saspay.mode === 'live'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {infra.services.saspay.mode === 'live'
                ? 'PRODUCTION'
                : infra.services.saspay.mode === 'sandbox'
                ? 'MODE TEST'
                : 'NON CONFIGURÉ'}
            </span>
          </div>
          <p className="text-sm font-bold text-white">
            Signature Webhook :{' '}
            {infra.services.saspay.webhookSecretConfigured ? 'Configurée ✓' : 'Manquante ✗'}
          </p>
          <p className="text-[11px] text-slate-400">
            {infra.services.saspay.mode === 'sandbox'
              ? 'Mode test actif (sk_test_) — basculer vers sk_live_ au lancement.'
              : 'Mode production actif.'}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Mail className="w-4 h-4 text-sky-400" /> Courriels Resend
            </span>
            <span
              className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                infra.services.resend.status === 'healthy'
                  ? 'bg-emerald-500/15 text-emerald-300'
                  : 'bg-amber-500/15 text-amber-300'
              }`}
            >
              {infra.services.resend.usingSandboxSender ? 'MODE TEST' : 'VÉRIFIÉ'}
            </span>
          </div>
          <p className="text-xs font-mono text-white truncate">{infra.services.resend.fromAddress}</p>
          <p className="text-[11px] text-slate-400">
            {infra.services.resend.usingSandboxSender
              ? 'Expéditeur de test — achetez un domaine pour débloquer l’envoi aux clients.'
              : 'Domaine vérifié actif.'}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Cpu className="w-4 h-4 text-amber-400" /> IA &amp; Connecteurs
            </span>
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-violet-500/15 text-violet-300">
              {infra.services.ai.geminiConfigured ? 'ACTIF' : 'INACTIF'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1 text-[10px] text-slate-300">
            <span>Gemini : {infra.services.ai.geminiConfigured ? '✓' : '✗'}</span>
            <span>Composio : {infra.services.ai.composioOauth ? '✓' : '✗'}</span>
            <span>Cloudflare IA : {infra.services.ai.cloudflareWorkersAi ? '✓' : '✗'}</span>
            <span>HF FLUX : {infra.services.ai.huggingfaceFlux ? '✓' : '✗'}</span>
            <span>Cal.com : {infra.services.ai.calcom ? '✓' : '✗'}</span>
          </div>
        </div>
      </div>

      {/* Vault Security Posture Checklist */}
      <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Niveau de sécurité du Coffre</span>
            </h4>
            <p className="text-[11px] text-slate-400">
              {infra.vaultPosture.activeSessionsCount} session(s) active(s) actuellement
            </p>
          </div>
          <div className="px-3.5 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-black">
            Score : {infra.vaultPosture.score}%
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {infra.vaultPosture.checks.map((chk) => (
            <div
              key={chk.id}
              className={`p-3 rounded-xl border text-xs flex items-center gap-2.5 ${
                chk.ok
                  ? 'bg-emerald-500/5 border-emerald-500/20 text-emerald-200'
                  : 'bg-amber-500/5 border-amber-500/25 text-amber-200'
              }`}
            >
              {chk.ok ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <XCircle className="w-4 h-4 text-amber-400 shrink-0" />
              )}
              <span>{chk.label}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
