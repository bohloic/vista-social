'use client';

import {
  GoogleGenAI,
  Modality,
  type LiveServerMessage,
  type Session,
} from '@google/genai';
import {
  base64ToBytes,
  bytesToBase64,
  downsampleFloat32ToPcm16,
  GEMINI_LIVE_API_VERSION,
  PCM_INPUT_MIME_TYPE,
  PCM_INPUT_SAMPLE_RATE,
  PCM_OUTPUT_SAMPLE_RATE,
  pcm16ToFloat32,
  type GeminiLiveVoiceName,
  type VadSensitivityLevel,
} from '@/lib/gemini-live';

export type LiveVoiceState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'interrupted'
  | 'reconnecting'
  | 'error';

export interface LiveSessionMemoryPayload {
  brandSummary?: string;
  userPreferences?: string[];
  keyEntities?: Record<string, string>;
}

export interface LiveSessionStartOptions {
  currentPath: string;
  deviceId?: string;
  voiceName: GeminiLiveVoiceName;
  vadSensitivity: VadSensitivityLevel;
  speakerMuted?: boolean;
  memory?: LiveSessionMemoryPayload;
}

export interface LiveSessionCallbacks {
  onStateChange?: (state: LiveVoiceState) => void;
  onMicLevel?: (pct: number) => void;
  onInputTranscript?: (text: string) => void;
  onOutputTranscript?: (text: string) => void;
  onTurnComplete?: (turn: { userText: string; assistantText: string }) => void;
  onInterrupted?: () => void;
  onError?: (message: string) => void;
  onSessionInfo?: (info: { model: string; voiceName: string; workspaceName: string }) => void;
}

interface LiveTokenApiResponse {
  success?: boolean;
  token?: string;
  model?: string;
  voiceName?: string;
  workspaceName?: string;
  error?: string;
}

export class GeminiLiveVoiceSession {
  private callbacks: LiveSessionCallbacks;
  private state: LiveVoiceState = 'idle';
  private session: Session | null = null;
  private micStream: MediaStream | null = null;
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private playbackGain: GainNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private fallbackProcessor: ScriptProcessorNode | null = null;
  private meterRafId: number | null = null;
  private activeSources = new Set<AudioBufferSourceNode>();
  private nextPlayTime = 0;
  private micMuted = false;
  private speakerMuted = false;
  private stopping = false;
  private reconnecting = false;
  private sessionHandle: string | undefined;
  private startOptions: LiveSessionStartOptions | null = null;
  private pendingUserTranscript = '';
  private pendingAssistantTranscript = '';
  private interruptedResetTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(callbacks: LiveSessionCallbacks = {}) {
    this.callbacks = callbacks;
  }

  getState(): LiveVoiceState {
    return this.state;
  }

  private setState(next: LiveVoiceState) {
    this.state = next;
    this.callbacks.onStateChange?.(next);
  }

  async start(options: LiveSessionStartOptions): Promise<void> {
    this.stopping = false;
    this.startOptions = options;
    this.speakerMuted = Boolean(options.speakerMuted);
    this.micMuted = false;
    this.pendingUserTranscript = '';
    this.pendingAssistantTranscript = '';
    this.setState('connecting');

    try {
      await this.setupAudioPipeline(options.deviceId);
      await this.connectLiveSocket(options);
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Impossible de démarrer la session vocale Gemini Live.';
      await this.stop({ preserveErrorState: true });
      this.setState('error');
      this.callbacks.onError?.(msg);
    }
  }

