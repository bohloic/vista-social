// Motion Design Studio Engine for PulseSocial
// Produces bespoke animated social visuals (60fps Canvas preview, HD PNG & .webm video export)
// calibrated to the exact user prompt, sector, and optional API/uploaded background image.

export type MotionPresetId =
  | 'kinetic_typography'
  | 'glass_cards'
  | 'orbit_particles'
  | 'diagonal_reveal'
  | 'split_showcase'
  | 'pulse_spotlight';

export type MotionAspectRatio = '1:1' | '4:5' | '9:16' | '16:9' | 'a4';

export interface MotionBlueprint {
  prompt: string;
  headline: string;
  subtitle: string;
  badge: string;
  cta: string;
  palette: [string, string, string, string]; // [bgStart, bgEnd, accent, text]
  motionPreset: MotionPresetId;
  aspectRatio: MotionAspectRatio;
  durationSec: number;
  keywords: string[];
  backgroundImageUrl?: string | null;
  providerUsed: string;
}

export const MOTION_PRESET_LABELS: Array<{
  id: MotionPresetId;
  label: string;
  desc: string;
}> = [
  { id: 'kinetic_typography', label: 'Typo Cinétique', desc: 'Titres dynamiques + grille lumineuse' },
  { id: 'glass_cards', label: 'Cartes Glassmorphism', desc: 'Cartouche verre dépoli + orbes flottants' },
  { id: 'orbit_particles', label: 'Orbes & Particules', desc: 'Anneaux orbitaux & halo néon' },
  { id: 'diagonal_reveal', label: 'Reveal Diagonal', desc: 'Balayage géométrique haute vitesse' },
  { id: 'split_showcase', label: 'Vitrine Split', desc: 'Mise en valeur produit / offre' },
  { id: 'pulse_spotlight', label: 'Spotlight Pulse', desc: 'Faisceau central & badge animé' },
];

export function validateExternalStudioUrl(rawUrl?: string | null): { valid: boolean; reason?: string } {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return { valid: false, reason: 'URL manquante' };
  }
  const trimmed = rawUrl.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'URL invalide' };
  }
  if (parsed.protocol !== 'https:') {
    return { valid: false, reason: 'Protocole HTTPS obligatoire pour le connecteur Studio' };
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
  // Block private / link-local / metadata IPv4 CIDRs
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return { valid: false, reason: 'Adresse IP privée ou metadata interdite (anti-SSRF)' };
    }
  }
  return { valid: true };
}

export function getMotionCanvasDimensions(ratio: MotionAspectRatio): { width: number; height: number } {
  switch (ratio) {
    case '16:9':
      return { width: 1280, height: 720 };
    case '9:16':
      return { width: 1080, height: 1920 };
    case '4:5':
      return { width: 1080, height: 1350 };
    case 'a4':
      return { width: 1240, height: 1754 };
    case '1:1':
    default:
      return { width: 1080, height: 1080 };
  }
}

/**
 * Ultra-smooth Ease Out curve: cubic-bezier(0.16, 1, 0.3, 1) approximation
 */
export function easeOutExpo(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped === 1 ? 1 : 1 - Math.pow(2, -10 * clamped);
}

function clampSegment(progress: number, start: number, end: number): number {
  if (progress <= start) return 0;
  if (progress >= end) return 1;
  return easeOutExpo((progress - start) / (end - start));
}

function extractPromptKeywords(prompt: string): string[] {
  const stopWords = new Set([
    'pour', 'avec', 'dans', 'une', 'des', 'les', 'sur', 'par', 'mon', 'mes', 'votre',
    'nos', 'qui', 'que', 'est', 'sont', 'faire', 'creer', 'créer', 'visuel', 'image',
    'flyer', 'affiche', 'post', 'video', 'vidéo', 'publicite', 'publicité', 'promo',
  ]);
  return prompt
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !stopWords.has(w.toLowerCase()))
    .slice(0, 6);
}

