'use client';

export const dynamic = 'force-dynamic';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { MotionStudioPanel } from '@/components/MotionStudioPanel';
import { FlowVideoStudioPanel } from '@/components/FlowVideoStudioPanel';
import { MotionBlueprint } from '@/lib/motion-studio';
import { Sparkles, Send, ArrowRight, CheckCircle2, Cpu, Workflow, Clapperboard } from 'lucide-react';

export default function StudioPage() {
  const router = useRouter();
  const [activeTab, setActiveTab] = useState<'flow' | 'motion'>('flow');
  const [attachedNotice, setAttachedNotice] = useState<string | null>(null);

  const handleSendToComposer = (
    url: string,
    meta?: { isVideo?: boolean; blueprint?: MotionBlueprint; caption?: string }
  ) => {
    try {
      const existingRaw = sessionStorage.getItem('pulsesocial_composer_draft');
      const existing = existingRaw ? JSON.parse(existingRaw) : {};
      const nextMedia = Array.isArray(existing.mediaUrls) ? [...existing.mediaUrls, url] : [url];
      const suggestedCaption =
        existing.content ||
        meta?.caption ||
        (meta?.blueprint
          ? `${meta.blueprint.headline}\n\n${meta.blueprint.subtitle}\n\n${meta.blueprint.cta}`
          : '');
      sessionStorage.setItem(
        'pulsesocial_composer_draft',
        JSON.stringify({
          ...existing,
          content: suggestedCaption,
          postType: meta?.isVideo ? 'reel' : existing.postType || 'post',
          mediaUrls: nextMedia.slice(0, 6),
        })
      );
      setAttachedNotice('Création enregistrée dans le compositeur ! Redirection...');
      setTimeout(() => {
        router.push('/publish?openComposer=1');
      }, 450);
    } catch {
      setAttachedNotice('Média prêt ! Utilisez le bouton Télécharger pour l’importer dans votre post.');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto pb-20 text-slate-800">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 flex items-center gap-2">
            <Sparkles className="w-6 h-6 text-[#7C3AED]" />
            Studio Motion Design &amp; API Générative
          </h1>
          <p className="text-xs text-slate-500 font-medium">
            Créez des visuels animés 60fps (Vidéo .webm &amp; PNG HD) avec Cloudflare Workers AI (FLUX.1) et Hugging Face FLUX.
          </p>
        </div>

        <Link
          href="/publish?openComposer=1"
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] text-white text-xs font-bold shadow-md transition-all"
        >
          <Send className="w-3.5 h-3.5" />
          <span>Ouvrir le Compositeur</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </Link>
      </div>

      {attachedNotice && (
        <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{attachedNotice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="clay-card p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-violet-100 text-[#7C3AED] flex items-center justify-center shrink-0">
            <Clapperboard className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-xs font-extrabold text-slate-900">Flow Studio IA (12s–30s Multi-Scènes)</h3>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              Découpage Gemini + enchaînement Last-Frame Extend (Veo, fal.ai Wan 2.2, Replicate) ou Storyboard Cinéma Cloudflare gratuit.
            </p>
          </div>
        </div>

        <div className="clay-card p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-xs font-extrabold text-slate-900">Motion Design Studio (5s–30s)</h3>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              Flyers &amp; publicités animées 60fps sur vos photos produits ou fonds générés par Cloudflare Workers AI &amp; FLUX.1.
            </p>
          </div>
        </div>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap gap-2 p-1.5 rounded-2xl bg-slate-100 border border-slate-200 w-fit">
        <button
          type="button"
          onClick={() => setActiveTab('flow')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
            activeTab === 'flow'
              ? 'bg-[#7C3AED] text-white shadow-md'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Clapperboard className="w-4 h-4" />
          <span>Flow Studio IA (Vidéo 12s–30s • Scènes &amp; Mouvement)</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('motion')}
          className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer ${
            activeTab === 'motion'
              ? 'bg-[#7C3AED] text-white shadow-md'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          <Workflow className="w-4 h-4" />
          <span>Motion Design Studio (Flyers &amp; Photo Produit 5s–30s)</span>
        </button>
      </div>

      {activeTab === 'flow' ? (
        <FlowVideoStudioPanel onAttachMedia={handleSendToComposer} />
      ) : (
        <MotionStudioPanel onAttachMedia={handleSendToComposer} />
      )}
    </div>
  );
}
