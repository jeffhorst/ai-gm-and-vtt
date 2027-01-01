import { type Speech, type VoiceCast, VoiceCastSchema } from '@aigm/domain';
export interface VoiceProfile {
  readonly id: string;
  readonly label: string;
  readonly pitch: number;
  readonly rate: number;
  readonly providerHint: 'browser' | 'openai' | 'gemini';
  readonly geminiVoice: string;
  readonly preferredBrowserKeywords: readonly string[];
}

export const DEFAULT_VOICE_PROFILES: readonly VoiceProfile[] = [
  {
    id: 'gm-narrator',
    label: 'GM Narrator (Rich)',
    pitch: 0.94,
    rate: 0.98,
    providerHint: 'gemini',
    geminiVoice: 'Charon',
    preferredBrowserKeywords: [
      'brian',
      'andrew',
      'christopher',
      'guy',
      'uk english male',
      'daniel',
    ],
  },
  {
    id: 'valerius-whisper',
    label: 'Lord Valerius (Pale Signet)',
    pitch: 0.78,
    rate: 0.88,
    providerHint: 'gemini',
    geminiVoice: 'Enceladus',
    preferredBrowserKeywords: ['ryan', 'george', 'uk english male', 'christopher', 'arthur'],
  },
  {
    id: 'aristocrat-cold',
    label: 'Governor Voss (Aristocrat)',
    pitch: 0.88,
    rate: 0.96,
    providerHint: 'gemini',
    geminiVoice: 'Orus',
    preferredBrowserKeywords: ['steffan', 'eric', 'thomas', 'uk english male', 'david'],
  },
  {
    id: 'elder-steward',
    label: 'Old Bram (Elder Steward)',
    pitch: 0.84,
    rate: 0.9,
    providerHint: 'gemini',
    geminiVoice: 'Algenib',
    preferredBrowserKeywords: ['roger', 'george', 'guy', 'james', 'mark'],
  },
  {
    id: 'gruff-brigand',
    label: 'Brigand Captain (Gruff)',
    pitch: 0.72,
    rate: 1.03,
    providerHint: 'gemini',
    geminiVoice: 'Fenrir',
    preferredBrowserKeywords: ['davis', 'tony', 'mark', 'david'],
  },
  {
    id: 'neutral-npc',
    label: 'Standard NPC',
    pitch: 1.0,
    rate: 1.0,
    providerHint: 'gemini',
    geminiVoice: 'Aoede',
    preferredBrowserKeywords: ['aria', 'emma', 'ava', 'jenny', 'sonia', 'uk english female'],
  },
];

export interface TtsQueueItem extends Speech {
  readonly campaignId?: string;
  readonly preview?: boolean;
  readonly id: string;
  readonly speaker: string;
  readonly text: string;
}

export function localVoiceKey(campaignId: string, npcId: string) {
  return JSON.stringify([campaignId, npcId]);
}
export function resolveCast(item: Omit<TtsQueueItem, 'id'>, settings: VoiceSettings) {
  if (item.preview) return item.cast;
  const key =
    item.npcId && item.campaignId ? localVoiceKey(item.campaignId, item.npcId) : item.profileId;
  return settings.casts[key] ?? item.cast;
}
export interface VoiceSettings {
  readonly casts: Record<string, VoiceCast>;
  readonly ttsEnabled: boolean;
  readonly autoSpeakNarration: boolean;
  readonly ttsSpeed: number;
  readonly ttsVolume: number;
  readonly ttsProvider: 'browser' | 'openai' | 'gemini';
  readonly browserVoiceName: string;
  readonly sttMode: 'push-to-talk' | 'hands-free';
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  casts: {},
  ttsEnabled: true,
  autoSpeakNarration: false,
  ttsSpeed: 1.0,
  ttsVolume: 1.0,
  ttsProvider: 'browser',
  browserVoiceName: '',
  sttMode: 'push-to-talk',
};

const STORAGE_KEY = 'aigm.voice.settings.v1';

