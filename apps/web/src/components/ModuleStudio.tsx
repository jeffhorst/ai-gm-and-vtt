import {
  type CampaignState,
  type ModuleAsset,
  type ModulePackage,
  ModulePackageSchema,
  assetKinds,
  readStatBlock,
} from '@aigm/domain';
import { useRef, useState } from 'react';
import { vttApi } from '../lib/api.js';
import { extractText } from '../lib/module-text.js';
import { FloorPlan, Forge } from './Forge.js';
import './module-studio.css';

type Draft = ModuleAsset & { approved?: boolean; rowId?: number };
type Props = {
  state: CampaignState;
  close: () => void;
  commit: (pkg: ModulePackage) => Promise<void>;
  publish: (item: ModuleAsset) => Promise<void>;
};
function MapEditor({
  title,
  map,
  change,
}: {
  title: string;
  map: NonNullable<ModuleAsset['map']>;
  change?: (map: ModuleAsset['map']) => void;
}) {
  const start = useRef<number[]>([]);
  const [original] = useState(map.jpeg);
  const [crop, setCrop] = useState(false);
  const [zoom, setZoom] = useState(false);
  return (
    <>
      <div className="flex gap-2 items-center flex-wrap">
        <button type="button" onClick={() => setZoom(!zoom)}>
          {zoom ? 'Fit image' : 'Full size'}
        </button>
        {change && (
          <>
            <button type="button" onClick={() => setCrop(!crop)}>
              Drag to {crop ? 'crop' : 'mask'} ↔
            </button>
            <button
              type="button"
              onClick={() => {
                const img = new Image();
                img.onload = () =>
                  change({
                    ...map,
                    jpeg: original,
                    width: img.width,
                    height: img.height,
                    checked: false,
                  });
                img.src = `data:image/jpeg;base64,${original}`;
              }}
            >
              Reset image
            </button>
          </>
        )}
      </div>
      <div className="overflow-auto max-h-[42vh] shrink-0 bg-black">
        <img
          alt={title}
          draggable={false}
          className={zoom ? 'max-w-none' : 'mx-auto max-w-full max-h-[38vh]'}
          style={{
            cursor: change ? 'crosshair' : 'default',
            touchAction: change ? 'none' : 'auto',
          }}
          src={`data:image/jpeg;base64,${map.jpeg}`}
          onPointerDown={(e) => {
            if (change) {
              e.currentTarget.setPointerCapture(e.pointerId);
              start.current = [e.clientX, e.clientY];
            }
          }}
          onPointerUp={(e) => {
            if (!change || !start.current.length) return;
            const img = e.currentTarget;
            const rect = img.getBoundingClientRect();
            const [sx = 0, sy = 0] = start.current;
            start.current = [];
            const x = (v: number) =>
              Math.round(Math.max(0, Math.min(1, (v - rect.left) / rect.width)) * img.naturalWidth);
            const y = (v: number) =>
              Math.round(
                Math.max(0, Math.min(1, (v - rect.top) / rect.height)) * img.naturalHeight,
              );
            const left = Math.min(x(sx), x(e.clientX));
            const top = Math.min(y(sy), y(e.clientY));
            const w = Math.abs(x(sx) - x(e.clientX));
            const h = Math.abs(y(sy) - y(e.clientY));
            if (w < 3 || h < 3) return;
            const canvas = document.createElement('canvas');
            canvas.width = crop ? w : img.naturalWidth;
            canvas.height = crop ? h : img.naturalHeight;
            const ctx = canvas.getContext('2d');
            if (!ctx) return;
            ctx.drawImage(img, crop ? -left : 0, crop ? -top : 0);
            if (!crop) ctx.fillRect(left, top, w, h);
            const grid = { ...map.grid };
            if (crop) {
              grid.offsetX = (grid.offsetX - left) % grid.cellSizePx;
              grid.offsetY = (grid.offsetY - top) % grid.cellSizePx;
            }
            change({
              ...map,
              grid,
              checked: false,
              width: canvas.width,
              height: canvas.height,
              jpeg: canvas.toDataURL('image/jpeg', 0.94).slice('data:image/jpeg;base64,'.length),
            });
          }}
        />
      </div>
      {change && (
        <>
          <div className="flex gap-2 flex-wrap">
            {(['cellSizePx', 'offsetX', 'offsetY', 'feetPerCell'] as const).map((key, i) => (
              <label key={key}>
                {['Cell px', 'X offset', 'Y offset', 'Feet / cell'][i]}{' '}
                <input
                  type="number"
                  className="w-20"
                  value={map.grid[key]}
                  onChange={(e) =>
                    change({ ...map, grid: { ...map.grid, [key]: Number(e.target.value) } })
                  }
                />
              </label>
            ))}
          </div>
          <label className="text-amber-200">
            <input
              type="checkbox"
              checked={map.checked}
              onChange={(e) => change({ ...map, checked: e.target.checked })}
            />{' '}
            I checked the image and removed GM labels and spoilers.
          </label>
        </>
      )}
    </>
  );
}