function detectThemeFromPrompt(prompt: string, style: string): {
  palette: [string, string, string, string];
  preset: MotionPresetId;
  defaultBadge: string;
  defaultCta: string;
} {
  const p = `${prompt} ${style}`.toLowerCase();

  if (/mode|luxe|beaute|beauté|cosm|parfum|bijou|luxury|fashion|spa/i.test(p)) {
    return {
      palette: ['#1E1024', '#4A1259', '#F472B6', '#FFFFFF'],
      preset: 'glass_cards',
      defaultBadge: 'ÉDITION EXCLUSIVE',
      defaultCta: 'Découvrir la collection →',
    };
  }
  if (/promo|solde|vente|flash|reduction|réduction|offre|discount|ecommerce|boutique|livraison/i.test(p)) {
    return {
      palette: ['#1A0B2E', '#4C1D95', '#F59E0B', '#FFFFFF'],
      preset: 'diagonal_reveal',
      defaultBadge: 'OFFRE LIMITÉE',
      defaultCta: 'Commandez maintenant →',
    };
  }
  if (/formation|webinaire|coaching|atelier|masterclass|cours|evenement|événement|conference/i.test(p)) {
    return {
      palette: ['#09192F', '#1E3A8A', '#38BDF8', '#FFFFFF'],
      preset: 'split_showcase',
      defaultBadge: 'INSCRIPTIONS OUVERTES',
      defaultCta: 'Réservez votre place →',
    };
  }
  if (/finance|fintech|banque|paiement|wave|mobile money|invest|immo|immobilier/i.test(p)) {
    return {
      palette: ['#052E2B', '#065F46', '#10B981', '#FFFFFF'],
      preset: 'pulse_spotlight',
      defaultBadge: 'SOLUTION PRO',
      defaultCta: 'Demander une démo →',
    };
  }
  if (/restau|food|cuisine|menu|traiteur|cafe|café|boisson|cocktail/i.test(p)) {
    return {
      palette: ['#1C120C', '#451A03', '#FB923C', '#FFFFFF'],
      preset: 'split_showcase',
      defaultBadge: 'FRAÎCHEUR DU JOUR',
      defaultCta: 'Commander sur WhatsApp →',
    };
  }
  if (/3d|vibrant|creative|musique|concert|festival|event/i.test(p)) {
    return {
      palette: ['#140C2E', '#31105E', '#EC4899', '#FFFFFF'],
      preset: 'orbit_particles',
      defaultBadge: 'NOUVEAUTÉ STUDIO',
      defaultCta: 'En savoir plus →',
    };
  }

  return {
    palette: ['#0F172A', '#312E81', '#8B5CF6', '#FFFFFF'],
    preset: 'kinetic_typography',
    defaultBadge: 'NOUVEAU',
    defaultCta: 'Contactez-nous en DM →',
  };
}

/**
 * Deterministic Motion Blueprint builder calibrated to the user's exact prompt.
 * Never returns unrelated stock food/burger visuals.
 */