export function hasSavedVoiceSettings(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function loadVoiceSettings(): VoiceSettings {
  if (typeof window === 'undefined') return DEFAULT_VOICE_SETTINGS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_VOICE_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<VoiceSettings>;
    return {
      casts: Object.fromEntries(
        Object.entries(parsed.casts ?? {}).filter(([, v]) => VoiceCastSchema.safeParse(v).success),
      ),
      ttsEnabled:
        typeof parsed.ttsEnabled === 'boolean'
          ? parsed.ttsEnabled
          : DEFAULT_VOICE_SETTINGS.ttsEnabled,
      autoSpeakNarration:
        typeof parsed.autoSpeakNarration === 'boolean'
          ? parsed.autoSpeakNarration
          : DEFAULT_VOICE_SETTINGS.autoSpeakNarration,
      ttsSpeed:
        typeof parsed.ttsSpeed === 'number' && parsed.ttsSpeed >= 0.5 && parsed.ttsSpeed <= 2.0
          ? parsed.ttsSpeed
          : DEFAULT_VOICE_SETTINGS.ttsSpeed,
      ttsVolume:
        typeof parsed.ttsVolume === 'number' && parsed.ttsVolume >= 0 && parsed.ttsVolume <= 1
          ? parsed.ttsVolume
          : DEFAULT_VOICE_SETTINGS.ttsVolume,
      ttsProvider:
        parsed.ttsProvider === 'gemini' ||
        parsed.ttsProvider === 'openai' ||
        parsed.ttsProvider === 'browser'
          ? parsed.ttsProvider
          : DEFAULT_VOICE_SETTINGS.ttsProvider,
      browserVoiceName: typeof parsed.browserVoiceName === 'string' ? parsed.browserVoiceName : '',
      sttMode: parsed.sttMode === 'hands-free' ? 'hands-free' : 'push-to-talk',
    };
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

export function saveVoiceSettings(settings: VoiceSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota / private mode errors
  }
}

export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitIntoSpeechChunks(raw: string, maxLen = 220): string[] {
  const clean = cleanTextForSpeech(raw);
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const sentences = clean.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (!sentence) continue;
    if (sentence.length > maxLen) {
      if (current) {
        chunks.push(current);
        current = '';
      }
      const clauses = sentence.split(/(?<=[,;:])\s+/);
      let part = '';
      for (const clause of clauses) {
        if (part && part.length + clause.length + 1 > maxLen) {
          chunks.push(part);
          part = clause;
        } else {
          part = part ? `${part} ${clause}` : clause;
        }
      }
      if (part) chunks.push(part);
      continue;
    }

    if (current && current.length + sentence.length + 1 > maxLen) {
      chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function getAvailableBrowserVoices(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  const voices = window.speechSynthesis.getVoices();
  return [...voices].sort((a, b) => {
    const score = (v: SpeechSynthesisVoice) => {
      let s = 0;
      if (/^en/i.test(v.lang)) s += 100;
      if (/natural|neural|online/i.test(v.name)) s += 50;
      if (/google/i.test(v.name)) s += 30;
      if (/microsoft/i.test(v.name)) s += 10;
      return s;
    };
    return score(b) - score(a) || a.name.localeCompare(b.name);
  });
}

function pickBrowserVoice(
  profile: VoiceProfile | undefined,
  preferredName: string,
): SpeechSynthesisVoice | null {
  const voices = getAvailableBrowserVoices();
  if (voices.length === 0) return null;

  if (preferredName && (!profile || profile.id === 'gm-narrator')) {
    const exact = voices.find((v) => v.name === preferredName);
    if (exact) return exact;
  }

  const english = voices.filter((v) => /^en/i.test(v.lang));
  const pool = english.length > 0 ? english : voices;
  const keywords = profile?.preferredBrowserKeywords ?? [];

  for (const kw of keywords) {
    const naturalMatch = pool.find(
      (v) => v.name.toLowerCase().includes(kw) && /natural|neural|online/i.test(v.name),
    );
    if (naturalMatch) return naturalMatch;
  }
  for (const kw of keywords) {
    const match = pool.find((v) => v.name.toLowerCase().includes(kw));
    if (match) return match;
  }

  return pool[0] ?? null;
}

/**
 * Dual-mode TTS queue supporting:
 * 1. Server-proxied Gemini / OpenAI Neural TTS (with acting directions & caching)
 * 2. Upgraded Browser-native TTS with Natural voice selection & sentence chunking
 */
export class VoiceTtsController {
  private queue: TtsQueueItem[] = [];
  private speakingItem: TtsQueueItem | null = null;
  private paused = false;
  private loading = false;
  private lastError: string | null = null;
  private listeners = new Set<() => void>();
  private settings: VoiceSettings = DEFAULT_VOICE_SETTINGS;
  private activeAudio: HTMLAudioElement | null = null;
  private activeAudioUrl: string | null = null;
  private activeAbort: AbortController | null = null;
  private playbackGeneration = 0;

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private notify(): void {
    for (const fn of this.listeners) fn();
  }

  updateSettings(next: VoiceSettings): void {
    this.settings = next;
    if (this.activeAudio) {
      this.activeAudio.playbackRate = Math.max(0.5, Math.min(2.0, next.ttsSpeed));
      this.activeAudio.volume = Math.max(0, Math.min(1, next.ttsVolume));
    }
    if (!next.ttsEnabled) this.stopAll();
    this.notify();
  }

  getState(): {
    speaking: TtsQueueItem | null;
    paused: boolean;
    loading: boolean;
    lastError: string | null;
    queue: readonly TtsQueueItem[];
    supported: boolean;
  } {
    return {
      speaking: this.speakingItem,
      paused: this.paused,
      loading: this.loading,
      lastError: this.lastError,
      queue: [...this.queue],
      supported:
        typeof window !== 'undefined' &&
        ('speechSynthesis' in window || typeof Audio !== 'undefined'),
    };
  }

  enqueue(item: Omit<TtsQueueItem, 'id'>): void {
    if (!this.settings.ttsEnabled) return;
    if (!cleanTextForSpeech(item.text)) return;
    this.lastError = null;
    this.queue.push({
      ...item,
      id: `tts-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    });
    if (!this.speakingItem) {
      void this.pumpNext();
    } else {
      this.notify();
    }
  }

  togglePause(): void {
    if (!this.speakingItem) return;
    if (this.paused) {
      this.paused = false;
      if (this.activeAudio) {
        void this.activeAudio.play().catch(() => undefined);
      } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.resume();
      }
    } else {
      this.paused = true;
      if (this.activeAudio) {
        this.activeAudio.pause();
      } else if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.pause();
      }
    }
    this.notify();
  }

  skip(): void {
    this.playbackGeneration += 1;
    this.cleanupActivePlayback();
    this.speakingItem = null;
    this.paused = false;
    this.loading = false;
    void this.pumpNext();
  }

  stopAll(): void {
    this.playbackGeneration += 1;
    this.queue = [];
    this.cleanupActivePlayback();
    this.speakingItem = null;
    this.paused = false;
    this.loading = false;
    this.notify();
  }

  private cleanupActivePlayback(): void {
    this.activeAbort?.abort();
    this.activeAbort = null;
    if (this.activeAudio) {
      this.activeAudio.onended = null;
      this.activeAudio.onerror = null;
      this.activeAudio.pause();
      this.activeAudio.src = '';
      this.activeAudio = null;
    }
    if (this.activeAudioUrl) {
      URL.revokeObjectURL(this.activeAudioUrl);
      this.activeAudioUrl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }

  private async pumpNext(): Promise<void> {
    const next = this.queue.shift() ?? null;
    this.speakingItem = next;
    this.paused = false;
    this.loading = false;
    this.notify();
    if (!next) return;

    const gen = this.playbackGeneration;
    if (this.settings.ttsProvider === 'gemini' || this.settings.ttsProvider === 'openai') {
      const played = await this.playNeural(next, this.settings.ttsProvider, gen);
      if (gen !== this.playbackGeneration) return;
      if (played) {
        this.speakingItem = null;
        this.loading = false;
        void this.pumpNext();
        return;
      }
    }

    if (gen !== this.playbackGeneration) return;
    await this.playBrowser(next, gen);
    if (gen !== this.playbackGeneration) return;
    this.speakingItem = null;
    this.loading = false;
    void this.pumpNext();
  }

  private async playNeural(
    item: TtsQueueItem,
    provider: 'gemini' | 'openai',
    gen: number,
  ): Promise<boolean> {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') return false;

    const abort = new AbortController();
    this.activeAbort = abort;
    this.loading = true;
    this.notify();

    try {
      const cast = provider === 'openai' ? resolveCast(item, this.settings) : undefined;
      const res = await fetch('/api/tts/speak', {
        method: 'POST',
        signal: abort.signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          text: item.text,
          profileId: item.profileId,
          voiceOverride: cast?.voice,
          actingDirection: cast?.direction,
          provider,
        }),
      });

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error || `Neural TTS HTTP ${res.status}`);
      }

      const blob = await res.blob();
      if (gen !== this.playbackGeneration) return true;

      const url = URL.createObjectURL(blob);
      this.activeAudioUrl = url;
      const audio = new Audio(url);
      audio.playbackRate = Math.max(0.5, Math.min(2.0, this.settings.ttsSpeed));
      audio.volume = Math.max(0, Math.min(1, this.settings.ttsVolume));
      this.activeAudio = audio;
      this.loading = false;
      this.lastError = null;
      this.notify();

      await new Promise<void>((resolve, reject) => {
        audio.onended = () => resolve();
        audio.onerror = () => reject(new Error('Audio playback error'));
        void audio.play().catch(reject);
      });

      this.cleanupActivePlayback();
      return true;
    } catch (err) {
      if (abort.signal.aborted || gen !== this.playbackGeneration) return true;
      this.cleanupActivePlayback();
      this.loading = false;
      this.lastError =
        err instanceof Error
          ? `${err.message} — using browser voice fallback.`
          : 'Neural TTS unavailable — using browser voice fallback.';
      this.notify();
      return false;
    }
  }

  private async playBrowser(item: TtsQueueItem, gen: number): Promise<void> {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const chunks = splitIntoSpeechChunks(item.text);
    if (chunks.length === 0) return;

    const profile =
      DEFAULT_VOICE_PROFILES.find((p) => p.id === item.profileId) ?? DEFAULT_VOICE_PROFILES[0];
    const voice = pickBrowserVoice(profile, this.settings.browserVoiceName);

    for (const chunk of chunks) {
      if (gen !== this.playbackGeneration) return;
      await new Promise<void>((resolve) => {
        const utterance = new SpeechSynthesisUtterance(chunk);
        if (voice) utterance.voice = voice;
        utterance.pitch = profile?.pitch ?? 1.0;
        utterance.rate = Math.max(
          0.5,
          Math.min(2.0, (profile?.rate ?? 1.0) * this.settings.ttsSpeed),
        );
        utterance.volume = Math.max(0, Math.min(1, this.settings.ttsVolume));
        utterance.onend = () => resolve();
        utterance.onerror = () => resolve();
        window.speechSynthesis.speak(utterance);
      });
    }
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
