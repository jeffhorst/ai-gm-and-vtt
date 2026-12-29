import type { ChapterSummary, FactionClock, JournalEntry } from '@aigm/domain';
import { useState } from 'react';
import { vttApi } from '../lib/api.js';

interface ChroniclePanelProps {
  readonly campaignId: string;
  readonly chapters: readonly ChapterSummary[];
  readonly factions: readonly FactionClock[];
  readonly journals: readonly JournalEntry[];
  readonly perspective: 'gm' | 'player';
  readonly perspectiveActorId: string | null;
  readonly onCompactChapter: (title?: string) => Promise<void>;
  readonly onAdvanceClock: (clockId: string, delta: number) => void;
  readonly onRestParty: (hours: number) => Promise<void>;
}

export function ChroniclePanel(props: ChroniclePanelProps) {
  const {
    campaignId,
    chapters,
    factions,
    journals,
    perspective,
    perspectiveActorId,
    onCompactChapter,
    onAdvanceClock,
    onRestParty,
  } = props;

  const [memQuery, setMemQuery] = useState('');
  const [memHits, setMemHits] = useState<
    Array<{
      entityType: string;
      entityId: string;
      title: string;
      snippet: string;
      visibility: string;
    }>
  >([]);
  const [searching, setSearching] = useState(false);
  const [chapterTitle, setChapterTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const runSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = memQuery.trim();
    if (!q) {
      setMemHits([]);
      return;
    }
    setSearching(true);
    try {
      const res = await vttApi.searchCampaignMemory(campaignId, q, {
        viewAs: perspective,
        actorId: perspective === 'player' ? perspectiveActorId : null,
      });
      setMemHits(res.hits);
    } catch {
      setMemHits([]);
    } finally {
      setSearching(false);
    }
  };

  const handleCompact = async () => {
    setBusy(true);
    try {
      await onCompactChapter(chapterTitle.trim() || undefined);
      setChapterTitle('');
    } finally {
      setBusy(false);
    }
  };

  const sortedChapters = [...chapters].sort((a, b) => b.toSeq - a.toSeq);

  return (
    <div className="flex flex-col gap-3 text-xs">
      {/* Episodic Campaign Memory Search (SQLite FTS5) */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
        <div className="mb-1.5 font-semibold text-sky-300">Episodic Memory Recall (FTS5)</div>
        <form onSubmit={(e) => void runSearch(e)} className="flex gap-1.5">
          <input
            type="text"
            value={memQuery}
            onChange={(e) => setMemQuery(e.target.value)}
            placeholder="Recall Voss, Oakhaven, writ, ambush..."
            className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500"
          />
          <button
            type="submit"
            disabled={searching}
            className="rounded bg-sky-600/80 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
          >
            Recall
          </button>
        </form>

        {memHits.length > 0 && (
          <div className="mt-2 flex flex-col gap-1">
            {memHits.map((hit, idx) => (
              <div
                key={`${hit.entityType}-${hit.entityId}-${idx}`}
                className="rounded border border-slate-800 bg-slate-950/80 p-1.5 text-[11px]"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-amber-200">{hit.title}</span>
                  <span className="rounded bg-slate-800 px-1 py-0.5 text-[9px] uppercase text-slate-400">
                    {hit.entityType}
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] text-slate-300">{hit.snippet}</p>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Party Camp & Rest Controls */}
      {perspective === 'gm' && (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-900/50 bg-emerald-950/20 p-2">
          <div>
            <div className="font-semibold text-emerald-200">Camp &amp; PF1e Recovery</div>
            <div className="text-[10px] text-slate-400">
              Natural HP heal, daily resources &amp; prepared spells
            </div>
          </div>
          <div className="flex gap-1">
            <button
              type="button"
              onClick={() => void onRestParty(8)}
              className="rounded bg-emerald-700/80 px-2 py-1 text-[10px] font-bold text-white hover:bg-emerald-600"
            >
              Rest 8h
            </button>
            <button
              type="button"
              onClick={() => void onRestParty(24)}
              className="rounded bg-slate-800 px-2 py-1 text-[10px] text-emerald-200 hover:bg-slate-700"
            >
              24h
            </button>
          </div>
        </div>
      )}

      {/* Faction Clocks */}
      <div className="flex flex-col gap-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
          Faction Clocks ({factions.length})
        </div>
        {factions.length === 0 ? (
          <p className="text-[11px] italic text-slate-500">No visible faction clocks.</p>
        ) : (
          factions.map((clk) => (
            <div key={clk.id} className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-100">
                    {clk.title}
                    {clk.visibility === 'gm_only' && (
                      <span className="ml-1.5 rounded bg-rose-900/60 px-1 py-0.5 text-[9px] text-rose-200">
                        GM ONLY
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400">{clk.factionName}</div>
                </div>
                {perspective === 'gm' && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={clk.filledSegments <= 0}
                      onClick={() => onAdvanceClock(clk.id, -1)}
                      className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700 disabled:opacity-30"
                    >
                      -
                    </button>
                    <span className="font-mono text-[11px] font-bold text-amber-300">
                      {clk.filledSegments}/{clk.totalSegments}
                    </span>
                    <button
                      type="button"
                      disabled={clk.filledSegments >= clk.totalSegments}
                      onClick={() => onAdvanceClock(clk.id, 1)}
                      className="rounded bg-amber-600/80 px-1.5 py-0.5 text-[10px] font-bold text-slate-950 hover:bg-amber-500 disabled:opacity-30"
                    >
                      +
                    </button>
                  </div>
                )}
              </div>
              <div
                className="mt-1.5 grid gap-1"
                style={{ gridTemplateColumns: `repeat(${clk.totalSegments}, minmax(0, 1fr))` }}
              >
                {Array.from({ length: clk.totalSegments }).map((_, idx) => (
                  <div
                    key={`${clk.id}-seg-${idx}`}
                    className={`h-2 rounded-sm ${
                      idx < clk.filledSegments ? 'bg-amber-400' : 'bg-slate-800'
                    }`}
                  />
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Chapter Archive & Compaction */}
      <div className="flex flex-col gap-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-purple-300">
          Compacted Chapters ({sortedChapters.length})
        </div>
        {perspective === 'gm' && (
          <div className="flex gap-1">
            <input
              type="text"
              value={chapterTitle}
              onChange={(e) => setChapterTitle(e.target.value)}
              placeholder="Optional chapter title..."
              className="flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100 placeholder:text-slate-500"
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleCompact()}
              className="rounded bg-purple-600/80 px-2 py-1 text-[10px] font-bold text-white hover:bg-purple-500 disabled:opacity-40"
            >
              {busy ? 'Archiving…' : 'Compact'}
            </button>
          </div>
        )}
        {sortedChapters.length === 0 ? (
          <p className="text-[11px] italic text-slate-500">
            No chapters compacted yet. Compacting summarizes recent events into long-term memory.
          </p>
        ) : (
          sortedChapters.map((ch) => (
            <div
              key={ch.id}
              className="rounded-lg border border-purple-500/30 bg-purple-950/15 p-2"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-purple-200">{ch.title}</span>
                <span className="font-mono text-[9px] text-slate-400">
                  #{ch.fromSeq}–#{ch.toSeq}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap text-[11px] leading-relaxed text-slate-300">
                {ch.summary}
              </p>
            </div>
          ))
        )}
      </div>

      {/* Handouts & Lore */}
      <div className="flex flex-col gap-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
          Handouts &amp; Lore ({journals.length})
        </div>
        {journals.map((j) => (
          <div key={j.id} className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-amber-200">{j.title}</span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] uppercase text-slate-400">
                {j.kind}
              </span>
            </div>
            <p className="mt-1 whitespace-pre-wrap text-[11px] text-slate-300">{j.content}</p>
          </div>
        ))}
      </div>
    </div>
  );
}
