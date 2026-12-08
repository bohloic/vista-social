'use client';

export const dynamic = 'force-dynamic';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { MotionStudioPanel } from '@/components/MotionStudioPanel';
import { MotionBlueprint } from '@/lib/motion-studio';
import { Sparkles, Send, ArrowRight, CheckCircle2, Cpu, Workflow } from 'lucide-react';

export default function StudioPage() {
  const router = useRouter();
  const [attachedNotice, setAttachedNotice] = useState<string | null>(null);

  const handleSendToComposer = (url: string, meta?: { isVideo?: boolean; blueprint?: MotionBlueprint }) => {
    try {
      const existingRaw = sessionStorage.getItem('pulsesocial_composer_draft');
      const existing = existingRaw ? JSON.parse(existingRaw) : {};
      const nextMedia = Array.isArray(existing.mediaUrls) ? [...existing.mediaUrls, url] : [url];
      const suggestedCaption =
        existing.content ||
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
            Créez des visuels animés sur mesure (Vidéo .webm &amp; PNG HD) ou connectez vos APIs FLUX, Leonardo.AI et workflows n8n.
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
            <Cpu className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-xs font-extrabold text-slate-900">Moteur Motion Design Temps Réel</h3>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              Zéro visuel générique : chaque prompt génère une scène animée avec typographie vectorielle, palette adaptée et export vidéo `.webm` ou PNG HD.
            </p>
          </div>
        </div>

        <div className="clay-card p-4 flex items-start gap-3">
          <div className="w-9 h-9 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
            <Workflow className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-xs font-extrabold text-slate-900">Connecteurs API Sur Mesure (FLUX / Leonardo / n8n)</h3>
            <p className="text-[11px] text-slate-500 mt-0.5 leading-relaxed">
              Orchestrez vos webhooks n8n (`N8N_STUDIO_WEBHOOK_URL`) ou modèles FLUX / Leonardo.AI côté serveur pour combiner fond photoréaliste et animation Motion Design.
            </p>
          </div>
        </div>
      </div>

      <MotionStudioPanel onAttachMedia={handleSendToComposer} />
    </div>
  );
}
