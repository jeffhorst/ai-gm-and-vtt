import type { AtlasHexSite, NpcDossier, Quest, QuestStatus } from '@aigm/domain';
import { useState } from 'react';

interface QuestsPanelProps {
  readonly quests: readonly Quest[];
  readonly hexes: Readonly<Record<string, AtlasHexSite>>;
  readonly npcs: Readonly<Record<string, NpcDossier>>;
  readonly updatedEntityIds: ReadonlySet<string>;
  readonly highlightedQuestId: string | null;
  readonly onUpdateQuestStatus: (quest: Quest, status: QuestStatus) => void;
  readonly onToggleObjective: (quest: Quest, objectiveId: string) => void;
  readonly onJumpToHex: (siteId: string) => void;
  readonly onJumpToNpc: (npcId: string) => void;
  readonly onAcknowledge: (entityId: string) => void;
}

const STATUS_BADGE: Record<QuestStatus, string> = {
  known: 'bg-slate-800 text-slate-300',
  started: 'bg-amber-900/60 text-amber-200 ring-1 ring-amber-500/40',
  unresolved: 'bg-purple-900/60 text-purple-200',
  recurring: 'bg-sky-900/60 text-sky-200',
  on_hold: 'bg-slate-800 text-slate-400',
  completed: 'bg-emerald-900/60 text-emerald-200',
  failed: 'bg-rose-900/60 text-rose-200',
  abandoned: 'bg-slate-900 text-slate-500',
};

export function QuestsPanel(props: QuestsPanelProps) {
  const {
    quests,
    hexes,
    npcs,
    updatedEntityIds,
    highlightedQuestId,
    onUpdateQuestStatus,
    onToggleObjective,
    onJumpToHex,
    onJumpToNpc,
    onAcknowledge,
  } = props;

  const [onlyUpdated, setOnlyUpdated] = useState(false);

  const visibleQuests = onlyUpdated ? quests.filter((q) => updatedEntityIds.has(q.id)) : quests;

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-slate-200">Active Quests ({quests.length})</span>
        <button
          type="button"
          onClick={() => setOnlyUpdated((v) => !v)}
          className={`rounded px-2 py-0.5 text-[11px] transition ${
            onlyUpdated
              ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50'
              : 'bg-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          {onlyUpdated ? 'Showing Updated Only' : 'Filter: Updated'}
        </button>
      </div>

      {visibleQuests.length === 0 && (
        <p className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-400">
          No matching quests.
        </p>
      )}

      {visibleQuests.map((quest) => {
        const isUpdated = updatedEntityIds.has(quest.id);
        const isHighlighted = highlightedQuestId === quest.id;
        const linkedHex = quest.linkedSiteId ? hexes[quest.linkedSiteId] : null;

        return (
          <div
            key={quest.id}
            onMouseEnter={() => isUpdated && onAcknowledge(quest.id)}
            className={`rounded-lg border p-2.5 transition ${
              isHighlighted
                ? 'border-amber-400 bg-amber-950/25 shadow-md'
                : isUpdated
                  ? 'border-sky-500/60 bg-slate-900/90'
                  : 'border-slate-800 bg-slate-900/60'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="font-semibold text-slate-100">
                {quest.title}
                {isUpdated && (
                  <span className="ml-1.5 rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                    UPDATED
                  </span>
                )}
              </div>
              <select
                aria-label={`Status for ${quest.title}`}
                value={quest.status}
                onChange={(e) => onUpdateQuestStatus(quest, e.target.value as QuestStatus)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold outline-none ${STATUS_BADGE[quest.status]}`}
              >
                {Object.keys(STATUS_BADGE).map((st) => (
                  <option key={st} value={st} className="bg-slate-900 text-slate-100">
                    {st}
                  </option>
                ))}
              </select>
            </div>

            {quest.summary && <p className="mt-1 text-slate-400">{quest.summary}</p>}

            {quest.objectives.length > 0 && (
              <ul className="mt-2 space-y-1">
                {quest.objectives.map((obj) => (
                  <li key={obj.id} className="flex items-start gap-1.5">
                    <input
                      type="checkbox"
                      checked={obj.completed}
                      onChange={() => onToggleObjective(quest, obj.id)}
                      className="mt-0.5 accent-amber-400"
                    />
                    <span
                      className={obj.completed ? 'text-slate-500 line-through' : 'text-slate-200'}
                    >
                      {obj.text}
                    </span>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-2 flex flex-wrap gap-1.5">
              {linkedHex && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onJumpToHex(linkedHex.id);
                  }}
                  className="rounded bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-300 hover:bg-amber-500/25"
                >
                  Map: {linkedHex.name} →
                </button>
              )}
              {quest.linkedNpcIds.map((npcId) => {
                const npc = npcs[npcId];
                if (!npc) return null;
                return (
                  <button
                    key={npcId}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onJumpToNpc(npcId);
                    }}
                    className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
                  >
                    NPC: {npc.name}
                  </button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
