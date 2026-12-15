'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  buildDeterministicMotionBlueprint,
  exportMotionFramePng,
  getMotionCanvasDimensions,
  IMAGE_MOTION_LABELS,
  ImageMotionId,
  loadImageElement,
  MOTION_PRESET_LABELS,
  MotionAspectRatio,
  MotionBlueprint,
  MotionPresetId,
  recordMotionVideoWebm,
  renderMotionFrame,
} from '@/lib/motion-studio';
import {
  Sparkles,
  Play,
  Pause,
  RotateCcw,
  Film,
  Image as ImageIcon,
  Download,
  Loader2,
  Wand2,
  Upload,
  CheckCircle2,
  AlertCircle,
  Sliders,
} from 'lucide-react';

export type StudioProvider = 'auto' | 'cloudflare' | 'flux' | 'motion_design';

const VALID_PROVIDERS: StudioProvider[] = ['auto', 'cloudflare', 'flux', 'motion_design'];
const VALID_IMAGE_MOTIONS: ImageMotionId[] = [
  'ken_burns_zoom',
  'floating_3d_card',
  'parallax_pan',
  'pulse_beat',
  'reveal_curtain',
];

interface MotionStudioPanelProps {
  platform?: string;
  initialPrompt?: string;
  onAttachMedia?: (url: string, meta?: { isVideo?: boolean; blueprint?: MotionBlueprint }) => void;
  onClose?: () => void;
  compact?: boolean;
}

