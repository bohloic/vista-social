// Google Flow-inspired Multi-Scene AI Video Studio Engine for PulseSocial
// Supports 12s-30s multi-scene storyboards, real Text-to-Video & Image-to-Video connectors
// (Google Veo, fal.ai Wan 2.2, Replicate, Hugging Face Wan 2.2), Last-Frame Extend chaining,
// free Cloudflare FLUX Cinema Storyboards, and browser-side WebM timeline stitching.

export type FlowVideoProvider =
  | 'auto'
  | 'veo'
  | 'fal'
  | 'replicate'
  | 'hf_wan'
  | 'cloudflare_cinema';

export type FlowAspectRatio = '9:16' | '16:9' | '1:1';

export type FlowCameraMove =
  | 'tracking_forward'
  | 'dolly_in'
  | 'orbit_right'
  | 'pan_left'
  | 'handheld_cinematic'
  | 'crane_up';

export type FlowSceneTransition = 'crossfade' | 'whip_pan' | 'zoom_cut' | 'flash_beat';

export interface FlowScene {
  id: string;
  index: number;
  title: string;
  actionPrompt: string;
  durationSec: number;
  cameraMove: FlowCameraMove;
  transition: FlowSceneTransition;
  overlayCaption: string;
  startImageUrl?: string | null;
  videoUrl?: string | null;
  keyframeImageUrl?: string | null;
  lastFrameUrl?: string | null;
  providerUsed?: string;
  mode?: 'real_ai_video' | 'cloudflare_keyframe' | 'pending';
  status?: 'idle' | 'queued' | 'generating' | 'completed' | 'error';
  notice?: string;
}

export interface FlowStoryboard {
  prompt: string;
  aspectRatio: FlowAspectRatio;
  totalDurationSec: number;
  style: string;
  characterBible: string;
  ingredientImageUrl?: string | null;
  scenes: FlowScene[];
}

export const FLOW_CAMERA_LABELS: Array<{ id: FlowCameraMove; label: string }> = [
  { id: 'tracking_forward', label: 'Tracking avant (suivi sujet)' },
  { id: 'dolly_in', label: 'Dolly In (approche ciné)' },
  { id: 'orbit_right', label: 'Orbite fluide droite' },
  { id: 'pan_left', label: 'Panoramique latéral' },
  { id: 'handheld_cinematic', label: 'Caméra épaule vivante' },
  { id: 'crane_up', label: 'Élévation grue ciné' },
];

export const FLOW_PROVIDER_LABELS: Array<{
  id: FlowVideoProvider;
  label: string;
  desc: string;
  realHumanMotion: boolean;
}> = [
  {
    id: 'auto',
    label: 'Auto (Vraie Vidéo IA → Cloudflare Cinéma)',
    desc: 'Utilise Veo / fal.ai / Replicate / HF Wan si configuré, sinon Storyboard Cinéma Cloudflare gratuit.',
    realHumanMotion: true,
  },
  {
    id: 'fal',
    label: 'fal.ai — Wan 2.2 (T2V / I2V)',
    desc: 'Mouvement humain réaliste & Image-to-Video rapide (~$10 crédits offerts au démarrage).',
    realHumanMotion: true,
  },
  {
    id: 'veo',
    label: 'Google Veo (Moteur officiel Google Flow)',
    desc: 'Génération vidéo physique ultra-réaliste via Gemini API (Billing Google Cloud requis).',
    realHumanMotion: true,
  },
  {
    id: 'replicate',
    label: 'Replicate — Wan 2.1/2.2 (T2V / I2V)',
    desc: 'Modèles open-weights haute fidélité avec enchaînement Last-Frame Extend.',
    realHumanMotion: true,
  },
  {
    id: 'hf_wan',
    label: 'Hugging Face — Wan 2.2 (fal-ai router)',
    desc: 'Route Wan 2.2 via HUGGINGFACE_API_KEY (crédits Inference Providers requis).',
    realHumanMotion: true,
  },
  {
    id: 'cloudflare_cinema',
    label: 'Cloudflare Cinéma Multi-Scènes (100% Gratuit)',
    desc: '1 image clé FLUX.1 unique par plan + mouvements caméra 12s–30s à 0 €.',
    realHumanMotion: false,
  },
];

