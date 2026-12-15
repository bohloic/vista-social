import { callGeminiAPI } from '@/lib/gemini';
import {
  buildDeterministicFlowStoryboard,
  computeFlowScenePlan,
  FlowAspectRatio,
  FlowCameraMove,
  FlowSceneTransition,
  FlowStoryboard,
} from '@/lib/flow-video-studio';

const VALID_CAMERA_MOVES: FlowCameraMove[] = [
  'tracking_forward',
  'dolly_in',
  'orbit_right',
  'pan_left',
  'handheld_cinematic',
  'crane_up',
];

const VALID_TRANSITIONS: FlowSceneTransition[] = [
  'crossfade',
  'whip_pan',
  'zoom_cut',
  'flash_beat',
];

/**
 * Google Flow-style AI Director: decomposes a prompt into 3-6 sequential scenes (12s-30s)
 * with consistent Character Bible, physical human motion action prompts, and French subtitles.
 */
export async function planFlowVideoStoryboard(params: {
  prompt: string;
  totalDurationSec: number;
  aspectRatio: FlowAspectRatio;
  style: string;
  hasIngredientImage?: boolean;
}): Promise<FlowStoryboard> {
  const durations = computeFlowScenePlan(params.totalDurationSec);
  const fallback = buildDeterministicFlowStoryboard(
    params.prompt,
    params.totalDurationSec,
    params.aspectRatio,
    params.style
  );

  const systemInstruction = `Tu es un Réalisateur Cinéma & Directeur Artistique IA (style Google Flow / Veo).
Tu dois découper l'idée vidéo de l'utilisateur en EXACTEMENT ${durations.length} scènes séquentielles qui s'enchaînent en continu (durées imposées : ${durations.join('s, ')}s).
RÈGLES STRICTES :
1. "characterBible" (en anglais, max 240 caractères) : décris précisément le sujet/personnage principal (apparence, vêtements, âge, décor, lumière) pour garder une continuité visuelle stricte entre les scènes.
2. Pour chaque scène dans "scenes" :
   - "title" : titre court en français (ex: "Entrée en scène & marche").
   - "actionPrompt" : prompt vidéo très précis en ANGLAIS (max 320 caractères) pour des modèles vidéo IA (Veo, Wan 2.2, Kling). Décris des MOUVEMENTS PHYSIQUES RÉELS et continus (personne qui marche, gestes naturels des mains, expression du visage, regard caméra, manipulation du produit, physique réaliste). ${params.hasIngredientImage ? 'Une image de référence du sujet/produit est fournie pour ancrer le début de la scène.' : ''}
   - "cameraMove" : une des valeurs exactes : ${VALID_CAMERA_MOVES.join(', ')}.
   - "transition" : une des valeurs exactes : ${VALID_TRANSITIONS.join(', ')}.
   - "overlayCaption" : sous-titre marketing court et percutant en FRANÇAIS (max 56 caractères).
Retourne STRICTEMENT un JSON valide : {"characterBible": "...", "scenes": [...]}.`;

  try {
    const payload = {
      contents: [
        {
          parts: [
            {
              text: `Idée vidéo (${durations.reduce((a, b) => a + b, 0)}s en ${durations.length} plans) : "${params.prompt}". Style : ${params.style}. Format : ${params.aspectRatio}.`,
            },
          ],
        },
      ],
      systemInstruction: {
        parts: [{ text: systemInstruction }],
      },
      generationConfig: {
        temperature: 0.45,
        responseMimeType: 'application/json',
      },
    };

    const raw = await callGeminiAPI(payload);
    if (raw) {
      const cleaned = raw.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleaned) as {
        characterBible?: string;
        scenes?: Array<{
          title?: string;
          actionPrompt?: string;
          cameraMove?: string;
          transition?: string;
          overlayCaption?: string;
        }>;
      };

      if (Array.isArray(parsed.scenes) && parsed.scenes.length > 0) {
        const mappedScenes = durations.map((dur, idx) => {
          const aiScene = parsed.scenes?.[idx];
          const fbScene = fallback.scenes[idx];
          const cam = VALID_CAMERA_MOVES.includes(aiScene?.cameraMove as FlowCameraMove)
            ? (aiScene?.cameraMove as FlowCameraMove)
            : fbScene.cameraMove;
          const tr = VALID_TRANSITIONS.includes(aiScene?.transition as FlowSceneTransition)
            ? (aiScene?.transition as FlowSceneTransition)
            : fbScene.transition;

          return {
            ...fbScene,
            durationSec: dur,
            title: (aiScene?.title || fbScene.title).slice(0, 64),
            actionPrompt: (aiScene?.actionPrompt || fbScene.actionPrompt).slice(0, 500),
            cameraMove: cam,
            transition: tr,
            overlayCaption: (aiScene?.overlayCaption || fbScene.overlayCaption).slice(0, 80),
          };
        });

        return {
          ...fallback,
          characterBible: (parsed.characterBible || fallback.characterBible).slice(0, 320),
          scenes: mappedScenes,
        };
      }
    }
  } catch {
    // seamless fallback
  }

  return fallback;
}
