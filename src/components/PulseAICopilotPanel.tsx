'use client';

import React, { useState, useRef, useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import {
  Send,
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Paperclip,
  X,
  Sparkles,
  Loader2,
  FileText,
  Film,
  Image as ImageIcon,
  CheckCircle2,
  ExternalLink,
  Trash2,
  Brain,
  Radio,
  HelpCircle,
  ShieldCheck,
} from 'lucide-react';
import { ResourceShortcutGuide } from './ResourceShortcutGuide';
import type { CopilotAction, CopilotAttachment, CopilotMemory } from '@/lib/gemini';
import {
  ALLOWED_LIVE_VOICES,
  DEFAULT_LIVE_VOICE,
  type GeminiLiveVoiceName,
  type VadSensitivityLevel,
} from '@/lib/gemini-live';
import {
  GeminiLiveVoiceSession,
  type LiveVoiceState,
} from '@/lib/gemini-live-client';

interface PendingConfirmation {
  type: string;
  label: string;
  payload: Record<string, unknown>;
  summary?: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  attachments?: CopilotAttachment[];
  action?: CopilotAction | null;
  pendingConfirmation?: PendingConfirmation | null;
  confirmationHandled?: 'confirmed' | 'cancelled';
  connectUrl?: string;
  connectPlatform?: string;
  isError?: boolean;
  saspayUrl?: string;
  timestamp: string;
}

interface PulseAICopilotPanelProps {
  compact?: boolean;
  onClose?: () => void;
}

const MAX_FILES = 10;

export function PulseAICopilotPanel({ compact = false, onClose }: PulseAICopilotPanelProps) {
  const pathname = usePathname() || '/';
  const router = useRouter();

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome',
      role: 'assistant',
      content:
        'Bonjour ! Je suis PulseAI, votre copilote exécutif et Directeur Stratégie Social Media. Je peux concevoir vos publications, enrichir votre CRM, gérer vos avis et générer vos liens de paiement SasPay en direct. Échangez avec moi par écrit ou directement à la voix !',
      timestamp: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [attachments, setAttachments] = useState<CopilotAttachment[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Persistent Memory
  const [memory, setMemory] = useState<CopilotMemory>({
    userPreferences: [],
    brandSummary: 'PulseSocial Agency',
    keyEntities: {},
  });

  // Voice & Audio Diagnostics states
  const [isListening, setIsListening] = useState(false);
  const [isVoiceDialogue, setIsVoiceDialogue] = useState(false);
  const [isAssistantSpeaking, setIsAssistantSpeaking] = useState(false);
  const [interimSpeech, setInterimSpeech] = useState('');
  const [voiceOutputEnabled, setVoiceOutputEnabled] = useState(true);
  const [showShortcutGuide, setShowShortcutGuide] = useState(false);
  const [audioDevices, setAudioDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [selectedMicId, setSelectedMicId] = useState<string>('');
  const [micLevel, setMicLevel] = useState<number>(0);
  const [micDetectedSignal, setMicDetectedSignal] = useState(false);
  const [liveState, setLiveState] = useState<LiveVoiceState>('idle');
  const [liveMicMuted, setLiveMicMuted] = useState(false);
  const [liveVoice, setLiveVoice] = useState<GeminiLiveVoiceName>(DEFAULT_LIVE_VOICE);
  const [liveVadSensitivity, setLiveVadSensitivity] = useState<VadSensitivityLevel>('medium');
  const [liveUserTranscript, setLiveUserTranscript] = useState('');
  const [liveAssistantTranscript, setLiveAssistantTranscript] = useState('');
  const [liveModelName, setLiveModelName] = useState('gemini-3.1-flash-live-preview');
  const recognitionRef = useRef<any>(null);
  const liveSessionRef = useRef<GeminiLiveVoiceSession | null>(null);
  const messagesRef = useRef<ChatMessage[]>(messages);
  const interimSpeechRef = useRef<string>('');
  const inputRef = useRef<string>('');
  const isVoiceDialogueRef = useRef<boolean>(false);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const meterRafRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current = input;
  }, [input]);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Global Keyboard Shortcut: Alt + M to toggle Microphone
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        toggleListening();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isListening]);

  // Restore history and memory on mount, plus handle Composio OAuth callback feedback (?connected=...)
  useEffect(() => {
    let initialMsgs: ChatMessage[] | null = null;
    try {
      const saved = localStorage.getItem('pulsesocial_copilot_history');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          initialMsgs = parsed.slice(-30);
        }
      }

      const savedMem = localStorage.getItem('pulsesocial_copilot_memory');
      if (savedMem) {
        setMemory(JSON.parse(savedMem));
      }
    } catch {
      // ignore
    }

    if (typeof window !== 'undefined') {
      const sp = new URLSearchParams(window.location.search);
      const connected = sp.get('connected');
      const composioErr = sp.get('composio_error');
      const toolkit = sp.get('toolkit');
      if (connected || composioErr) {
        const feedbackMsg: ChatMessage = connected
          ? {
            id: `composio-cb-${Date.now()}`,
            role: 'assistant',
            content: `✓ Compte ${connected.toUpperCase()} connecté via Composio ! Vous pouvez maintenant me demander d'agir directement dessus.`,
            timestamp: new Date().toISOString(),
          }
          : {
            id: `composio-err-${Date.now()}`,
            role: 'assistant',
            content: `⚠️ Échec de connexion Composio (${toolkit || 'réseau'}) : ${composioErr}`,
            isError: true,
            timestamp: new Date().toISOString(),
          };
        const base = initialMsgs || messages;
        const merged = [...base.slice(-29), feedbackMsg];
        setMessages(merged);
        try {
          localStorage.setItem('pulsesocial_copilot_history', JSON.stringify(merged));
        } catch {
          // ignore
        }
        window.history.replaceState({}, '', pathname);
        return;
      }
    }

    if (initialMsgs) {
      setMessages(initialMsgs);
    }
  }, []);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading, interimSpeech, liveUserTranscript, liveAssistantTranscript]);

  const persistMessages = (next: ChatMessage[]) => {
    setMessages(next);
    try {
      const lite = next.slice(-30).map((m) => ({
        ...m,
        attachments: m.attachments?.map((a) => ({ name: a.name, type: a.type, size: a.size })),
      }));
      localStorage.setItem('pulsesocial_copilot_history', JSON.stringify(lite));
    } catch {
      // ignore
    }
  };

  const persistMemory = (newMem: CopilotMemory) => {
    setMemory((prev) => {
      const merged = { ...prev, ...newMem };
      try {
        localStorage.setItem('pulsesocial_copilot_memory', JSON.stringify(merged));
      } catch {
        // ignore
      }
      return merged;
    });
  };

  // Text-to-Speech (French Voice Output + Two-Way Dialogue Re-listen)
  const speakText = (text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      // Pause microphone while assistant speaks so it never transcribes its own voice
      if (silenceTimerRef.current) {
        clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      if (recognitionRef.current) {
        const rec = recognitionRef.current;
        recognitionRef.current = null;
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.stop();
        } catch {
          // ignore
        }
        setIsListening(false);
        stopMicMonitor();
      }

      window.speechSynthesis.cancel();
      const clean = text.replace(/[*#`_]/g, '').replace(/https?:\/\/\S+/g, 'lien sécurisé');
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = 'fr-FR';
      utterance.rate = 1.05;
      const voices = window.speechSynthesis.getVoices();
      const frVoice = voices.find((v) => v.lang.toLowerCase().startsWith('fr'));
      if (frVoice) utterance.voice = frVoice;

      utterance.onstart = () => setIsAssistantSpeaking(true);
      const handleSpeakDone = () => {
        setIsAssistantSpeaking(false);
        if (isVoiceDialogueRef.current) {
          setTimeout(() => {
            if (isVoiceDialogueRef.current) {
              startListening(true);
            }
          }, 350);
        }
      };
      utterance.onend = handleSpeakDone;
      utterance.onerror = handleSpeakDone;

      window.speechSynthesis.speak(utterance);
    } catch {
      setIsAssistantSpeaking(false);
    }
  };

  // Refresh available microphone devices + stop audio monitor cleanly on unmount
  const refreshAudioDevices = async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const mics = devices
        .filter((d) => d.kind === 'audioinput')
        .map((d, idx) => ({
          deviceId: d.deviceId,
          label: d.label?.trim() || `Microphone ${idx + 1}`,
        }));
      setAudioDevices(mics);
      setSelectedMicId((prev) => {
        if (prev && mics.some((m) => m.deviceId === prev)) return prev;
        try {
          const saved = localStorage.getItem('pulsesocial_mic_device_id') || '';
          if (saved && mics.some((m) => m.deviceId === saved)) return saved;
        } catch {
          // ignore
        }
        return mics[0]?.deviceId || '';
      });
    } catch {
      // ignore enumeration errors
    }
  };

  const stopMicMonitor = () => {
    if (meterRafRef.current !== null) {
      cancelAnimationFrame(meterRafRef.current);
      meterRafRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => { });
      audioCtxRef.current = null;
    }
    setMicLevel(0);
  };

  const startMicMonitor = async (deviceId?: string): Promise<boolean> => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setUploadError('Accès microphone non supporté par ce navigateur.');
      return false;
    }

    stopMicMonitor();
    setMicDetectedSignal(false);

    const constraints: MediaStreamConstraints = {
      audio: deviceId
        ? { deviceId: { ideal: deviceId }, echoCancellation: true, noiseSuppression: true }
        : { echoCancellation: true, noiseSuppression: true },
    };

    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    micStreamRef.current = stream;
    await refreshAudioDevices();

    try {
      const AudioContextAPI =
        (window as any).AudioContext || (window as any).webkitAudioContext;
      if (AudioContextAPI) {
        const ctx: AudioContext = new AudioContextAPI();
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => { });
        }
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.65;
        source.connect(analyser);
        audioCtxRef.current = ctx;

        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          analyser.getByteTimeDomainData(data);
          let sumSq = 0;
          for (let i = 0; i < data.length; i++) {
            const centered = (data[i] - 128) / 128;
            sumSq += centered * centered;
          }
          const rms = Math.sqrt(sumSq / data.length);
          const pct = Math.min(100, Math.round(rms * 420));
          setMicLevel(pct);
          if (pct >= 6) {
            setMicDetectedSignal(true);
          }
          meterRafRef.current = requestAnimationFrame(tick);
        };
        meterRafRef.current = requestAnimationFrame(tick);
      }
    } catch {
      // Visual meter unavailable; stream permission still succeeded
    }

    return true;
  };

  useEffect(() => {
    refreshAudioDevices();
    return () => {
      isVoiceDialogueRef.current = false;
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (liveSessionRef.current) {
        void liveSessionRef.current.stop();
        liveSessionRef.current = null;
      }
      stopMicMonitor();
    };
  }, []);

  const stopListening = (shouldAutoSend = false, silentStop = false) => {
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }

    if (recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore stop errors
      }
    }

    const pendingInterim = interimSpeechRef.current.trim();
    const baseInput = inputRef.current.trim();
    const combinedText = [baseInput, pendingInterim].filter(Boolean).join(' ').trim();

    interimSpeechRef.current = '';
    setInterimSpeech('');
    setIsListening(false);
    stopMicMonitor();

    if (pendingInterim) {
      setInput(combinedText);
      inputRef.current = combinedText;
    }

    if (!combinedText) {
      if (!silentStop) {
        setUploadError('Aucune parole captée — sélectionnez votre microphone dans la liste ci-dessous.');
      }
      return;
    }

    if (shouldAutoSend) {
      handleSend(combinedText);
    }
  };

  const stopVoiceDialogue = () => {
    isVoiceDialogueRef.current = false;
    setIsVoiceDialogue(false);
    setIsAssistantSpeaking(false);
    setLiveState('idle');
    setLiveMicMuted(false);
    setLiveUserTranscript('');
    setLiveAssistantTranscript('');
    setMicLevel(0);
    setMicDetectedSignal(false);
    if (liveSessionRef.current) {
      void liveSessionRef.current.stop();
      liveSessionRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    stopListening(false, true);
  };

  const startLiveAudioDialogue = async (
    overrideVoice?: GeminiLiveVoiceName,
    overrideVad?: VadSensitivityLevel
  ) => {
    setUploadError(null);
    stopListening(false, true);
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (liveSessionRef.current) {
      await liveSessionRef.current.stop();
      liveSessionRef.current = null;
    }

    isVoiceDialogueRef.current = true;
    setIsVoiceDialogue(true);
    setVoiceOutputEnabled(true);
    setLiveMicMuted(false);
    setLiveUserTranscript('');
    setLiveAssistantTranscript('');
    setLiveState('connecting');

    const session = new GeminiLiveVoiceSession({
      onStateChange: (next) => {
        setLiveState(next);
        setIsAssistantSpeaking(next === 'speaking');
        if (next === 'idle') {
          isVoiceDialogueRef.current = false;
          setIsVoiceDialogue(false);
        }
      },
      onMicLevel: (pct) => {
        setMicLevel(pct);
        if (pct >= 6) {
          setMicDetectedSignal(true);
        }
      },
      onInputTranscript: (text) => {
        setLiveUserTranscript(text);
      },
      onOutputTranscript: (text) => {
        setLiveAssistantTranscript(text);
      },
      onTurnComplete: ({ userText, assistantText }) => {
        setLiveUserTranscript('');
        setLiveAssistantTranscript('');
        const now = Date.now();
        const additions: ChatMessage[] = [];
        if (userText) {
          additions.push({
            id: `u-live-${now}`,
            role: 'user',
            content: userText,
            timestamp: new Date(now).toISOString(),
          });
        }
        if (assistantText) {
          additions.push({
            id: `a-live-${now + 1}`,
            role: 'assistant',
            content: assistantText,
            timestamp: new Date(now + 1).toISOString(),
          });
        }
        if (additions.length > 0) {
          persistMessages([...messagesRef.current, ...additions]);
        }
      },
      onInterrupted: () => {
        setLiveAssistantTranscript('');
      },
      onSessionInfo: (info) => {
        setLiveModelName(info.model);
      },
      onError: (msg) => {
        setUploadError(msg);
        isVoiceDialogueRef.current = false;
        setIsVoiceDialogue(false);
        setIsAssistantSpeaking(false);
        setLiveState('error');
      },
    });

    liveSessionRef.current = session;
    await session.start({
      currentPath: pathname,
      deviceId: selectedMicId || undefined,
      voiceName: overrideVoice || liveVoice,
      vadSensitivity: overrideVad || liveVadSensitivity,
      speakerMuted: false,
      memory: {
        brandSummary: memory.brandSummary,
        userPreferences: memory.userPreferences,
        keyEntities: memory.keyEntities,
      },
    });
    await refreshAudioDevices();
  };

  const startListening = async (dialogueMode = isVoiceDialogueRef.current) => {
    if (typeof window === 'undefined') return;

    const SpeechRecognitionAPI =
      (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

    if (!SpeechRecognitionAPI) {
      setUploadError('Reconnaissance vocale non supportée sur ce navigateur (veuillez utiliser Google Chrome, Microsoft Edge ou Safari).');
      isVoiceDialogueRef.current = false;
      setIsVoiceDialogue(false);
      return;
    }

    setUploadError(null);

    try {
      await startMicMonitor(selectedMicId || undefined);
    } catch (permErr: any) {
      const isDenied = permErr?.name === 'NotAllowedError' || permErr?.name === 'PermissionDeniedError';
      if (isDenied) {
        setUploadError("Microphone bloqué : veuillez autoriser le micro dans les paramètres ou la barre d'adresse de votre navigateur.");
      } else {
        setUploadError("Impossible d'accéder au microphone sélectionné. Vérifiez vos périphériques audio.");
      }
      stopMicMonitor();
      setIsListening(false);
      if (dialogueMode) {
        isVoiceDialogueRef.current = false;
        setIsVoiceDialogue(false);
      }
      return;
    }

    try {
      const recognition = new SpeechRecognitionAPI();
      recognition.lang = 'fr-FR';
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;

      recognition.onstart = () => {
        setIsListening(true);
        setUploadError(null);
        interimSpeechRef.current = '';
        setInterimSpeech('');
      };

      recognition.onresult = (event: any) => {
        let interim = '';
        let finalChunk = '';

        for (let i = event.resultIndex; i < event.results.length; i++) {
          const item = event.results[i];
          const transcript = item[0]?.transcript || '';
          if (item.isFinal) {
            finalChunk += `${transcript} `;
          } else {
            interim += transcript;
          }
        }

        if (finalChunk.trim()) {
          const merged = [inputRef.current.trim(), finalChunk.trim()].filter(Boolean).join(' ');
          inputRef.current = merged;
          setInput(merged);
        }
        const trimmedInterim = interim.trim();
        interimSpeechRef.current = trimmedInterim;
        setInterimSpeech(trimmedInterim);

        // In Dialogue Vocal mode: auto-send 1.6s after the user pauses speaking
        if (isVoiceDialogueRef.current) {
          if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
          if (inputRef.current.trim() || trimmedInterim) {
            silenceTimerRef.current = setTimeout(() => {
              if (isVoiceDialogueRef.current && (inputRef.current.trim() || interimSpeechRef.current.trim())) {
                stopListening(true, true);
              }
            }, 1600);
          }
        }
      };

      recognition.onerror = (event: any) => {
        if (event.error === 'not-allowed') {
          setUploadError("Accès micro refusé : autorisez le microphone dans votre navigateur.");
          stopVoiceDialogue();
        } else if (event.error === 'network') {
          setUploadError("Erreur réseau pour la reconnaissance vocale (Chrome/Edge requis).");
          stopVoiceDialogue();
        } else if (event.error === 'audio-capture') {
          setUploadError("Aucun signal micro reçu par Windows/Chrome. Sélectionnez un autre micro ci-dessous.");
          stopVoiceDialogue();
        } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
          setUploadError(`Note vocale (${event.error}). Vous pouvez taper directement.`);
        }
      };

      recognition.onend = () => {
        const trailing = interimSpeechRef.current.trim();
        if (trailing) {
          const merged = [inputRef.current.trim(), trailing].filter(Boolean).join(' ');
          inputRef.current = merged;
          setInput(merged);
          interimSpeechRef.current = '';
        }
        setIsListening(false);
        setInterimSpeech('');
        stopMicMonitor();

        // Keep listening during hands-free dialogue when browser auto-ends on long pause
        if (isVoiceDialogueRef.current && !isAssistantSpeaking && !inputRef.current.trim()) {
          setTimeout(() => {
            if (isVoiceDialogueRef.current) {
              startListening(true);
            }
          }, 300);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      setUploadError("Erreur lors de l'activation du microphone. Veuillez réessayer.");
      stopMicMonitor();
      setIsListening(false);
    }
  };

  // Toggle Push-to-Dictate
  const toggleListening = async () => {
    if (isVoiceDialogue) {
      stopVoiceDialogue();
    }
    if (isListening) {
      stopListening(false);
      return;
    }
    await startListening(false);
  };

  // Toggle Two-Way Native Audio-to-Audio Gemini Live Dialogue ("Dialogue Vocal")
  const toggleVoiceDialogue = async () => {
    if (isVoiceDialogue) {
      stopVoiceDialogue();
      return;
    }
    await startLiveAudioDialogue();
  };

  const toggleLiveMicMute = () => {
    const next = !liveMicMuted;
    setLiveMicMuted(next);
    liveSessionRef.current?.setMicMuted(next);
  };

  // File upload handler (Up to 10 files: images, videos, documents)
  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length === 0) return;
    setUploadError(null);

    if (attachments.length + files.length > MAX_FILES) {
      setUploadError(`Maximum ${MAX_FILES} fichiers autorisés par message.`);
      return;
    }

    const processed: CopilotAttachment[] = [];
    for (const file of files) {
      const item: CopilotAttachment = {
        name: file.name,
        type: file.type || 'application/octet-stream',
        size: file.size,
      };

      if (file.type.startsWith('image/') && file.size < 4 * 1024 * 1024) {
        item.dataUrl = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result || ''));
          reader.readAsDataURL(file);
        });
      } else if (
        file.type.startsWith('text/') ||
        file.name.endsWith('.md') ||
        file.name.endsWith('.csv') ||
        file.name.endsWith('.json')
      ) {
        item.textContent = (await file.text()).slice(0, 1500);
      }

      processed.push(item);
    }

    setAttachments((prev) => [...prev, ...processed].slice(0, MAX_FILES));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const removeAttachment = (idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  // Full CRUD Client Actions on Platform Features
  const executeClientAction = async (action: CopilotAction): Promise<string | undefined> => {
    // 1. Navigation
    if (action.type === 'navigate' && typeof action.payload.path === 'string') {
      router.push(action.payload.path);
      if (onClose) onClose();
      return undefined;
    }

    // 2. Posts CRUD Events
    if (action.type === 'create_post' || action.type === 'delete_post' || action.type === 'update_post') {
      window.dispatchEvent(new Event('posts-updated'));
      return undefined;
    }

    // 3. CRM Prospect Create CRUD
    if (action.type === 'create_crm_prospect') {
      try {
        const saved = localStorage.getItem('pulsesocial_crm_prospects');
        const list = saved ? JSON.parse(saved) : [];
        const newProspect = {
          id: `crm-ai-${Date.now()}`,
          name: String(action.payload.name || 'Prospect PulseAI'),
          platform: String(action.payload.platform || 'whatsapp'),
          handle: String(action.payload.handle || '+225 07 00 00 00'),
          deal_value: Number(action.payload.deal_value || 50000),
          currency: 'FCFA',
          status: String(action.payload.status || 'lead'),
          lead_score: 90,
          notes: String(action.payload.notes || 'Inscrit via PulseAI Copilot'),
          last_interaction: new Date().toISOString(),
        };
        localStorage.setItem('pulsesocial_crm_prospects', JSON.stringify([newProspect, ...list]));
        window.dispatchEvent(new Event('crm-updated'));
      } catch {
        // ignore
      }
      return undefined;
    }

    // 4. CRM Prospect Stage Update CRUD
    if (action.type === 'update_crm_prospect_stage') {
      try {
        const saved = localStorage.getItem('pulsesocial_crm_prospects');
        if (saved) {
          const list = JSON.parse(saved);
          if (Array.isArray(list) && list.length > 0) {
            list[0].status = String(action.payload.stage || 'won');
            list[0].last_interaction = new Date().toISOString();
            localStorage.setItem('pulsesocial_crm_prospects', JSON.stringify(list));
            window.dispatchEvent(new Event('crm-updated'));
          }
        }
      } catch {
        // ignore
      }
      return undefined;
    }

    // 5. CRM Prospect Deletion CRUD
    if (action.type === 'delete_crm_prospect') {
      try {
        const saved = localStorage.getItem('pulsesocial_crm_prospects');
        if (saved) {
          const list = JSON.parse(saved);
          if (Array.isArray(list) && list.length > 1) {
            localStorage.setItem('pulsesocial_crm_prospects', JSON.stringify(list.slice(1)));
          } else {
            localStorage.removeItem('pulsesocial_crm_prospects');
          }
          window.dispatchEvent(new Event('crm-updated'));
        }
      } catch {
        // ignore
      }
      return undefined;
    }

    // 6. Pulse Pages (Bio-Link) CRUD
    if (action.type === 'create_pulse_page') {
      window.dispatchEvent(new Event('pulse-pages-updated'));
      return undefined;
    }

    // 7. Team Invitation CRUD
    if (action.type === 'invite_team_member') {
      window.dispatchEvent(new Event('team-updated'));
      return undefined;
    }

    // 8. Inbox Reply CRUD
    if (action.type === 'send_inbox_reply') {
      window.dispatchEvent(new Event('inbox-updated'));
      return undefined;
    }

    // 9. SasPay Payment Link
    if (action.type === 'generate_saspay_link') {
      try {
        const res = await fetch('/api/billing/saspay/initialize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount: Number(action.payload.amount || 15000),
            currency: String(action.payload.currency || 'XOF'),
            provider: String(action.payload.provider || 'wave'),
            flow: 'checkout',
            customerName: String(action.payload.customerName || 'Client PulseSocial'),
            plan: 'pro',
          }),
        });
        const data = await res.json();
        if (data?.checkout_url || data?.authorization_url) return data.checkout_url || data.authorization_url;
      } catch {
        // ignore
      }
    }

    return undefined;
  };

  const handleSend = async (customPrompt?: string) => {
    // If voice recognition is active, flush interim transcript and stop cleanly before sending
    const flushedInterim = interimSpeechRef.current.trim();
    if (isListening && recognitionRef.current) {
      const rec = recognitionRef.current;
      recognitionRef.current = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // ignore
      }
      setIsListening(false);
      setInterimSpeech('');
      interimSpeechRef.current = '';
      stopMicMonitor();
    }

    const fallbackInput = [inputRef.current.trim(), flushedInterim].filter(Boolean).join(' ').trim();
    const text = (customPrompt ?? fallbackInput).trim();
    if ((!text && attachments.length === 0) || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text || `Analyse de ${attachments.length} fichier(s)`,
      attachments: [...attachments],
      timestamp: new Date().toISOString(),
    };

    const nextMessages = [...messages, userMsg];
    persistMessages(nextMessages);
    setInput('');
    const filesToSend = [...attachments];
    setAttachments([]);
    setLoading(true);
    setUploadError(null);

    try {
      let crmCount = 0;
      let workspaceName = 'PulseSocial';
      try {
        const crm = localStorage.getItem('pulsesocial_crm_prospects');
        if (crm) crmCount = JSON.parse(crm).length;
        const ws = localStorage.getItem('pulsesocial_active_workspace');
        if (ws) workspaceName = JSON.parse(ws).name || workspaceName;
      } catch {
        // ignore
      }

      // Send multi-turn history & persistent memory
      const res = await fetch('/api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: userMsg.content,
          history: messages.slice(-16).map((m) => ({ role: m.role, content: m.content })),
          memory,
          currentPath: pathname,
          attachments: filesToSend,
          clientStats: { crmCount, workspaceName },
        }),
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        const errMsg = data?.error || data?.reply || `Erreur API (${res.status})`;
        const errAssistantMsg: ChatMessage = {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: errMsg.startsWith('⚠️') ? errMsg : `⚠️ ${errMsg}`,
          isError: true,
          timestamp: new Date().toISOString(),
        };
        persistMessages([...nextMessages, errAssistantMsg]);
        return;
      }

      const replyText = data.reply || 'Réponse reçue.';
      let saspayUrl: string | undefined;

      if (data.action && !data.pendingConfirmation) {
        saspayUrl = await executeClientAction(data.action);
      }

      if (data.updatedMemory) {
        persistMemory(data.updatedMemory);
      }

      const assistantMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: replyText,
        action: data.pendingConfirmation ? null : data.action || null,
        pendingConfirmation: data.pendingConfirmation || null,
        connectUrl: data.connectUrl || undefined,
        connectPlatform: data.connectPlatform || undefined,
        saspayUrl,
        timestamp: new Date().toISOString(),
      };

      persistMessages([...nextMessages, assistantMsg]);

      if (voiceOutputEnabled && !isVoiceDialogueRef.current) {
        speakText(replyText);
      }
    } catch (err: unknown) {
      const errMsg =
        err instanceof Error ? err.message : 'Erreur réseau lors de la communication avec PulseAI.';
      persistMessages([
        ...nextMessages,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `⚠️ ${errMsg}`,
          isError: true,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleConfirmPendingAction = async (msgId: string, pending: PendingConfirmation) => {
    if (loading) return;
    setLoading(true);
    const updatedWithHandled = messages.map((m) =>
      m.id === msgId ? { ...m, confirmationHandled: 'confirmed' as const } : m
    );
    persistMessages(updatedWithHandled);

    try {
      const res = await fetch('/api/ai/copilot', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: `Confirmation : ${pending.label}`,
          history: updatedWithHandled.slice(-10).map((m) => ({ role: m.role, content: m.content })),
          memory,
          currentPath: pathname,
          confirmedAction: {
            type: pending.type,
            label: pending.label,
            payload: pending.payload,
          },
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.success === false) {
        const errMsg = data?.error || data?.reply || `Erreur lors de l'exécution (${res.status})`;
        persistMessages([
          ...updatedWithHandled,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            content: errMsg.startsWith('⚠️') ? errMsg : `⚠️ ${errMsg}`,
            isError: true,
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }

      if (pending.type.includes('post')) window.dispatchEvent(new Event('posts-updated'));
      if (pending.type.includes('crm')) window.dispatchEvent(new Event('crm-updated'));
      if (pending.type.includes('pulse_page')) window.dispatchEvent(new Event('pulse-pages-updated'));
      if (pending.type.includes('team')) window.dispatchEvent(new Event('team-updated'));

      persistMessages([
        ...updatedWithHandled,
        {
          id: `a-conf-${Date.now()}`,
          role: 'assistant',
          content: data.reply || '✓ Action confirmée et exécutée.',
          action: data.action || { type: pending.type as any, label: pending.label, payload: pending.payload },
          connectUrl: data.connectUrl,
          connectPlatform: data.connectPlatform,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Erreur réseau lors de la confirmation.';
      persistMessages([
        ...updatedWithHandled,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: `⚠️ ${errMsg}`,
          isError: true,
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelPendingAction = (msgId: string) => {
    const updated = messages.map((m) =>
      m.id === msgId ? { ...m, confirmationHandled: 'cancelled' as const } : m
    );
    persistMessages([
      ...updated,
      {
        id: `a-cancel-${Date.now()}`,
        role: 'assistant',
        content: 'Action annulée. Aucune modification n’a été enregistrée dans votre espace.',
        timestamp: new Date().toISOString(),
      },
    ]);
  };

  const quickPrompts = [
    'Fais-moi un résumé de mon espace de travail',
    'Génère un lien Composio pour connecter Instagram',
    'Prépare un brouillon de post LinkedIn sur notre offre',
    'Crée une page bio pour nos réseaux',
  ];

  return (
    <div className={`flex flex-col bg-[#0A0E17] text-slate-100 ${compact ? 'h-full' : 'h-[calc(100vh-10rem)] rounded-3xl border border-slate-800 shadow-2xl overflow-hidden'}`}>
      {/* Top Bar with Memory & Voice Badges */}
      <div className="px-4 py-3 border-b border-slate-800 bg-slate-950/80 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-[#6366F1] to-[#8B5CF6] flex items-center justify-center shrink-0 shadow-md shadow-indigo-500/25">
            <Mic className="w-4 h-4 text-white" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-black text-white truncate flex items-center gap-1.5">
              Assistant Exécutif Pulse
              <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 flex items-center gap-1">
                <Radio className="w-2.5 h-2.5 animate-pulse" />
                Vocal &amp; Actions CRUD
              </span>
              <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 hidden sm:inline-flex items-center gap-1">
                <Brain className="w-2.5 h-2.5" />
                Mémoire Continue
              </span>
            </h3>
            <p className="text-[10px] text-slate-300 leading-snug whitespace-normal">
              Contexte : <span className="font-mono text-violet-400">{pathname}</span> • Actions directes sur Posts, CRM, Pages &amp; SasPay
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const next = !voiceOutputEnabled;
              setVoiceOutputEnabled(next);
              liveSessionRef.current?.setSpeakerMuted(!next);
              if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
              }
            }}
            className={`p-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${voiceOutputEnabled
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400'
              : 'bg-slate-900 border-slate-800 text-slate-500'
              }`}
            title={voiceOutputEnabled ? 'Désactiver la voix IA' : 'Activer la voix IA'}
          >
            {voiceOutputEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            onClick={() => {
              persistMessages([messages[0]]);
            }}
            className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-rose-400 cursor-pointer"
            title="Effacer la conversation"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg bg-slate-900 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
              title="Fermer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Messages Stream */}
      <div className="flex-1 overflow-y-auto p-4 space-y-3">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
          >
            <div
              className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed space-y-2 ${msg.role === 'user'
                ? 'bg-violet-600 text-white rounded-br-sm'
                : msg.isError
                  ? 'bg-rose-950/70 border border-rose-500/40 text-rose-200 rounded-bl-sm'
                  : 'bg-slate-900 border border-slate-800 text-slate-200 rounded-bl-sm'
                }`}
            >
              <p className="whitespace-pre-line">{msg.content}</p>

              {/* Attachments preview */}
              {msg.attachments && msg.attachments.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {msg.attachments.map((att, i) => (
                    <span
                      key={i}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-black/25 text-[10px]"
                    >
                      {att.type.startsWith('image/') ? (
                        <ImageIcon className="w-3 h-3" />
                      ) : att.type.startsWith('video/') ? (
                        <Film className="w-3 h-3" />
                      ) : (
                        <FileText className="w-3 h-3" />
                      )}
                      <span className="truncate max-w-[120px]">{att.name}</span>
                    </span>
                  ))}
                </div>
              )}

              {/* Pending Write Confirmation Controls */}
              {msg.pendingConfirmation && !msg.confirmationHandled && (
                <div className="pt-2 border-t border-slate-800 space-y-2">
                  <p className="text-[11px] font-semibold text-amber-300">
                    Confirmation requise : {msg.pendingConfirmation.label}
                  </p>
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleConfirmPendingAction(msg.id, msg.pendingConfirmation!)}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Confirmer et enregistrer
                    </button>
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => handleCancelPendingAction(msg.id)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-[11px] font-semibold cursor-pointer"
                    >
                      Annuler
                    </button>
                  </div>
                </div>
              )}

              {/* Direct Composio Connect Link (same-tab redirect to preserve OAuth callback flow) */}
              {msg.connectUrl && (
                <div className="pt-1.5 border-t border-slate-800/80">
                  <button
                    type="button"
                    onClick={() => {
                      if (msg.connectUrl) window.location.href = msg.connectUrl;
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-bold cursor-pointer"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Connecter {msg.connectPlatform ? msg.connectPlatform.toUpperCase() : 'le réseau'} via Composio
                  </button>
                </div>
              )}

              {/* Executed Action Badge */}
              {msg.action && (
                <div className="pt-1.5 border-t border-slate-800/80 flex items-center justify-between gap-2 flex-wrap">
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-400">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    {msg.action.label}
                  </span>

                  {msg.saspayUrl && (
                    <button
                      type="button"
                      onClick={() =>
                        window.open(msg.saspayUrl, 'SasPayCopilot', 'width=540,height=720')
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[10px] font-bold cursor-pointer"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Ouvrir SasPay
                    </button>
                  )}
                </div>
              )}

              {/* Replay Voice Button for assistant */}
              {msg.role === 'assistant' && (
                <button
                  type="button"
                  onClick={() => speakText(msg.content)}
                  className="text-[10px] text-slate-400 hover:text-violet-400 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Volume2 className="w-3 h-3" /> Écouter
                </button>
              )}
            </div>
          </div>
        ))}

        {/* Interim Speech / Gemini Live Streaming Transcripts */}
        {(interimSpeech || liveUserTranscript) && (
          <div className="flex flex-col items-end">
            <div className="max-w-[85%] rounded-2xl px-3.5 py-2 text-xs bg-violet-600/40 text-violet-100 border border-violet-500/40 italic">
              « {liveUserTranscript || interimSpeech} »
            </div>
          </div>
        )}

        {liveAssistantTranscript && (
          <div className="flex flex-col items-start">
            <div className="max-w-[88%] rounded-2xl px-3.5 py-2.5 text-xs bg-slate-900 border border-indigo-500/40 text-indigo-100 rounded-bl-sm">
              <span className="text-[10px] font-bold text-indigo-300 block mb-1">
                PulseAI Live (PCM 24kHz)
              </span>
              <p className="whitespace-pre-line">{liveAssistantTranscript}</p>
            </div>
          </div>
        )}

        {loading && (
          <div className="flex items-center gap-2 text-xs text-violet-400 px-2">
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>PulseAI réfléchit et exécute vos actions en direct...</span>
          </div>
        )}
        <div ref={messagesEndRef} />
      </div>

      {/* Quick Prompts (Multi-line flex-wrap so no chip is ever clipped) */}
      <div className="px-3 py-2 border-t border-slate-900 flex items-center gap-1.5 flex-wrap">
        {quickPrompts.map((qp, idx) => (
          <button
            key={idx}
            type="button"
            onClick={() => handleSend(qp)}
            className="px-2.5 py-1 rounded-full bg-slate-900 hover:bg-slate-800 border border-slate-800 text-[10px] text-slate-200 cursor-pointer transition-colors"
          >
            {qp}
          </button>
        ))}
      </div>

      {/* Live Voice Recording / Gemini Live Audio-to-Audio Status Bar */}
      {(isListening || isVoiceDialogue || isAssistantSpeaking) && (
        <div className="px-3.5 py-2.5 bg-indigo-950/50 border-t border-indigo-500/35 flex flex-col gap-2 text-xs text-indigo-100">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 flex-wrap">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  liveState === 'speaking' || isAssistantSpeaking
                    ? 'bg-violet-400 animate-pulse'
                    : liveState === 'interrupted'
                      ? 'bg-amber-400'
                      : liveState === 'connecting' || liveState === 'reconnecting'
                        ? 'bg-sky-400 animate-pulse'
                        : liveMicMuted
                          ? 'bg-slate-500'
                          : 'bg-emerald-400 animate-ping'
                }`}
              />
              <span className="font-semibold text-[11px]">
                {isVoiceDialogue
                  ? liveState === 'connecting'
                    ? 'Connexion sécurisée Gemini Live...'
                    : liveState === 'reconnecting'
                      ? 'Reconnexion de la session vocale...'
                      : liveState === 'interrupted'
                        ? 'Barge-in détecté — À vous'
                        : liveState === 'speaking'
                          ? 'PulseAI parle (Audio natif 24kHz)...'
                          : liveMicMuted
                            ? 'Micro en pause (Dialogue Vocal actif)'
                            : 'Gemini Live • Écoute active (VAD serveur)'
                  : isAssistantSpeaking
                    ? 'PulseAI vous répond à voix haute...'
                    : 'Écoute vocale active (fr-FR) :'}
              </span>
              {/* Live Audio VU-Meter Bars */}
              {(isListening || (isVoiceDialogue && !liveMicMuted)) && (
                <>
                  <div className="flex items-end gap-0.5 h-4 px-1.5 py-0.5 rounded bg-slate-950/70 border border-indigo-500/25" aria-label={`Niveau micro ${micLevel}%`}>
                    {[12, 22, 34, 48, 62, 76, 88, 96].map((threshold, idx) => {
                      const active = micLevel >= threshold;
                      return (
                        <span
                          key={idx}
                          className={`w-1 rounded-full transition-all duration-75 ${active ? 'bg-emerald-400' : 'bg-slate-700'
                            }`}
                          style={{ height: `${Math.max(4, Math.min(14, Math.round((micLevel / 100) * 14) + (idx % 2)))}px` }}
                        />
                      );
                    })}
                  </div>
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${micDetectedSignal || micLevel >= 6
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-amber-500/20 text-amber-300'
                      }`}
                  >
                    {micDetectedSignal || micLevel >= 6 ? `PCM 16kHz (${micLevel}%)` : 'Parlez...'}
                  </span>
                </>
              )}
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              {isVoiceDialogue ? (
                <>
                  <button
                    type="button"
                    onClick={toggleLiveMicMute}
                    className={`px-2.5 py-1 rounded-lg font-bold text-[10px] cursor-pointer border ${
                      liveMicMuted
                        ? 'bg-amber-600/25 border-amber-500/50 text-amber-200 hover:bg-amber-600/40'
                        : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    }`}
                  >
                    {liveMicMuted ? 'Activer micro' : 'Couper micro'}
                  </button>
                  <button
                    type="button"
                    onClick={stopVoiceDialogue}
                    className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white font-bold text-[10px] cursor-pointer"
                  >
                    Quitter le dialogue
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => stopListening(false)}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-bold text-[10px] cursor-pointer"
                  >
                    Terminer
                  </button>
                  <button
                    type="button"
                    onClick={() => stopListening(true)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[10px] cursor-pointer"
                  >
                    Terminer &amp; Envoyer
                  </button>
                </>
              )}
            </div>
          </div>

          {isVoiceDialogue && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-indigo-500/20 text-[10px]">
              <div className="flex items-center gap-1.5 flex-wrap">
                <label className="text-slate-300 font-medium" htmlFor="live-voice-select">
                  Voix :
                </label>
                <select
                  id="live-voice-select"
                  value={liveVoice}
                  onChange={(e) => {
                    const v = e.target.value as GeminiLiveVoiceName;
                    setLiveVoice(v);
                    if (isVoiceDialogue) {
                      void startLiveAudioDialogue(v, liveVadSensitivity);
                    }
                  }}
                  className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-indigo-400"
                >
                  {ALLOWED_LIVE_VOICES.map((voice) => (
                    <option key={voice} value={voice}>
                      {voice}
                    </option>
                  ))}
                </select>

                <label className="text-slate-300 font-medium ml-1" htmlFor="live-vad-select">
                  VAD :
                </label>
                <select
                  id="live-vad-select"
                  value={liveVadSensitivity}
                  onChange={(e) => {
                    const vad = e.target.value as VadSensitivityLevel;
                    setLiveVadSensitivity(vad);
                    if (isVoiceDialogue) {
                      void startLiveAudioDialogue(liveVoice, vad);
                    }
                  }}
                  className="px-1.5 py-0.5 rounded bg-slate-900 border border-slate-700 text-slate-100 focus:outline-none focus:border-indigo-400"
                >
                  <option value="high">VAD Rapide</option>
                  <option value="medium">VAD Équilibré</option>
                  <option value="low">VAD Calme</option>
                </select>
              </div>

              <span className="inline-flex items-center gap-1 text-emerald-300/90 font-medium">
                <ShieldCheck className="w-3 h-3 shrink-0" />
                <span>
                  {liveModelName} • WSS chiffré • Jeton 1x • PCM 16k→24k
                </span>
              </span>
            </div>
          )}

          {interimSpeech && (
            <p className="text-[11px] text-indigo-200 bg-slate-950/60 px-2.5 py-1 rounded-lg border border-indigo-500/20 italic">
              « {interimSpeech} »
            </p>
          )}
        </div>
      )}

      {/* Pending File Attachments Bar (Max 10) */}
      {attachments.length > 0 && (
        <div className="px-3 py-2 bg-slate-950 border-t border-slate-800 flex flex-wrap gap-1.5 items-center">
          <span className="text-[10px] font-bold text-violet-400 mr-1">
            {attachments.length}/{MAX_FILES} fichiers :
          </span>
          {attachments.map((file, idx) => (
            <div
              key={idx}
              className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-[10px] text-slate-200"
            >
              {file.dataUrl ? (
                <img src={file.dataUrl} alt={file.name} className="w-4 h-4 rounded object-cover" />
              ) : (
                <FileText className="w-3 h-3 text-violet-400" />
              )}
              <span className="truncate max-w-[100px]">{file.name}</span>
              <button
                type="button"
                onClick={() => removeAttachment(idx)}
                className="text-slate-400 hover:text-rose-400 cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {uploadError && (
        <div className="px-3 py-2 bg-rose-500/10 text-rose-400 text-[10px] border-t border-rose-500/20 flex items-center justify-between gap-2">
          <span>{uploadError}</span>
          <button
            type="button"
            onClick={() => setShowShortcutGuide(true)}
            className="shrink-0 underline font-bold hover:text-rose-300 cursor-pointer"
          >
            Aide &amp; Raccourci
          </button>
        </div>
      )}

      {/* Quick Resource Shortcut, Microphone Selector & Two-Way Voice Dialogue Bar */}
      <div className="px-3 py-1.5 bg-slate-900/90 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex items-center gap-1.5 text-slate-400 flex-wrap">
          <Mic className="w-3 h-3 text-[#6366F1] shrink-0" />
          <select
            value={selectedMicId}
            onChange={(e) => {
              const val = e.target.value;
              setSelectedMicId(val);
              try {
                localStorage.setItem('pulsesocial_mic_device_id', val);
              } catch {
                // ignore
              }
            }}
            aria-label="Sélectionner le microphone"
            className="max-w-[165px] px-1.5 py-0.5 text-[10px] rounded bg-slate-800 border border-slate-700 text-slate-200 focus:outline-none focus:border-indigo-500"
          >
            {audioDevices.length === 0 ? (
              <option value="">Micro par défaut (navigateur)</option>
            ) : (
              audioDevices.map((d) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label}
                </option>
              ))
            )}
          </select>
          <button
            type="button"
            onClick={toggleVoiceDialogue}
            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg text-[10px] font-bold border transition-colors cursor-pointer ${isVoiceDialogue
              ? 'bg-rose-600 border-rose-500 text-white shadow-sm shadow-rose-600/30'
              : 'bg-indigo-600/25 hover:bg-indigo-600/40 border-indigo-500/50 text-indigo-200'
              }`}
            title="Engager une conversation orale continue avec PulseAI"
          >
            <Radio className="w-3 h-3" />
            <span>{isVoiceDialogue ? 'Quitter le dialogue' : 'Dialogue Vocal'}</span>
          </button>
          <kbd className="hidden sm:inline px-1.5 py-0.5 text-[9px] font-mono font-bold bg-slate-800 text-amber-300 rounded border border-slate-700 shadow-xs">
            Alt + M
          </kbd>
        </div>
        <button
          type="button"
          onClick={() => setShowShortcutGuide(true)}
          className="text-[10px] font-semibold text-indigo-400 hover:text-indigo-300 flex items-center gap-1 cursor-pointer"
        >
          <span>Aide micro</span>
          <HelpCircle className="w-3 h-3" />
        </button>
      </div>

      {/* Composer Input + Voice Mic + File Upload */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSend();
        }}
        className="p-3 bg-slate-950 border-t border-slate-800 flex items-center gap-2"
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/*,.pdf,.doc,.docx,.txt,.csv,.md,.json"
          onChange={handleFilesSelected}
          className="hidden"
        />

        <button
          type="button"
          onClick={() => fileInputRef.current?.click()}
          disabled={attachments.length >= MAX_FILES}
          className="p-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white disabled:opacity-40 cursor-pointer"
          title={`Joindre images, vidéos ou documents (${attachments.length}/${MAX_FILES})`}
        >
          <Paperclip className="w-4 h-4" />
        </button>

        <button
          type="button"
          onClick={toggleListening}
          className={`p-2.5 rounded-xl border transition-all cursor-pointer relative ${isListening
            ? 'bg-rose-600 border-rose-500 text-white animate-pulse shadow-lg shadow-rose-600/40 ring-2 ring-rose-400/50'
            : 'bg-slate-900 hover:bg-slate-800 border-slate-800 text-slate-300 hover:text-white'
            }`}
          title={isListening ? 'Arrêter la dictée vocale' : 'Parler à PulseAI au micro (Vocal fr-FR)'}
        >
          {isListening ? <MicOff className="w-4 h-4 text-white" /> : <Mic className="w-4 h-4" />}
          {isListening && (
            <span className="absolute -top-1 -right-1 w-2.5 h-2.5 bg-rose-400 rounded-full animate-ping" />
          )}
        </button>

        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder={isListening ? 'Écoute active en français (parlez)...' : 'Écrivez ou dictez au micro à PulseAI...'}
          className={`flex-1 px-3.5 py-2.5 rounded-xl bg-slate-900 border text-xs text-white placeholder-slate-500 focus:outline-none transition-colors ${isListening ? 'border-rose-500/60 ring-1 ring-rose-500/30' : 'border-slate-800 focus:border-violet-500'
            }`}
        />

        <button
          type="submit"
          disabled={loading || (!input.trim() && attachments.length === 0)}
          className="p-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white shadow-lg shadow-violet-600/30 cursor-pointer"
          title="Envoyer"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>

      {/* Resource Shortcut & Permission Guide */}
      <ResourceShortcutGuide
        isOpen={showShortcutGuide}
        onClose={() => setShowShortcutGuide(false)}
        resourceType="microphone"
      />
    </div>
  );
}