/**
 * Splits a requested 12s..30s total duration into 3 to 6 balanced scenes (4s-6s each).
 */
export function computeFlowScenePlan(totalDurationSec: number): number[] {
  const clamped = Math.max(12, Math.min(30, Math.round(totalDurationSec || 15)));
  const count = Math.min(6, Math.max(3, Math.ceil(clamped / 6)));
  const base = Math.floor(clamped / count);
  const remainder = clamped % count;

  const durations: number[] = [];
  for (let i = 0; i < count; i++) {
    durations.push(base + (i < remainder ? 1 : 0));
  }
  return durations;
}

/**
 * Deterministic Google Flow-style multi-scene storyboard fallback calibrated to the user prompt.
 */
export function buildDeterministicFlowStoryboard(
  prompt: string,
  totalDurationSec: number = 15,
  aspectRatio: FlowAspectRatio = '9:16',
  style: string = 'cinematic',
  ingredientImageUrl?: string | null
): FlowStoryboard {
  const cleanPrompt = prompt.trim() || 'Entrepreneur presenting a modern product with natural gestures';
  const durations = computeFlowScenePlan(totalDurationSec);
  const actualTotal = durations.reduce((acc, d) => acc + d, 0);

  const cameraSequence: FlowCameraMove[] = [
    'tracking_forward',
    'dolly_in',
    'orbit_right',
    'handheld_cinematic',
    'pan_left',
    'crane_up',
  ];
  const transitionSequence: FlowSceneTransition[] = [
    'crossfade',
    'whip_pan',
    'zoom_cut',
    'flash_beat',
  ];

  const shotTemplates = [
    {
      title: 'Ouverture & Mise en mouvement',
      action: (p: string) =>
        `Wide cinematic opening shot: ${p}, natural human walking smoothly toward camera, authentic body motion, confident posture, expressive hand gestures, realistic physics, golden hour lighting, ${style} film look`,
      caption: cleanPrompt.slice(0, 56),
    },
    {
      title: 'Action & Interaction produit',
      action: (p: string) =>
        `Medium tracking shot continuing seamlessly from previous frame: subject from "${p}" walking and gesturing naturally with both hands, talking with expressive facial animation, interacting smoothly with the environment, crisp depth of field`,
      caption: 'En action au cœur de l’expérience',
    },
    {
      title: 'Plan rapproché & Détails',
      action: (p: string) =>
        `Close-up cinematic shot maintaining exact character appearance: ${p}, focused natural hand gesture showcasing key details, subtle head turn and genuine smile, dynamic light reflections`,
      caption: 'Qualité & savoir-faire en détail',
    },
    {
      title: 'Élan & Transformation',
      action: (p: string) =>
        `Dynamic medium-wide shot continuing the motion: subject stepping forward confidently in "${p}", fluid stride, natural arm movement, atmospheric motion in background`,
      caption: 'Passez au niveau supérieur',
    },
    {
      title: 'Final cinématique & Call-to-Action',
      action: (p: string) =>
        `Hero closing shot continuing smoothly: ${p}, subject turning toward lens with an inviting gesture and warm smile, gentle crane-up camera reveal, polished commercial look`,
      caption: 'Découvrez l’offre maintenant →',
    },
    {
      title: 'Épilogue & Signature',
      action: (p: string) =>
        `Final signature shot: ${p}, calm confident stance after motion, subtle breeze and ambient light glow, clean framing`,
      caption: 'Commandez dès aujourd’hui →',
    },
  ];

  const scenes: FlowScene[] = durations.map((dur, idx) => {
    const tpl = shotTemplates[idx] || shotTemplates[shotTemplates.length - 1];
    return {
      id: `scene-${idx + 1}`,
      index: idx,
      title: tpl.title,
      actionPrompt: tpl.action(cleanPrompt),
      durationSec: dur,
      cameraMove: cameraSequence[idx % cameraSequence.length],
      transition: transitionSequence[idx % transitionSequence.length],
      overlayCaption: tpl.caption,
      startImageUrl: idx === 0 && ingredientImageUrl ? ingredientImageUrl : null,
      videoUrl: null,
      keyframeImageUrl: null,
      lastFrameUrl: null,
      mode: 'pending',
      status: 'idle',
    };
  });

  return {
    prompt: cleanPrompt,
    aspectRatio,
    totalDurationSec: actualTotal,
    style,
    characterBible: `Consistent subject, clothing, lighting and ${style} visual continuity for: ${cleanPrompt}`,
    ingredientImageUrl: ingredientImageUrl || null,
    scenes,
  };
}

