import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  ThinkingLevel,
} from '@google/genai';
import {
  buildVadConfig,
  GEMINI_LIVE_API_VERSION,
  resolveLiveModel,
  type GeminiLiveVoiceName,
  type VadConfigSpec,
  type VadSensitivityLevel,
} from '@/lib/gemini-live';

export class GeminiLiveError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'GeminiLiveError';
    this.status = status;
    this.code = code;
  }
}

export interface MintLiveTokenParams {
  systemInstruction: string;
  voiceName: GeminiLiveVoiceName;
  vadSensitivity: VadSensitivityLevel;
  sessionHandle?: string;
}

export interface MintedLiveTokenResult {
  token: string;
  model: string;
  apiVersion: string;
  expiresAt: string;
  newSessionExpiresAt: string;
  vadConfig: VadConfigSpec;
}

function mapStartSensitivity(
  level: VadConfigSpec['startOfSpeechSensitivity']
): StartSensitivity {
  return level === 'START_SENSITIVITY_HIGH'
    ? StartSensitivity.START_SENSITIVITY_HIGH
    : StartSensitivity.START_SENSITIVITY_LOW;
}

function mapEndSensitivity(
  level: VadConfigSpec['endOfSpeechSensitivity']
): EndSensitivity {
  return level === 'END_SENSITIVITY_HIGH'
    ? EndSensitivity.END_SENSITIVITY_HIGH
    : EndSensitivity.END_SENSITIVITY_LOW;
}

/**
 * Mints a single-use, short-lived ephemeral token for Gemini Live API
 * (`BidiGenerateContentConstrained`) strictly on the server so `GEMINI_API_KEY`
 * is never exposed to browser clients.
 */
export async function mintGeminiLiveEphemeralToken(
  params: MintLiveTokenParams
): Promise<MintedLiveTokenResult> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey.length <= 5) {
    throw new GeminiLiveError(
      503,
      'GEMINI_NOT_CONFIGURED',
      'Clé API GEMINI_API_KEY manquante côté serveur. Configurez GEMINI_API_KEY dans les variables d’environnement.'
    );
  }

  const model = resolveLiveModel(process.env.GEMINI_LIVE_MODEL);
  const vadConfig = buildVadConfig(params.vadSensitivity);

  const now = Date.now();
  const expiresAt = new Date(now + 30 * 60 * 1000).toISOString();
  const newSessionExpiresAt = new Date(now + 90 * 1000).toISOString();

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: { apiVersion: GEMINI_LIVE_API_VERSION },
  });

  try {
    const authToken = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime: expiresAt,
        newSessionExpireTime: newSessionExpiresAt,
        liveConnectConstraints: {
          model,
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: {
                prebuiltVoiceConfig: {
                  voiceName: params.voiceName,
                },
              },
            },
            systemInstruction: {
              parts: [{ text: params.systemInstruction }],
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            realtimeInputConfig: {
              automaticActivityDetection: {
                disabled: false,
                startOfSpeechSensitivity: mapStartSensitivity(
                  vadConfig.startOfSpeechSensitivity
                ),
                endOfSpeechSensitivity: mapEndSensitivity(
                  vadConfig.endOfSpeechSensitivity
                ),
                prefixPaddingMs: vadConfig.prefixPaddingMs,
                silenceDurationMs: vadConfig.silenceDurationMs,
              },
            },
            thinkingConfig: {
              thinkingLevel: ThinkingLevel.MINIMAL,
            },
            contextWindowCompression: {
              slidingWindow: {},
            },
            sessionResumption: params.sessionHandle
              ? { handle: params.sessionHandle }
              : {},
          },
        },
        httpOptions: { apiVersion: GEMINI_LIVE_API_VERSION },
      },
    });

    const tokenName = typeof authToken?.name === 'string' ? authToken.name.trim() : '';
    if (!tokenName) {
      throw new GeminiLiveError(
        502,
        'LIVE_TOKEN_EMPTY',
        'Réponse vide lors de la création du jeton éphémère Gemini Live.'
      );
    }

    return {
      token: tokenName,
      model,
      apiVersion: GEMINI_LIVE_API_VERSION,
      expiresAt,
      newSessionExpiresAt,
      vadConfig,
    };
  } catch (err: unknown) {
    if (err instanceof GeminiLiveError) {
      throw err;
    }
    const maybeStatus =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 502;
    const status = maybeStatus >= 400 && maybeStatus < 600 ? maybeStatus : 502;
    const rawMsg =
      err instanceof Error ? err.message : 'Échec de génération du jeton Gemini Live.';
    // Never reflect any raw API key fragments in client errors
    const safeMsg = rawMsg.replace(/AIza[0-9A-Za-z_-]{10,}/g, '[REDACTED]');
    throw new GeminiLiveError(status, 'GEMINI_LIVE_TOKEN_ERROR', safeMsg);
  }
}