  private async setupAudioPipeline(deviceId?: string): Promise<void> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone non supporté par ce navigateur.');
    }

    const constraints: MediaStreamConstraints = {
      audio: deviceId
        ? {
            deviceId: { ideal: deviceId },
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          }
        : {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
            channelCount: 1,
          },
    };

    try {
      this.micStream = await navigator.mediaDevices.getUserMedia(constraints);
    } catch (permErr: unknown) {
      const name = (permErr as { name?: string })?.name;
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        throw new Error(
          "Microphone bloqué : veuillez autoriser l'accès au micro dans votre navigateur."
        );
      }
      throw new Error("Impossible d'accéder au microphone sélectionné.");
    }

    const AudioContextAPI =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextAPI) {
      throw new Error('Web Audio API non disponible sur ce navigateur.');
    }

    // 1. Capture AudioContext + AnalyserNode VU-meter + AudioWorklet (16kHz PCM16)
    const captureCtx = new AudioContextAPI();
    if (captureCtx.state === 'suspended') {
      await captureCtx.resume().catch(() => {});
    }
    this.captureCtx = captureCtx;

    const source = captureCtx.createMediaStreamSource(this.micStream);
    const analyser = captureCtx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.65;
    source.connect(analyser);

    const meterData = new Uint8Array(analyser.fftSize);
    const updateMeter = () => {
      if (this.stopping || !this.captureCtx) return;
      if (this.micMuted) {
        this.callbacks.onMicLevel?.(0);
      } else {
        analyser.getByteTimeDomainData(meterData);
        let sumSq = 0;
        for (let i = 0; i < meterData.length; i++) {
          const centered = (meterData[i] - 128) / 128;
          sumSq += centered * centered;
        }
        const rms = Math.sqrt(sumSq / meterData.length);
        const pct = Math.min(100, Math.round(rms * 420));
        this.callbacks.onMicLevel?.(pct);
      }
      this.meterRafId = requestAnimationFrame(updateMeter);
    };
    this.meterRafId = requestAnimationFrame(updateMeter);

    // Silence sink so capture graph stays active without feeding mic back to speakers
    const silentGain = captureCtx.createGain();
    silentGain.gain.value = 0;
    silentGain.connect(captureCtx.destination);

    let workletLoaded = false;
    if (captureCtx.audioWorklet) {
      try {
        await captureCtx.audioWorklet.addModule('/audio/pcm-capture-processor.js');
        const worklet = new AudioWorkletNode(captureCtx, 'pcm-capture-processor', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          channelCount: 1,
        });
        worklet.port.onmessage = (event: MessageEvent) => {
          const data = event.data as { type?: string; pcm16?: ArrayBuffer } | undefined;
          if (data?.type === 'audio' && data.pcm16) {
            this.sendPcmBytes(new Uint8Array(data.pcm16));
          }
        };
        source.connect(worklet);
        worklet.connect(silentGain);
        this.workletNode = worklet;
        workletLoaded = true;
      } catch {
        workletLoaded = false;
      }
    }

    if (!workletLoaded) {
      // Graceful fallback for environments blocking AudioWorklet
      const processor = captureCtx.createScriptProcessor(2048, 1, 1);
      processor.onaudioprocess = (event: AudioProcessingEvent) => {
        if (this.micMuted || this.stopping) return;
        const input = event.inputBuffer.getChannelData(0);
        const pcm16 = downsampleFloat32ToPcm16(
          input,
          captureCtx.sampleRate,
          PCM_INPUT_SAMPLE_RATE
        );
        this.sendPcmBytes(
          new Uint8Array(pcm16.buffer, pcm16.byteOffset, pcm16.byteLength)
        );
      };
      source.connect(processor);
      processor.connect(silentGain);
      this.fallbackProcessor = processor;
    }

    // 2. Playback AudioContext (24kHz PCM -> Web Audio)
    let playbackCtx: AudioContext;
    try {
      playbackCtx = new AudioContextAPI({ sampleRate: PCM_OUTPUT_SAMPLE_RATE });
    } catch {
      playbackCtx = new AudioContextAPI();
    }
    if (playbackCtx.state === 'suspended') {
      await playbackCtx.resume().catch(() => {});
    }
    const gain = playbackCtx.createGain();
    gain.gain.value = this.speakerMuted ? 0 : 1;
    gain.connect(playbackCtx.destination);
    this.playbackCtx = playbackCtx;
    this.playbackGain = gain;
    this.nextPlayTime = 0;
  }

  private async fetchEphemeralToken(
    options: LiveSessionStartOptions
  ): Promise<{ token: string; model: string; voiceName: string; workspaceName: string }> {
    const res = await fetch('/api/ai/live-token', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        currentPath: options.currentPath || '/chat',
        voiceName: options.voiceName,
        vadSensitivity: options.vadSensitivity,
        ...(this.sessionHandle ? { sessionHandle: this.sessionHandle } : {}),
        ...(options.memory ? { memory: options.memory } : {}),
      }),
    });

    const data = (await res.json().catch(() => ({}))) as LiveTokenApiResponse;
    if (!res.ok || !data.token || !data.model) {
      throw new Error(
        data.error || `Impossible d'obtenir un jeton vocal sécurisé (${res.status}).`
      );
    }

    return {
      token: data.token,
      model: data.model,
      voiceName: data.voiceName || options.voiceName,
      workspaceName: data.workspaceName || 'PulseSocial',
    };
  }

  private async connectLiveSocket(options: LiveSessionStartOptions): Promise<void> {
    const tokenInfo = await this.fetchEphemeralToken(options);
    if (this.stopping) return;

    this.callbacks.onSessionInfo?.({
      model: tokenInfo.model,
      voiceName: tokenInfo.voiceName,
      workspaceName: tokenInfo.workspaceName,
    });

    const ai = new GoogleGenAI({
      apiKey: tokenInfo.token,
      httpOptions: { apiVersion: GEMINI_LIVE_API_VERSION },
    });

    const session = await ai.live.connect({
      model: tokenInfo.model,
      config: {
        responseModalities: [Modality.AUDIO],
      },
      callbacks: {
        onopen: () => {
          if (!this.stopping) {
            this.setState('listening');
          }
        },
        onmessage: (message: LiveServerMessage) => {
          this.handleServerMessage(message);
        },
        onerror: (ev: ErrorEvent) => {
          if (this.stopping) return;
          const msg = ev?.message || 'Erreur WebSocket Gemini Live.';
          this.callbacks.onError?.(msg);
        },
        onclose: (ev: CloseEvent) => {
          if (this.stopping || this.reconnecting) return;
          if (ev.code !== 1000 && ev.code !== 1001 && this.sessionHandle && this.startOptions) {
            void this.reconnect();
            return;
          }
          if (ev.code !== 1000 && ev.code !== 1001) {
            this.callbacks.onError?.(
              ev.reason || `Session vocale fermée (code ${ev.code}).`
            );
          }
          void this.stop();
        },
      },
    });

    if (this.stopping) {
      try {
        session.close();
      } catch {
        // ignore
      }
      return;
    }

    this.session = session;
    this.setState('listening');
  }

  private sendPcmBytes(bytes: Uint8Array): void {
    if (this.stopping || this.micMuted || !this.session || bytes.byteLength === 0) {
      return;
    }
    try {
      const base64 = bytesToBase64(bytes);
      this.session.sendRealtimeInput({
        audio: {
          data: base64,
          mimeType: PCM_INPUT_MIME_TYPE,
        },
      });
    } catch {
      // Ignore transient send failures during close/reconnect
    }
  }

  private handleServerMessage(message: LiveServerMessage): void {
    if (this.stopping) return;

    if (message.sessionResumptionUpdate?.newHandle && message.sessionResumptionUpdate.resumable !== false) {
      this.sessionHandle = message.sessionResumptionUpdate.newHandle;
    }

    if (message.goAway) {
      void this.reconnect();
    }

    const sc = message.serverContent;
    if (!sc) return;

    // 1. Server-side VAD Barge-In: immediately stop queued audio playback
    if (sc.interrupted === true) {
      this.flushPlaybackQueue();
      this.setState('interrupted');
      this.callbacks.onInterrupted?.();
      if (this.interruptedResetTimer) clearTimeout(this.interruptedResetTimer);
      this.interruptedResetTimer = setTimeout(() => {
        if (!this.stopping && this.state === 'interrupted') {
          this.setState('listening');
        }
      }, 320);
    }

    // 2. Process ALL parts in modelTurn (audio chunks + optional text parts)
    if (sc.modelTurn?.parts) {
      for (const part of sc.modelTurn.parts) {
        if (part.inlineData?.data) {
          const pcmBytes = base64ToBytes(part.inlineData.data);
          const floatSamples = pcm16ToFloat32(pcmBytes);
          if (floatSamples.length > 0) {
            this.schedulePlayback(floatSamples);
            if (this.state !== 'speaking') {
              this.setState('speaking');
            }
          }
        }
      }
    }

    // 3. Independent input/output transcriptions
    const userChunk = sc.inputTranscription?.text || sc.interimInputTranscription?.text;
    if (userChunk) {
      this.pendingUserTranscript = mergeTranscriptChunk(this.pendingUserTranscript, userChunk);
      this.callbacks.onInputTranscript?.(this.pendingUserTranscript);
    }

    const assistantChunk = sc.outputTranscription?.text;
    if (assistantChunk) {
      this.pendingAssistantTranscript = mergeTranscriptChunk(
        this.pendingAssistantTranscript,
        assistantChunk
      );
      this.callbacks.onOutputTranscript?.(this.pendingAssistantTranscript);
    }

    // 4. Commit finalized turn transcripts
    if (sc.turnComplete) {
      const userText = this.pendingUserTranscript.trim();
      const assistantText = this.pendingAssistantTranscript.trim();
      this.pendingUserTranscript = '';
      this.pendingAssistantTranscript = '';
      if (userText || assistantText) {
        this.callbacks.onTurnComplete?.({ userText, assistantText });
      }
      if (this.activeSources.size === 0 && !this.stopping) {
        this.setState('listening');
      }
    }
  }

  private schedulePlayback(samples: Float32Array): void {
    const ctx = this.playbackCtx;
    const gain = this.playbackGain;
    if (!ctx || !gain || this.stopping) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const audioBuffer = ctx.createBuffer(1, samples.length, PCM_OUTPUT_SAMPLE_RATE);
    audioBuffer.getChannelData(0).set(samples);

    const source = ctx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(gain);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, this.nextPlayTime);
    this.nextPlayTime = startAt + audioBuffer.duration;

    this.activeSources.add(source);
    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && !this.stopping && this.state === 'speaking') {
        this.setState('listening');
      }
    };

    try {
      source.start(startAt);
    } catch {
      this.activeSources.delete(source);
    }
  }

  flushPlaybackQueue(): void {
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        // ignore already-stopped nodes
      }
    }
    this.activeSources.clear();
    this.nextPlayTime = this.playbackCtx ? this.playbackCtx.currentTime : 0;
  }

  private async reconnect(): Promise<void> {
    if (this.stopping || this.reconnecting || !this.startOptions) return;
    this.reconnecting = true;
    this.setState('reconnecting');

    try {
      if (this.session) {
        try {
          this.session.close();
        } catch {
          // ignore
        }
        this.session = null;
      }
      await this.connectLiveSocket(this.startOptions);
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Échec de reconnexion Gemini Live.';
      this.setState('error');
      this.callbacks.onError?.(msg);
      await this.stop({ preserveErrorState: true });
    } finally {
      this.reconnecting = false;
    }
  }

  sendText(text: string): void {
    const clean = text.trim();
    if (!clean || !this.session || this.stopping) return;
    this.session.sendRealtimeInput({ text: clean });
  }

  setMicMuted(muted: boolean): void {
    this.micMuted = muted;
    if (this.workletNode) {
      this.workletNode.port.postMessage({ type: 'mute', muted });
    }
    if (muted) {
      this.callbacks.onMicLevel?.(0);
      if (this.session && !this.stopping) {
        try {
          this.session.sendRealtimeInput({ audioStreamEnd: true });
        } catch {
          // ignore
        }
      }
    }
  }

  setSpeakerMuted(muted: boolean): void {
    this.speakerMuted = muted;
    if (this.playbackGain && this.playbackCtx) {
      this.playbackGain.gain.setValueAtTime(
        muted ? 0 : 1,
        this.playbackCtx.currentTime
      );
    }
  }

  async stop(opts?: { preserveErrorState?: boolean }): Promise<void> {
    this.stopping = true;
    if (this.interruptedResetTimer) {
      clearTimeout(this.interruptedResetTimer);
      this.interruptedResetTimer = null;
    }
    if (this.meterRafId !== null) {
      cancelAnimationFrame(this.meterRafId);
      this.meterRafId = null;
    }

    this.flushPlaybackQueue();

    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }

    if (this.fallbackProcessor) {
      try {
        this.fallbackProcessor.onaudioprocess = null;
        this.fallbackProcessor.disconnect();
      } catch {
        // ignore
      }
      this.fallbackProcessor = null;
    }

    if (this.session) {
      try {
        this.session.close();
      } catch {
        // ignore
      }
      this.session = null;
    }

    if (this.micStream) {
      this.micStream.getTracks().forEach((t) => t.stop());
      this.micStream = null;
    }

    if (this.captureCtx) {
      await this.captureCtx.close().catch(() => {});
      this.captureCtx = null;
    }

    if (this.playbackCtx) {
      await this.playbackCtx.close().catch(() => {});
      this.playbackCtx = null;
    }
    this.playbackGain = null;
    this.sessionHandle = undefined;
    this.callbacks.onMicLevel?.(0);

    if (!opts?.preserveErrorState) {
      this.setState('idle');
    }
  }
}

function mergeTranscriptChunk(existing: string, chunk: string): string {
  if (!existing) return chunk;
  if (chunk.startsWith(existing)) return chunk;
  if (existing.endsWith(' ') || chunk.startsWith(' ') || /^[,.;!?']/.test(chunk)) {
    return `${existing}${chunk}`;
  }
  return `${existing} ${chunk}`;
}