/**
 * Strict anti-SSRF allowlist for same-origin video proxy streaming.
 * Only permits HTTPS URLs from official AI video CDNs.
 */
export function validateAllowedVideoProxyUrl(rawUrl?: string | null): { valid: boolean; reason?: string } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, reason: 'URL vidéo manquante' };
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'URL vidéo invalide' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Protocole HTTPS obligatoire' };
  }
  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Identifiants dans URL interdits' };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return { valid: false, reason: 'Hôte interne interdit (anti-SSRF)' };
  }

  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    return { valid: false, reason: 'Adresse IP directe interdite (anti-SSRF)' };
  }

  const allowed =
    host === 'fal.media' ||
    host.endsWith('.fal.media') ||
    host === 'replicate.delivery' ||
    host.endsWith('.replicate.delivery') ||
    host === 'generativelanguage.googleapis.com';

  if (!allowed) {
    return { valid: false, reason: `Domaine vidéo non autorisé (${host})` };
  }
  return { valid: true };
}

/**
 * Strict anti-SSRF validation for async provider polling URLs / operation names.
 */
export function validateProviderStatusUrl(
  provider: 'fal' | 'replicate' | 'veo',
  rawUrl?: string | null
): { valid: boolean; reason?: string } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, reason: 'Identifiant/URL de job manquant' };
  }
  const trimmed = rawUrl.trim();

  if (provider === 'veo') {
    if (!/^models\/[a-zA-Z0-9._-]+\/operations\/[a-zA-Z0-9._-]+$/.test(trimmed)) {
      return { valid: false, reason: 'Identifiant operation Google Veo invalide' };
    }
    return { valid: true };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'URL de polling invalide' };
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    return { valid: false, reason: 'URL de polling non sécurisée' };
  }
  const host = parsed.hostname.toLowerCase();

  if (provider === 'fal') {
    if (host !== 'queue.fal.run') {
      return { valid: false, reason: 'Hôte fal.ai invalide pour le polling' };
    }
    return { valid: true };
  }

  if (provider === 'replicate') {
    if (host !== 'api.replicate.com' || !parsed.pathname.startsWith('/v1/predictions/')) {
      return { valid: false, reason: 'URL Replicate invalide pour le polling' };
    }
    return { valid: true };
  }

  return { valid: false, reason: 'Provider de polling inconnu' };
}

export function getFlowCanvasDimensions(ratio: FlowAspectRatio): { width: number; height: number } {
  switch (ratio) {
    case '16:9':
      return { width: 960, height: 540 };
    case '1:1':
      return { width: 720, height: 720 };
    case '9:16':
    default:
      return { width: 540, height: 960 };
  }
}

/**
 * Google Flow Last-Frame Extend helper:
 * Extracts the exact final frame of a generated video clip as a JPEG data URL
 * so it can anchor the next scene via Image-to-Video.
 */
