import {
  type NpcAttitude,
  type NpcDossier,
  type Token,
  type VoiceCast,
  castNpc,
} from '@aigm/domain';
import { useMemo, useState } from 'react';
import { type VoiceSettings, localVoiceKey } from '../lib/voice.js';
import { DEFAULT_VOICE_PROFILES } from '../lib/voice.js';
import { VoicePicker } from './VoicePicker.js';
import { attentionClasses, inputSurface } from './panel-styles.js';

interface NpcDirectoryPanelProps {
  readonly voiceSettings: VoiceSettings;
  readonly onVoiceSettings: (v: VoiceSettings) => void;
  readonly onCast: (npc: NpcDossier, cast: VoiceCast | undefined) => void;
  readonly npcs: readonly NpcDossier[];
  readonly sceneTokens: readonly Token[];
  readonly perspective: 'gm' | 'player';
  readonly updatedEntityIds: ReadonlySet<string>;
  readonly highlightedNpcId: string | null;
  readonly onUpdateAttitude: (npc: NpcDossier, attitude: NpcAttitude) => void;
  readonly onUpdateVoiceProfile: (npc: NpcDossier, profileId: string) => void;
  readonly onSpeakSample: (npc: NpcDossier) => void;
  readonly onSocialCheck: (
    npc: NpcDossier,
    skillName: 'Diplomacy' | 'Intimidate' | 'Sense Motive',
  ) => void;
  readonly onAddressNpc: (npc: NpcDossier) => void;
  readonly onLocateNpcOnMap: (token: Token) => void;
  readonly onAcknowledge: (entityId: string) => void;
}

const ATTITUDE_STYLES: Record<NpcAttitude, string> = {
  hostile: 'bg-rose-900/70 text-rose-200 ring-1 ring-rose-500/50',
  unfriendly: 'bg-orange-900/60 text-orange-200',
  indifferent: 'bg-slate-800 text-slate-300',
  friendly: 'bg-sky-900/60 text-sky-200',
  helpful: 'bg-emerald-900/60 text-emerald-200 ring-1 ring-emerald-500/40',
};

type NpcFilter = 'all' | 'in_scene' | 'updated' | 'hostile' | 'friendly';

