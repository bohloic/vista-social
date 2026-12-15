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

export type ImageMotionId =
  | 'ken_burns_zoom'
  | 'floating_3d_card'
  | 'parallax_pan'
  | 'pulse_beat'
  | 'reveal_curtain';

export type SceneMotif =
  | 'ecommerce_promo'
  | 'tech_ai'
  | 'luxury_fashion'
  | 'food_drink'
  | 'education_event'
  | 'finance_pro'
  | 'creative_stage';

export interface MotionBlueprint {
  prompt: string;
  headline: string;
  subtitle: string;
  badge: string;
  cta: string;
  palette: [string, string, string, string]; // [bgStart, bgEnd, accent, text]
  motionPreset: MotionPresetId;
  imageMotion: ImageMotionId;
  sceneMotif: SceneMotif;
  aspectRatio: MotionAspectRatio;
  durationSec: number;
  keywords: string[];
  backgroundImageUrl?: string | null;
  providerUsed: string;
}

export const IMAGE_MOTION_LABELS: Array<{
  id: ImageMotionId;
  label: string;
  desc: string;
}> = [
  { id: 'ken_burns_zoom', label: 'Zoom Cinématique', desc: 'Zoom progressif + panoramique + reflet lumineux' },
  { id: 'floating_3d_card', label: 'Vitrine 3D Flottante', desc: 'Carte produit en lévitation 3D avec halo & ombre' },
  { id: 'parallax_pan', label: 'Travelling Panoramique', desc: 'Glissement latéral fluide & particules bokeh' },
  { id: 'pulse_beat', label: 'Pulse Rythmique & Flash', desc: 'Pulsation dynamique synchronisée & éclats' },
  { id: 'reveal_curtain', label: 'Reveal Cinéma', desc: 'Ouverture iris cinématique & dézoom progressif' },
];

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

