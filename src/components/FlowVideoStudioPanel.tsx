'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  buildDeterministicFlowStoryboard,
  extractVideoLastFrame,
  FLOW_CAMERA_LABELS,
  FLOW_PROVIDER_LABELS,
  FlowAspectRatio,
  FlowCameraMove,
  FlowScene,
  FlowStoryboard,
  FlowVideoProvider,
  stitchFlowTimelineToWebm,
} from '@/lib/flow-video-studio';
import {
  Clapperboard,
  Sparkles,
  Upload,
  Play,
  Download,
  Send,
  Loader2,
  Plus,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Film,
  UserCheck,
  Wand2,
  X,
} from 'lucide-react';

interface ConfiguredProviders {
  veo: boolean;
  fal: boolean;
  replicate: boolean;
  hf_wan: boolean;
  cloudflare_cinema: boolean;
}

interface FlowVideoStudioPanelProps {
  onAttachMedia?: (url: string, meta?: { isVideo?: boolean; caption?: string }) => void;
}

async function compressIngredientImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Lecture fichier impossible'));
    reader.onload = (ev) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Format image invalide'));
      img.onload = () => {
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(64, Math.round(img.width * scale));
        const h = Math.max(64, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(String(ev.target?.result || ''));
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.88));
      };
      img.src = String(ev.target?.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export function FlowVideoStudioPanel({ onAttachMedia }: FlowVideoStudioPanelProps) {
  const [prompt, setPrompt] = useState('');
  const [totalDurationSec, setTotalDurationSec] = useState<number>(15);
  const [aspectRatio, setAspectRatio] = useState<FlowAspectRatio>('9:16');
  const [style, setStyle] = useState<string>('cinematic');
  const [provider, setProvider] = useState<FlowVideoProvider>('auto');
  const [ingredientImageUrl, setIngredientImageUrl] = useState<string | null>(null);
  const [showSubtitles, setShowSubtitles] = useState<boolean>(true);

  const [configured, setConfigured] = useState<ConfiguredProviders | null>(null);
  const [storyboard, setStoryboard] = useState<FlowStoryboard | null>(null);
  const [planning, setPlanning] = useState(false);
  const [chaining, setChaining] = useState(false);
  const [stitching, setStitching] = useState(false);
  const [stitchProgress, setStitchProgress] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const ingredientInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    fetch('/api/ai/generate-video?action=status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.configuredVideoProviders) {
          setConfigured(data.configuredVideoProviders);
        }
      })
      .catch(() => {});
  }, []);

  const handleUploadIngredient = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressIngredientImage(file);
      setIngredientImageUrl(dataUrl);
      setNotice('Ingrédient visuel importé ! Il servira de référence de départ pour votre première scène.');
      setErrorMsg(null);
    } catch {
      setErrorMsg("Impossible de charger l'image ingrédient.");
    }
  };

  const handlePlanStoryboard = async () => {
    const clean = prompt.trim();
    if (clean.length < 2) {
      setErrorMsg('Décrivez votre vidéo (personnage, action, gestes, décor) avant de créer le storyboard.');
      return;
    }

    setPlanning(true);
    setErrorMsg(null);
    setNotice(null);

    try {
      const res = await fetch('/api/ai/video-storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: clean,
          totalDurationSec,
          aspectRatio,
          style,
          hasIngredientImage: Boolean(ingredientImageUrl),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 402 || res.status === 401 || res.status === 429) {
        setErrorMsg(data.error || 'Accès refusé ou limite atteinte.');
        setPlanning(false);
        return;
      }

      if (res.ok && data?.storyboard) {
        const sb = data.storyboard as FlowStoryboard;
        if (ingredientImageUrl && sb.scenes[0]) {
          sb.scenes[0].startImageUrl = ingredientImageUrl;
        }
        sb.ingredientImageUrl = ingredientImageUrl;
        setStoryboard(sb);
        if (data.configuredVideoProviders) setConfigured(data.configuredVideoProviders);
        setNotice(
          `Storyboard Google Flow créé : ${sb.scenes.length} scènes (${sb.totalDurationSec}s au total). Cliquez sur « Générer toutes les scènes en chaîne ».`
        );
        setPlanning(false);
        return;
      }
    } catch {
      // seamless deterministic fallback below
    }

    const fb = buildDeterministicFlowStoryboard(
      clean,
      totalDurationSec,
      aspectRatio,
      style,
      ingredientImageUrl
    );
    setStoryboard(fb);
    setNotice(`Storyboard créé (${fb.scenes.length} scènes • ${fb.totalDurationSec}s).`);
    setPlanning(false);
  };

  const updateScene = (idx: number, patch: Partial<FlowScene>) => {
    setStoryboard((prev) => {
      if (!prev) return prev;
      const nextScenes = prev.scenes.map((sc, i) => (i === idx ? { ...sc, ...patch } : sc));
      return {
        ...prev,
        totalDurationSec: nextScenes.reduce((acc, s) => acc + s.durationSec, 0),
        scenes: nextScenes,
      };
    });
  };

  const pollVideoJob = async (
    prov: 'fal' | 'replicate' | 'veo',
    job: { jobId?: string; statusUrl?: string; responseUrl?: string }
  ): Promise<{ videoUrl?: string; error?: string }> => {
    for (let attempt = 0; attempt < 42; attempt++) {
      await new Promise((r) => setTimeout(r, 3000));
      const qs = new URLSearchParams({
        action: 'poll',
        provider: prov,
        ...(job.jobId ? { jobId: job.jobId } : {}),
        ...(job.statusUrl ? { statusUrl: job.statusUrl } : {}),
        ...(job.responseUrl ? { responseUrl: job.responseUrl } : {}),
      });
      const res = await fetch(`/api/ai/generate-video?${qs.toString()}`);
      const data = await res.json().catch(() => ({}));
      if (data.status === 'completed' && data.videoUrl) {
        return { videoUrl: data.videoUrl };
      }
      if (data.status === 'error') {
        return { error: data.error || 'Échec du rendu vidéo IA' };
      }
    }
    return { error: 'Délai dépassé (126s) lors de la génération vidéo IA' };
  };

  const generateSingleScene = async (
    idx: number,
    explicitStartImage?: string | null
  ): Promise<{ lastFrameUrl: string | null }> => {
    if (!storyboard) return { lastFrameUrl: null };
    const scene = storyboard.scenes[idx];
    if (!scene) return { lastFrameUrl: null };

    const anchorImg =
      explicitStartImage ??
      scene.startImageUrl ??
      (idx === 0 ? storyboard.ingredientImageUrl || null : null);

    updateScene(idx, { status: 'generating', notice: 'Rendu du plan en cours...' });

    try {
      const res = await fetch('/api/ai/generate-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: scene.actionPrompt,
          characterBible: storyboard.characterBible,
          aspectRatio: storyboard.aspectRatio,
          durationSec: Math.min(8, Math.max(4, scene.durationSec)),
          provider,
          startImageUrl: anchorImg,
        }),
      });
      const data = await res.json().catch(() => ({}));

      if (!res.ok) {
        updateScene(idx, {
          status: 'error',
          notice: data.error || `Erreur HTTP ${res.status}`,
        });
        return { lastFrameUrl: null };
      }

      if (data.status === 'queued' && (data.providerUsed === 'fal' || data.providerUsed === 'replicate' || data.providerUsed === 'veo')) {
        updateScene(idx, {
          status: 'queued',
          providerUsed: data.providerUsed,
          notice: `Rendu vidéo IA en file (${data.providerUsed.toUpperCase()})...`,
        });
        const polled = await pollVideoJob(data.providerUsed, {
          jobId: data.jobId,
          statusUrl: data.statusUrl,
          responseUrl: data.responseUrl,
        });
        if (polled.videoUrl) {
          const lastFrame = await extractVideoLastFrame(polled.videoUrl);
          updateScene(idx, {
            status: 'completed',
            mode: 'real_ai_video',
            videoUrl: polled.videoUrl,
            lastFrameUrl: lastFrame,
            providerUsed: data.providerUsed,
            notice: `Clip vidéo IA généré (${data.providerUsed.toUpperCase()})`,
          });
          return { lastFrameUrl: lastFrame };
        }
        updateScene(idx, {
          status: 'error',
          notice: polled.error || 'Rendu vidéo interrompu',
        });
        return { lastFrameUrl: null };
      }

      if (data.status === 'completed' && data.videoUrl) {
        const lastFrame = await extractVideoLastFrame(data.videoUrl);
        updateScene(idx, {
          status: 'completed',
          mode: 'real_ai_video',
          videoUrl: data.videoUrl,
          lastFrameUrl: lastFrame,
          providerUsed: data.providerUsed,
          notice: `Clip vidéo IA généré (${String(data.providerUsed || '').toUpperCase()})`,
        });
        return { lastFrameUrl: lastFrame };
      }

      if (data.status === 'completed' && data.keyframeImageUrl) {
        updateScene(idx, {
          status: 'completed',
          mode: 'cloudflare_keyframe',
          keyframeImageUrl: data.keyframeImageUrl,
          lastFrameUrl: data.keyframeImageUrl,
          providerUsed: data.providerUsed || 'cloudflare_cinema',
          notice: data.notice || 'Image clé Cloudflare FLUX.1 prête pour animation caméra',
        });
        return { lastFrameUrl: data.keyframeImageUrl };
      }

      updateScene(idx, { status: 'error', notice: data.error || 'Réponse inattendue' });
      return { lastFrameUrl: null };
    } catch (err) {
      updateScene(idx, {
        status: 'error',
        notice: err instanceof Error ? err.message : 'Erreur réseau',
      });
      return { lastFrameUrl: null };
    }
  };

  const handleGenerateAllChained = async () => {
    if (!storyboard) return;
    setChaining(true);
    setErrorMsg(null);
    setNotice('Enchaînement Flow démarré : génération scène par scène avec capture Last-Frame Extend...');

    let prevLastFrame: string | null = storyboard.ingredientImageUrl || null;
    for (let i = 0; i < storyboard.scenes.length; i++) {
      const anchor = i === 0 ? storyboard.scenes[0]?.startImageUrl || prevLastFrame : prevLastFrame;
      if (i > 0 && anchor) {
        updateScene(i, { startImageUrl: anchor });
      }
      const result = await generateSingleScene(i, anchor);
      if (result.lastFrameUrl) {
        prevLastFrame = result.lastFrameUrl;
      }
    }

    setChaining(false);
    setNotice('Toutes les scènes sont prêtes ! Cliquez sur « Assembler Film .webm » pour exporter votre vidéo 12s–30s.');
  };

  const handleExtendFromScene = (idx: number) => {
    if (!storyboard) return;
    const currentTotal = storyboard.scenes.reduce((a, s) => a + s.durationSec, 0);
    if (currentTotal >= 30) {
      setErrorMsg('Durée maximale de 30 secondes atteinte.');
      return;
    }
    const source = storyboard.scenes[idx];
    const addDur = Math.min(5, 30 - currentTotal);
    const anchor = source.lastFrameUrl || source.keyframeImageUrl || source.startImageUrl || null;
    const newScene: FlowScene = {
      id: `scene-${storyboard.scenes.length + 1}-${Date.now()}`,
      index: storyboard.scenes.length,
      title: `Extension (+${addDur}s depuis Scène ${idx + 1})`,
      actionPrompt: `Seamless continuation from the last frame: ${storyboard.prompt}, subject continues walking and gesturing naturally with smooth camera follow`,
      durationSec: addDur,
      cameraMove: 'tracking_forward',
      transition: 'crossfade',
      overlayCaption: 'Suite en action →',
      startImageUrl: anchor,
      mode: 'pending',
      status: 'idle',
    };
    setStoryboard((prev) =>
      prev
        ? {
            ...prev,
            totalDurationSec: currentTotal + addDur,
            scenes: [...prev.scenes, newScene],
          }
        : prev
    );
    setNotice(`Plan d'extension (+${addDur}s) ajouté et ancré sur la dernière image de la Scène ${idx + 1}.`);
  };

  const handleAssembleWebm = async (attachToPost: boolean) => {
    if (!storyboard) return;
    setStitching(true);
    setStitchProgress(0);
    setErrorMsg(null);
    try {
      const res = await stitchFlowTimelineToWebm(storyboard, {
        showSubtitles,
        onProgress: (pct) => setStitchProgress(pct),
      });
      if (!res.dataUrl) {
        throw new Error('Assemblage .webm indisponible sur ce navigateur');
      }
      if (attachToPost && onAttachMedia) {
        onAttachMedia(res.dataUrl, {
          isVideo: true,
          caption: storyboard.scenes.map((s) => s.overlayCaption).filter(Boolean).join('\n'),
        });
      } else {
        const a = document.createElement('a');
        a.href = res.dataUrl;
        a.download = `pulsesocial-flow-${res.totalDurationSec}s-${Date.now()}.webm`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
      setNotice(`Film Flow assemblé avec succès (${res.totalDurationSec}s en .webm) !`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Erreur lors de l'assemblage vidéo.");
    } finally {
      setStitching(false);
      setStitchProgress(0);
    }
  };

  const totalCurrentSec = storyboard
    ? storyboard.scenes.reduce((acc, s) => acc + s.durationSec, 0)
    : totalDurationSec;

  return (
    <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-slate-950 via-indigo-950/85 to-slate-900 border border-violet-500/35 space-y-5 shadow-2xl text-white">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-white/10 gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-violet-600 via-fuchsia-500 to-amber-400 flex items-center justify-center shadow-lg shrink-0">
            <Clapperboard className="w-5 h-5 text-white" />
          </div>
          <div>
            <h4 className="text-sm sm:text-base font-extrabold text-white flex items-center gap-2 flex-wrap">
              <span>Flow Studio IA — Vidéos Multi-Scènes (12s–30s)</span>
              <span className="text-[10px] uppercase px-2 py-0.5 rounded-full bg-violet-500/25 text-violet-200 border border-violet-400/40 font-extrabold">
                Style Google Flow • T2V / I2V / Extend
              </span>
            </h4>
            <p className="text-[11px] text-slate-300">
              Découpage Réalisateur Gemini + enchaînement Last-Frame Extend pour animer personnages et produits sur 12s à 30s.
            </p>
          </div>
        </div>

        {/* Live connector pills */}
        {configured && (
          <div className="flex flex-wrap gap-1.5 text-[10px] font-bold">
            <span
              className={`px-2 py-0.5 rounded-full border ${
                configured.fal
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 text-slate-400 border-white/10'
              }`}
            >
              fal.ai {configured.fal ? '✓' : 'off'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full border ${
                configured.veo
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 text-slate-400 border-white/10'
              }`}
            >
              Veo {configured.veo ? '✓' : 'off'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full border ${
                configured.replicate
                  ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                  : 'bg-slate-800 text-slate-400 border-white/10'
              }`}
            >
              Replicate {configured.replicate ? '✓' : 'off'}
            </span>
            <span
              className={`px-2 py-0.5 rounded-full border ${
                configured.cloudflare_cinema
                  ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                  : 'bg-slate-800 text-slate-400 border-white/10'
              }`}
            >
              Cloudflare Cinéma {configured.cloudflare_cinema ? '✓ Gratuit' : 'off'}
            </span>
          </div>
        )}
      </div>

      {/* Prompt & Controls */}
      <div className="space-y-3">
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-violet-300 mb-1">
            Scénario &amp; Mouvement souhaité (personnage qui marche, gestes, présentation produit...) :
          </label>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="Ex: Un jeune entrepreneur africain en costume moderne marche dans un bureau lumineux, sourit à la caméra et présente notre flacon de parfum avec des gestes naturels..."
            className="w-full px-3 py-2.5 text-xs rounded-xl border border-violet-500/40 bg-slate-900/90 text-white placeholder-slate-500 focus:outline-none focus:border-violet-400"
          />
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">Durée du film :</label>
            <select
              value={totalDurationSec}
              onChange={(e) => setTotalDurationSec(Number(e.target.value))}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              <option value={12}>12 secondes (3 plans)</option>
              <option value={15}>15 secondes (3 plans)</option>
              <option value={20}>20 secondes (4 plans)</option>
              <option value={25}>25 secondes (5 plans)</option>
              <option value={30}>30 secondes (5 plans)</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">Format vidéo :</label>
            <select
              value={aspectRatio}
              onChange={(e) => setAspectRatio(e.target.value as FlowAspectRatio)}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              <option value="9:16">9:16 (TikTok / Reels)</option>
              <option value="16:9">16:9 (YouTube / LinkedIn)</option>
              <option value="1:1">1:1 (Feed Carré)</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">Style visuel :</label>
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value)}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              <option value="cinematic">Cinématique Réaliste</option>
              <option value="photorealistic">Publicité 8K Studio</option>
              <option value="vibrant">Vibrant Social Selling</option>
              <option value="luxury">Luxe &amp; Mode</option>
              <option value="corporate">Corporate B2B</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">Moteur Vidéo IA :</label>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as FlowVideoProvider)}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              {FLOW_PROVIDER_LABELS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>

          <div className="col-span-2 sm:col-span-1 flex items-end">
            <input
              ref={ingredientInputRef}
              type="file"
              accept="image/*"
              onChange={handleUploadIngredient}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => ingredientInputRef.current?.click()}
              className="w-full py-1.5 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-semibold text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-amber-400" />
              <span>{ingredientImageUrl ? 'Ingrédient ✓' : 'Ingrédient photo'}</span>
            </button>
          </div>
        </div>

        {ingredientImageUrl && (
          <div className="flex items-center gap-3 p-2.5 rounded-xl bg-slate-900/90 border border-amber-400/30">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={ingredientImageUrl}
              alt="Ingrédient Flow"
              className="w-12 h-12 rounded-lg object-cover border border-white/15"
            />
            <div className="flex-1 text-[11px] text-slate-300">
              <strong className="text-amber-300">Ingrédient de référence actif</strong> — utilisé pour ancrer la Scène 1 en Image-to-Video (animation de ce sujet/produit).
            </div>
            <button
              type="button"
              onClick={() => setIngredientImageUrl(null)}
              className="p-1 rounded-lg hover:bg-white/10 text-slate-400 hover:text-white cursor-pointer"
              title="Retirer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={handlePlanStoryboard}
          disabled={planning || chaining || prompt.trim().length < 2}
          className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 hover:brightness-110 disabled:opacity-50 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-lg cursor-pointer"
        >
          {planning ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Découpage Réalisateur Gemini en cours...</span>
            </>
          ) : (
            <>
              <Wand2 className="w-4 h-4" />
              <span>1. Créer le Storyboard Multi-Scènes ({totalDurationSec}s)</span>
            </>
          )}
        </button>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-500/20 border border-rose-500/40 text-rose-200 text-xs flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
        )}

        {notice && (
          <div className="p-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-200 text-[11px] flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Scene Builder Timeline (Google Flow Style) */}
      {storyboard && (
        <div className="pt-4 border-t border-white/10 space-y-4">
          <div className="p-3 rounded-xl bg-black/35 border border-white/10 space-y-1.5">
            <label className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-amber-300">
              <UserCheck className="w-3.5 h-3.5" />
              <span>Bible Personnage &amp; Continuité (Ingrédient global partagé entre toutes les scènes)</span>
            </label>
            <input
              type="text"
              value={storyboard.characterBible}
              onChange={(e) =>
                setStoryboard((prev) => (prev ? { ...prev, characterBible: e.target.value } : prev))
              }
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-white/10 bg-slate-900 text-slate-100"
            />
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="text-xs font-bold text-slate-200 flex items-center gap-2">
              <Film className="w-4 h-4 text-violet-400" />
              <span>
                Timeline Scene Builder : {storyboard.scenes.length} plans • {totalCurrentSec}s au total
              </span>
            </div>

            <button
              type="button"
              disabled={chaining || stitching}
              onClick={handleGenerateAllChained}
              className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold flex items-center justify-center gap-2 shadow-md cursor-pointer"
            >
              {chaining ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Génération en chaîne (Auto-Extend)...</span>
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  <span>2. Générer toutes les scènes en chaîne (Auto-Extend)</span>
                </>
              )}
            </button>
          </div>

          {/* Scenes Grid */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {storyboard.scenes.map((scene, idx) => (
              <div
                key={scene.id}
                className="p-3 rounded-xl bg-slate-900/90 border border-white/10 flex flex-col justify-between gap-2.5"
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-violet-300">
                      Plan {idx + 1} · {scene.durationSec}s
                    </span>
                    <span
                      className={`text-[9px] font-bold uppercase px-2 py-0.5 rounded-full border ${
                        scene.mode === 'real_ai_video'
                          ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                          : scene.mode === 'cloudflare_keyframe'
                            ? 'bg-sky-500/20 text-sky-300 border-sky-500/40'
                            : scene.status === 'error'
                              ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                              : 'bg-slate-800 text-slate-300 border-white/10'
                      }`}
                    >
                      {scene.status === 'generating' || scene.status === 'queued'
                        ? 'Rendu...'
                        : scene.mode === 'real_ai_video'
                          ? `Vidéo IA (${scene.providerUsed})`
                          : scene.mode === 'cloudflare_keyframe'
                            ? 'Cloudflare Ciné'
                            : scene.status === 'error'
                              ? 'Erreur'
                              : 'En attente'}
                    </span>
                  </div>

                  {/* Preview */}
                  <div className="aspect-video rounded-lg bg-slate-950 border border-white/10 overflow-hidden flex items-center justify-center relative">
                    {scene.videoUrl ? (
                      <video
                        src={scene.videoUrl}
                        controls
                        loop
                        muted
                        playsInline
                        className="w-full h-full object-cover"
                      />
                    ) : scene.keyframeImageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={scene.keyframeImageUrl}
                        alt={scene.title}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="text-[11px] text-slate-500 px-3 text-center">
                        {scene.status === 'generating' || scene.status === 'queued' ? (
                          <span className="inline-flex items-center gap-1.5 text-violet-300">
                            <Loader2 className="w-4 h-4 animate-spin" /> Génération en cours...
                          </span>
                        ) : (
                          scene.title
                        )}
                      </div>
                    )}
                    {scene.startImageUrl && (
                      <span className="absolute top-1.5 left-1.5 text-[9px] px-1.5 py-0.5 rounded bg-black/70 text-amber-300 border border-amber-400/30 font-bold">
                        I2V Ancré
                      </span>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <textarea
                      rows={3}
                      value={scene.actionPrompt}
                      onChange={(e) => updateScene(idx, { actionPrompt: e.target.value })}
                      className="w-full px-2 py-1.5 text-[11px] rounded-lg border border-white/10 bg-slate-950 text-slate-200"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={scene.cameraMove}
                        onChange={(e) =>
                          updateScene(idx, { cameraMove: e.target.value as FlowCameraMove })
                        }
                        className="px-2 py-1 text-[10px] rounded-lg border border-white/10 bg-slate-950 text-slate-200"
                      >
                        {FLOW_CAMERA_LABELS.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.label}
                          </option>
                        ))}
                      </select>
                      <input
                        type="text"
                        value={scene.overlayCaption}
                        onChange={(e) => updateScene(idx, { overlayCaption: e.target.value })}
                        placeholder="Sous-titre FR"
                        className="px-2 py-1 text-[10px] rounded-lg border border-white/10 bg-slate-950 text-slate-200"
                      />
                    </div>
                  </div>

                  {scene.notice && (
                    <p className="text-[10px] text-slate-400 leading-snug">{scene.notice}</p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    disabled={chaining || scene.status === 'generating' || scene.status === 'queued'}
                    onClick={() => generateSingleScene(idx)}
                    className="flex-1 py-1.5 px-2 rounded-lg bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3 text-violet-400" />
                    <span>{scene.videoUrl || scene.keyframeImageUrl ? 'Régénérer' : 'Générer'}</span>
                  </button>

                  {totalCurrentSec < 30 && (
                    <button
                      type="button"
                      disabled={chaining}
                      onClick={() => handleExtendFromScene(idx)}
                      className="py-1.5 px-2 rounded-lg bg-violet-600/30 hover:bg-violet-600/50 border border-violet-400/30 text-[10px] font-bold text-violet-200 flex items-center gap-1 cursor-pointer"
                      title="Prolonger la scène à partir de la dernière image"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Prolonger</span>
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Stitch & Export Bar */}
          <div className="p-3.5 rounded-xl bg-black/40 border border-white/10 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={showSubtitles}
                onChange={(e) => setShowSubtitles(e.target.checked)}
                className="accent-violet-500 w-4 h-4"
              />
              <span>Incruster les sous-titres cinématiques</span>
            </label>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={stitching || chaining}
                onClick={() => handleAssembleWebm(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                {stitching ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Assemblage {stitchProgress}%...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-3.5 h-3.5 text-amber-400" />
                    <span>3. Assembler &amp; Télécharger ({totalCurrentSec}s .webm)</span>
                  </>
                )}
              </button>

              {onAttachMedia && (
                <button
                  type="button"
                  disabled={stitching || chaining}
                  onClick={() => handleAssembleWebm(true)}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:brightness-110 disabled:opacity-50 text-white text-xs font-extrabold flex items-center gap-1.5 shadow-md cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Envoyer au Compositeur (Reel / TikTok)</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {!storyboard && (
        <div className="p-3 rounded-xl bg-white/5 border border-white/10 text-[11px] text-slate-300 flex items-start gap-2">
          <Sparkles className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <strong>Comment ça marche (façon Google Flow) :</strong> décrivez l&apos;action souhaitée (marche, gestes, produit), choisissez <strong>12s à 30s</strong>, créez le storyboard puis lancez l&apos;enchaînement. Pour un mouvement humain 100 % réaliste, configurez <code>FAL_KEY</code>, <code>REPLICATE_API_TOKEN</code> ou <code>ENABLE_GOOGLE_VEO=true</code>. Sans clé vidéo payante, <strong>Cloudflare Cinéma</strong> génère gratuitement une scène visuelle distincte par plan.
          </div>
        </div>
      )}
    </div>
  );
}
