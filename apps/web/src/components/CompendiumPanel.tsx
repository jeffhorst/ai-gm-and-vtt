import type { Pf1eCodexNodeRow } from '@aigm/rules-pf1e';
import { useEffect, useState } from 'react';
import { type CompendiumSearchItem, type RuleExcerptResponse, vttApi } from '../lib/api.js';

interface CompendiumPanelProps {
  readonly canSpawn: boolean;
  readonly onSpawnMonster: (slug: string, label: string) => void;
}

const CATEGORY_TABS = [
  { id: '', label: 'All' },
  { id: 'bestiary', label: 'Bestiary' },
  { id: 'magic', label: 'Spells' },
  { id: 'feats', label: 'Feats' },
  { id: 'magic-items', label: 'Magic Items' },
  { id: 'gamemastering', label: 'Rules & Kingdom' },
] as const;

export function CompendiumPanel(props: CompendiumPanelProps) {
  const { canSpawn, onSpawnMonster } = props;

  const [mode, setMode] = useState<'search' | 'codex'>('search');
  const [query, setQuery] = useState('goblin');
  const [category, setCategory] = useState('');
  const [results, setResults] = useState<CompendiumSearchItem[]>([]);
  const [mounted, setMounted] = useState(true);
  const [loading, setLoading] = useState(false);

  const [codexPath, setCodexPath] = useState('');
  const [codexNodes, setCodexNodes] = useState<Pf1eCodexNodeRow[]>([]);

  const [selectedRule, setSelectedRule] = useState<RuleExcerptResponse['rule'] | null>(null);
  const [ruleError, setRuleError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'search') return;
    let cancelled = false;
    const handle = window.setTimeout(async () => {
      const q = query.trim();
      if (!q) {
        setResults([]);
        return;
      }
      setLoading(true);
      try {
        const res = await vttApi.searchCompendium(q, category || undefined, 25);
        if (!cancelled) {
          setMounted(res.mounted);
          setResults(res.results);
        }
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(handle);
    };
  }, [mode, query, category]);

  useEffect(() => {
    if (mode !== 'codex') return;
    let cancelled = false;
    setLoading(true);
    void vttApi
      .getCodexChildren(codexPath)
      .then((res) => {
        if (!cancelled) {
          setMounted(res.mounted);
          setCodexNodes(res.nodes);
        }
      })
      .catch(() => {
        if (!cancelled) setCodexNodes([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, codexPath]);

  const openRule = async (slug: string) => {
    setRuleError(null);
    try {
      const res = await vttApi.getRule(slug);
      setSelectedRule(res.rule);
    } catch (err) {
      setRuleError(err instanceof Error ? err.message : 'Unable to load rule');
    }
  };

  return (
    <div className="flex flex-col gap-2 text-xs">
      {/* Mode Switcher */}
      <div className="flex items-center justify-between gap-1">
        <div className="flex gap-1">
          <button
            type="button"
            onClick={() => setMode('search')}
            className={`rounded px-2 py-1 text-[11px] font-medium ${
              mode === 'search'
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            FTS Search
          </button>
          <button
            type="button"
            onClick={() => setMode('codex')}
            className={`rounded px-2 py-1 text-[11px] font-medium ${
              mode === 'codex'
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/50'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            Codex Tree
          </button>
        </div>
        <button
          type="button"
          onClick={() => {
            setMode('search');
            setCategory('gamemastering');
            setQuery('kingdom building');
          }}
          className="rounded bg-purple-900/50 px-2 py-1 text-[10px] text-purple-200 hover:bg-purple-800/70"
        >
          Kingdom Rules
        </button>
      </div>

      {!mounted && (
        <div className="rounded border border-amber-600/40 bg-amber-950/20 p-2 text-[11px] text-amber-200">
          PF1e Compendium sidecar (<code>pf1e.sqlite</code>) is not mounted on the server.
        </div>
      )}

      {/* Search Mode */}
      {mode === 'search' && (
        <>
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search PF1e spells, monsters, feats, rules..."
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
          />
          <div className="flex flex-wrap gap-1">
            {CATEGORY_TABS.map((cat) => (
              <button
                key={cat.id || 'all'}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`rounded px-1.5 py-0.5 text-[10px] ${
                  category === cat.id
                    ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50'
                    : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {cat.label}
              </button>
            ))}
          </div>

          {loading && <div className="text-[11px] text-slate-400">Searching PF1e Codex...</div>}

          <div className="flex flex-col gap-1.5">
            {results.map((item) => {
              const isMonster =
                item.category.toLowerCase().includes('bestiary') ||
                item.slug.toLowerCase().startsWith('bestiary/');
              return (
                <div
                  key={item.slug}
                  className="rounded-lg border border-slate-800 bg-slate-900/70 p-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => void openRule(item.slug)}
                      className="text-left font-semibold text-amber-200 hover:underline"
                    >
                      {item.title}
                    </button>
                    {isMonster && canSpawn && (
                      <button
                        type="button"
                        onClick={() => onSpawnMonster(item.slug, item.title)}
                        className="shrink-0 rounded bg-emerald-600/80 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-500"
                      >
                        + Spawn
                      </button>
                    )}
                  </div>
                  <div className="mt-0.5 text-[10px] text-slate-400">
                    {item.category}
                    {item.sourceBook ? ` • ${item.sourceBook}` : ''}
                  </div>
                  {item.summary && (
                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-300">{item.summary}</p>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}

      {/* Codex Tree Mode */}
      {mode === 'codex' && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between rounded bg-slate-900/80 px-2 py-1 text-[11px]">
            <span className="truncate font-mono text-slate-300">/{codexPath || 'root'}</span>
            {codexPath && (
              <button
                type="button"
                onClick={() => {
                  const parts = codexPath.split('/').filter(Boolean);
                  parts.pop();
                  setCodexPath(parts.join('/'));
                }}
                className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-200 hover:bg-slate-700"
              >
                ↑ Up
              </button>
            )}
          </div>
          {codexNodes.map((node) => (
            <button
              key={node.nodePath}
              type="button"
              onClick={() => {
                if (node.isFolder) setCodexPath(node.nodePath);
                else void openRule(node.nodePath);
              }}
              className="flex items-center justify-between rounded border border-slate-800 bg-slate-900/60 px-2 py-1.5 text-left hover:border-slate-700 hover:bg-slate-900"
            >
              <span className="truncate text-slate-200">
                {node.isFolder ? '📁 ' : '📜 '}
                {node.label}
              </span>
              <span className="text-[10px] text-slate-500">
                {node.isFolder ? `Folder (${node.childCount})` : 'Rule'}
              </span>
            </button>
          ))}
        </div>
      )}

      {/* Rule Reader Pane */}
      {ruleError && (
        <div className="rounded border border-rose-500/40 bg-rose-950/30 p-2 text-rose-200">
          {ruleError}
        </div>
      )}

      {selectedRule && (
        <div className="rounded-lg border border-amber-500/50 bg-slate-950 p-2.5">
          <div className="mb-1.5 flex items-start justify-between gap-2 border-b border-slate-800 pb-1.5">
            <div>
              <div className="font-bold text-amber-200">{selectedRule.title}</div>
              <div className="text-[10px] text-slate-400">
                {selectedRule.category} • {selectedRule.sourceBook || 'PF1e SRD'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setSelectedRule(null)}
              className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
            >
              Close
            </button>
          </div>
          <div className="max-h-64 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-300">
            {selectedRule.cleanText.slice(0, 3200)}
          </div>
        </div>
      )}
    </div>
  );
}