export function ModuleStudio({ state, close, commit, publish }: Props) {
  const nextRow = useRef(0);
  const [items, setItems] = useState<Draft[]>([]);
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<ModulePackage['kind']>('standalone');
  const [index, select] = useState(0);
  const [query, search] = useState('');
  const [busy, status] = useState('');
  const [error, warn] = useState('');
  const [library, setLibrary] = useState(false);
  const [comparison, compare] = useState('');
  const pdfs = useRef(new Map<string, File>());
  const area = useRef<HTMLTextAreaElement>(null);
  const item = items[index];
  const approved = items.filter((i) => i.approved);
  const matches = (a: Draft) =>
    !query ||
    [a.kind, a.title, a.source, a.text].some((field) =>
      field.toLowerCase().includes(query.toLowerCase()),
    );
  const visibleText = items.filter((a) => !a.map && !a.geometry && matches(a) && !a.approved);
  const [pageNo, setPageNo] = useState(1);
  const modules = Object.values(state.modules);
  async function run(work: () => Promise<void>) {
    status('Working…');
    warn('');
    try {
      await work();
    } catch (e) {
      warn(e instanceof Error ? e.message : String(e));
    } finally {
      status('');
    }
  }
  function edit(patch: Partial<Draft>) {
    setItems(items.map((a, i) => (i === index ? { ...a, approved: false, ...patch } : a)));
    warn('');
  }
  function add(rows: Draft[]) {
    setItems([...items, ...rows.map((row) => ({ ...row, rowId: nextRow.current++ }))]);
    select(items.length);
    setPageNo(rows[0]?.page ?? 1);
    search('');
    compare('');
  }
  async function load(files: File[]) {
    const rows: Draft[] = [];
    const localPdfs = new Map<string, File>();
    for (const file of files) {
      if (/\.pdf$/i.test(file.name)) {
        if (localPdfs.has(file.name) || pdfs.current.has(file.name))
          throw new Error('PDF filenames must be unique within this draft.');
        const { readPdf } = await import('../lib/module-pdf.js');
        const assets = await readPdf(file, status);
        localPdfs.set(file.name, file);
        rows.push(...assets);
      } else if (/\.(txt|md)$/i.test(file.name)) {
        rows.push(...extractText(file.name, (await file.text()).split('\f')));
      } else throw new Error('Select PDF, TXT or Markdown files.');
    }
    if (!rows.length)
      throw new Error('No readable assets found. Use a text transcription for scanned pages.');
    for (const [name, file] of localPdfs) pdfs.current.set(name, file);
    if (!title && files[0]) setTitle(files[0].name.replace(/\.[^.]+$/, ''));
    add(rows);
  }
  async function save() {
    const result = ModulePackageSchema.safeParse({
      title,
      kind,
      ruleset: 'pf1e',
      version: 1,
      assets: approved.map(({ approved, rowId, ...asset }) => asset),
    });
    if (!result.success) {
      const issue = result.error.issues[0];
      if (!issue) throw result.error;
      const pos = issue.path[1];
      throw new Error(
        `${typeof pos === 'number' ? approved[pos]?.title : 'Module'} · ${issue.path.at(-1)} · ${issue.message}`,
      );
    }
    if (new Blob([JSON.stringify(result.data)]).size > 24 * 1024 * 1024)
      throw new Error('Over 24 MiB. Select fewer maps or import a chapter at a time.');
    await commit(result.data);
    close();
  }
  async function reconcile(asset: Draft) {
    const result = await vttApi.searchCompendium(asset.title, 'bestiary');
    const match = result.results.find((r) => r.title.toLowerCase() === asset.title.toLowerCase());
    if (!match) {
      compare(
        result.mounted
          ? 'No exact match. Edit the name or retain the printed stats.'
          : 'Compendium unavailable.',
      );
      return;
    }
    const { blueprint: b } = await vttApi.getMonsterBlueprint(match.slug);
    compare(`Bestiary · CR ${b.cr} · AC ${b.ac.normal} · HP ${b.hpMax} · ${match.slug}`);
    edit({ compendiumSlug: match.slug });
  }
  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/75 p-3">
      <dialog
        open
        style={{ position: 'relative', margin: 0, color: 'inherit' }}
        aria-modal="true"
        aria-label="Module Review Studio"
        className="studio flex flex-col rounded-xl border border-slate-700 shadow-2xl bg-slate-950 text-sm overflow-hidden"
      >
        <header className="flex items-center gap-4 bg-slate-900 px-5 py-3">
          <div className="grow">
            <div className="text-xs text-amber-300 tracking-widest">GM ONLY</div>
            <h2 className="text-lg font-semibold">Module Review Studio</h2>
          </div>
          {library && (
            <button
              type="button"
              onClick={() => {
                setLibrary(false);
                setKind('standalone');
                setTitle('');
                setItems([]);
                search('');
                warn('');
              }}
            >
              Back to import
            </button>
          )}
          <button
            type="button"
            disabled={!!busy}
            onClick={() => {
              if (library || !items.length || confirm('Discard this draft?')) close();
            }}
          >
            Close
          </button>
        </header>
        <fieldset disabled={!!busy} className="flex min-h-0 flex-1 flex-col">
          {!library && (
            <div className="flex flex-wrap gap-2 px-5 py-3">
              <label className="pick">
                Add files
                <input
                  hidden
                  type="file"
                  multiple
                  accept=".pdf,.txt,.md"
                  onChange={(e) => {
                    const files = Array.from(e.target.files ?? []);
                    e.target.value = '';
                    if (files.length) void run(() => load(files));
                  }}
                />
              </label>
              <input
                className="grow"
                placeholder="Module title"
                aria-label="Module title"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <select
                aria-label="Module type"
                value={kind}
                onChange={(e) => setKind(e.target.value as typeof kind)}
              >
                {kind === 'generated' && <option value="generated">Generated module</option>}
                <option value="standalone">Standalone module</option>
                <option value="adventure-path">Adventure Path</option>
              </select>
              <button
                type="button"
                onClick={() =>
                  add([{ title: 'New entry', source: 'Manual', page: 1, text: '', kind: 'notes' }])
                }
              >
                + Entry
              </button>
            </div>
          )}
          {!item ? (
            <div className="m-auto max-w-xl space-y-4 p-6 overflow-auto">
              <Forge
                onDraft={(pkg) => {
                  setTitle(pkg.title);
                  setKind(pkg.kind);
                  add(pkg.assets);
                }}
              />
              <h3 className="text-xl">Review an adventure</h3>
              <p className="text-slate-300">
                Add one or more PDFs, text files or Markdown chapters. Extraction runs in this
                browser. Check reading order, split mixed passages and approve the entries you want
                to keep.
              </p>
              <p className="text-slate-400">
                Only approved entries are saved. Maps, handouts and read-aloud text stay private
                until shared.
              </p>
              {!!modules.length && <h4 className="text-amber-200">Campaign library</h4>}
              {modules.map((m) => (
                <button
                  type="button"
                  className="block w-full text-left"
                  key={m.id}
                  onClick={() =>
                    void run(async () => {
                      const pkg = await vttApi.getModule(state.campaign.id, m.id);
                      setLibrary(true);
                      setTitle(pkg.title);
                      add(pkg.assets);
                    })
                  }
                >
                  {m.title} · {m.count} entries
                </button>
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-[32%_1fr] min-h-0 flex-1 border-t border-slate-800">
              <aside className="flex flex-col min-h-0 border-r border-slate-800 bg-slate-900/60">
                <input
                  className="m-3"
                  placeholder="Filter by title, type or text"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {!library && visibleText.length > 0 && (
                  <button
                    type="button"
                    className="mx-3 mb-2 text-xs"
                    onClick={() => {
                      if (
                        confirm(
                          `Approve all ${visibleText.length} matching text entries? Maps still require individual review.`,
                        )
                      ) {
                        setItems(
                          items.map((a) =>
                            !a.map && !a.geometry && matches(a) ? { ...a, approved: true } : a,
                          ),
                        );
                      }
                    }}
                  >
                    Approve matching text ({visibleText.length})
                  </button>
                )}
                <div className="overflow-y-auto">
                  {items.map(
                    (a, i) =>
                      matches(a) && (
                        <button
                          type="button"
                          className="row"
                          aria-current={index === i}
                          key={a.rowId}
                          onClick={() => {
                            select(i);
                            setPageNo(a.page);
                            compare('');
                            warn('');
                          }}
                        >
                          <span className="text-xs text-sky-300">
                            {a.approved ? '✓ ' : ''}
                            {a.kind} · p. {a.page}
                          </span>
                          <span className="block truncate">{a.title}</span>
                        </button>
                      ),
                  )}
                </div>
              </aside>
              <article className="flex flex-col gap-3 overflow-auto p-5 min-w-0" key={item.rowId}>
                <p className="text-xs text-slate-400 break-all">
                  {library && `${title} / `}
                  {item.source} · p. {item.page}{' '}
                  {[item.chapter, item.room].filter(Boolean).join(' / ')}
                </p>
                <div className="flex gap-2">
                  <select
                    aria-label="Entry type"
                    disabled={
                      library || !!item.map || !!item.geometry || !!item.hex || !!item.budget
                    }
                    value={item.kind}
                    onChange={(e) => {
                      compare('');
                      edit({ kind: e.target.value as Draft['kind'], compendiumSlug: undefined });
                    }}
                  >
                    {assetKinds
                      .filter((k) => !['map', 'battlemap', 'hex'].includes(k) || k === item.kind)
                      .map((k) => (
                        <option key={k}>{k}</option>
                      ))}
                  </select>
                  <input
                    aria-label="Entry title"
                    readOnly={library}
                    className="grow min-w-0"
                    value={item.title}
                    onChange={(e) => {
                      compare('');
                      edit({ title: e.target.value, compendiumSlug: undefined });
                    }}
                  />
                </div>
                {item.geometry && (
                  <>
                    <FloorPlan geometry={item.geometry} />
                    <p className="text-xs text-slate-400">
                      {item.geometry.grid.feetPerCell} ft / square ·{' '}
                      {item.geometry.walls.filter((w) => w.type === 'door').length} doors ·{' '}
                      {item.geometry.lights.length} lights
                    </p>
                  </>
                )}
                {item.hex && (
                  <p>
                    Hex ({item.hex.q}, {item.hex.r}) · {item.hex.terrain}
                  </p>
                )}
                {item.budget && (
                  <p>
                    Target CR {item.budget.cr} · {item.budget.xp} XP
                  </p>
                )}
                {item.map && (
                  <MapEditor
                    map={item.map}
                    title={item.title}
                    change={library ? undefined : (map) => edit({ map })}
                  />
                )}
                <textarea
                  aria-label="Entry text"
                  ref={area}
                  className={item.map ? 'min-h-16' : 'flex-1 min-h-40'}
                  readOnly={library}
                  placeholder="Entry text or map notes"
                  value={item.text}
                  onChange={(e) => edit({ text: e.target.value })}
                />
                {item.kind === 'statblock' && (
                  <div className="space-y-2">
                    <p>
                      Source ·{' '}
                      {Object.entries(readStatBlock(item.text))
                        .map(([k, v]) => `${k.toUpperCase()} ${v ?? '—'}`)
                        .join(' · ')}
                    </p>
                    <p className="text-sky-300">{comparison || item.compendiumSlug}</p>
                    {!library && (
                      <button type="button" onClick={() => void run(() => reconcile(item))}>
                        Compare &amp; link exact bestiary match
                      </button>
                    )}
                  </div>
                )}
                {library ? (
                  ['handout', 'read-aloud', 'map', 'battlemap'].includes(item.kind) && (
                    <button
                      type="button"
                      onClick={() =>
                        void run(async () => {
                          if (
                            !confirm(
                              item.geometry
                                ? 'Show the title and floor plan to the party and place public PCs and companions in the new scene?'
                                : item.map
                                  ? 'Replace the active scene map for the whole party?'
                                  : 'Share the title and text with the party?',
                            )
                          )
                            return;
                          await publish(item);
                          close();
                        })
                      }
                    >
                      {item.geometry
                        ? 'Create & activate scene'
                        : item.map
                          ? 'Apply map to active scene'
                          : 'Share with party'}
                    </button>
                  )
                ) : (
                  <div className="flex flex-wrap gap-3 items-center">
                    {!item.map && !item.geometry && !item.hex && !item.budget && (
                      <button
                        type="button"
                        onClick={() => {
                          const at = area.current?.selectionStart ?? 0;
                          if (!at || at === item.text.length) {
                            warn('Place the cursor inside the passage first.');
                            return;
                          }
                          const rows = items.slice();
                          rows.splice(
                            index,
                            1,
                            { ...item, text: item.text.slice(0, at), approved: false },
                            {
                              ...item,
                              kind: 'notes',
                              rowId: nextRow.current++,
                              title: item.text.slice(at).trim().slice(0, 80),
                              text: item.text.slice(at),
                              approved: false,
                              compendiumSlug: undefined,
                            },
                          );
                          setItems(rows);
                          select(index + 1);
                          search('');
                          compare('');
                          warn('');
                        }}
                      >
                        Split at cursor
                      </button>
                    )}
                    {pdfs.current.has(item.source) && (
                      <div className="flex items-center gap-1">
                        <input
                          aria-label="PDF page"
                          type="number"
                          className="w-20"
                          min={1}
                          value={pageNo}
                          onChange={(e) => setPageNo(Number(e.target.value))}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            void run(async () => {
                              const { readPdf } = await import('../lib/module-pdf.js');
                              const file = pdfs.current.get(item.source);
                              if (file) add(await readPdf(file, status, pageNo));
                            })
                          }
                        >
                          Add page as map
                        </button>
                      </div>
                    )}
                    <label className="ml-auto text-emerald-300">
                      <input
                        type="checkbox"
                        disabled={!!item.map && !item.map.checked}
                        checked={!!item.approved}
                        onChange={(e) => edit({ approved: e.target.checked })}
                      />{' '}
                      Approve entry
                    </label>
                  </div>
                )}
              </article>
            </div>
          )}
        </fieldset>
        <footer className="flex items-center gap-4 px-5 py-3 border-t border-slate-800">
          <span className="grow text-slate-400">
            {busy ||
              (error ? (
                <span className="text-red-300">{error}</span>
              ) : library ? (
                `${items.length} entries`
              ) : (
                `${approved.length} of ${items.length} approved`
              ))}
          </span>
          {!library && (
            <button
              type="button"
              disabled={!!busy || !approved.length || !title.trim()}
              className="primary"
              onClick={() => void run(save)}
            >
              Import approved ({approved.length})
            </button>
          )}
        </footer>
      </dialog>
    </div>
  );
}
