import type { ChapterSummary, JournalEntry } from '@aigm/domain';
import { useMemo, useState } from 'react';
import { vttApi } from '../lib/api.js';

interface ChroniclePanelProps {
  readonly campaignId: string;
  readonly chapters: readonly ChapterSummary[];
  readonly journals: readonly JournalEntry[];
  readonly perspective: 'gm' | 'player';
  readonly perspectiveActorId: string | null;
  readonly onCompactChapter: (title?: string) => Promise<void>;
  readonly onUpsertJournal: (entry: JournalEntry) => Promise<boolean>;
  readonly onDeleteJournal: (journalId: string) => Promise<boolean>;
}

export function ChroniclePanel(props: ChroniclePanelProps) {
  const {
    campaignId,
    chapters,
    journals,
    perspective,
    perspectiveActorId,
    onCompactChapter,
    onUpsertJournal,
    onDeleteJournal,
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

  // Lore organization: folders & tags
  const [customFolders, setCustomFolders] = useState<string[]>([]);
  const [newFolderName, setNewFolderName] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const [activeTagFilter, setActiveTagFilter] = useState<string | null>(null);
  const [tagDraftByJournal, setTagDraftByJournal] = useState<Record<string, string>>({});
  const [editingTag, setEditingTag] = useState<{
    journalId: string;
    index: number;
    value: string;
  } | null>(null);

  const isGm = perspective === 'gm';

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

  const clearSearchDisplay = () => {
    setMemQuery('');
    setMemHits([]);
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

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const j of journals) {
      for (const t of j.tags ?? []) {
        if (t.trim()) set.add(t.trim());
      }
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [journals]);

  const folderNames = useMemo(() => {
    const set = new Set<string>(customFolders);
    for (const j of journals) {
      const f = (j.folder ?? '').trim();
      if (f) set.add(f);
    }
    return [...set].sort((a, b) => a.localeCompare(b));
  }, [customFolders, journals]);

  const filteredJournals = useMemo(() => {
    if (!activeTagFilter) return journals;
    const lower = activeTagFilter.toLowerCase();
    return journals.filter((j) => (j.tags ?? []).some((t) => t.toLowerCase() === lower));
  }, [journals, activeTagFilter]);

  const groupedFolders = useMemo(() => {
    const map = new Map<string, JournalEntry[]>();
    for (const name of folderNames) map.set(name, []);
    const unfiled: JournalEntry[] = [];
    for (const j of filteredJournals) {
      const f = (j.folder ?? '').trim();
      if (f) {
        const list = map.get(f) ?? [];
        list.push(j);
        map.set(f, list);
      } else {
        unfiled.push(j);
      }
    }
    const groups: Array<{ name: string; entries: JournalEntry[]; isUnfiled: boolean }> = [];
    for (const [name, entries] of map.entries()) {
      if (entries.length > 0 || !activeTagFilter) {
        groups.push({ name, entries, isUnfiled: false });
      }
    }
    if (unfiled.length > 0 || groups.length === 0) {
      groups.push({ name: 'Unfiled', entries: unfiled, isUnfiled: true });
    }
    return groups;
  }, [folderNames, filteredJournals, activeTagFilter]);

  const createFolder = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newFolderName.trim();
    if (!cleaned) return;
    setCustomFolders((prev) => (prev.includes(cleaned) ? prev : [...prev, cleaned]));
    setNewFolderName('');
    setShowNewFolder(false);
  };

  const toggleJournalContext = (j: JournalEntry) => {
    void onUpsertJournal({
      ...j,
      contextEnabled: j.contextEnabled === false,
      updatedAt: new Date().toISOString(),
    });
  };

  const toggleFolderContext = (entries: readonly JournalEntry[]) => {
    if (entries.length === 0) return;
    const anyEnabled = entries.some((j) => j.contextEnabled !== false);
    const nextEnabled = !anyEnabled;
    const now = new Date().toISOString();
    void (async () => {
      for (const j of entries) {
        if ((j.contextEnabled !== false) !== nextEnabled) {
          await onUpsertJournal({ ...j, contextEnabled: nextEnabled, updatedAt: now });
        }
      }
    })();
  };

  const moveJournalToFolder = (j: JournalEntry, folder: string) => {
    void onUpsertJournal({
      ...j,
      folder,
      updatedAt: new Date().toISOString(),
    });
  };

  const addTagToJournal = (j: JournalEntry) => {
    const raw = (tagDraftByJournal[j.id] ?? '').trim();
    if (!raw) return;
    const existing = j.tags ?? [];
    if (existing.some((t) => t.toLowerCase() === raw.toLowerCase())) {
      setTagDraftByJournal((prev) => ({ ...prev, [j.id]: '' }));
      return;
    }
    setTagDraftByJournal((prev) => ({ ...prev, [j.id]: '' }));
    void onUpsertJournal({
      ...j,
      tags: [...existing, raw],
      updatedAt: new Date().toISOString(),
    });
  };

  const saveEditedTag = (j: JournalEntry, index: number, value: string) => {
    const cleaned = value.trim();
    const existing = [...(j.tags ?? [])];
    if (!cleaned) {
      existing.splice(index, 1);
    } else {
      existing[index] = cleaned;
    }
    setEditingTag(null);
    void onUpsertJournal({
      ...j,
      tags: existing,
      updatedAt: new Date().toISOString(),
    });
  };

  const removeTagFromJournal = (j: JournalEntry, index: number) => {
    const nextTags = (j.tags ?? []).filter((_, i) => i !== index);
    void onUpsertJournal({
      ...j,
      tags: nextTags,
      updatedAt: new Date().toISOString(),
    });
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
            aria-label="Search episodic memory"
            value={memQuery}
            onChange={(e) => setMemQuery(e.target.value)}
            className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100"
          />
          <button
            type="submit"
            disabled={searching}
            className="rounded bg-sky-600/80 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
          >
            Recall
          </button>
          <button
            type="button"
            disabled={!memQuery && memHits.length === 0}
            onClick={clearSearchDisplay}
            title="Clear search results display only (does not remove context)"
            className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700 disabled:opacity-40"
          >
            Clear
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

      {/* Chapter Archive & Compaction */}
      <div className="flex flex-col gap-1.5">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-purple-300">
          Compacted Chapters ({sortedChapters.length})
        </div>
        {isGm && (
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

      {/* Handouts & Lore (Folders, Context Toggles, Tags, Delete) */}
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
            Handouts &amp; Lore ({journals.length})
          </span>
          {isGm && (
            <button
              type="button"
              onClick={() => setShowNewFolder((prev) => !prev)}
              className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-slate-700"
            >
              + Folder
            </button>
          )}
        </div>

        {showNewFolder && isGm && (
          <form onSubmit={createFolder} className="flex gap-1">
            <input
              type="text"
              aria-label="New lore folder name"
              placeholder="Folder name (e.g. We Be Goblins, Book 1)..."
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-100"
            />
            <button
              type="submit"
              className="rounded bg-amber-500 px-2 py-1 text-[10px] font-bold text-slate-950 hover:bg-amber-400"
            >
              Add
            </button>
          </form>
        )}

        {/* Tag Filter Bar */}
        {allTags.length > 0 && (
          <div className="flex flex-wrap items-center gap-1">
            <button
              type="button"
              onClick={() => setActiveTagFilter(null)}
              className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                activeTagFilter === null
                  ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
                  : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              All
            </button>
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setActiveTagFilter((prev) => (prev === tag ? null : tag))}
                className={`rounded px-1.5 py-0.5 text-[10px] transition ${
                  activeTagFilter === tag
                    ? 'bg-sky-500/25 text-sky-200 ring-1 ring-sky-400/50'
                    : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                #{tag}
              </button>
            ))}
          </div>
        )}

        {/* Folder Groups */}
        {groupedFolders.map((group) => {
          const collapsed = Boolean(collapsedFolders[group.name]);
          const enabledCount = group.entries.filter((j) => j.contextEnabled !== false).length;
          const allDisabled = group.entries.length > 0 && enabledCount === 0;
          return (
            <div
              key={group.name}
              className="rounded-lg border border-slate-800 bg-slate-900/50 p-1.5"
            >
              <div className="flex items-center justify-between gap-2 px-1 py-0.5">
                <button
                  type="button"
                  aria-expanded={!collapsed}
                  onClick={() =>
                    setCollapsedFolders((prev) => ({ ...prev, [group.name]: !prev[group.name] }))
                  }
                  className="flex min-w-0 flex-1 items-center gap-1.5 text-left font-semibold text-slate-200 hover:text-amber-200"
                >
                  <span aria-hidden="true" className="text-[10px] text-slate-400">
                    {collapsed ? '▸' : '▾'}
                  </span>
                  <span className="truncate">{group.name}</span>
                  <span className="text-[10px] font-normal text-slate-500">
                    ({group.entries.length})
                  </span>
                </button>
                {isGm && group.entries.length > 0 && (
                  <button
                    type="button"
                    onClick={() => toggleFolderContext(group.entries)}
                    title="Toggle all lore in this folder in/out of AI & FTS5 search context"
                    className={`rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase transition ${
                      allDisabled
                        ? 'bg-slate-800 text-slate-400 hover:text-slate-200'
                        : 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                    }`}
                  >
                    {allDisabled
                      ? 'Context Off'
                      : `Context (${enabledCount}/${group.entries.length})`}
                  </button>
                )}
              </div>

              {!collapsed && (
                <div className="mt-1.5 flex flex-col gap-1.5">
                  {group.entries.length === 0 ? (
                    <p className="px-1.5 py-1 text-[10px] italic text-slate-500">
                      Empty folder — assign lore entries here using their folder selector.
                    </p>
                  ) : (
                    group.entries.map((j) => {
                      const inContext = j.contextEnabled !== false;
                      const tags = j.tags ?? [];
                      return (
                        <div
                          key={j.id}
                          className={`rounded-md border p-2 transition ${
                            inContext
                              ? 'border-slate-800 bg-slate-950/70'
                              : 'border-slate-800/60 bg-slate-950/35 opacity-60'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <span className="font-semibold text-amber-200">{j.title}</span>
                            <div className="flex shrink-0 items-center gap-1">
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] uppercase text-slate-400">
                                {j.kind}
                              </span>
                              {isGm && (
                                <>
                                  <button
                                    type="button"
                                    aria-pressed={inContext}
                                    onClick={() => toggleJournalContext(j)}
                                    title={
                                      inContext
                                        ? 'Included in search & AI context (click to exclude)'
                                        : 'Excluded from search & AI context (click to include)'
                                    }
                                    className={`rounded px-1.5 py-0.5 text-[9px] font-semibold ${
                                      inContext
                                        ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                                    }`}
                                  >
                                    {inContext ? 'In Context' : 'Muted'}
                                  </button>
                                  <button
                                    type="button"
                                    aria-label={`Delete ${j.title}`}
                                    title="Delete lore from all context"
                                    onClick={() => void onDeleteJournal(j.id)}
                                    className="rounded bg-rose-950/70 px-1.5 py-0.5 text-[9px] text-rose-300 hover:bg-rose-900"
                                  >
                                    Del
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          <p className="mt-1 whitespace-pre-wrap text-[11px] text-slate-300">
                            {j.content}
                          </p>

                          {/* Tags & Folder assignment */}
                          <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-slate-800/80 pt-1.5">
                            {tags.map((tag, idx) =>
                              editingTag?.journalId === j.id && editingTag.index === idx ? (
                                <form
                                  key={`${j.id}-tag-edit-${idx}`}
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    saveEditedTag(j, idx, editingTag.value);
                                  }}
                                  className="inline-flex items-center gap-0.5"
                                >
                                  <input
                                    type="text"
                                    aria-label="Edit tag"
                                    value={editingTag.value}
                                    onChange={(e) =>
                                      setEditingTag({ ...editingTag, value: e.target.value })
                                    }
                                    onBlur={() => saveEditedTag(j, idx, editingTag.value)}
                                    className="w-20 rounded border border-sky-400 bg-slate-900 px-1 py-0.5 text-[10px] text-slate-100"
                                  />
                                </form>
                              ) : (
                                <span
                                  key={`${j.id}-tag-${tag}-${idx}`}
                                  className="inline-flex items-center gap-0.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-200"
                                >
                                  <button
                                    type="button"
                                    title={isGm ? 'Click to edit tag' : `Filter by #${tag}`}
                                    onClick={() =>
                                      isGm
                                        ? setEditingTag({ journalId: j.id, index: idx, value: tag })
                                        : setActiveTagFilter((prev) => (prev === tag ? null : tag))
                                    }
                                    className="hover:underline"
                                  >
                                    #{tag}
                                  </button>
                                  {isGm && (
                                    <button
                                      type="button"
                                      aria-label={`Remove tag ${tag}`}
                                      onClick={() => removeTagFromJournal(j, idx)}
                                      className="text-slate-400 hover:text-rose-300"
                                    >
                                      ×
                                    </button>
                                  )}
                                </span>
                              ),
                            )}

                            {isGm && (
                              <>
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    addTagToJournal(j);
                                  }}
                                  className="inline-flex items-center gap-0.5"
                                >
                                  <input
                                    type="text"
                                    aria-label={`Add tag to ${j.title}`}
                                    placeholder="+ tag"
                                    value={tagDraftByJournal[j.id] ?? ''}
                                    onChange={(e) =>
                                      setTagDraftByJournal((prev) => ({
                                        ...prev,
                                        [j.id]: e.target.value,
                                      }))
                                    }
                                    className="w-16 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-100 placeholder:text-slate-500 focus:w-24 focus:border-sky-400 focus:outline-none"
                                  />
                                </form>

                                {folderNames.length > 0 && (
                                  <select
                                    aria-label={`Folder for ${j.title}`}
                                    value={j.folder ?? ''}
                                    onChange={(e) => moveJournalToFolder(j, e.target.value)}
                                    className="ml-auto rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-[10px] text-slate-300"
                                  >
                                    <option value="">Unfiled</option>
                                    {folderNames.map((f) => (
                                      <option key={f} value={f}>
                                        {f}
                                      </option>
                                    ))}
                                  </select>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
