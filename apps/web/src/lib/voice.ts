export interface VoiceProfile {
  readonly id: string;
  readonly label: string;
  readonly pitch: number;
  readonly rate: number;
  readonly providerHint: 'browser' | 'openai' | 'gemini';
}

export const DEFAULT_VOICE_PROFILES: readonly VoiceProfile[] = [
  {
    id: 'gm-narrator',
    label: 'GM Narrator (Rich)',
    pitch: 0.95,
    rate: 1.0,
    providerHint: 'browser',
  },
  {
    id: 'valerius-whisper',
    label: 'Lord Valerius (Pale Signet)',
    pitch: 0.78,
    rate: 0.9,
    providerHint: 'browser',
  },
  {
    id: 'aristocrat-cold',
    label: 'Governor Voss (Aristocrat)',
    pitch: 0.88,
    rate: 0.96,
    providerHint: 'browser',
  },
  {
    id: 'elder-steward',
    label: 'Old Bram (Elder Steward)',
    pitch: 0.85,
    rate: 0.92,
    providerHint: 'browser',
  },
  {
    id: 'gruff-brigand',
    label: 'Brigand Captain (Gruff)',
    pitch: 0.72,
    rate: 1.04,
    providerHint: 'browser',
  },
  { id: 'neutral-npc', label: 'Standard NPC', pitch: 1.05, rate: 1.0, providerHint: 'browser' },
];

export interface TtsQueueItem {
  readonly id: string;
  readonly speaker: string;
  readonly text: string;
  readonly profileId: string;
}

export interface VoiceSettings {
  readonly ttsEnabled: boolean;
  readonly autoSpeakNarration: boolean;
  readonly ttsSpeed: number;
  readonly ttsProvider: 'browser' | 'openai' | 'gemini';
  readonly sttMode: 'push-to-talk' | 'hands-free';
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  ttsEnabled: true,
  autoSpeakNarration: false,
  ttsSpeed: 1.0,
  ttsProvider: 'browser',
  sttMode: 'push-to-talk',
};

/**
 * Lightweight browser-native TTS queue supporting per-NPC voice profiles,
 * play/pause/skip/replay, and zero-cost local playback out of the box.
 */
export class VoiceTtsController {
  private queue: TtsQueueItem[] = [];
  private speakingItem: TtsQueueItem | null = null;
  private listeners = new Set<() => void>();
  private settings: VoiceSettings = DEFAULT_VOICE_SETTINGS;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  updateSettings(next: VoiceSettings): void {
    this.settings = next;
    if (!next.ttsEnabled) this.stopAll();
    this.notify();
  }

  getState(): {
    speaking: TtsQueueItem | null;
    queue: readonly TtsQueueItem[];
    supported: boolean;
  } {
    return {
      speaking: this.speakingItem,
      queue: [...this.queue],
      supported: typeof window !== 'undefined' && 'speechSynthesis' in window,
    };
  }

  enqueue(item: Omit<TtsQueueItem, 'id'>): void {
    if (!this.settings.ttsEnabled) return;
    this.queue.push({
      ...item,
      id: `tts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    });
    if (!this.speakingItem) {
      this.pumpNext();
    } else {
      this.notify();
    }
  }

  skip(): void {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.speakingItem = null;
    this.pumpNext();
  }

  stopAll(): void {
    this.queue = [];
    this.speakingItem = null;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.notify();
  }

  private pumpNext(): void {
    const next = this.queue.shift() ?? null;
    this.speakingItem = next;
    this.notify();
    if (!next) return;

    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      this.speakingItem = null;
      this.notify();
      return;
    }

    const profile =
      DEFAULT_VOICE_PROFILES.find((p) => p.id === next.profileId) ?? DEFAULT_VOICE_PROFILES[0];
    const utterance = new SpeechSynthesisUtterance(next.text);
    utterance.pitch = profile?.pitch ?? 1.0;
    utterance.rate = Math.max(0.5, Math.min(2.0, (profile?.rate ?? 1.0) * this.settings.ttsSpeed));
    utterance.onend = () => {
      this.speakingItem = null;
      this.pumpNext();
    };
    utterance.onerror = () => {
      this.speakingItem = null;
      this.pumpNext();
    };
    window.speechSynthesis.speak(utterance);
  }
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult:
    | ((ev: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void)
    | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

export function isSttSupported(): boolean {
  if (typeof window === 'undefined') return false;
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function startBrowserStt(params: {
  continuous: boolean;
  onTranscript: (text: string, isFinal: boolean) => void;
  onEnd: () => void;
  onError: (msg: string) => void;
}): (() => void) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!Ctor) {
    params.onError('Browser Web Speech STT not available in this browser.');
    return null;
  }

  const rec = new Ctor();
  rec.continuous = params.continuous;
  rec.interimResults = true;
  rec.lang = 'en-US';
  rec.onresult = (ev) => {
    let text = '';
    let isFinal = false;
    for (let i = 0; i < ev.results.length; i += 1) {
      const res = ev.results[i];
      if (!res) continue;
      text += res[0]?.transcript ?? '';
      if (res.isFinal) isFinal = true;
    }
    params.onTranscript(text.trim(), isFinal);
  };
  rec.onerror = (ev) => params.onError(ev.error || 'Voice input error');
  rec.onend = () => params.onEnd();
  rec.start();

  return () => {
    try {
      rec.stop();
    } catch {
      // ignore stop errors when already halted
    }
  };
}
