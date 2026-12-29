import type { ChatMessage, DomainEvent, MessageChannel } from '@aigm/domain';
import { useEffect, useRef, useState } from 'react';
import {
  type VoiceSettings,
  type VoiceTtsController,
  isSttSupported,
  startBrowserStt,
} from '../lib/voice.js';

interface ChatVoicePanelProps {
  readonly channels: readonly MessageChannel[];
  readonly activeChannelId: string;
  readonly messages: readonly ChatMessage[];
  readonly recentEvents: readonly DomainEvent[];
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
    recentEvents,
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
  const stopSttRef = useRef<(() => void) | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => tts.subscribe(() => setTtsState(tts.getState())), [tts]);

  const channelMessages = messages.filter((m) => m.channelId === activeChannelId);
  const rollEvents = recentEvents.filter((e) => e.type === 'rules.roll_recorded').slice(-8);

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
              <button
                type="button"
                onClick={() => tts.skip()}
                className="rounded bg-slate-800 px-2 py-1 text-[10px] text-sky-300 hover:bg-slate-700"
              >
                ⏭ Skip
              </button>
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
          <div className="mt-1 truncate text-[10px] text-emerald-300">
            Speaking ({ttsState.speaking.speaker}): {ttsState.speaking.text}
          </div>
        )}
        {sttError && <div className="mt-1 text-[10px] text-rose-300">{sttError}</div>}

        {showVoiceConfig && (
          <div className="mt-2 grid grid-cols-2 gap-1.5 border-t border-slate-800 pt-2 text-[10px]">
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
                <option value="browser">Browser Local (Free)</option>
                <option value="openai">OpenAI Neural (Phase 4 API)</option>
                <option value="gemini">Gemini Neural (Phase 4 API)</option>
              </select>
            </label>

            <label className="flex items-center gap-1.5 text-slate-300">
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
          </div>
        )}
      </div>

      {/* Recent Auditable Dice Rolls */}
      {rollEvents.length > 0 && (
        <div className="flex flex-col gap-1 rounded-lg border border-sky-900/50 bg-sky-950/20 p-2">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-sky-300">
            Recent Dice & Rules Checks
          </div>
          {rollEvents.slice(-4).map((evt) => {
            const p = evt.payload as {
              label?: string;
              total?: number;
              mode?: string;
              summary?: string;
              dc?: number | null;
              success?: boolean | null;
            };
            return (
              <div
                key={evt.eventId}
                className="flex items-center justify-between gap-2 rounded bg-slate-950/70 px-2 py-1 text-[11px]"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-slate-200">
                    {p.label ?? evt.type}
                    {p.mode === 'physical' && (
                      <span className="ml-1 rounded bg-amber-500/20 px-1 text-[9px] text-amber-300">
                        PHYS
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[10px] text-slate-400">{p.summary}</div>
                </div>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono font-bold ${
                    p.success === true
                      ? 'bg-emerald-900/70 text-emerald-200'
                      : p.success === false
                        ? 'bg-rose-900/70 text-rose-200'
                        : 'bg-slate-800 text-amber-300'
                  }`}
                >
                  {p.total ?? '—'}
                </span>
              </div>
            );
          })}
        </div>
      )}

      {/* Message Feed */}
      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
        {channelMessages.length === 0 ? (
          <p className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-500">
            No messages in {activeChannel?.name ?? 'this channel'} yet.
          </p>
        ) : (
          channelMessages.map((msg) => {
            const isRelic = activeChannel?.kind === 'relic';
            return (
              <div
                key={msg.id}
                className={`rounded-lg border p-2 ${
                  isRelic
                    ? 'border-purple-500/40 bg-purple-950/25'
                    : 'border-slate-800 bg-slate-900/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`font-semibold ${isRelic ? 'text-purple-200' : 'text-amber-200'}`}
                  >
                    {msg.senderName}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      tts.enqueue({
                        speaker: msg.senderName,
                        text: msg.body,
                        profileId: isRelic ? 'valerius-whisper' : 'gm-narrator',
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

      {/* Message Input */}
      <form onSubmit={handleSubmit} className="flex gap-1.5">
        <input
          type="text"
          value={draftText}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={`Speak or type to ${activeChannel?.name ?? 'channel'}...`}
          className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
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