export async function extractVideoLastFrame(videoSrc: string): Promise<string | null> {
  if (typeof window === 'undefined' || !videoSrc) return null;

  return new Promise((resolve) => {
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';

    let settled = false;
    const finish = (res: string | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      resolve(res);
    };

    const timer = setTimeout(() => finish(null), 12000);

    video.onerror = () => finish(null);

    video.onloadedmetadata = () => {
      const targetTime = Math.max(0, (Number.isFinite(video.duration) ? video.duration : 1) - 0.08);
      try {
        video.currentTime = targetTime;
      } catch {
        finish(null);
      }
    };

    video.onseeked = () => {
      try {
        const w = video.videoWidth || 720;
        const h = video.videoHeight || 720;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          finish(null);
          return;
        }
        ctx.drawImage(video, 0, 0, w, h);
        finish(canvas.toDataURL('image/jpeg', 0.92));
      } catch {
        finish(null);
      }
    };

    video.src = videoSrc;
  });
}

function drawMediaCover(
  ctx: CanvasRenderingContext2D,
  source: HTMLVideoElement | HTMLImageElement,
  srcW: number,
  srcH: number,
  targetW: number,
  targetH: number,
  scale: number,
  offsetX: number = 0,
  offsetY: number = 0,
  rotationRad: number = 0
) {
  if (!srcW || !srcH) return;
  const srcRatio = srcW / srcH;
  const dstRatio = targetW / targetH;
  let drawW = targetW * scale;
  let drawH = targetH * scale;
  if (srcRatio > dstRatio) {
    drawH = targetH * scale;
    drawW = drawH * srcRatio;
  } else {
    drawW = targetW * scale;
    drawH = drawW / srcRatio;
  }

  ctx.save();
  ctx.translate(targetW / 2 + offsetX, targetH / 2 + offsetY);
  if (rotationRad !== 0) ctx.rotate(rotationRad);
  ctx.drawImage(source, -drawW / 2, -drawH / 2, drawW, drawH);
  ctx.restore();
}

function drawKeyframeWithCameraMove(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  w: number,
  h: number,
  localP: number,
  move: FlowCameraMove
) {
  const ease = localP === 1 ? 1 : 1 - Math.pow(2, -8 * localP);
  let scale = 1.06 + ease * 0.22;
  let ox = 0;
  let oy = 0;
  let rot = 0;

  if (move === 'dolly_in') {
    scale = 1.04 + ease * 0.28;
  } else if (move === 'orbit_right') {
    scale = 1.24;
    ox = (localP - 0.5) * w * 0.16;
    rot = Math.sin(localP * Math.PI) * 0.025;
  } else if (move === 'pan_left') {
    scale = 1.25;
    ox = (0.5 - localP) * w * 0.18;
  } else if (move === 'handheld_cinematic') {
    scale = 1.18 + Math.sin(localP * Math.PI * 2) * 0.04;
    ox = Math.sin(localP * Math.PI * 4) * w * 0.022;
    oy = Math.cos(localP * Math.PI * 3) * h * 0.018;
    rot = Math.sin(localP * Math.PI * 3) * 0.018;
  } else if (move === 'crane_up') {
    scale = 1.22 - ease * 0.12;
    oy = (0.5 - localP) * h * 0.12;
  } else {
    // tracking_forward
    scale = 1.05 + ease * 0.24;
    ox = Math.sin(localP * Math.PI) * w * 0.03;
  }

  drawMediaCover(ctx, img, img.naturalWidth, img.naturalHeight, w, h, scale, ox, oy, rot);
}

