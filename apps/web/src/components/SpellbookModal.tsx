import type { Actor, SpellEntry, Spellbook } from '@aigm/domain';
import { useEffect, useMemo, useState } from 'react';
import { type CompendiumSearchItem, vttApi } from '../lib/api.js';
import { Modal } from './Modal.js';
import { SpellEntryDialog, type SpellPreview } from './SpellEntryDialog.js';
import { btnPrimary, inputSurface } from './panel-styles.js';

interface SpellbookModalProps {
  readonly open: boolean;
  readonly actor: Actor;
  readonly onClose: () => void;
  readonly onSave: (
    actor: Actor,
    spellbooks: readonly Spellbook[],
    spellsKnown: readonly SpellEntry[],
  ) => Promise<boolean>;
}

const KNOWN_LEVEL_OPTIONS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

const CASTER_CLASS_MATCHERS: ReadonlyArray<{
  readonly id: string;
  readonly label: string;
  readonly keywords: readonly string[];
  readonly levelKeys: readonly string[];
}> = [
  {
    id: 'wizard',
    label: 'Sorcerer / Wizard',
    keywords: [
      'wizard',
      'necromancer',
      'abjurer',
      'conjurer',
      'diviner',
      'enchanter',
      'evoker',
      'illusionist',
      'transmuter',
      'universalist',
      'sorcerer',
      'arcanist',
    ],
    levelKeys: ['sorcerer/wizard', 'wizard', 'sorcerer', 'arcanist'],
  },
  {
    id: 'cleric',
    label: 'Cleric / Oracle',
    keywords: ['cleric', 'oracle', 'warpriest'],
    levelKeys: ['cleric/oracle', 'cleric', 'oracle', 'warpriest'],
  },
  { id: 'druid', label: 'Druid', keywords: ['druid'], levelKeys: ['druid'] },
  { id: 'witch', label: 'Witch', keywords: ['witch'], levelKeys: ['witch'] },
  { id: 'magus', label: 'Magus', keywords: ['magus'], levelKeys: ['magus'] },
  { id: 'bard', label: 'Bard / Skald', keywords: ['bard', 'skald'], levelKeys: ['bard', 'skald'] },
  {
    id: 'alchemist',
    label: 'Alchemist',
    keywords: ['alchemist', 'investigator'],
    levelKeys: ['alchemist'],
  },
  { id: 'paladin', label: 'Paladin', keywords: ['paladin'], levelKeys: ['paladin'] },
  {
    id: 'antipaladin',
    label: 'Antipaladin',
    keywords: ['antipaladin'],
    levelKeys: ['antipaladin'],
  },
  { id: 'ranger', label: 'Ranger', keywords: ['ranger'], levelKeys: ['ranger'] },
  { id: 'inquisitor', label: 'Inquisitor', keywords: ['inquisitor'], levelKeys: ['inquisitor'] },
  { id: 'shaman', label: 'Shaman', keywords: ['shaman'], levelKeys: ['shaman'] },
  {
    id: 'summoner',
    label: 'Summoner',
    keywords: ['summoner'],
    levelKeys: ['summoner', 'summoner (unchained)'],
  },
  { id: 'bloodrager', label: 'Bloodrager', keywords: ['bloodrager'], levelKeys: ['bloodrager'] },
  { id: 'psychic', label: 'Psychic', keywords: ['psychic'], levelKeys: ['psychic'] },
];

function detectCasterClass(actor: Actor) {
  const lower = actor.classSummary.toLowerCase();
  for (const matcher of CASTER_CLASS_MATCHERS) {
    if (matcher.keywords.some((kw) => lower.includes(kw))) return matcher;
  }
  return null;
}

function parseClassSpellLevel(
  levels: Record<string, number> | undefined,
  levelKeys: readonly string[] | undefined,
  fallbackLevel?: number,
): number {
  if (levels && levelKeys) {
    for (const key of levelKeys) {
      const val = levels[key];
      if (typeof val === 'number' && val >= 0 && val <= 9) return val;
    }
  }
  if (typeof fallbackLevel === 'number' && fallbackLevel >= 0 && fallbackLevel <= 9) {
    return fallbackLevel;
  }
  const first = levels ? Object.values(levels)[0] : undefined;
  return typeof first === 'number' && first >= 0 && first <= 9 ? first : 1;
}