export function NpcDirectoryPanel(props: NpcDirectoryPanelProps) {
  const {
    npcs,
    sceneTokens,
    perspective,
    updatedEntityIds,
    highlightedNpcId,
    onUpdateAttitude,
    onUpdateVoiceProfile,
    onSpeakSample,
    onSocialCheck,
    onAddressNpc,
    onLocateNpcOnMap,
    onAcknowledge,
  } = props;

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<NpcFilter>('all');

  const tokenByActorId = useMemo(
    () => new Map(sceneTokens.map((t) => [t.actorId, t])),
    [sceneTokens],
  );

  const visibleNpcs = useMemo(() => {
    return npcs.filter((npc) => {
      if (query.trim() && !npc.name.toLowerCase().includes(query.trim().toLowerCase())) {
        return false;
      }
      if (filter === 'in_scene') return Boolean(npc.actorId && tokenByActorId.has(npc.actorId));
      if (filter === 'updated') return updatedEntityIds.has(npc.id);
      if (filter === 'hostile') return npc.attitude === 'hostile' || npc.attitude === 'unfriendly';
      if (filter === 'friendly') return npc.attitude === 'friendly' || npc.attitude === 'helpful';
      return true;
    });
  }, [npcs, query, filter, tokenByActorId, updatedEntityIds]);

  return (
    <div className="flex flex-col gap-2 text-xs">
      <input
        type="text"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Search NPCs, factions, patrons..."
        className={`${inputSurface} px-2 py-1.5 text-xs`}
      />

      <div className="flex flex-wrap gap-1">
        {(
          [
            ['all', 'All'],
            ['in_scene', 'In Scene'],
            ['updated', 'Updated'],
            ['hostile', 'Hostile'],
            ['friendly', 'Allies'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`rounded px-2 py-0.5 text-[11px] transition ${
              filter === id
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {visibleNpcs.length === 0 && (
        <p className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-400">
          No NPCs match this filter.
        </p>
      )}

      {visibleNpcs.map((npc) => {
        const sceneToken = npc.actorId ? (tokenByActorId.get(npc.actorId) ?? null) : null;
        const isUpdated = updatedEntityIds.has(npc.id);
        const isHighlighted = highlightedNpcId === npc.id;

        return (
          <div
            key={npc.id}
            onMouseEnter={() => isUpdated && onAcknowledge(npc.id)}
            className={`flex flex-col gap-2 rounded-lg border p-2.5 transition ${attentionClasses(isHighlighted, isUpdated)}`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1 font-semibold text-slate-100">
                  <span>{npc.name}</span>
                  {sceneToken && (
                    <span className="rounded bg-emerald-900/60 px-1.5 py-0.5 text-[9px] text-emerald-200">
                      IN SCENE
                    </span>
                  )}
                  {isUpdated && (
                    <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[9px] font-bold text-sky-300">
                      UPDATED
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-slate-300">{npc.publicSummary}</p>
              </div>

              <select
                aria-label={`Attitude for ${npc.name}`}
                value={npc.attitude}
                disabled={perspective === 'player'}
                onChange={(e) => onUpdateAttitude(npc, e.target.value as NpcAttitude)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${ATTITUDE_STYLES[npc.attitude]}`}
              >
                <option value="hostile">Hostile</option>
                <option value="unfriendly">Unfriendly</option>
                <option value="indifferent">Indifferent</option>
                <option value="friendly">Friendly</option>
                <option value="helpful">Helpful</option>
              </select>
            </div>

            {props.voiceSettings.ttsProvider === 'openai' ? (
              <NpcVoice npc={npc} panel={props} />
            ) : (
              <div className="flex items-center gap-1.5 text-[10px]">
                <span className="text-slate-400">Voice:</span>
                <select
                  aria-label={`Voice profile for ${npc.name}`}
                  value={npc.voiceProfileId ?? 'neutral-npc'}
                  disabled={perspective === 'player'}
                  onChange={(e) => onUpdateVoiceProfile(npc, e.target.value)}
                  className="flex-1 rounded border border-slate-800 bg-slate-950 px-1.5 py-0.5 text-slate-200"
                >
                  {DEFAULT_VOICE_PROFILES.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => onSpeakSample(npc)}
                  className="rounded bg-slate-800 px-2 py-0.5 text-amber-200 hover:bg-slate-700"
                  title="Preview NPC TTS voice"
                >
                  🔊 Speak
                </button>
              </div>
            )}
            {/* GM Secrets (auto-stripped by server in Player View) */}
            {perspective === 'gm' && npc.gmSecrets && (
              <div className="rounded border border-rose-900/60 bg-rose-950/25 px-2 py-1 text-[10px] text-rose-200">
                <strong>GM Secret:</strong> {npc.gmSecrets}
              </div>
            )}

            {/* History Timeline */}
            {npc.history.length > 0 && (
              <div className="space-y-0.5 border-t border-slate-800 pt-1 text-[10px] text-slate-400">
                {npc.history.slice(-3).map((h) => (
                  <div key={h.id}>• {h.text}</div>
                ))}
              </div>
            )}

            {/* Quick Social & Map Actions */}
            <div className="flex flex-wrap gap-1 border-t border-slate-800 pt-1.5">
              <button
                type="button"
                onClick={() => onAddressNpc(npc)}
                className="rounded bg-amber-600/80 px-2 py-0.5 text-[10px] font-semibold text-slate-950 hover:bg-amber-500"
              >
                Address
              </button>
              <button
                type="button"
                onClick={() => onSocialCheck(npc, 'Diplomacy')}
                className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-slate-700"
              >
                Diplomacy
              </button>
              <button
                type="button"
                onClick={() => onSocialCheck(npc, 'Intimidate')}
                className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-slate-700"
              >
                Intimidate
              </button>
              <button
                type="button"
                onClick={() => onSocialCheck(npc, 'Sense Motive')}
                className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-purple-300 hover:bg-slate-700"
              >
                Sense Motive
              </button>
              {sceneToken && (
                <button
                  type="button"
                  onClick={() => onLocateNpcOnMap(sceneToken)}
                  className="ml-auto rounded bg-emerald-900/60 px-1.5 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-800"
                >
                  Locate
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function NpcVoice({ npc, panel }: { npc: NpcDossier; panel: NpcDirectoryPanelProps }) {
  const key = localVoiceKey(npc.campaignId, npc.id);
  const local = panel.voiceSettings.casts[key];
  const gm = panel.perspective === 'gm';
  const value = local ?? castNpc(npc);
  function update(cast?: VoiceCast) {
    if (gm && !local) {
      panel.onCast(npc, cast);
      return;
    }
    const casts = { ...panel.voiceSettings.casts };
    if (cast) casts[key] = cast;
    else delete casts[key];
    panel.onVoiceSettings({ ...panel.voiceSettings, casts });
  }
  return (
    <div className="grid gap-1">
      <VoicePicker
        title="OpenAI"
        key={key + JSON.stringify(value)}
        value={value}
        scope={
          local
            ? 'Personal'
            : value.source === 'manual'
              ? 'Campaign'
              : value.source === 'gm'
                ? 'AI GM'
                : 'Automatic'
        }
        disabled={!panel.voiceSettings.ttsEnabled}
        preview={(cast) => panel.onSpeakSample({ ...npc, cast })}
        save={update}
        reset={local || (gm && value.source !== 'auto') ? () => update() : undefined}
      />
      <span className="text-[10px] text-slate-400">
        {gm && !local
          ? 'Shared with players. Keep directions spoiler-free.'
          : 'Changes apply only in this browser.'}
      </span>
    </div>
  );
}
