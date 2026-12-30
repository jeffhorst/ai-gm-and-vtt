import type { FeatureChange } from '@aigm/domain';
import { useState } from 'react';
import { Modal } from './Modal.js';
import {
  btnPrimary,
  btnSecondary,
  cardSurface,
  inputSurface,
  sectionHeader,
} from './panel-styles.js';

export interface ExpandableFeatureItem {
  readonly key: string;
  readonly name: string;
  readonly level: number;
  readonly description?: string;
  readonly source?: string;
  readonly fallbackKind: 'feat' | 'trait' | 'special';
}

export interface FetchedEntryState {
  readonly loading: boolean;
  readonly text: string | null;
  readonly sourceBook?: string;
}

interface ExpandableFeatureListProps {
  readonly title: string;
  readonly actorId: string;
  readonly section: FeatureChange['section'];
  readonly onSave?: (change: FeatureChange) => Promise<boolean>;
  readonly accent?: 'amber' | 'sky' | 'purple' | 'emerald';
  readonly items: readonly ExpandableFeatureItem[];
  readonly expandedEntries: Readonly<Record<string, boolean>>;
  readonly fetchedEntryText: Readonly<Record<string, FetchedEntryState>>;
  readonly onToggleItem: (item: ExpandableFeatureItem, nextOpen: boolean) => void;
}

const ACCENT_STYLES = {
  amber: {
    heading: 'text-amber-200',
    borderOpen: 'border-amber-400/60',
    levelPill: 'text-amber-300/90',
  },
  sky: {
    heading: 'text-sky-200',
    borderOpen: 'border-sky-400/60',
    levelPill: 'text-sky-300/90',
  },
  purple: {
    heading: 'text-purple-200',
    borderOpen: 'border-purple-400/60',
    levelPill: 'text-purple-300/90',
  },
  emerald: {
    heading: 'text-emerald-200',
    borderOpen: 'border-emerald-400/60',
    levelPill: 'text-emerald-300/90',
  },
} as const;