function initialBooksForActor(actor: Actor): Spellbook[] {
  if (actor.spellbooks && actor.spellbooks.length > 0) {
    return actor.spellbooks.map((b) => ({ ...b, spells: [...b.spells] }));
  }
  return [
    {
      id: `${actor.id}-spellbook-primary`,
      name: 'Starting Spellbook',
      pagesMax: 100,
      notes: '',
      spells: [...actor.spellsKnown],
    },
  ];
}

function computePagesUsed(spells: readonly SpellEntry[]): number {
  return spells.reduce((sum, s) => sum + Math.max(1, s.level), 0);
}

function flattenUniqueSpells(books: readonly Spellbook[]): SpellEntry[] {
  const seen = new Set<string>();
  const flat: SpellEntry[] = [];
  for (const book of books) {
    for (const sp of book.spells) {
      const key = `${sp.level}:${sp.name.trim().toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      flat.push(sp);
    }
  }
  return flat.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

export function SpellbookModal({ open, actor, onClose, onSave }: SpellbookModalProps) {
  const [books, setBooks] = useState<Spellbook[]>(() => initialBooksForActor(actor));
  const [activeBookId, setActiveBookId] = useState<string>(
    () => initialBooksForActor(actor)[0]?.id ?? '',
  );
  const [creatingBook, setCreatingBook] = useState(false);
  const [newBookName, setNewBookName] = useState('');
  const [newBookPages, setNewBookPages] = useState('100');
  const [renamingBook, setRenamingBook] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [preview, setPreview] = useState<SpellPreview | null>(null);
  const [searchResults, setSearchResults] = useState<CompendiumSearchItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [addingSlug, setAddingSlug] = useState<string | null>(null);
  const [addingCantrips, setAddingCantrips] = useState(false);
  const [showCustomForm, setShowCustomForm] = useState(false);
  const [customName, setCustomName] = useState('');
  const [customLevel, setCustomLevel] = useState(1);
  const [customSchool, setCustomSchool] = useState('Necromancy');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      const init = initialBooksForActor(actor);
      setBooks(init);
      setActiveBookId(init[0]?.id ?? '');
      setPreview(null);
      setCreatingBook(false);
      setRenamingBook(false);
      setError(null);
      setSearchQuery('');
      setSearchResults([]);
      setShowCustomForm(false);
    }
  }, [open, actor]);

  const casterClass = useMemo(() => detectCasterClass(actor), [actor]);

  useEffect(() => {
    if (!open) return;
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const res = await vttApi.searchCompendium(q, 'magic', 15, casterClass?.id);
        if (!cancelled) setSearchResults(res.results);
      } catch {
        if (!cancelled) setSearchResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, searchQuery, casterClass?.id]);

  const activeBook = books.find((b) => b.id === activeBookId) ?? books[0] ?? null;

  const sortedSpells = useMemo(
    () =>
      activeBook
        ? [...activeBook.spells].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name))
        : [],
    [activeBook],
  );
  const levels = useMemo(
    () => Array.from(new Set(sortedSpells.map((s) => s.level))).sort((a, b) => a - b),
    [sortedSpells],
  );

  if (!open || !activeBook) return null;

  const pagesUsed = computePagesUsed(activeBook.spells);
  const overPages = pagesUsed > activeBook.pagesMax;

  const updateActiveBookSpells = (updater: (prev: SpellEntry[]) => SpellEntry[]) => {
    setBooks((prevBooks) =>
      prevBooks.map((b) => (b.id === activeBook.id ? { ...b, spells: updater(b.spells) } : b)),
    );
  };

  const alreadyHas = (name: string) =>
    activeBook.spells.some((s) => s.name.trim().toLowerCase() === name.trim().toLowerCase());

  const handleCreateBook = (e: React.FormEvent) => {
    e.preventDefault();
    const name = newBookName.trim();
    if (!name) return;
    const pagesMax = Math.max(10, Number.parseInt(newBookPages, 10) || 100);
    const created: Spellbook = {
      id: `${actor.id}-spellbook-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      pagesMax,
      notes: '',
      spells: [],
    };
    setBooks((prev) => [...prev, created]);
    setActiveBookId(created.id);
    setNewBookName('');
    setNewBookPages('100');
    setCreatingBook(false);
  };

  const handleRenameBook = (e: React.FormEvent) => {
    e.preventDefault();
    const name = renameDraft.trim();
    if (!name) return;
    setBooks((prev) => prev.map((b) => (b.id === activeBook.id ? { ...b, name } : b)));
    setRenamingBook(false);
  };

  const handleDeleteBook = () => {
    if (books.length <= 1) return;
    const remaining = books.filter((b) => b.id !== activeBook.id);
    setBooks(remaining);
    setActiveBookId(remaining[0]?.id ?? '');
    setRenamingBook(false);
  };

  const handleAddFromCompendium = async (item: CompendiumSearchItem) => {
    if (alreadyHas(item.title)) return;
    setAddingSlug(item.slug);
    setError(null);
    try {
      const res = await vttApi.getParsedSpell(item.slug).catch(() => null);
      const parsed = res?.spell;
      const level = parseClassSpellLevel(
        parsed?.classLevels,
        casterClass?.levelKeys,
        item.spellLevel,
      );
      const entry: SpellEntry = {
        id: `${activeBook.id}-sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        name: parsed?.title || item.title,
        level,
        school: parsed?.school || item.school || '',
        saveDc: null,
        saveText: parsed?.savingThrow || '',
        spellResistance: parsed?.spellResistance || '',
        castingTime: parsed?.castingTime || '1 standard action',
        range: parsed?.range || '',
        duration: parsed?.duration || '',
        castsLeft: 1,
        unlimited: level === 0,
        compendiumSlug: item.slug,
      };
      updateActiveBookSpells((prev) => [...prev, entry]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to add spell.');
    } finally {
      setAddingSlug(null);
    }
  };

  const handleAddCustom = (e: React.FormEvent) => {
    e.preventDefault();
    const name = customName.trim();
    if (!name) return;
    const entry: SpellEntry = {
      id: `${activeBook.id}-sp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name,
      level: customLevel,
      school: customSchool.trim(),
      saveDc: null,
      saveText: '',
      spellResistance: '',
      castingTime: '1 standard action',
      range: '',
      duration: '',
      castsLeft: 1,
      unlimited: customLevel === 0,
      compendiumSlug: null,
    };
    updateActiveBookSpells((prev) => [...prev, entry]);
    setCustomName('');
    setShowCustomForm(false);
  };

  const handleAddAllCantrips = async () => {
    setAddingCantrips(true);
    setError(null);
    try {
      const res = await vttApi.searchCompendium('', 'magic', 100, 'wizard', 0);
      const existing = new Set(activeBook.spells.map((s) => s.name.trim().toLowerCase()));
      const additions: SpellEntry[] = [];
      for (const item of res.results) {
        if (existing.has(item.title.trim().toLowerCase())) continue;
        existing.add(item.title.trim().toLowerCase());
        additions.push({
          id: `${activeBook.id}-0-${item.title.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          name: item.title,
          level: 0,
          school: item.school || '',
          saveDc: null,
          saveText: '',
          spellResistance: '',
          castingTime: '1 standard action',
          range: '',
          duration: '',
          castsLeft: 1,
          unlimited: true,
          compendiumSlug: item.slug,
        });
      }
      if (additions.length > 0) {
        updateActiveBookSpells((prev) => [...prev, ...additions]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load 0-level spells.');
    } finally {
      setAddingCantrips(false);
    }
  };

  const handleRemove = (id: string) => {
    updateActiveBookSpells((prev) => prev.filter((s) => s.id !== id));
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const normalizedBooks = books.map((b) => ({
        ...b,
        spells: [...b.spells].sort((a, b2) => a.level - b2.level || a.name.localeCompare(b2.name)),
      }));
      const ok = await onSave(actor, normalizedBooks, flattenUniqueSpells(normalizedBooks));
      if (ok) onClose();
      else setError('Could not save spellbooks.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal title={`${actor.name} · Spellbooks`} busy={saving} onDismiss={onClose}>
        <div className="mx-auto flex max-h-[85vh] w-full max-w-xl flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900 p-4 text-xs text-slate-100 shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div>
              <h2 className="text-sm font-bold text-purple-200">{actor.name} · Spellbooks</h2>
              <p className="text-[11px] text-slate-400">
                {activeBook.spells.length} spell{activeBook.spells.length === 1 ? '' : 's'} •{' '}
                <span className={overPages ? 'font-semibold text-rose-300' : 'text-slate-300'}>
                  {pagesUsed} / {activeBook.pagesMax} pages
                </span>
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={addingCantrips || saving}
                onClick={() => void handleAddAllCantrips()}
                className="rounded bg-purple-900/50 px-2 py-1 text-[10px] font-medium text-purple-200 hover:bg-purple-800/70 disabled:opacity-50"
                title="Add all 0-level Sorcerer / Wizard spells from the PF1e compendium"
              >
                {addingCantrips ? 'Adding 0-Lvl…' : '+ All 0-Level (Sorc/Wiz)'}
              </button>
              <button
                type="button"
                onClick={() => setShowCustomForm((v) => !v)}
                className="rounded bg-slate-800 px-2 py-1 text-[10px] text-sky-200 hover:bg-slate-700"
              >
                {showCustomForm ? 'Close Custom' : '+ Custom Spell'}
              </button>
              <button
                type="button"
                disabled={saving}
                aria-label="Close"
                onClick={onClose}
                className="rounded px-1.5 py-0.5 text-slate-400 hover:text-white"
              >
                ✕
              </button>
            </div>
          </div>

          {/* Spellbook Tabs & Management */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-1">
              {books.map((book) => {
                const isActive = book.id === activeBook.id;
                return (
                  <button
                    key={book.id}
                    type="button"
                    onClick={() => {
                      setActiveBookId(book.id);
                      setRenamingBook(false);
                    }}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                      isActive
                        ? 'bg-purple-600/35 text-purple-100 ring-1 ring-purple-400/60'
                        : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {book.name}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => {
                  setCreatingBook((v) => !v);
                  setRenamingBook(false);
                }}
                className="rounded-md border border-dashed border-slate-700 px-2 py-1 text-[10px] text-amber-200 hover:border-amber-400/60 hover:bg-slate-800/60"
              >
                + New Spellbook
              </button>
              <button
                type="button"
                onClick={() => {
                  setRenameDraft(activeBook.name);
                  setRenamingBook((v) => !v);
                  setCreatingBook(false);
                }}
                className="ml-auto rounded bg-slate-800 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-700"
              >
                Rename
              </button>
              {books.length > 1 && (
                <button
                  type="button"
                  onClick={handleDeleteBook}
                  className="rounded bg-rose-950/70 px-2 py-1 text-[10px] text-rose-200 hover:bg-rose-900"
                >
                  Delete Book
                </button>
              )}
            </div>

            {creatingBook && (
              <form
                onSubmit={handleCreateBook}
                className="flex flex-wrap items-center gap-1.5 rounded-lg border border-amber-500/40 bg-slate-950/80 p-2"
              >
                <input
                  type="text"
                  required
                  placeholder="Spellbook name (e.g., Traveling Spellbook)"
                  value={newBookName}
                  onChange={(e) => setNewBookName(e.target.value)}
                  className={`min-w-[160px] flex-1 ${inputSurface} px-2 py-1 text-xs`}
                />
                <label className="flex items-center gap-1 text-[10px] text-slate-400">
                  Pages
                  <input
                    type="number"
                    min={10}
                    max={2000}
                    value={newBookPages}
                    onChange={(e) => setNewBookPages(e.target.value)}
                    className={`w-16 ${inputSurface} px-1.5 py-1 text-center font-mono text-xs`}
                  />
                </label>
                <button type="submit" className={btnPrimary}>
                  Create
                </button>
              </form>
            )}

            {renamingBook && (
              <form
                onSubmit={handleRenameBook}
                className="flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-950/80 p-2"
              >
                <input
                  type="text"
                  required
                  value={renameDraft}
                  onChange={(e) => setRenameDraft(e.target.value)}
                  className={`min-w-0 flex-1 ${inputSurface} px-2 py-1 text-xs`}
                />
                <button type="submit" className={btnPrimary}>
                  Save Name
                </button>
              </form>
            )}
          </div>

          {/* Add from PF1e Compendium */}
          <div className="flex flex-col gap-1.5">
            {casterClass && (
              <div className="flex items-center justify-between text-[10px] text-purple-300/90">
                <span>Spell list: {casterClass.label}</span>
              </div>
            )}
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                casterClass
                  ? `Search ${casterClass.label} spells to add to ${activeBook.name}...`
                  : `Search PF1e spells to add to ${activeBook.name}...`
              }
              className="rounded border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-purple-400 focus:outline-none"
            />
            {searching && <div className="text-[10px] text-slate-400">Searching PF1e spells…</div>}
            {!searching && searchQuery.trim().length > 0 && searchResults.length === 0 && (
              <div className="text-[10px] text-slate-400">
                No matching{casterClass ? ` ${casterClass.label}` : ''} spells found.
              </div>
            )}
            {searchResults.length > 0 && (
              <div className="max-h-40 overflow-y-auto rounded-lg border border-slate-800 bg-slate-950/90 p-1.5">
                <div className="flex flex-col gap-1">
                  {searchResults.map((item) => {
                    const exists = alreadyHas(item.title);
                    return (
                      <div
                        key={item.slug}
                        className="flex items-center justify-between gap-2 rounded px-2 py-1 hover:bg-slate-900"
                      >
                        <button
                          type="button"
                          className="min-w-0 flex-1 rounded text-left hover:underline focus-visible:ring-2 focus-visible:ring-purple-400"
                          aria-label={`View spell entry for ${item.title}`}
                          onClick={() =>
                            setPreview({ name: item.title, compendiumSlug: item.slug })
                          }
                        >
                          <span className="flex items-center gap-1.5 truncate font-medium text-purple-200">
                            <span className="truncate">{item.title}</span>
                            {item.spellLevel !== undefined && (
                              <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                                Lvl {item.spellLevel}
                              </span>
                            )}
                          </span>
                          {item.sourceBook && (
                            <span className="block truncate text-[10px] text-slate-500">
                              {item.sourceBook}
                            </span>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={exists || addingSlug === item.slug}
                          onClick={() => void handleAddFromCompendium(item)}
                          className="shrink-0 rounded bg-purple-600/80 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-purple-500 disabled:opacity-40"
                        >
                          {exists ? 'In Book' : addingSlug === item.slug ? 'Adding…' : '+ Add'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Custom Spell Form */}
          {showCustomForm && (
            <form
              onSubmit={handleAddCustom}
              className="flex flex-wrap items-center gap-1.5 rounded-lg border border-sky-500/40 bg-slate-950/80 p-2"
            >
              <input
                type="text"
                required
                placeholder="Spell name"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                className="min-w-[140px] flex-1 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
              />
              <select
                aria-label="Spell level"
                value={customLevel}
                onChange={(e) => setCustomLevel(Number(e.target.value))}
                className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-xs text-slate-100"
              >
                {KNOWN_LEVEL_OPTIONS.map((lvl) => (
                  <option key={lvl} value={lvl}>
                    Lvl {lvl}
                  </option>
                ))}
              </select>
              <input
                type="text"
                placeholder="School"
                value={customSchool}
                onChange={(e) => setCustomSchool(e.target.value)}
                className="w-28 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-xs text-slate-100"
              />
              <button
                type="submit"
                className="rounded bg-sky-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 hover:bg-sky-400"
              >
                Add
              </button>
            </form>
          )}

          {/* Inscribed Spells List */}
          <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
            {sortedSpells.length === 0 ? (
              <p className="rounded-lg border border-slate-800 bg-slate-950/60 p-4 text-center text-slate-400">
                {activeBook.name} is empty. Search PF1e spells above or add a custom spell.
              </p>
            ) : (
              <div className="flex flex-col gap-2">
                {levels.map((lvl) => {
                  const group = sortedSpells.filter((s) => s.level === lvl);
                  return (
                    <div
                      key={lvl}
                      className="rounded-lg border border-slate-800 bg-slate-950/60 p-2"
                    >
                      <div className="mb-1 text-[11px] font-semibold text-purple-300">
                        {lvl === 0 ? 'Level 0 (Cantrips)' : `Level ${lvl} Spells`}
                      </div>
                      <div className="flex flex-col gap-1">
                        {group.map((sp) => (
                          <div
                            key={sp.id}
                            className="flex items-center justify-between rounded bg-slate-900/80 pr-2"
                          >
                            <button
                              type="button"
                              onClick={() => setPreview(sp)}
                              aria-label={`View spell entry for ${sp.name}`}
                              className="group flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-1.5 text-left hover:bg-purple-950/60 focus-visible:ring-2 focus-visible:ring-purple-400"
                            >
                              <span className="font-medium text-slate-100">{sp.name}</span>
                              {sp.school && (
                                <span className="ml-1.5 text-[10px] text-slate-400">
                                  ({sp.school})
                                </span>
                              )}
                              <span
                                aria-hidden="true"
                                className="ml-auto text-purple-300 group-hover:text-white"
                              >
                                ›
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemove(sp.id)}
                              className="rounded bg-rose-950/70 px-1.5 py-0.5 text-[10px] text-rose-200 hover:bg-rose-900"
                              title={`Remove ${sp.name} from ${activeBook.name}`}
                            >
                              Remove
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {error && (
            <div className="rounded border border-rose-500/40 bg-rose-950/30 p-2 text-[11px] text-rose-200">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-800 pt-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded bg-slate-800 px-3 py-1.5 text-slate-300 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded bg-purple-600 px-3 py-1.5 font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
            >
              {saving ? 'Saving…' : 'Save Spellbooks'}
            </button>
          </div>
        </div>
      </Modal>
      {preview && <SpellEntryDialog spell={preview} onClose={() => setPreview(null)} />}
    </>
  );
}
