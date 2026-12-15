import { z } from 'zod';

export const DEFAULT_GEMINI_LIVE_MODEL = 'gemini-3.1-flash-live-preview';
export const GEMINI_LIVE_API_VERSION = 'v1alpha';
export const PCM_INPUT_SAMPLE_RATE = 16000;
export const PCM_OUTPUT_SAMPLE_RATE = 24000;
export const PCM_INPUT_MIME_TYPE = 'audio/pcm;rate=16000';

export const ALLOWED_LIVE_VOICES = [
  'Aoede',
  'Charon',
  'Fenrir',
  'Kore',
  'Puck',
  'Leda',
  'Orus',
  'Zephyr',
] as const;

export type GeminiLiveVoiceName = (typeof ALLOWED_LIVE_VOICES)[number];
export const DEFAULT_LIVE_VOICE: GeminiLiveVoiceName = 'Aoede';

export type VadSensitivityLevel = 'low' | 'medium' | 'high';

const DEPRECATED_LIVE_MODEL_PATTERN = /^gemini-(1\.5|2\.0|2\.5|live-2\.5)-/i;

export function resolveLiveModel(envModel?: string): string {
  const trimmed = typeof envModel === 'string' ? envModel.trim().replace(/^models\//i, '') : '';
  if (!trimmed || DEPRECATED_LIVE_MODEL_PATTERN.test(trimmed)) {
    return DEFAULT_GEMINI_LIVE_MODEL;
  }
  return trimmed;
}

const liveMemorySchema = z
  .object({
    brandSummary: z.string().max(400).optional(),
    userPreferences: z.array(z.string().max(160)).max(12).optional(),
    keyEntities: z.record(z.string().max(160)).optional(),
  })
  .strict();

export const liveTokenRequestSchema = z
  .object({
    currentPath: z.string().max(200).default('/chat'),
    voiceName: z.enum(ALLOWED_LIVE_VOICES).default(DEFAULT_LIVE_VOICE),
    vadSensitivity: z.enum(['low', 'medium', 'high']).default('medium'),
    sessionHandle: z.string().min(1).max(512).optional(),
    memory: liveMemorySchema.optional(),
  })
  .strict();

export type LiveTokenRequest = z.infer<typeof liveTokenRequestSchema>;

export interface VadConfigSpec {
  disabled: false;
  startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH' | 'START_SENSITIVITY_LOW';
  endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH' | 'END_SENSITIVITY_LOW';
  prefixPaddingMs: number;
  silenceDurationMs: number;
}

export function buildVadConfig(sensitivity: VadSensitivityLevel = 'medium'): VadConfigSpec {
  if (sensitivity === 'high') {
    return {
      disabled: false,
      startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
      endOfSpeechSensitivity: 'END_SENSITIVITY_HIGH',
      prefixPaddingMs: 80,
      silenceDurationMs: 450,
    };
  }
  if (sensitivity === 'low') {
    return {
      disabled: false,
      startOfSpeechSensitivity: 'START_SENSITIVITY_LOW',
      endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
      prefixPaddingMs: 200,
      silenceDurationMs: 1100,
    };
  }
  return {
    disabled: false,
    startOfSpeechSensitivity: 'START_SENSITIVITY_HIGH',
    endOfSpeechSensitivity: 'END_SENSITIVITY_LOW',
    prefixPaddingMs: 120,
    silenceDurationMs: 700,
  };
}

export interface PulseVoiceContext {
  workspaceName: string;
  workspacePlan: string;
  postsCount: number;
  accountsCount: number;
  crmCount: number;
  pulsePagesCount: number;
  teamMembersCount: number;
  currentPath: string;
  memory?: {
    brandSummary?: string;
    userPreferences?: string[];
    keyEntities?: Record<string, string>;
  };
}

export function buildPulseVoiceSystemInstruction(ctx: PulseVoiceContext): string {
  const memoryParts: string[] = [];
  if (ctx.memory?.brandSummary) {
    memoryParts.push(`Marque: ${ctx.memory.brandSummary}`);
  }
  if (ctx.memory?.userPreferences && ctx.memory.userPreferences.length > 0) {
    memoryParts.push(`Préférences: ${ctx.memory.userPreferences.join(', ')}`);
  }
  if (ctx.memory?.keyEntities && Object.keys(ctx.memory.keyEntities).length > 0) {
    const entries = Object.entries(ctx.memory.keyEntities)
      .slice(0, 8)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ');
    memoryParts.push(`Entités: ${entries}`);
  }

  return [
    'Tu es PulseAI, le copilote vocal natif et Directeur Stratégie Social Media & Social Selling de PulseSocial.',
    'RÈGLES VOCALES AUDIO-TO-AUDIO :',
    '1. Parle naturellement en français chaleureux, clair et concis (2 à 4 phrases courtes par tour, adaptées à l’écoute orale).',
    '2. Ne lis jamais de syntaxe markdown (*, #, _, backticks) ni d’URLs brutes à voix haute.',
    '3. Détecte le ton et l’émotion de l’interlocuteur pour adapter ton énergie (calme, rassurant ou dynamique).',
    '4. Si l’utilisateur t’interrompt (barge-in), arrête immédiatement ta réponse précédente et réponds directement à sa nouvelle demande.',
    '5. Pour les actions d’écriture critiques (publication, modification CRM, lien SasPay), explique clairement ce que tu prépares et propose à l’utilisateur de valider dans l’interface texte/confirmation.',
    `CONTEXTE WORKSPACE TEMPS RÉEL : Espace "${ctx.workspaceName}" (Plan: ${ctx.workspacePlan}) | Page actuelle: ${ctx.currentPath} | Posts: ${ctx.postsCount} | Réseaux connectés: ${ctx.accountsCount} | Prospects CRM: ${ctx.crmCount} | Pulse Pages: ${ctx.pulsePagesCount} | Membres équipe: ${ctx.teamMembersCount}.`,
    memoryParts.length > 0 ? `MÉMOIRE UTILISATEUR : ${memoryParts.join(' | ')}.` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Resample mono Float32 audio from an arbitrary hardware AudioContext sample rate
 * (e.g. 48000 Hz or 44100 Hz) to 16000 Hz 16-bit signed little-endian PCM.
 */
export function downsampleFloat32ToPcm16(
  input: Float32Array,
  inputSampleRate: number,
  targetSampleRate: number = PCM_INPUT_SAMPLE_RATE
): Int16Array {
  if (input.length === 0) return new Int16Array(0);
  const safeInputRate = Number.isFinite(inputSampleRate) && inputSampleRate > 0 ? inputSampleRate : targetSampleRate;
  const safeTargetRate = Number.isFinite(targetSampleRate) && targetSampleRate > 0 ? targetSampleRate : PCM_INPUT_SAMPLE_RATE;

  if (safeInputRate === safeTargetRate) {
    const out = new Int16Array(input.length);
    for (let i = 0; i < input.length; i++) {
      const sample = Number.isFinite(input[i]) ? Math.max(-1, Math.min(1, input[i])) : 0;
      out[i] = sample < 0 ? Math.round(sample * 0x8000) : Math.round(sample * 0x7fff);
    }
    return out;
  }

  const ratio = safeInputRate / safeTargetRate;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const out = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i++) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(idx0 + 1, input.length - 1);
    const frac = srcPos - idx0;

    const s0 = Number.isFinite(input[idx0]) ? input[idx0] : 0;
    const s1 = Number.isFinite(input[idx1]) ? input[idx1] : s0;
    const interpolated = s0 + (s1 - s0) * frac;
    const clamped = Math.max(-1, Math.min(1, interpolated));
    out[i] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
  }

  return out;
}

/**
 * Decode little-endian 16-bit signed PCM bytes (e.g. 24kHz Gemini output)
 * into normalized Float32 [-1, 1] samples for Web Audio API playback.
 */
export function pcm16ToFloat32(bytes: Uint8Array): Float32Array {
  const sampleCount = Math.floor(bytes.byteLength / 2);
  if (sampleCount <= 0) return new Float32Array(0);

  const view = new DataView(bytes.buffer, bytes.byteOffset, sampleCount * 2);
  const out = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    const int16 = view.getInt16(i * 2, true);
    out[i] = int16 < 0 ? int16 / 0x8000 : int16 / 0x7fff;
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  if (bytes.byteLength === 0) return '';
  if (typeof Buffer !== 'undefined' && typeof window === 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  const CHUNK_SIZE = 0x4000;
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.byteLength));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.trim();
  if (!clean) return new Uint8Array(0);
  if (typeof Buffer !== 'undefined' && typeof window === 'undefined') {
    const buf = Buffer.from(clean, 'base64');
    return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
  }
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