export function MotionStudioPanel({
  platform = 'instagram',
  initialPrompt = '',
  onAttachMedia,
  onClose,
  compact = false,
}: MotionStudioPanelProps) {
  const [prompt, setPrompt] = useState(initialPrompt);
  const [provider, setProvider] = useState<StudioProvider>('auto');
  const [aspectRatio, setAspectRatio] = useState<MotionAspectRatio>('1:1');
  const [style, setStyle] = useState<
    'photorealistic' | 'cinematic' | 'vibrant' | 'luxury' | 'corporate' | 'minimalist' | 'flyer_promo' | '3d_clay'
  >('vibrant');
  const [motionPreset, setMotionPreset] = useState<MotionPresetId>('kinetic_typography');
  const [imageMotion, setImageMotion] = useState<ImageMotionId>('ken_burns_zoom');
  const [durationSec, setDurationSec] = useState<number>(12);

  const [blueprint, setBlueprint] = useState<MotionBlueprint | null>(null);
  const [bgImageEl, setBgImageEl] = useState<HTMLImageElement | null>(null);
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Playback state (progressRef drives 60fps rAF loop without triggering 60 React re-renders/s)
  const [isPlaying, setIsPlaying] = useState(true);
  const [progress, setProgress] = useState(0.85);
  const [exportingType, setExportingType] = useState<'png' | 'webm' | null>(null);
  const [exportProgress, setExportProgress] = useState<number>(0);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const bgUploadRef = useRef<HTMLInputElement>(null);
  const animRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const progressRef = useRef<number>(0.85);
  const timelineInputRef = useRef<HTMLInputElement>(null);

  // Persist /studio settings across page refresh when not inside compact modal
  useEffect(() => {
    if (compact || typeof window === 'undefined') return;
    try {
      const raw = sessionStorage.getItem('pulsesocial_studio_draft');
      if (raw) {
        const d = JSON.parse(raw);
        if (typeof d.prompt === 'string' && !initialPrompt) setPrompt(d.prompt);
        if (VALID_PROVIDERS.includes(d.provider)) setProvider(d.provider);
        if (d.aspectRatio) setAspectRatio(d.aspectRatio);
        if (d.style) setStyle(d.style);
        if (d.motionPreset) setMotionPreset(d.motionPreset);
        if (VALID_IMAGE_MOTIONS.includes(d.imageMotion)) setImageMotion(d.imageMotion);
        if (typeof d.durationSec === 'number') setDurationSec(d.durationSec);
        if (d.blueprint) setBlueprint(d.blueprint);
      }
    } catch {
      // ignore
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compact]);

  useEffect(() => {
    if (compact || typeof window === 'undefined') return;
    try {
      const safeBlueprint =
        blueprint && blueprint.backgroundImageUrl && blueprint.backgroundImageUrl.length > 200_000
          ? { ...blueprint, backgroundImageUrl: null }
          : blueprint;
      sessionStorage.setItem(
        'pulsesocial_studio_draft',
        JSON.stringify({
          prompt,
          provider,
          aspectRatio,
          style,
          motionPreset,
          imageMotion,
          durationSec,
          blueprint: safeBlueprint,
        })
      );
    } catch {
      // ignore quota errors
    }
  }, [compact, prompt, provider, aspectRatio, style, motionPreset, imageMotion, durationSec, blueprint]);

  // Sync background HTMLImageElement whenever blueprint.backgroundImageUrl changes
  useEffect(() => {
    let active = true;
    if (blueprint?.backgroundImageUrl) {
      loadImageElement(blueprint.backgroundImageUrl).then((img) => {
        if (active) setBgImageEl(img);
      });
    } else {
      setBgImageEl(null);
    }
    return () => {
      active = false;
    };
  }, [blueprint?.backgroundImageUrl]);

  // 60fps Canvas Motion Design animation loop (zero React setState inside rAF)
  useEffect(() => {
    if (!blueprint || !canvasRef.current) return;

    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width, height } = getMotionCanvasDimensions(blueprint.aspectRatio);
    // Keep live preview crisp & responsive
    const previewScale = Math.min(1, 720 / Math.max(width, height));
    const cw = Math.round(width * previewScale);
    const ch = Math.round(height * previewScale);
    if (canvas.width !== cw) canvas.width = cw;
    if (canvas.height !== ch) canvas.height = ch;

    const durationMs = Math.max(3, blueprint.durationSec) * 1000;

    const drawAt = (p: number) => {
      ctx.save();
      ctx.scale(cw / width, ch / height);
      renderMotionFrame(ctx, width, height, p, blueprint, bgImageEl);
      ctx.restore();
    };

    if (!isPlaying) {
      drawAt(progressRef.current);
      return;
    }

    startTimeRef.current = performance.now() - progressRef.current * durationMs;
    const loop = (now: number) => {
      const elapsed = (now - startTimeRef.current) % (durationMs + 700);
      const nextP = Math.min(1, elapsed / durationMs);
      progressRef.current = nextP;
      if (timelineInputRef.current) {
        timelineInputRef.current.value = String(Math.round(nextP * 100));
      }
      drawAt(nextP);
      animRef.current = requestAnimationFrame(loop);
    };
    animRef.current = requestAnimationFrame(loop);

    return () => {
      if (animRef.current !== null) cancelAnimationFrame(animRef.current);
    };
  }, [blueprint, bgImageEl, isPlaying]);

  // Re-render immediately when paused & blueprint text/color/scrub changes
  useEffect(() => {
    if (!blueprint || isPlaying || !canvasRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const { width, height } = getMotionCanvasDimensions(blueprint.aspectRatio);
    const previewScale = Math.min(1, 720 / Math.max(width, height));
    const cw = Math.round(width * previewScale);
    const ch = Math.round(height * previewScale);
    ctx.save();
    ctx.scale(cw / width, ch / height);
    renderMotionFrame(ctx, width, height, progress, blueprint, bgImageEl);
    ctx.restore();
  }, [blueprint, bgImageEl, isPlaying, progress]);

  const handleGenerate = async () => {
    const clean = prompt.trim();
    if (clean.length < 2) {
      setErrorMsg('Décrivez votre idée (minimum 2 caractères) pour générer votre scène Motion Design.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setNotice(null);

    try {
      const res = await fetch('/api/ai/generate-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: clean,
          aspectRatio,
          style,
          platform,
          optimizeWithLLM: true,
          provider,
          motionPreset,
          imageMotion,
          durationSec,
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data?.motionBlueprint) {
        setBlueprint(data.motionBlueprint);
        setMotionPreset(data.motionBlueprint.motionPreset);
        if (data.motionBlueprint.imageMotion) {
          setImageMotion(data.motionBlueprint.imageMotion);
        }
        setNotice(data.providerNotice || 'Scène Motion Design générée avec succès !');
        progressRef.current = 0;
        setProgress(0);
        setIsPlaying(true);
        setLoading(false);
        return;
      }

      if (res.status === 429) {
        setErrorMsg(data.error || 'Limite de requêtes atteinte.');
      }
    } catch {
      // fallback seamlessly to deterministic client-side blueprint so user always gets a concrete result
    }

    const localBp = buildDeterministicMotionBlueprint(clean, style, aspectRatio, {
      motionPreset,
      imageMotion,
      durationSec,
      providerUsed: 'motion_design',
    });
    setBlueprint(localBp);
    setNotice('Scène Motion Design 60fps générée sur mesure depuis votre prompt.');
    progressRef.current = 0;
    setProgress(0);
    setIsPlaying(true);
    setLoading(false);
  };

  const handleUploadCustomBackground = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string;
      if (dataUrl) {
        const activeMotion: ImageMotionId =
          imageMotion === 'ken_burns_zoom' ? 'floating_3d_card' : imageMotion;
        setImageMotion(activeMotion);
        setBlueprint((prev) =>
          prev
            ? { ...prev, backgroundImageUrl: dataUrl, imageMotion: activeMotion }
            : buildDeterministicMotionBlueprint(prompt || 'Visuel Produit', style, aspectRatio, {
                motionPreset,
                imageMotion: activeMotion,
                durationSec,
                backgroundImageUrl: dataUrl,
              })
        );
        progressRef.current = 0;
        setProgress(0);
        setIsPlaying(true);
        setNotice("Photo produit importée et animée en direct ! Changez le mode dans « Mouvement Image / Caméra » si besoin.");
      }
    };
    reader.readAsDataURL(file);
  };

  const updateBlueprintField = <K extends keyof MotionBlueprint>(key: K, value: MotionBlueprint[K]) => {
    setBlueprint((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handleExportPng = async (attachToPost: boolean) => {
    if (!blueprint) return;
    setExportingType('png');
    try {
      const pngUrl = await exportMotionFramePng(blueprint, bgImageEl);
      if (!pngUrl) throw new Error('Export PNG impossible');
      if (attachToPost && onAttachMedia) {
        onAttachMedia(pngUrl, { isVideo: false, blueprint });
      } else {
        const a = document.createElement('a');
        a.href = pngUrl;
        a.download = `pulsesocial-motion-${Date.now()}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch {
      setErrorMsg("Impossible d'exporter l'image PNG.");
    } finally {
      setExportingType(null);
    }
  };

  const handleExportVideo = async (attachToPost: boolean) => {
    if (!blueprint) return;
    setExportingType('webm');
    setExportProgress(0);
    try {
      const result = await recordMotionVideoWebm(blueprint, bgImageEl, (pct) => setExportProgress(pct));
      if (!result.dataUrl) throw new Error('Export vidéo impossible');
      if (attachToPost && onAttachMedia) {
        onAttachMedia(result.dataUrl, { isVideo: result.isVideo, blueprint });
      } else {
        const ext = result.isVideo ? 'webm' : 'png';
        const a = document.createElement('a');
        a.href = result.dataUrl;
        a.download = `pulsesocial-motion-${Date.now()}.${ext}`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    } catch {
      setErrorMsg("Erreur lors de l'enregistrement vidéo Motion Design.");
    } finally {
      setExportingType(null);
      setExportProgress(0);
    }
  };

  return (
    <div className="p-4 rounded-2xl bg-gradient-to-br from-slate-900 via-indigo-950/80 to-purple-950/60 border border-indigo-500/30 space-y-4 shadow-2xl text-white">
      {/* Header */}
      <div className="flex items-center justify-between pb-2.5 border-b border-white/10 gap-2">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-pink-500 via-violet-500 to-indigo-500 flex items-center justify-center shadow-md shrink-0">
            <Film className="w-4 h-4 text-white" />
          </div>
          <div>
            <h4 className="text-xs sm:text-sm font-bold text-white flex items-center gap-2 flex-wrap">
              <span>Studio Motion Design &amp; API Générative</span>
              <span className="text-[9px] uppercase px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-extrabold">
                Vidéo .webm &amp; HD PNG
              </span>
            </h4>
            <p className="text-[10px] text-slate-400">
              Scènes animées 60fps + animation photo produit + Cloudflare Workers AI &amp; FLUX.1
            </p>
          </div>
        </div>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="text-slate-400 hover:text-white text-xs px-2.5 py-1 rounded-lg hover:bg-white/10 transition-colors cursor-pointer"
          >
            Fermer
          </button>
        )}
      </div>

      {/* Prompt + Engine Controls */}
      <div className="space-y-3">
        <div>
          <label className="block text-[10px] font-bold uppercase tracking-wider text-indigo-300 mb-1">
            Décrivez votre campagne, offre ou produit :
          </label>
          <textarea
            rows={compact ? 2 : 3}
            value={prompt}
            onChange={(e) => {
              setPrompt(e.target.value);
              if (errorMsg) setErrorMsg(null);
            }}
            placeholder="Ex: Lancement formation IA & Social Selling -30% cette semaine, places limitées..."
            className="w-full px-3 py-2 text-xs rounded-xl border border-indigo-500/40 bg-slate-950 text-white placeholder-slate-500 focus:outline-none focus:border-indigo-400"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">
              Moteur de génération :
            </label>
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as StudioProvider)}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              <option value="auto">Auto Gratuit (Cloudflare AI → FLUX)</option>
              <option value="cloudflare">Cloudflare Workers AI (FLUX.1)</option>
              <option value="flux">FLUX.1 (HuggingFace API)</option>
              <option value="motion_design">Motion Design Studio 60fps (Sans API)</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">
              Format &amp; Ratio :
            </label>
            <select
              value={aspectRatio}
              onChange={(e) => {
                const nextR = e.target.value as MotionAspectRatio;
                setAspectRatio(nextR);
                if (blueprint) updateBlueprintField('aspectRatio', nextR);
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              <option value="1:1">1:1 - Carré (Instagram / Facebook)</option>
              <option value="4:5">4:5 - Portrait Feed</option>
              <option value="9:16">9:16 - Vertical (TikTok / Reels / Story)</option>
              <option value="16:9">16:9 - Paysage (LinkedIn / X)</option>
              <option value="a4">A4 - Affiche HD</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">
              Animation Motion :
            </label>
            <select
              value={motionPreset}
              onChange={(e) => {
                const nextP = e.target.value as MotionPresetId;
                setMotionPreset(nextP);
                if (blueprint) updateBlueprintField('motionPreset', nextP);
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              {MOTION_PRESET_LABELS.map((mp) => (
                <option key={mp.id} value={mp.id}>
                  {mp.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">
              Mouvement Image / Caméra :
            </label>
            <select
              value={imageMotion}
              onChange={(e) => {
                const nextM = e.target.value as ImageMotionId;
                setImageMotion(nextM);
                if (blueprint) {
                  updateBlueprintField('imageMotion', nextM);
                  progressRef.current = 0;
                  setProgress(0);
                  setIsPlaying(true);
                }
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              {IMAGE_MOTION_LABELS.map((im) => (
                <option key={im.id} value={im.id}>
                  {im.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">
              Direction artistique :
            </label>
            <select
              value={style}
              onChange={(e) => setStyle(e.target.value as typeof style)}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              <option value="vibrant">Vibrant &amp; Dynamique</option>
              <option value="corporate">Corporate &amp; B2B</option>
              <option value="luxury">Luxe &amp; Premium</option>
              <option value="flyer_promo">Social Selling &amp; Promo</option>
              <option value="cinematic">Cinématique</option>
              <option value="3d_clay">3D Moderne</option>
              <option value="minimalist">Minimaliste Studio</option>
              <option value="photorealistic">Photoréaliste 8K</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] font-semibold text-slate-400 mb-1">
              Durée boucle vidéo :
            </label>
            <select
              value={durationSec}
              onChange={(e) => {
                const d = Number(e.target.value);
                setDurationSec(d);
                if (blueprint) updateBlueprintField('durationSec', d);
              }}
              className="w-full px-2.5 py-1.5 text-xs rounded-xl border border-white/10 bg-slate-900 text-slate-100"
            >
              <option value={5}>5 secondes (Teaser)</option>
              <option value={8}>8 secondes (Story)</option>
              <option value={12}>12 secondes (Reel court)</option>
              <option value={15}>15 secondes (Standard Reel/TikTok)</option>
              <option value={20}>20 secondes (Pub Social)</option>
              <option value={25}>25 secondes (Storytelling)</option>
              <option value={30}>30 secondes (Spot Complet)</option>
            </select>
          </div>

          <div className="col-span-2 sm:col-span-1 flex items-end">
            <input
              ref={bgUploadRef}
              type="file"
              accept="image/*"
              onChange={handleUploadCustomBackground}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => bgUploadRef.current?.click()}
              className="w-full py-1.5 px-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-white/10 text-xs font-semibold text-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5 text-indigo-400" />
              <span>Fond photo produit</span>
            </button>
          </div>
        </div>

        <button
          type="button"
          onClick={handleGenerate}
          disabled={loading || prompt.trim().length < 2}
          className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:from-indigo-500 hover:to-pink-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 shadow-lg shadow-indigo-600/30 cursor-pointer"
        >
          {loading ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Composition Motion Design &amp; Studio API...</span>
            </>
          ) : (
            <>
              <Wand2 className="w-4 h-4" />
              <span>Générer la Scène Motion Design</span>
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

      {/* Live Motion Canvas Preview & Customizer */}
      {blueprint && (
        <div className="pt-3 border-t border-white/10 space-y-3">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <span className="text-[11px] font-bold text-emerald-300 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5" />
              Aperçu Motion Design ({blueprint.providerUsed.toUpperCase()})
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  if (isPlaying) {
                    setProgress(progressRef.current);
                    setIsPlaying(false);
                  } else {
                    setIsPlaying(true);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                <span>{isPlaying ? 'Pause' : 'Lire'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  progressRef.current = 0;
                  setProgress(0);
                  setIsPlaying(true);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Rejouer</span>
              </button>
            </div>
          </div>

          <div className="rounded-2xl overflow-hidden border border-indigo-500/40 bg-slate-950 flex flex-col items-center justify-center p-2 gap-2">
            <canvas
              ref={canvasRef}
              className="max-h-72 w-auto max-w-full rounded-xl shadow-xl"
            />
            <div className="w-full flex items-center gap-2 px-1">
              <span className="text-[10px] text-slate-400 font-semibold shrink-0">Timeline</span>
              <input
                ref={timelineInputRef}
                type="range"
                min={0}
                max={100}
                defaultValue={85}
                onChange={(e) => {
                  const p = Number(e.target.value) / 100;
                  progressRef.current = p;
                  setProgress(p);
                  if (isPlaying && blueprint) {
                    const durationMs = Math.max(3, blueprint.durationSec) * 1000;
                    startTimeRef.current = performance.now() - p * durationMs;
                  }
                }}
                className="w-full accent-violet-500 cursor-pointer h-1.5"
              />
            </div>
          </div>

          {/* Real-time Text & Palette Editor */}
          <div className="p-3 rounded-xl bg-black/40 border border-white/10 space-y-2 text-xs">
            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
              <Sliders className="w-3.5 h-3.5 text-indigo-400" />
              Personnalisation temps réel de l&apos;animation
            </p>

            <div className="grid grid-cols-2 gap-2">
              <input
                type="text"
                value={blueprint.badge}
                onChange={(e) => updateBlueprintField('badge', e.target.value)}
                placeholder="Badge (ex: -30%)"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-white/10 bg-slate-900 text-white"
              />
              <input
                type="text"
                value={blueprint.cta}
                onChange={(e) => updateBlueprintField('cta', e.target.value)}
                placeholder="Bouton d'action"
                className="px-2.5 py-1.5 text-xs rounded-lg border border-white/10 bg-slate-900 text-white"
              />
            </div>

            <input
              type="text"
              value={blueprint.headline}
              onChange={(e) => updateBlueprintField('headline', e.target.value)}
              placeholder="Titre principal animé"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-white/10 bg-slate-900 text-white font-semibold"
            />

            <input
              type="text"
              value={blueprint.subtitle}
              onChange={(e) => updateBlueprintField('subtitle', e.target.value)}
              placeholder="Sous-titre"
              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-white/10 bg-slate-900 text-white"
            />

            <div className="flex items-center justify-between pt-1 flex-wrap gap-2">
              <div className="flex items-center gap-1.5">
                <span className="text-[10px] text-slate-400">Couleur d&apos;accent :</span>
                {['#8B5CF6', '#EC4899', '#F59E0B', '#10B981', '#38BDF8', '#EF4444'].map((col) => (
                  <button
                    key={col}
                    type="button"
                    onClick={() =>
                      updateBlueprintField('palette', [
                        blueprint.palette[0],
                        blueprint.palette[1],
                        col,
                        blueprint.palette[3],
                      ])
                    }
                    className={`w-5 h-5 rounded-full border cursor-pointer transition-transform ${
                      blueprint.palette[2] === col ? 'scale-125 border-white ring-2 ring-indigo-400' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: col }}
                  />
                ))}
              </div>
              {blueprint.backgroundImageUrl && (
                <button
                  type="button"
                  onClick={() => updateBlueprintField('backgroundImageUrl', null)}
                  className="text-[10px] text-rose-300 hover:underline cursor-pointer"
                >
                  Retirer l&apos;image de fond
                </button>
              )}
            </div>
          </div>

          {/* Export / Attach Actions */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {onAttachMedia && (
              <>
                <button
                  type="button"
                  disabled={exportingType !== null}
                  onClick={() => handleExportPng(true)}
                  className="py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {exportingType === 'png' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ImageIcon className="w-3.5 h-3.5" />
                  )}
                  <span>Ajouter Image HD (PNG)</span>
                </button>

                <button
                  type="button"
                  disabled={exportingType !== null}
                  onClick={() => handleExportVideo(true)}
                  className="py-2 px-3 rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 hover:from-violet-500 hover:to-fuchsia-500 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {exportingType === 'webm' ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Rendu Vidéo {exportProgress}%</span>
                    </>
                  ) : (
                    <>
                      <Film className="w-3.5 h-3.5" />
                      <span>Ajouter Vidéo Motion (.webm)</span>
                    </>
                  )}
                </button>
              </>
            )}

            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => handleExportPng(false)}
              className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-indigo-400" />
              <span>Télécharger PNG HD</span>
            </button>

            <button
              type="button"
              disabled={exportingType !== null}
              onClick={() => handleExportVideo(false)}
              className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-pink-400" />
              <span>
                {exportingType === 'webm' ? `Encodage ${exportProgress}%...` : 'Télécharger Vidéo (.webm)'}
              </span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