export function validateCloudflareAccountId(rawId?: string | null): { valid: boolean; reason?: string } {
  if (!rawId || typeof rawId !== 'string') {
    return { valid: false, reason: 'CLOUDFLARE_ACCOUNT_ID manquant' };
  }
  const trimmed = rawId.trim();
  if (!/^[a-fA-F0-9]{16,64}$/.test(trimmed)) {
    return {
      valid: false,
      reason: 'CLOUDFLARE_ACCOUNT_ID invalide (identifiant hexadécimal 16-64 caractères requis)',
    };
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
  sceneMotif: SceneMotif;
  defaultImageMotion: ImageMotionId;
  defaultBadge: string;
  defaultCta: string;
} {
  const p = `${prompt} ${style}`.toLowerCase();

  if (/mode|luxe|beaute|beauté|cosm|parfum|bijou|luxury|fashion|spa/i.test(p)) {
    return {
      palette: ['#1E1024', '#4A1259', '#F472B6', '#FFFFFF'],
      preset: 'glass_cards',
      sceneMotif: 'luxury_fashion',
      defaultImageMotion: 'ken_burns_zoom',
      defaultBadge: 'ÉDITION EXCLUSIVE',
      defaultCta: 'Découvrir la collection →',
    };
  }
  if (/promo|solde|vente|flash|reduction|réduction|offre|discount|ecommerce|boutique|livraison/i.test(p)) {
    return {
      palette: ['#1A0B2E', '#4C1D95', '#F59E0B', '#FFFFFF'],
      preset: 'diagonal_reveal',
      sceneMotif: 'ecommerce_promo',
      defaultImageMotion: 'floating_3d_card',
      defaultBadge: 'OFFRE LIMITÉE',
      defaultCta: 'Commandez maintenant →',
    };
  }
  if (/formation|webinaire|coaching|atelier|masterclass|cours|evenement|événement|conference/i.test(p)) {
    return {
      palette: ['#09192F', '#1E3A8A', '#38BDF8', '#FFFFFF'],
      preset: 'split_showcase',
      sceneMotif: 'education_event',
      defaultImageMotion: 'reveal_curtain',
      defaultBadge: 'INSCRIPTIONS OUVERTES',
      defaultCta: 'Réservez votre place →',
    };
  }
  if (/finance|fintech|banque|paiement|wave|mobile money|invest|immo|immobilier/i.test(p)) {
    return {
      palette: ['#052E2B', '#065F46', '#10B981', '#FFFFFF'],
      preset: 'pulse_spotlight',
      sceneMotif: 'finance_pro',
      defaultImageMotion: 'parallax_pan',
      defaultBadge: 'SOLUTION PRO',
      defaultCta: 'Demander une démo →',
    };
  }
  if (/restau|food|cuisine|menu|traiteur|cafe|café|boisson|cocktail/i.test(p)) {
    return {
      palette: ['#1C120C', '#451A03', '#FB923C', '#FFFFFF'],
      preset: 'split_showcase',
      sceneMotif: 'food_drink',
      defaultImageMotion: 'floating_3d_card',
      defaultBadge: 'FRAÎCHEUR DU JOUR',
      defaultCta: 'Commander sur WhatsApp →',
    };
  }
  if (/3d|vibrant|creative|musique|concert|festival|event/i.test(p)) {
    return {
      palette: ['#140C2E', '#31105E', '#EC4899', '#FFFFFF'],
      preset: 'orbit_particles',
      sceneMotif: 'creative_stage',
      defaultImageMotion: 'pulse_beat',
      defaultBadge: 'NOUVEAUTÉ STUDIO',
      defaultCta: 'En savoir plus →',
    };
  }

  return {
    palette: ['#0F172A', '#312E81', '#8B5CF6', '#FFFFFF'],
    preset: 'kinetic_typography',
    sceneMotif: 'tech_ai',
    defaultImageMotion: 'ken_burns_zoom',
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
    imageMotion?: ImageMotionId;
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
    imageMotion: options?.imageMotion || theme.defaultImageMotion,
    sceneMotif: theme.sceneMotif,
    aspectRatio,
    durationSec: options?.durationSec || 12,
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

export interface BackgroundMotionTransform {
  scale: number;
  offsetX: number;
  offsetY: number;
  rotationRad: number;
  cardFloatY: number;
  cardTiltRad: number;
  sheenPosition: number;
  revealRatio: number;
  flashAlpha: number;
}

/**
 * Deterministic 60fps kinematic transform for uploaded or AI-generated background images.
 */
export function computeBackgroundMotionTransform(
  progress: number,
  width: number,
  height: number,
  imageMotion: ImageMotionId = 'ken_burns_zoom'
): BackgroundMotionTransform {
  const p = Math.max(0, Math.min(1, progress));
  const sheenPosition = -0.35 + p * 1.7;

  switch (imageMotion) {
    case 'floating_3d_card': {
      const enter = easeOutExpo(Math.min(1, p * 2.2));
      return {
        scale: 0.94 + enter * 0.08 + Math.sin(p * Math.PI * 2) * 0.025,
        offsetX: Math.sin(p * Math.PI * 2) * width * 0.015,
        offsetY: Math.cos(p * Math.PI * 2) * height * 0.012,
        rotationRad: Math.sin(p * Math.PI * 2) * 0.015,
        cardFloatY: Math.sin(p * Math.PI * 2) * height * 0.024,
        cardTiltRad: Math.sin(p * Math.PI * 2) * 0.045,
        sheenPosition,
        revealRatio: 1,
        flashAlpha: 0,
      };
    }
    case 'parallax_pan': {
      return {
        scale: 1.28,
        offsetX: (p - 0.5) * width * 0.22,
        offsetY: Math.sin(p * Math.PI * 2) * height * 0.035,
        rotationRad: (p - 0.5) * 0.03,
        cardFloatY: 0,
        cardTiltRad: 0,
        sheenPosition,
        revealRatio: 1,
        flashAlpha: 0,
      };
    }
    case 'pulse_beat': {
      const beat = Math.abs(Math.sin(p * Math.PI * 3));
      return {
        scale: 1.06 + beat * 0.16,
        offsetX: Math.sin(p * Math.PI * 4) * width * 0.02,
        offsetY: Math.cos(p * Math.PI * 4) * height * 0.015,
        rotationRad: Math.sin(p * Math.PI * 6) * 0.028,
        cardFloatY: 0,
        cardTiltRad: 0,
        sheenPosition,
        revealRatio: 1,
        flashAlpha: beat > 0.85 ? (beat - 0.85) * 1.4 : 0,
      };
    }
    case 'reveal_curtain': {
      const revealRatio = easeOutExpo(Math.min(1, p / 0.48));
      return {
        scale: 1.34 - easeOutExpo(p) * 0.28,
        offsetX: (1 - revealRatio) * width * 0.04,
        offsetY: (1 - revealRatio) * height * 0.03,
        rotationRad: (1 - revealRatio) * 0.06,
        cardFloatY: 0,
        cardTiltRad: 0,
        sheenPosition,
        revealRatio,
        flashAlpha: 0,
      };
    }
    case 'ken_burns_zoom':
    default: {
      return {
        scale: 1.04 + easeOutExpo(p) * 0.26,
        offsetX: (p - 0.5) * width * 0.09,
        offsetY: (p - 0.5) * height * 0.06,
        rotationRad: Math.sin(p * Math.PI * 2) * 0.025,
        cardFloatY: 0,
        cardTiltRad: 0,
        sheenPosition,
        revealRatio: 1,
        flashAlpha: 0,
      };
    }
  }
}

function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  targetW: number,
  targetH: number,
  scale: number
) {
  const imgRatio = img.naturalWidth / img.naturalHeight;
  const canvasRatio = targetW / targetH;
  let drawW = targetW * scale;
  let drawH = targetH * scale;
  if (imgRatio > canvasRatio) {
    drawH = targetH * scale;
    drawW = drawH * imgRatio;
  } else {
    drawW = targetW * scale;
    drawH = drawW / imgRatio;
  }
  ctx.drawImage(img, -drawW / 2, -drawH / 2, drawW, drawH);
}

function drawParallaxBokehParticles(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  p: number,
  accent: string,
  count: number = 14
) {
  ctx.save();
  for (let i = 0; i < count; i++) {
    const seedX = ((i * 73 + 19) % 100) / 100;
    const seedY = ((i * 41 + 37) % 100) / 100;
    const speed = 0.22 + (i % 4) * 0.1;
    const x = seedX * width + Math.sin(p * Math.PI * 2 + i) * width * 0.04;
    const y = ((seedY - p * speed + 1) % 1) * height * 0.88;
    const r = Math.min(width, height) * (0.008 + (i % 5) * 0.006);
    const alpha = 0.14 + (i % 3) * 0.1 + Math.sin(p * Math.PI * 2 + i) * 0.08;
    ctx.fillStyle = i % 2 === 0 ? accent : '#FFFFFF';
    ctx.globalAlpha = Math.max(0.05, Math.min(0.45, alpha));
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawAuroraRibbons(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  p: number,
  bgEnd: string,
  accent: string
) {
  ctx.save();
  for (let r = 0; r < 3; r++) {
    const baseY = height * (0.18 + r * 0.22);
    const amp = height * (0.045 + r * 0.015);
    const phase = p * Math.PI * 2 + r * 1.4;
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    for (let x = 0; x <= width; x += Math.max(24, width / 18)) {
      const y = baseY + Math.sin((x / width) * Math.PI * 2.5 + phase) * amp;
      ctx.lineTo(x, y);
    }
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();

    const grad = ctx.createLinearGradient(0, baseY - amp, 0, baseY + height * 0.35);
    grad.addColorStop(0, r === 1 ? `${accent}2E` : `${bgEnd}40`);
    grad.addColorStop(1, 'rgba(9, 13, 22, 0)');
    ctx.fillStyle = grad;
    ctx.fill();
  }

  // Rotating subtle stage beam
  ctx.translate(width * 0.5, -height * 0.1);
  ctx.rotate(Math.sin(p * Math.PI * 2) * 0.28);
  const beamGrad = ctx.createLinearGradient(0, 0, 0, height * 0.9);
  beamGrad.addColorStop(0, `${accent}38`);
  beamGrad.addColorStop(1, `${accent}00`);
  ctx.fillStyle = beamGrad;
  ctx.beginPath();
  ctx.moveTo(-width * 0.08, 0);
  ctx.lineTo(width * 0.08, 0);
  ctx.lineTo(width * 0.48, height * 0.9);
  ctx.lineTo(-width * 0.48, height * 0.9);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

/**
 * Renders a rich 60fps vector hero illustration in the upper stage when no photo background is set.
 */
function renderProceduralMotionScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  p: number,
  blueprint: MotionBlueprint
) {
  const accent = blueprint.palette[2];
  const motif: SceneMotif = blueprint.sceneMotif || 'tech_ai';
  const cx = width * 0.5;
  const cy = height * 0.24;
  const unit = Math.min(width, height);

  drawParallaxBokehParticles(ctx, width, height, p, accent, 16);

  ctx.save();
  // Ambient aura behind hero visual
  const haloR = unit * (0.24 + Math.sin(p * Math.PI * 2) * 0.025);
  const halo = ctx.createRadialGradient(cx, cy, unit * 0.02, cx, cy, haloR);
  halo.addColorStop(0, `${accent}66`);
  halo.addColorStop(0.55, `${accent}1E`);
  halo.addColorStop(1, `${accent}00`);
  ctx.fillStyle = halo;
  ctx.beginPath();
  ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
  ctx.fill();

  if (motif === 'ecommerce_promo') {
    // Rotating promo starburst + levitating product card + radiating geometric sparkles
    const floatY = Math.sin(p * Math.PI * 2) * unit * 0.018;
    ctx.save();
    ctx.translate(cx, cy + floatY);
    ctx.rotate(p * Math.PI * 0.5);
    ctx.fillStyle = `${accent}33`;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3;
    const spikes = 12;
    ctx.beginPath();
    for (let i = 0; i < spikes * 2; i++) {
      const rad = i % 2 === 0 ? unit * 0.145 : unit * 0.11;
      const a = (i * Math.PI) / spikes;
      const sx = Math.cos(a) * rad;
      const sy = Math.sin(a) * rad;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Levitating stylized shopping bag / offer card
    ctx.save();
    ctx.translate(cx, cy + floatY * 1.2);
    ctx.rotate(Math.sin(p * Math.PI * 2) * 0.06);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.roundRect(-unit * 0.075, -unit * 0.065, unit * 0.15, unit * 0.14, 18);
    ctx.fill();
    ctx.stroke();

    // Bag handle arc
    ctx.strokeStyle = accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, -unit * 0.065, unit * 0.036, Math.PI, 0);
    ctx.stroke();

    // Spark lines
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3 + p * Math.PI * 2;
      const dist = unit * (0.165 + Math.sin(p * Math.PI * 4 + k) * 0.012);
      ctx.fillStyle = k % 2 === 0 ? '#FFFFFF' : accent;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * dist, Math.sin(a) * dist, unit * 0.009, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  } else if (motif === 'luxury_fashion') {
    // Rotating faceted diamond prism + fine orbital rings
    ctx.save();
    ctx.translate(cx, cy);
    for (let ring = 0; ring < 2; ring++) {
      ctx.save();
      ctx.rotate((ring === 0 ? 1 : -1) * p * Math.PI * 2 + ring * 0.7);
      ctx.strokeStyle = ring === 0 ? `${accent}88` : 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(0, 0, unit * (0.17 - ring * 0.03), unit * (0.075 + ring * 0.02), 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
    const diamondRot = Math.sin(p * Math.PI * 2) * 0.2;
    ctx.rotate(diamondRot);
    const dSize = unit * 0.11;
    ctx.fillStyle = `${accent}44`;
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(0, -dSize);
    ctx.lineTo(dSize * 0.82, 0);
    ctx.lineTo(0, dSize);
    ctx.lineTo(-dSize * 0.82, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-dSize * 0.82, 0);
    ctx.lineTo(dSize * 0.82, 0);
    ctx.moveTo(0, -dSize);
    ctx.lineTo(0, dSize);
    ctx.stroke();
    ctx.restore();
  } else if (motif === 'food_drink') {
    // Warm pulsing sun halo + rising aroma waves + concentric rings
    ctx.save();
    ctx.translate(cx, cy);
    for (let ring = 1; ring <= 3; ring++) {
      const rr = unit * (0.07 + ring * 0.038 + Math.sin(p * Math.PI * 2 - ring) * 0.008);
      ctx.strokeStyle = `${accent}${ring === 1 ? 'AA' : ring === 2 ? '66' : '33'}`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, rr, 0, Math.PI * 2);
      ctx.stroke();
    }
    // 3 rising steam / aroma ribbons
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';
    for (let s = -1; s <= 1; s++) {
      ctx.beginPath();
      const baseX = s * unit * 0.045;
      for (let step = 0; step <= 12; step++) {
        const t = step / 12;
        const wy = unit * 0.06 - t * unit * 0.16;
        const wx = baseX + Math.sin(t * Math.PI * 2.5 - p * Math.PI * 4 + s) * unit * 0.015;
        if (step === 0) ctx.moveTo(wx, wy);
        else ctx.lineTo(wx, wy);
      }
      ctx.globalAlpha = 0.75;
      ctx.stroke();
    }
    ctx.restore();
  } else if (motif === 'education_event') {
    // 3 fanned floating slide cards + pulsing Play button
    ctx.save();
    ctx.translate(cx, cy);
    for (let c = -1; c <= 1; c++) {
      ctx.save();
      const fanAngle = c * (0.16 + Math.sin(p * Math.PI * 2) * 0.04);
      const lift = Math.abs(c) * unit * 0.01 + Math.sin(p * Math.PI * 2 + c) * unit * 0.01;
      ctx.rotate(fanAngle);
      ctx.translate(c * unit * 0.045, lift);
      ctx.fillStyle = c === 0 ? 'rgba(15, 23, 42, 0.92)' : `${accent}33`;
      ctx.strokeStyle = c === 0 ? '#FFFFFF' : `${accent}88`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(-unit * 0.095, -unit * 0.068, unit * 0.19, unit * 0.136, 16);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    // Pulsing play triangle
    const playScale = 1 + Math.sin(p * Math.PI * 4) * 0.08;
    ctx.scale(playScale, playScale);
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.arc(0, 0, unit * 0.036, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.moveTo(-unit * 0.01, -unit * 0.016);
    ctx.lineTo(unit * 0.018, 0);
    ctx.lineTo(-unit * 0.01, unit * 0.016);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  } else if (motif === 'finance_pro') {
    // Live-drawn growth curve + area gradient + pulsing nodes
    ctx.save();
    const boxW = unit * 0.42;
    const boxH = unit * 0.2;
    const left = cx - boxW / 2;
    const top = cy - boxH / 2;

    // Subtle radar grid
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 1.5;
    for (let g = 0; g <= 3; g++) {
      const gy = top + (g * boxH) / 3;
      ctx.beginPath();
      ctx.moveTo(left, gy);
      ctx.lineTo(left + boxW, gy);
      ctx.stroke();
    }

    const pts = [
      [0, 0.85],
      [0.22, 0.68],
      [0.44, 0.74],
      [0.68, 0.4],
      [0.86, 0.26],
      [1.0, 0.08],
    ];
    const drawProgress = Math.max(0.15, easeOutExpo(Math.min(1, p * 1.25)));
    const maxIdx = Math.max(1, Math.floor(drawProgress * (pts.length - 1)));

    ctx.beginPath();
    ctx.moveTo(left + pts[0][0] * boxW, top + pts[0][1] * boxH);
    for (let i = 1; i <= maxIdx; i++) {
      ctx.lineTo(left + pts[i][0] * boxW, top + pts[i][1] * boxH);
    }
    ctx.strokeStyle = accent;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();

    // Area fill under drawn curve
    ctx.lineTo(left + pts[maxIdx][0] * boxW, top + boxH);
    ctx.lineTo(left, top + boxH);
    ctx.closePath();
    const areaGrad = ctx.createLinearGradient(0, top, 0, top + boxH);
    areaGrad.addColorStop(0, `${accent}55`);
    areaGrad.addColorStop(1, `${accent}00`);
    ctx.fillStyle = areaGrad;
    ctx.fill();

    // Pulsing leading dot
    const lastPt = pts[maxIdx];
    const lx = left + lastPt[0] * boxW;
    const ly = top + lastPt[1] * boxH;
    ctx.fillStyle = '#FFFFFF';
    ctx.beginPath();
    ctx.arc(lx, ly, unit * (0.011 + Math.sin(p * Math.PI * 6) * 0.003), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  } else if (motif === 'creative_stage') {
    // 11 animated neon equalizer bars + rotating portal ring
    ctx.save();
    ctx.translate(cx, cy);
    ctx.save();
    ctx.rotate(p * Math.PI * 2);
    ctx.strokeStyle = `${accent}88`;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([14, 10]);
    ctx.beginPath();
    ctx.arc(0, 0, unit * 0.16, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();

    const barCount = 11;
    const barW = unit * 0.016;
    const gap = unit * 0.012;
    const totalW = barCount * barW + (barCount - 1) * gap;
    for (let b = 0; b < barCount; b++) {
      const wave = 0.35 + 0.65 * Math.abs(Math.sin(p * Math.PI * 4 + b * 0.55));
      const bh = unit * 0.16 * wave;
      const bx = -totalW / 2 + b * (barW + gap);
      ctx.fillStyle = b % 2 === 0 ? accent : '#FFFFFF';
      ctx.beginPath();
      ctx.roundRect(bx, -bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
    ctx.restore();
  } else {
    // tech_ai: counter-rotating holographic rings + 8-node constellation with traveling pulses
    ctx.save();
    ctx.translate(cx, cy);
    for (let r = 0; r < 2; r++) {
      ctx.save();
      ctx.rotate((r === 0 ? 1 : -1.5) * p * Math.PI * 2);
      ctx.strokeStyle = r === 0 ? `${accent}99` : 'rgba(255,255,255,0.38)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash(r === 0 ? [20, 12] : [8, 10]);
      ctx.beginPath();
      ctx.arc(0, 0, unit * (0.145 - r * 0.038), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    const nodeCount = 8;
    const nodes: Array<[number, number]> = [];
    for (let n = 0; n < nodeCount; n++) {
      const a = (n * Math.PI * 2) / nodeCount + p * Math.PI * 0.6;
      const rad = unit * (n % 2 === 0 ? 0.135 : 0.085);
      nodes.push([Math.cos(a) * rad, Math.sin(a) * rad]);
    }
    ctx.strokeStyle = `${accent}66`;
    ctx.lineWidth = 1.8;
    for (let n = 0; n < nodeCount; n++) {
      const next = nodes[(n + 1) % nodeCount];
      const opp = nodes[(n + 3) % nodeCount];
      ctx.beginPath();
      ctx.moveTo(nodes[n][0], nodes[n][1]);
      ctx.lineTo(next[0], next[1]);
      ctx.lineTo(opp[0], opp[1]);
      ctx.stroke();
    }
    for (let n = 0; n < nodeCount; n++) {
      const pulse = 0.008 + Math.sin(p * Math.PI * 4 + n) * 0.003;
      ctx.fillStyle = n % 2 === 0 ? '#FFFFFF' : accent;
      ctx.beginPath();
      ctx.arc(nodes[n][0], nodes[n][1], unit * pulse, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.restore();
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
  const imageMotion: ImageMotionId = blueprint.imageMotion || 'ken_burns_zoom';

  // 1. Animated multi-stop gradient background + flowing aurora ribbons
  const angleShift = Math.sin(p * Math.PI * 2) * width * 0.18;
  const bgGrad = ctx.createLinearGradient(angleShift, 0, width - angleShift, height);
  bgGrad.addColorStop(0, bgStart);
  bgGrad.addColorStop(0.55, bgEnd);
  bgGrad.addColorStop(1, '#090D16');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  drawAuroraRibbons(ctx, width, height, p, bgEnd, accent);

  // 2. Animated background photo OR rich procedural vector hero scene
  const hasPhoto = Boolean(bgImage && bgImage.complete && bgImage.naturalWidth > 0);
  if (hasPhoto && bgImage) {
    const xf = computeBackgroundMotionTransform(p, width, height, imageMotion);

    if (imageMotion === 'floating_3d_card') {
      // Dimmed moving ambient background
      ctx.save();
      ctx.translate(width / 2 + xf.offsetX, height / 2 + xf.offsetY);
      ctx.rotate(xf.rotationRad * 0.5);
      ctx.globalAlpha = 0.42;
      drawCoverImage(ctx, bgImage, width, height, 1.16 + Math.sin(p * Math.PI) * 0.06);
      ctx.restore();

      // Floating 3D Showcase Card in upper zone (y: 6%..43%)
      const cardW = width * 0.82;
      const cardH = height * 0.36;
      const cardCx = width * 0.5;
      const cardCy = height * 0.245 + xf.cardFloatY;

      ctx.save();
      ctx.translate(cardCx, cardCy);
      ctx.rotate(xf.cardTiltRad);
      ctx.scale(xf.scale, xf.scale);

      // Dynamic shadow + glowing border
      ctx.shadowColor = `${accent}66`;
      ctx.shadowBlur = 32;
      ctx.shadowOffsetY = 16;
      ctx.fillStyle = '#0F172A';
      ctx.beginPath();
      ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 28);
      ctx.fill();
      ctx.shadowColor = 'transparent';

      // Clipped crisp product image
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 28);
      ctx.clip();
      ctx.globalAlpha = 1;
      drawCoverImage(ctx, bgImage, cardW, cardH, 1.04 + Math.sin(p * Math.PI * 2) * 0.03);

      // Glossy diagonal light sheen sweeping across card
      const sheenX = xf.sheenPosition * cardW - cardW / 2;
      const sheenGrad = ctx.createLinearGradient(sheenX - 90, -cardH / 2, sheenX + 90, cardH / 2);
      sheenGrad.addColorStop(0, 'rgba(255,255,255,0)');
      sheenGrad.addColorStop(0.5, 'rgba(255,255,255,0.28)');
      sheenGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sheenGrad;
      ctx.fillRect(-cardW / 2, -cardH / 2, cardW, cardH);
      ctx.restore();

      ctx.strokeStyle = `${accent}CC`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-cardW / 2, -cardH / 2, cardW, cardH, 28);
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.save();
      if (imageMotion === 'reveal_curtain') {
        const irisW = width * Math.max(0.08, xf.revealRatio);
        const irisH = height * Math.max(0.08, xf.revealRatio);
        ctx.beginPath();
        ctx.roundRect((width - irisW) / 2, (height - irisH) / 2, irisW, irisH, (1 - xf.revealRatio) * 140);
        ctx.clip();
      }

      ctx.translate(width / 2 + xf.offsetX, height / 2 + xf.offsetY);
      ctx.rotate(xf.rotationRad);
      ctx.globalAlpha = 0.96;
      drawCoverImage(ctx, bgImage, width, height, xf.scale);
      ctx.restore();

      // Diagonal light sheen sweep over animated image
      ctx.save();
      const sheenX = xf.sheenPosition * width;
      const sheenGrad = ctx.createLinearGradient(sheenX - width * 0.14, 0, sheenX + width * 0.14, height);
      sheenGrad.addColorStop(0, 'rgba(255,255,255,0)');
      sheenGrad.addColorStop(0.5, 'rgba(255,255,255,0.16)');
      sheenGrad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = sheenGrad;
      ctx.fillRect(0, 0, width, height);

      if (xf.flashAlpha > 0) {
        ctx.fillStyle = `rgba(255,255,255,${xf.flashAlpha.toFixed(3)})`;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.restore();
    }

    drawParallaxBokehParticles(ctx, width, height, p, accent, 10);

    // Lower-half scrim for WCAG AAA typography contrast while keeping top image vibrant
    const scrim = ctx.createLinearGradient(0, height * 0.42, 0, height);
    scrim.addColorStop(0, 'rgba(9, 13, 22, 0)');
    scrim.addColorStop(0.45, 'rgba(9, 13, 22, 0.58)');
    scrim.addColorStop(1, 'rgba(9, 13, 22, 0.90)');
    ctx.fillStyle = scrim;
    ctx.fillRect(0, height * 0.42, width, height * 0.58);
  } else {
    renderProceduralMotionScene(ctx, width, height, p, blueprint);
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

    // Sliding sheen highlight across CTA pill
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(padX, ctaY, ctaW, ctaH, 16);
    ctx.clip();
    const ctaSheenX = padX + ((p * 1.6) % 1.4 - 0.2) * ctaW;
    const ctaSheen = ctx.createLinearGradient(ctaSheenX - 36, ctaY, ctaSheenX + 36, ctaY + ctaH);
    ctaSheen.addColorStop(0, 'rgba(255,255,255,0)');
    ctaSheen.addColorStop(0.5, `${accent}33`);
    ctaSheen.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = ctaSheen;
    ctx.fillRect(padX, ctaY, ctaW, ctaH);
    ctx.restore();

    ctx.fillStyle = '#0F172A';
    ctx.fillText(ctaText, padX + 26, ctaY + Math.round(ctaSize * 0.45));
    ctx.restore();
  }

  // 9. Bottom kinetic accent progress bar tied to continuous playback progress
  ctx.save();
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(0, height - 10, width, 10);
  ctx.fillStyle = accent;
  ctx.fillRect(0, height - 10, width * Math.max(0.06, p), 10);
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

  const durationMs = Math.max(4, Math.min(30, blueprint.durationSec || 12)) * 1000;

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