export function buildDeterministicMotionBlueprint(
  prompt: string,
  style: string = 'photorealistic',
  aspectRatio: MotionAspectRatio = '1:1',
  options?: {
    motionPreset?: MotionPresetId;
    durationSec?: number;
    headline?: string;
    subtitle?: string;
    badge?: string;
    cta?: string;
    accentColor?: string;
    backgroundImageUrl?: string | null;
    providerUsed?: string;
  }
): MotionBlueprint {
  const cleanPrompt = prompt.trim() || 'Nouvelle campagne PulseSocial';
  const theme = detectThemeFromPrompt(cleanPrompt, style);
  const keywords = extractPromptKeywords(cleanPrompt);

  // Extract explicit price or discount if present in prompt (e.g. "15 000 FCFA", "-30%")
  const promoMatch = cleanPrompt.match(/(-\s?\d{1,2}\s?%|\d[\d\s]{1,8}\s?(?:fcfa|f\b|xof|€|\$))/i);
  const smartBadge = options?.badge?.trim() || (promoMatch ? promoMatch[0].toUpperCase() : theme.defaultBadge);

  // Build concise, punchy headline directly from the prompt (first ~58 chars cleanly split on word boundary)
  let smartHeadline = options?.headline?.trim() || '';
  if (!smartHeadline) {
    if (cleanPrompt.length <= 54) {
      smartHeadline = cleanPrompt.charAt(0).toUpperCase() + cleanPrompt.slice(1);
    } else {
      const cut = cleanPrompt.slice(0, 54);
      const lastSpace = cut.lastIndexOf(' ');
      const trimmed = (lastSpace > 24 ? cut.slice(0, lastSpace) : cut).trim();
      smartHeadline = trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
    }
  }

  const smartSubtitle =
    options?.subtitle?.trim() ||
    (cleanPrompt.length > 54
      ? cleanPrompt.slice(smartHeadline.length).replace(/^[\s,.:;-]+/, '').slice(0, 110) ||
        'Campagne créée avec PulseSocial Motion Studio'
      : keywords.length > 1
        ? `${keywords.slice(0, 4).join(' • ')}`
        : 'Visuel optimisé pour engagement & conversion');

  const palette: [string, string, string, string] = [
    theme.palette[0],
    theme.palette[1],
    options?.accentColor || theme.palette[2],
    theme.palette[3],
  ];

  return {
    prompt: cleanPrompt,
    headline: smartHeadline,
    subtitle: smartSubtitle,
    badge: smartBadge,
    cta: options?.cta?.trim() || theme.defaultCta,
    palette,
    motionPreset: options?.motionPreset || theme.preset,
    aspectRatio,
    durationSec: options?.durationSec || 5,
    keywords,
    backgroundImageUrl: options?.backgroundImageUrl ?? null,
    providerUsed: options?.providerUsed || 'motion_design',
  };
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number
): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width > maxWidth && current) {
      lines.push(current);
      current = word;
      if (lines.length >= maxLines) break;
    } else {
      current = candidate;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

/**
 * Renders a single animated Motion Design frame onto a 2D canvas context.
 * progress in [0, 1].
 */
export function renderMotionFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  progress: number,
  blueprint: MotionBlueprint,
  bgImage?: HTMLImageElement | null
): void {
  const p = Math.max(0, Math.min(1, progress));
  const [bgStart, bgEnd, accent, textColor] = blueprint.palette;
  const preset = blueprint.motionPreset;

  // 1. Animated multi-stop gradient background
  const angleShift = Math.sin(p * Math.PI * 2) * width * 0.15;
  const bgGrad = ctx.createLinearGradient(angleShift, 0, width - angleShift, height);
  bgGrad.addColorStop(0, bgStart);
  bgGrad.addColorStop(0.55, bgEnd);
  bgGrad.addColorStop(1, '#090D16');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Optional Ken Burns background photo (from custom API or user product photo)
  if (bgImage && bgImage.complete && bgImage.naturalWidth > 0) {
    ctx.save();
    const scale = 1.02 + p * 0.08;
    const imgRatio = bgImage.naturalWidth / bgImage.naturalHeight;
    const canvasRatio = width / height;
    let drawW = width * scale;
    let drawH = height * scale;
    if (imgRatio > canvasRatio) {
      drawH = height * scale;
      drawW = drawH * imgRatio;
    } else {
      drawW = width * scale;
      drawH = drawW / imgRatio;
    }
    const offsetX = (width - drawW) / 2 - (p - 0.5) * width * 0.03;
    const offsetY = (height - drawH) / 2;
    ctx.globalAlpha = 0.86;
    ctx.drawImage(bgImage, offsetX, offsetY, drawW, drawH);
    ctx.restore();

    // Scrim for guaranteed WCAG AAA typography contrast
    const scrim = ctx.createLinearGradient(0, height * 0.15, 0, height);
    scrim.addColorStop(0, 'rgba(9, 13, 22, 0.35)');
    scrim.addColorStop(0.55, 'rgba(9, 13, 22, 0.72)');
    scrim.addColorStop(1, 'rgba(9, 13, 22, 0.94)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, 0, width, height);
  }

  // 3. Preset-specific Motion Design visual choreography
  ctx.save();
  if (preset === 'orbit_particles' || preset === 'glass_cards') {
    for (let i = 0; i < 4; i++) {
      const orbitAngle = p * Math.PI * 2 + i * 1.57;
      const cx = width * 0.72 + Math.cos(orbitAngle) * width * 0.16;
      const cy = height * 0.28 + Math.sin(orbitAngle) * height * 0.12;
      const radius = Math.min(width, height) * (0.14 + (i % 2) * 0.07);
      const orbGrad = ctx.createRadialGradient(cx, cy, 4, cx, cy, radius);
      orbGrad.addColorStop(0, `${accent}77`);
      orbGrad.addColorStop(1, `${accent}00`);
      ctx.fillStyle = orbGrad;
      ctx.beginPath();
      ctx.arc(cx, cy, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  if (preset === 'kinetic_typography' || preset === 'pulse_spotlight') {
    // Subtle perspective grid lines + central spotlight pulse
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1.5;
    const step = Math.round(width / 10);
    const drift = (p * step) % step;
    for (let x = -step; x < width + step; x += step) {
      ctx.beginPath();
      ctx.moveTo(x + drift, 0);
      ctx.lineTo(x + drift, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    const pulseRadius = Math.min(width, height) * (0.35 + Math.sin(p * Math.PI) * 0.12);
    const spot = ctx.createRadialGradient(
      width * 0.72,
      height * 0.28,
      10,
      width * 0.72,
      height * 0.28,
      pulseRadius
    );
    spot.addColorStop(0, `${accent}66`);
    spot.addColorStop(1, `${accent}00`);
    ctx.fillStyle = spot;
    ctx.beginPath();
    ctx.arc(width * 0.72, height * 0.28, pulseRadius, 0, Math.PI * 2);
    ctx.fill();
  }

  if (preset === 'diagonal_reveal') {
    const sweep = clampSegment(p, 0, 0.7);
    ctx.save();
    ctx.translate(width * 0.65, height * 0.2);
    ctx.rotate(-0.35);
    ctx.fillStyle = `${accent}26`;
    ctx.fillRect(-width * 0.5, -height * 0.15, width * 1.4 * sweep, height * 0.22);
    ctx.fillStyle = `${accent}55`;
    ctx.fillRect(-width * 0.5, height * 0.1, width * 1.1 * sweep, 6);
    ctx.restore();
  }

  if (preset === 'split_showcase') {
    const panelReveal = clampSegment(p, 0.05, 0.55);
    ctx.fillStyle = `${accent}22`;
    ctx.beginPath();
    ctx.roundRect(
      width * 0.07,
      height * 0.08,
      width * 0.86,
      height * 0.28 * panelReveal + 4,
      28
    );
    ctx.fill();

    // Animated kinetic tag pills in showcase header
    if (blueprint.keywords.length > 0 && panelReveal > 0.35) {
      ctx.font = `700 ${Math.round(width * 0.024)}px "Plus Jakarta Sans", sans-serif`;
      let tagX = width * 0.11;
      const tagY = height * 0.14;
      for (const kw of blueprint.keywords.slice(0, 3)) {
        const label = `#${kw.toUpperCase()}`;
        const tw = ctx.measureText(label).width + 32;
        if (tagX + tw > width * 0.88) break;
        ctx.fillStyle = 'rgba(255,255,255,0.12)';
        ctx.beginPath();
        ctx.roundRect(tagX, tagY, tw, 44, 22);
        ctx.fill();
        ctx.fillStyle = '#FFFFFF';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, tagX + 16, tagY + 22);
        tagX += tw + 14;
      }
    }
  }
  ctx.restore();

  // 4. Glassmorphism card container (for glass_cards or bottom typography zone)
  const padX = width * 0.08;
  const maxTextW = width * 0.84;
  const cardProgress = clampSegment(p, 0.05, 0.45);
  const badgeProgress = clampSegment(p, 0.1, 0.45);
  const headlineProgress = clampSegment(p, 0.18, 0.62);
  const subtitleProgress = clampSegment(p, 0.32, 0.74);
  const ctaProgress = clampSegment(p, 0.45, 0.85);

  if (preset === 'glass_cards') {
    ctx.save();
    ctx.globalAlpha = cardProgress;
    const cardY = height * 0.34 + (1 - cardProgress) * 40;
    const cardH = height * 0.56;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.74)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(width * 0.055, cardY, width * 0.89, cardH, 32);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // Compute dynamic typography vertical layout
  const baseFontScale = Math.min(width, height);
  const headlineSize = Math.round(baseFontScale * 0.062);
  const subtitleSize = Math.round(baseFontScale * 0.029);
  const badgeSize = Math.round(baseFontScale * 0.025);
  const ctaSize = Math.round(baseFontScale * 0.03);

  let cursorY = preset === 'glass_cards' ? height * 0.40 : height * 0.44;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';

  // 5. Badge with staggered pop-in
  if (blueprint.badge) {
    ctx.save();
    ctx.globalAlpha = badgeProgress;
    const slideY = (1 - badgeProgress) * 24;
    ctx.font = `800 ${badgeSize}px "Plus Jakarta Sans", sans-serif`;
    const badgeText = blueprint.badge.toUpperCase();
    const badgeW = Math.min(maxTextW, ctx.measureText(badgeText).width + 44);
    const badgeH = Math.round(badgeSize * 1.9);

    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.roundRect(padX, cursorY + slideY, badgeW, badgeH, 14);
    ctx.fill();

    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(badgeText, padX + 22, cursorY + slideY + Math.round(badgeSize * 0.42));
    cursorY += badgeH + Math.round(baseFontScale * 0.03);
    ctx.restore();
  }

  // 6. Headline with staggered line-by-line upward slide
  if (blueprint.headline) {
    ctx.save();
    ctx.font = `900 ${headlineSize}px "Plus Jakarta Sans", sans-serif`;
    const lines = wrapLines(ctx, blueprint.headline, maxTextW, 3);
    const lineHeight = Math.round(headlineSize * 1.18);

    lines.forEach((line, idx) => {
      const lineP = clampSegment(p, 0.16 + idx * 0.07, 0.58 + idx * 0.07);
      ctx.globalAlpha = lineP;
      const offsetY = (1 - lineP) * 32;
      ctx.fillStyle = textColor;
      ctx.shadowColor = 'rgba(0,0,0,0.45)';
      ctx.shadowBlur = 16;
      ctx.fillText(line, padX, cursorY + offsetY);
      cursorY += lineHeight;
    });
    cursorY += Math.round(baseFontScale * 0.022);
    ctx.restore();
  }

  // 7. Subtitle
  if (blueprint.subtitle) {
    ctx.save();
    ctx.globalAlpha = subtitleProgress * 0.92;
    const offsetY = (1 - subtitleProgress) * 24;
    ctx.font = `500 ${subtitleSize}px "Plus Jakarta Sans", sans-serif`;
    const subLines = wrapLines(ctx, blueprint.subtitle, maxTextW, 2);
    const subLH = Math.round(subtitleSize * 1.35);
    ctx.fillStyle = '#E2E8F0';
    for (const sl of subLines) {
      ctx.fillText(sl, padX, cursorY + offsetY);
      cursorY += subLH;
    }
    cursorY += Math.round(baseFontScale * 0.032);
    ctx.restore();
  }

  // 8. CTA Pill button
  if (blueprint.cta) {
    ctx.save();
    ctx.globalAlpha = ctaProgress;
    const offsetY = (1 - ctaProgress) * 24;
    ctx.font = `800 ${ctaSize}px "Plus Jakarta Sans", sans-serif`;
    const ctaText = blueprint.cta;
    const ctaW = Math.min(maxTextW, ctx.measureText(ctaText).width + 52);
    const ctaH = Math.round(ctaSize * 2.0);
    const ctaY = Math.min(height - ctaH - height * 0.07, cursorY + offsetY);

    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.roundRect(padX, ctaY, ctaW, ctaH, 16);
    ctx.fill();

    ctx.fillStyle = '#0F172A';
    ctx.fillText(ctaText, padX + 26, ctaY + Math.round(ctaSize * 0.45));
    ctx.restore();
  }

  // 9. Bottom kinetic accent progress bar
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(0, height - 10, width, 10);
  ctx.fillStyle = accent;
  ctx.fillRect(0, height - 10, width * Math.max(0.08, headlineProgress), 10);
  ctx.restore();
}

export async function loadImageElement(src?: string | null): Promise<HTMLImageElement | null> {
  if (!src || typeof window === 'undefined') return null;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/**
 * Exports a crisp HD PNG frame at the peak reveal moment (progress = 0.85).
 */
export async function exportMotionFramePng(
  blueprint: MotionBlueprint,
  bgImage?: HTMLImageElement | null
): Promise<string> {
  if (typeof window === 'undefined') return '';
  const { width, height } = getMotionCanvasDimensions(blueprint.aspectRatio);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  const loadedBg = bgImage ?? (await loadImageElement(blueprint.backgroundImageUrl));
  renderMotionFrame(ctx, width, height, 0.88, blueprint, loadedBg);
  return canvas.toDataURL('image/png');
}

/**
 * Records a genuine Motion Design video (.webm) directly in the browser via MediaRecorder.
 * Returns { dataUrl, mimeType, isVideo }. Falls back to PNG if MediaRecorder is unavailable.
 */
export async function recordMotionVideoWebm(
  blueprint: MotionBlueprint,
  bgImage?: HTMLImageElement | null,
  onProgress?: (pct: number) => void
): Promise<{ dataUrl: string; mimeType: string; isVideo: boolean }> {
  if (typeof window === 'undefined') {
    return { dataUrl: '', mimeType: 'image/png', isVideo: false };
  }

  const { width, height } = getMotionCanvasDimensions(blueprint.aspectRatio);
  // Scale recording canvas cleanly to max 720p for fast browser encoding
  const scale = Math.min(1, 720 / Math.max(width, height));
  const recW = Math.round((width * scale) / 2) * 2;
  const recH = Math.round((height * scale) / 2) * 2;

  const canvas = document.createElement('canvas');
  canvas.width = recW;
  canvas.height = recH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    const png = await exportMotionFramePng(blueprint, bgImage);
    return { dataUrl: png, mimeType: 'image/png', isVideo: false };
  }

  const loadedBg = bgImage ?? (await loadImageElement(blueprint.backgroundImageUrl));
  const captureCanvas = canvas as HTMLCanvasElement & {
    captureStream?: (frameRate?: number) => MediaStream;
  };

  if (typeof MediaRecorder === 'undefined' || typeof captureCanvas.captureStream !== 'function') {
    const png = await exportMotionFramePng(blueprint, loadedBg);
    return { dataUrl: png, mimeType: 'image/png', isVideo: false };
  }

  const preferredMime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) =>
    MediaRecorder.isTypeSupported(m)
  );
  if (!preferredMime) {
    const png = await exportMotionFramePng(blueprint, loadedBg);
    return { dataUrl: png, mimeType: 'image/png', isVideo: false };
  }

  const stream = captureCanvas.captureStream(30);
  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType: preferredMime,
    videoBitsPerSecond: 2_500_000,
  });

  const durationMs = Math.max(3, Math.min(10, blueprint.durationSec || 5)) * 1000;

  return new Promise((resolve) => {
    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        chunks.push(e.data);
      }
    };

    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunks, { type: 'video/webm' });
      const reader = new FileReader();
      reader.onloadend = () => {
        resolve({
          dataUrl: String(reader.result || ''),
          mimeType: 'video/webm',
          isVideo: true,
        });
      };
      reader.readAsDataURL(blob);
    };

    recorder.start(100);
    const startTime = performance.now();

    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      ctx.save();
      ctx.scale(recW / width, recH / height);
      renderMotionFrame(ctx, width, height, progress, blueprint, loadedBg);
      ctx.restore();
      onProgress?.(Math.round(progress * 100));

      if (progress < 1) {
        requestAnimationFrame(step);
      } else {
        setTimeout(() => {
          if (recorder.state === 'recording') {
            recorder.stop();
          }
        }, 120);
      }
    };

    requestAnimationFrame(step);
  });
}
