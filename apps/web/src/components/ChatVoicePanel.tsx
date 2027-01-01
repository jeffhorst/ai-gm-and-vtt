import {
  type ChatMessage,
  type MessageChannel,
  type NpcDossier,
  type VoiceCast,
  npcSpeech,
} from '@aigm/domain';
import { useEffect, useRef, useState } from 'react';
import { vttApi } from '../lib/api.js';
import {
  type VoiceSettings,
  type VoiceTtsController,
  getAvailableBrowserVoices,
  isSttSupported,
  startBrowserStt,
} from '../lib/voice.js';
import { VoicePicker } from './VoicePicker.js';
import { inputSurface } from './panel-styles.js';

interface ChatVoicePanelProps {
  readonly npcs: readonly NpcDossier[];
  readonly channels: readonly MessageChannel[];
  readonly activeChannelId: string;
  readonly messages: readonly ChatMessage[];
  readonly draftText: string;
  readonly voiceSettings: VoiceSettings;
  readonly tts: VoiceTtsController;
  readonly onSelectChannel: (channelId: string) => void;
  readonly onDraftChange: (next: string) => void;
  readonly onSendMessage: (channelId: string, body: string) => void;
  readonly onUpdateVoiceSettings: (next: VoiceSettings) => void;
}

export function ChatVoicePanel(props: ChatVoicePanelProps) {
  const {
    channels,
    activeChannelId,
    messages,
    draftText,
    voiceSettings,
    tts,
    onSelectChannel,
    onDraftChange,
    onSendMessage,
    onUpdateVoiceSettings,
  } = props;

  const [listening, setListening] = useState(false);
  const [sttError, setSttError] = useState<string | null>(null);
  const [showVoiceConfig, setShowVoiceConfig] = useState(false);
  const [ttsState, setTtsState] = useState(() => tts.getState());
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>(() =>
    getAvailableBrowserVoices(),
  );
  const [ttsStatus, setTtsStatus] = useState<{
    geminiAvailable: boolean;
    openaiAvailable: boolean;
  } | null>(null);
  const stopSttRef = useRef<(() => void) | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => tts.subscribe(() => setTtsState(tts.getState())), [tts]);

  useEffect(() => {
    let cancelled = false;
    void vttApi
      .getTtsStatus()
      .then((res) => {
        if (!cancelled) setTtsStatus(res);
      })
      .catch(() => undefined);

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      const refresh = () => setBrowserVoices(getAvailableBrowserVoices());
      refresh();
      window.speechSynthesis.addEventListener('voiceschanged', refresh);
      return () => {
        cancelled = true;
        window.speechSynthesis.removeEventListener('voiceschanged', refresh);
      };
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const channelMessages = messages.filter((m) => m.channelId === activeChannelId);
  useEffect(() => {
    if (channelMessages.length > 0) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [channelMessages.length]);

  const stopMic = () => {
    stopSttRef.current?.();
    stopSttRef.current = null;
    setListening(false);
  };

  const toggleMic = () => {
    if (listening) {
      stopMic();
      return;
    }
    setSttError(null);
    const stop = startBrowserStt({
      continuous: voiceSettings.sttMode === 'hands-free',
      onTranscript: (text, isFinal) => {
        onDraftChange(text);
        if (isFinal && voiceSettings.sttMode === 'hands-free' && text.trim()) {
          onSendMessage(activeChannelId, text.trim());
          onDraftChange('');
        }
      },
      onEnd: () => setListening(false),
      onError: (msg) => {
        setSttError(msg);
        setListening(false);
      },
    });
    if (stop) {
      stopSttRef.current = stop;
      setListening(true);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftText.trim();
    if (!trimmed) return;
    onSendMessage(activeChannelId, trimmed);
    onDraftChange('');
  };

  const roles: [string, string, VoiceCast, string][] = [
    [
      'gm-narrator',
      'Narrator',
      {
        voice: 'onyx',
        direction:
          'Narrate in a rich, measured, atmospheric dark-fantasy audiobook voice with clear diction and subtle dramatic pacing',
        source: 'auto',
      },
      'Cold mist coils around the gates. Somewhere beyond the ridge, a lantern swings.',
    ],
    [
      'neutral-npc',
      'Unassigned dialogue',
      {
        voice: 'alloy',
        direction: 'Speak naturally and expressively as a character in a fantasy world',
        source: 'auto',
      },
      'The last ferry leaves at dusk. Have you got a ticket?',
    ],
    [
      'valerius-whisper',
      'Valerius',
      {
        voice: 'ash',
        direction:
          'Speak in a cold, aristocratic, eerily intimate telepathic whisper with refined condescension',
        source: 'auto',
      },
      'Patience, Dexter. We have all the time in the world.',
    ],
  ];
  const activeChannel = channels.find((c) => c.id === activeChannelId) ?? channels[0] ?? null;

  return (
    <div className="flex h-full flex-col gap-2 text-xs">
      {/* Channel Tabs (including private Pale Signet relic channel when visible) */}
      <div className="flex flex-wrap gap-1">
        {channels.map((ch) => (
          <button
            key={ch.id}
            type="button"
            onClick={() => onSelectChannel(ch.id)}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
              ch.id === activeChannelId
                ? ch.kind === 'relic'
                  ? 'bg-purple-600/30 text-purple-200 ring-1 ring-purple-400/60'
                  : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/60'
                : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
            }`}
          >
            {ch.kind === 'relic' ? '🔮 ' : ch.kind === 'gm' ? '🔒 ' : '💬 '}
            {ch.name}
          </button>
        ))}
      </div>

      {/* Voice I/O Control Strip */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMic}
              className={`rounded px-2 py-1 text-[11px] font-semibold transition ${
                listening
                  ? 'animate-pulse bg-rose-600 text-white'
                  : 'bg-slate-800 text-amber-200 hover:bg-slate-700'
              }`}
              title={
                isSttSupported()
                  ? `Voice Input (${voiceSettings.sttMode})`
                  : 'Browser Web Speech STT unavailable in headless/unsupported browsers'
              }
            >
              {listening ? '🎙 Listening…' : '🎙 Speak'}
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateVoiceSettings({
                  ...voiceSettings,
                  ttsEnabled: !voiceSettings.ttsEnabled,
                })
              }
              className={`rounded px-2 py-1 text-[11px] ${
                voiceSettings.ttsEnabled
                  ? 'bg-emerald-900/60 text-emerald-200'
                  : 'bg-slate-800 text-slate-400'
              }`}
            >
              {voiceSettings.ttsEnabled ? '🔊 TTS On' : '🔇 Muted'}
            </button>
            {ttsState.speaking && (
              <>
                <button
                  type="button"
                  onClick={() => tts.togglePause()}
                  className="rounded bg-slate-800 px-2 py-1 text-[10px] text-amber-200 hover:bg-slate-700"
                  title={ttsState.paused ? 'Resume narration' : 'Pause narration'}
                >
                  {ttsState.paused ? '▶' : '⏸'}
                </button>
                <button
                  type="button"
                  onClick={() => tts.skip()}
                  className="rounded bg-slate-800 px-2 py-1 text-[10px] text-sky-300 hover:bg-slate-700"
                  title="Skip current line"
                >
                  ⏭
                </button>
                <button
                  type="button"
                  onClick={() => tts.stopAll()}
                  className="rounded bg-slate-800 px-2 py-1 text-[10px] text-rose-300 hover:bg-slate-700"
                  title="Stop and clear queue"
                >
                  ⏹
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowVoiceConfig((v) => !v)}
            className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
          >
            ⚙ Voice
          </button>
        </div>

        {ttsState.speaking && (
          <div className="mt-1 flex items-center justify-between gap-1 text-[10px] text-emerald-300">
            <span className="truncate">
              {ttsState.loading
                ? `Synthesizing (${ttsState.speaking.speaker})…`
                : ttsState.paused
                  ? `Paused (${ttsState.speaking.speaker})`
                  : `Speaking (${ttsState.speaking.speaker}): ${ttsState.speaking.text}`}
            </span>
            {ttsState.queue.length > 0 && (
              <span className="shrink-0 rounded bg-slate-800 px-1 text-[9px] text-slate-300">
                +{ttsState.queue.length}
              </span>
            )}
          </div>
        )}
        {ttsState.lastError && (
          <div className="mt-1 text-[10px] text-amber-300">{ttsState.lastError}</div>
        )}
        {sttError && <div className="mt-1 text-[10px] text-rose-300">{sttError}</div>}

        {showVoiceConfig && (
          <div className="mt-2 flex max-h-[48vh] flex-col gap-2 overflow-y-auto border-t border-slate-800 pt-2 text-[10px]">
            <div className="grid grid-cols-2 gap-1.5">
              <label className="flex flex-col gap-0.5 text-slate-400">
                STT Mode
                <select
                  value={voiceSettings.sttMode}
                  onChange={(e) =>
                    onUpdateVoiceSettings({
                      ...voiceSettings,
                      sttMode: e.target.value as VoiceSettings['sttMode'],
                    })
                  }
                  className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-slate-200"
                >
                  <option value="push-to-talk">Push-to-Talk</option>
                  <option value="hands-free">Hands-Free Auto-Send</option>
                </select>
              </label>

              <label className="flex flex-col gap-0.5 text-slate-400">
                TTS Provider
                <select
                  value={voiceSettings.ttsProvider}
                  onChange={(e) =>
                    onUpdateVoiceSettings({
                      ...voiceSettings,
                      ttsProvider: e.target.value as VoiceSettings['ttsProvider'],
                    })
                  }
                  className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-slate-200"
                >
                  <option value="gemini">
                    Gemini Neural {ttsStatus?.geminiAvailable ? '✓ Ready' : '(Needs Key)'}
                  </option>
                  <option value="openai">
                    OpenAI Neural {ttsStatus?.openaiAvailable ? '(Key configured)' : '(Needs Key)'}
                  </option>
                  <option value="browser">Browser Natural (Free)</option>
                </select>
              </label>

              {voiceSettings.ttsProvider === 'openai' && (
                <div className="col-span-2 grid gap-1">
                  <span className="text-slate-400">
                    AI voices · Saved on this browser. Edit individual speakers in NPCs.
                  </span>
                  {roles.map(([id, title, base, text]) => {
                    const value = voiceSettings.casts[id] ?? base;
                    return (
                      <VoicePicker
                        title={title}
                        key={id + JSON.stringify(value)}
                        value={value}
                        scope={voiceSettings.casts[id] ? 'Custom' : 'Default'}
                        disabled={!voiceSettings.ttsEnabled}
                        preview={(cast) =>
                          tts.enqueue({ speaker: title, profileId: id, cast, preview: true, text })
                        }
                        save={(cast) =>
                          onUpdateVoiceSettings({
                            ...voiceSettings,
                            casts: { ...voiceSettings.casts, [id]: cast },
                          })
                        }
                        reset={
                          voiceSettings.casts[id]
                            ? () => {
                                const casts = { ...voiceSettings.casts };
                                delete casts[id];
                                onUpdateVoiceSettings({ ...voiceSettings, casts });
                              }
                            : undefined
                        }
                      />
                    );
                  })}
                </div>
              )}
              {voiceSettings.ttsProvider === 'browser' && (
                <label className="col-span-2 flex flex-col gap-0.5 text-slate-400">
                  Browser Narrator Voice
                  <select
                    value={voiceSettings.browserVoiceName}
                    onChange={(e) =>
                      onUpdateVoiceSettings({
                        ...voiceSettings,
                        browserVoiceName: e.target.value,
                      })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-slate-200"
                  >
                    <option value="">Auto (Best Natural English Voice)</option>
                    {browserVoices.map((v) => (
                      <option key={`${v.name}-${v.lang}`} value={v.name}>
                        {v.name} ({v.lang})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="flex items-center gap-1.5 text-slate-300">
                <span>Speed {voiceSettings.ttsSpeed.toFixed(1)}×</span>
                <input
                  type="range"
                  min={0.7}
                  max={1.5}
                  step={0.1}
                  value={voiceSettings.ttsSpeed}
                  onChange={(e) =>
                    onUpdateVoiceSettings({
                      ...voiceSettings,
                      ttsSpeed: Number(e.target.value),
                    })
                  }
                  className="w-16"
                />
              </label>

              <label className="flex items-center gap-1.5 text-slate-300">
                <span>Vol {Math.round(voiceSettings.ttsVolume * 100)}%</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.1}
                  value={voiceSettings.ttsVolume}
                  onChange={(e) =>
                    onUpdateVoiceSettings({
                      ...voiceSettings,
                      ttsVolume: Number(e.target.value),
                    })
                  }
                  className="w-16"
                />
              </label>

              <label className="col-span-2 flex items-center gap-1.5 text-slate-300">
                <input
                  type="checkbox"
                  checked={voiceSettings.autoSpeakNarration}
                  onChange={(e) =>
                    onUpdateVoiceSettings({
                      ...voiceSettings,
                      autoSpeakNarration: e.target.checked,
                    })
                  }
                />
                Auto-speak new posts
              </label>
            </div>

            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() =>
                  tts.enqueue({
                    speaker: 'GM Narrator',
                    text: 'Cold mist coils around the blackened iron gates. Somewhere beyond the ridge, a lantern swings in the dark.',
                    profileId: 'gm-narrator',
                  })
                }
                className="flex-1 rounded bg-amber-600/30 px-2 py-1 text-[10px] font-semibold text-amber-200 hover:bg-amber-600/45"
              >
                ▶ Test Narrator
              </button>
              <button
                type="button"
                onClick={() =>
                  tts.enqueue({
                    speaker: 'Lord Valerius',
                    text: 'Patience, Dexter. Men like Voss build empires on sand. We shall teach him the weight of stone.',
                    profileId: 'valerius-whisper',
                  })
                }
                className="flex-1 rounded bg-purple-600/30 px-2 py-1 text-[10px] font-semibold text-purple-200 hover:bg-purple-600/45"
              >
                🔮 Test Valerius
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Message Feed */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
        {channelMessages.length === 0 ? (
          <p className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-500">
            No messages in {activeChannel?.name ?? 'this channel'} yet.
          </p>
        ) : (
          channelMessages.map((msg) => {
            const isRelic = activeChannel?.kind === 'relic';
            const legacyNpc =
              !msg.speech && !isRelic
                ? props.npcs.find((n) => n.name === msg.senderName)
                : undefined;
            const isRoll = msg.id.startsWith('roll-') && activeChannel?.kind === 'public';
            return (
              <div
                key={msg.id}
                className={`rounded-lg border p-2 ${
                  isRoll
                    ? 'border-amber-700/50 bg-amber-950/25'
                    : isRelic
                      ? 'border-purple-500/40 bg-purple-950/25'
                      : 'border-slate-800 bg-slate-900/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-semibold ${isRelic ? 'text-purple-200' : 'text-amber-200'}`}
                  >
                    {isRoll && <span aria-hidden="true">⚄ </span>}
                    {msg.senderName}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      tts.enqueue({
                        speaker: msg.senderName,
                        text: msg.body,
                        campaignId: msg.campaignId,
                        ...(msg.speech ??
                          (legacyNpc
                            ? npcSpeech(legacyNpc)
                            : { profileId: isRelic ? 'valerius-whisper' : 'gm-narrator' })),
                      })
                    }
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                    title="Speak message via TTS"
                  >
                    🔊
                  </button>
                </div>
                <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-200">
                  {msg.body}
                </p>
              </div>
            );
          })
        )}
        <div ref={scrollEndRef} />
      </div>

      {activeChannelId === 'chan-public' && (
        <details className="rounded border border-slate-700 px-2 py-1 text-slate-300">
          <summary className="cursor-pointer text-amber-300">Gear commands</summary>
          <p className="my-1">
            Choose an example to edit. Use a character name, me or Party. Quote names with spaces.
            Prices are per item. Receipts are public.
          </p>
          <div className="flex max-h-40 flex-col overflow-y-auto">
            {[
              '/coin me -5gp',
              '/coin Party +12sp',
              '/pay me Party 1gp',
              '/give me "Healing Potion" 2 lb=0.1 gp=50',
              '/buy me Rope 1gp 1 lb=10',
              '/sell me Rope 5sp',
              '/transfer me Party Rope',
              '/store me Rope Backpack',
              '/equip me Longsword worn',
              '/unequip me Longsword',
              '/consume me "Healing Potion"',
              '/remove me Rope 1',
            ].map((example) => (
              <button
                type="button"
                key={example}
                className="text-left font-mono hover:text-amber-300"
                onClick={() => onDraftChange(example)}
              >
                {example}
              </button>
            ))}
          </div>
        </details>
      )}
      {/* Message Input */}
      <form onSubmit={handleSubmit} className="flex gap-1.5">
        <input
          type="text"
          value={draftText}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={`Speak or type to ${activeChannel?.name ?? 'channel'}...`}
          className={`flex-1 ${inputSurface} px-2 py-1.5 text-xs`}
        />
        <button
          type="submit"
          className="rounded bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400"
        >
          Send
        </button>
      </form>
    </div>
  );
}