function drawCinematicSubtitle(
  ctx: CanvasRenderingContext2D,
  text: string,
  w: number,
  h: number,
  localP: number
) {
  if (!text.trim()) return;
  const alpha = Math.min(1, localP * 5) * (localP > 0.92 ? Math.max(0, (1 - localP) / 0.08) : 1);
  if (alpha <= 0.02) return;

  ctx.save();
  ctx.globalAlpha = alpha;
  const fontSize = Math.round(Math.min(w, h) * 0.042);
  ctx.font = `800 ${fontSize}px "Plus Jakarta Sans", sans-serif`;
  const maxW = w * 0.84;

  // Word wrap up to 2 lines
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    const cand = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(cand).width > maxW && cur) {
      lines.push(cur);
      cur = word;
      if (lines.length >= 2) break;
    } else {
      cur = cand;
    }
  }
  if (cur && lines.length < 2) lines.push(cur);

  const lineH = Math.round(fontSize * 1.32);
  const boxH = lines.length * lineH + 26;
  const boxW = Math.min(w * 0.9, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 44);
  const bx = (w - boxW) / 2;
  const by = h - boxH - h * 0.075;

  ctx.fillStyle = 'rgba(9, 13, 22, 0.72)';
  ctx.beginPath();
  ctx.roundRect(bx, by, boxW, boxH, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#FFFFFF';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  lines.forEach((line, idx) => {
    ctx.fillText(line, w / 2, by + 13 + idx * lineH);
  });
  ctx.restore();
}

interface LoadedSceneAsset {
  scene: FlowScene;
  videoEl: HTMLVideoElement | null;
  imageEl: HTMLImageElement | null;
}

async function preloadVideo(src: string): Promise<HTMLVideoElement | null> {
  return new Promise((resolve) => {
    const v = document.createElement('video');
    v.crossOrigin = 'anonymous';
    v.muted = true;
    v.loop = true;
    v.playsInline = true;
    v.preload = 'auto';
    const timer = setTimeout(() => resolve(null), 12000);
    v.oncanplay = () => {
      clearTimeout(timer);
      resolve(v);
    };
    v.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    v.src = src;
  });
}

async function preloadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    const timer = setTimeout(() => resolve(null), 10000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}

/**
 * Stitches all Flow Studio scenes (12s-30s real AI videos and/or Cloudflare keyframes)
 * into a single continuous .webm video file directly in the browser.
 */