export function ExpandableFeatureList({
  title,
  actorId,
  section,
  onSave,
  accent = 'amber',
  items,
  expandedEntries,
  fetchedEntryText,
  onToggleItem,
}: ExpandableFeatureListProps) {
  const styles = ACCENT_STYLES[accent];
  const [editor, setEditor] = useState<{ item?: ExpandableFeatureItem; remove?: boolean } | null>(
    null,
  );
  const sorted = [...items].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));

  return (
    <section aria-label={title} className={`flex flex-col gap-1.5 ${cardSurface}`}>
      <div className={`${sectionHeader} flex items-center justify-between`}>
        <h3 className={styles.heading}>{title}</h3>
        {onSave && (
          <button
            type="button"
            className={btnSecondary}
            aria-label={`Add to ${title}`}
            onClick={() => setEditor({})}
          >
            + Add
          </button>
        )}
      </div>
      {editor && onSave && (
        <FeatureEditor
          title={title}
          section={section}
          actorId={actorId}
          items={items}
          item={editor.item}
          remove={editor.remove}
          fallback={editor.item ? fetchedEntryText[editor.item.key]?.text : null}
          onSave={onSave}
          close={() => setEditor(null)}
        />
      )}
      {sorted.length === 0 ? (
        <p className="text-[11px] text-slate-400">No entries yet.</p>
      ) : (
        <div className="flex flex-col gap-1">
          {sorted.map((item) => {
            const open = Boolean(expandedEntries[item.key]);
            const stored = item.description?.trim() ?? '';
            const cached = fetchedEntryText[item.key];
            return (
              <div
                key={item.key}
                className={`rounded-md border bg-slate-950/60 transition ${
                  open ? styles.borderOpen : 'border-slate-800'
                }`}
              >
                <div className="flex items-center gap-1 pr-1">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => onToggleItem(item, !open)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-slate-100 hover:bg-slate-800/70"
                  >
                    <span className="min-w-0 flex-1 break-words">{item.name}</span>
                    <span
                      className={`shrink-0 rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] ${styles.levelPill}`}
                    >
                      Lv {item.level}
                    </span>
                  </button>
                  {onSave && (
                    <>
                      <button
                        type="button"
                        className="rounded px-1 py-1 text-[11px] text-sky-300 hover:bg-slate-800"
                        aria-label={`Edit ${item.name}`}
                        onClick={() => setEditor({ item })}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="rounded px-1 py-1 text-[11px] text-rose-300 hover:bg-slate-800"
                        aria-label={`Remove ${item.name}`}
                        onClick={() => setEditor({ item, remove: true })}
                      >
                        Remove
                      </button>
                    </>
                  )}
                </div>
                {open && (
                  <div className="border-t border-slate-800 px-2.5 py-2 text-[11px] leading-relaxed text-slate-300">
                    {stored ? (
                      <>
                        <p className="whitespace-pre-wrap break-words">{stored}</p>
                        {item.source && (
                          <p className="mt-1.5 text-[10px] text-slate-400">Source: {item.source}</p>
                        )}
                      </>
                    ) : cached?.loading ? (
                      <p className="text-slate-400">Loading details…</p>
                    ) : cached?.text ? (
                      <>
                        <p className="whitespace-pre-wrap break-words">{cached.text}</p>
                        {cached.sourceBook && (
                          <p className="mt-1.5 text-[10px] text-slate-400">
                            Source: {cached.sourceBook}
                          </p>
                        )}
                      </>
                    ) : (
                      <p className="text-slate-400">Full details not available.</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function FeatureEditor({
  title,
  section,
  actorId,
  items,
  item,
  fallback,
  remove,
  onSave,
  close,
}: Pick<ExpandableFeatureListProps, 'title' | 'section' | 'actorId' | 'items'> & {
  item?: ExpandableFeatureItem;
  fallback?: string | null;
  remove?: boolean;
  onSave: NonNullable<ExpandableFeatureListProps['onSave']>;
  close: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const heading = remove ? 'Remove feature' : item ? 'Edit feature' : 'Add feature';
  const showSource = section !== 'trait' && section !== 'feat';
  async function submit(data: FormData) {
    const name = String(data.get('name') ?? '').trim();
    if (!remove && !name) return setError('Enter a name.');
    if (
      !remove &&
      items.some(
        (other) => other.key !== item?.key && other.name.toLowerCase() === name.toLowerCase(),
      )
    )
      return setError('That name is already in this section.');
    setBusy(true);
    setError('');
    try {
      const saved = await onSave({
        actorId,
        section,
        original: item?.name ?? null,
        entry: remove
          ? null
          : {
              name,
              level: Number(data.get('level')),
              description: String(data.get('description') ?? '').trim(),
              source: String(data.get('source') ?? '').trim() || undefined,
            },
      });
      if (saved) return close();
      setError('Could not save this feature. Check the name and try again.');
    } catch {
      setError('Could not save this feature. Try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={heading} busy={busy} onDismiss={close}>
      <form
        className={`${cardSurface} flex flex-col gap-3 p-4 text-xs`}
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit(new FormData(e.currentTarget));
        }}
      >
        <header>
          <p className="text-slate-400">{title}</p>
          <h3 className="text-base font-semibold">{heading}</h3>
        </header>
        {remove ? (
          <p className="break-words">
            Remove <strong>{item?.name}</strong> from this character?
          </p>
        ) : (
          <>
            <div className="flex gap-2">
              <label className="min-w-0 flex-1">
                Name
                <input
                  className={`${inputSurface} mt-1 w-full p-2`}
                  name="name"
                  required
                  defaultValue={item?.name}
                />
              </label>
              <label className="w-20">
                Level
                <input
                  className={`${inputSurface} mt-1 w-full p-2`}
                  name="level"
                  type="number"
                  min={1}
                  step={1}
                  required
                  defaultValue={item?.level ?? 1}
                />
              </label>
            </div>
            <label>
              Description
              <textarea
                className={`${inputSurface} mt-1 w-full p-2 leading-relaxed`}
                name="description"
                rows={7}
                defaultValue={item?.description || fallback || ''}
                placeholder="Leave blank to look up the name in the compendium."
              />
            </label>
            {showSource && (
              <label>
                Source
                <input
                  className={`${inputSurface} mt-1 w-full p-2`}
                  name="source"
                  defaultValue={item?.source}
                />
              </label>
            )}
          </>
        )}
        {error && (
          <p role="alert" className="text-rose-300">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} className={btnSecondary} onClick={close}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={busy}
            className={
              remove ? 'rounded bg-rose-700 px-3 py-1 font-semibold hover:bg-rose-600' : btnPrimary
            }
          >
            {busy ? 'Saving…' : remove ? 'Remove' : 'Save'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