export async function stitchFlowTimelineToWebm(
  storyboard: FlowStoryboard,
  options?: {
    showSubtitles?: boolean;
    onProgress?: (pct: number, sceneIndex: number) => void;
  }
): Promise<{ dataUrl: string; mimeType: string; isVideo: boolean; totalDurationSec: number }> {
  if (typeof window === 'undefined' || storyboard.scenes.length === 0) {
    return { dataUrl: '', mimeType: 'video/webm', isVideo: false, totalDurationSec: 0 };
  }

  const { width, height } = getFlowCanvasDimensions(storyboard.aspectRatio);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: '', mimeType: 'video/webm', isVideo: false, totalDurationSec: 0 };
  }

  const captureCanvas = canvas as HTMLCanvasElement & {
    captureStream?: (fps?: number) => MediaStream;
  };
  const preferredMime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find(
    (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)
  );
  if (!preferredMime || typeof captureCanvas.captureStream !== 'function') {
    return { dataUrl: '', mimeType: 'video/webm', isVideo: false, totalDurationSec: 0 };
  }

  // Preload all scene media assets cleanly
  const assets: LoadedSceneAsset[] = await Promise.all(
    storyboard.scenes.map(async (scene) => {
      const videoEl = scene.videoUrl ? await preloadVideo(scene.videoUrl) : null;
      const fallbackImgUrl = scene.keyframeImageUrl || scene.startImageUrl || storyboard.ingredientImageUrl;
      const imageEl = !videoEl && fallbackImgUrl ? await preloadImage(fallbackImgUrl) : null;
      return { scene, videoEl, imageEl };
    })
  );

  // Build cumulative timeline ranges (in ms)
  const ranges: Array<{ startMs: number; endMs: number; asset: LoadedSceneAsset }> = [];
  let cursorMs = 0;
  for (const asset of assets) {
    const durMs = Math.max(3, asset.scene.durationSec || 5) * 1000;
    ranges.push({ startMs: cursorMs, endMs: cursorMs + durMs, asset });
    cursorMs += durMs;
  }
  const totalMs = cursorMs;
  const totalDurationSec = Math.round(totalMs / 1000);

  const stream = captureCanvas.captureStream(30);
  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: preferredMime,
    videoBitsPerSecond: 3_000_000,
  });

  let currentPlayingIdx = -1;

  return new Promise((resolve) => {
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) chunks.push(e.data);
    };

    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      assets.forEach((a) => {
        if (a.videoEl) {
          a.videoEl.pause();
          a.videoEl.removeAttribute('src');
          a.videoEl.load();
        }
      });
      const blob = new Blob(chunks, { type: 'video/webm' });
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve({
          dataUrl: String(reader.result || ''),
          mimeType: 'video/webm',
          isVideo: true,
          totalDurationSec,
        });
      };
      reader.readAsDataURL(blob);
    };

    recorder.start(120);
    const startTime = performance.now();

    const renderLoop = (now: number) => {
      const elapsed = now - startTime;
      const clampedElapsed = Math.min(totalMs, elapsed);
      const activeIdx = Math.max(
        0,
        ranges.findIndex((r) => clampedElapsed <= r.endMs)
      );
      const active = ranges[activeIdx] || ranges[ranges.length - 1];
      const slotDur = active.endMs - active.startMs;
      const localP = Math.max(0, Math.min(1, (clampedElapsed - active.startMs) / slotDur));

      // Switch active HTMLVideoElement cleanly when entering a new scene
      if (activeIdx !== currentPlayingIdx) {
        if (currentPlayingIdx >= 0 && assets[currentPlayingIdx]?.videoEl) {
          assets[currentPlayingIdx].videoEl?.pause();
        }
        currentPlayingIdx = activeIdx;
        if (active.asset.videoEl) {
          try {
            active.asset.videoEl.currentTime = 0;
            void active.asset.videoEl.play().catch(() => {});
          } catch {
            // ignore autoplay errors on muted video
          }
        }
      }

      // Draw background frame
      ctx.fillStyle = '#090D16';
      ctx.fillRect(0, 0, width, height);

      if (active.asset.videoEl && active.asset.videoEl.readyState >= 2) {
        const v = active.asset.videoEl;
        drawMediaCover(ctx, v, v.videoWidth || width, v.videoHeight || height, width, height, 1.0);
      } else if (active.asset.imageEl && active.asset.imageEl.complete) {
        drawKeyframeWithCameraMove(
          ctx,
          active.asset.imageEl,
          width,
          height,
          localP,
          active.asset.scene.cameraMove
        );
      } else {
        const g = ctx.createLinearGradient(0, 0, width, height);
        g.addColorStop(0, '#0F172A');
        g.addColorStop(0.5, '#312E81');
        g.addColorStop(1, '#1E1B4B');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, width, height);
      }

      // Smooth fade-in transition at start of scene (first 0.35s)
      const fadeMs = 350;
      const sceneAgeMs = clampedElapsed - active.startMs;
      if (activeIdx > 0 && sceneAgeMs < fadeMs) {
        const t = 1 - sceneAgeMs / fadeMs;
        if (active.asset.scene.transition === 'flash_beat') {
          ctx.fillStyle = `rgba(255,255,255,${(t * 0.65).toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(9,13,22,${(t * 0.7).toFixed(3)})`;
        }
        ctx.fillRect(0, 0, width, height);
      }

      // Optional cinematic subtitles
      if (options?.showSubtitles !== false) {
        drawCinematicSubtitle(ctx, active.asset.scene.overlayCaption, width, height, localP);
      }

      // Subtle timeline bar at very bottom
      const globalP = Math.max(0, Math.min(1, clampedElapsed / totalMs));
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(0, height - 6, width, 6);
      ctx.fillStyle = '#8B5CF6';
      ctx.fillRect(0, height - 6, width * globalP, 6);

      options?.onProgress?.(Math.round(globalP * 100), activeIdx);

      if (elapsed < totalMs) {
        requestAnimationFrame(renderLoop);
      } else {
        setTimeout(() => {
          if (recorder.state === 'recording') recorder.stop();
        }, 120);
      }
    };

    requestAnimationFrame(renderLoop);
  });
}
