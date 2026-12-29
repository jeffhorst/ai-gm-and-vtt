import { PF1E_LIGHT_PRESETS, RULESET_ID } from '@aigm/rules-pf1e';
import { useEffect, useState } from 'react';

interface HealthResponse {
  ok: boolean;
  phase: number;
  ruleset: string;
  renderer: string;
  playMode: string;
  diceModes: string[];
  campaignDb: {
    ready: boolean;
    schemaVersion: string;
  };
  pf1eDb: {
    mounted: boolean;
    rulesCount: number;
    codexNodesCount: number;
  };
  aiToolsCatalogCount: number;
}

const LEFT_TABS = ['Map & Atlas', 'Quests', 'NPCs', 'Compendium'] as const;
const RIGHT_TABS = ['Character', 'Party Gear', 'Chat & Voice'] as const;

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<(typeof LEFT_TABS)[number]>('Map & Atlas');
  const [rightTab, setRightTab] = useState<(typeof RIGHT_TABS)[number]>('Character');

  useEffect(() => {
    let active = true;
    fetch('/api/health')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<HealthResponse>;
      })
      .then((data) => {
        if (active) setHealth(data);
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Server unreachable');
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Status Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/90 px-4">
        <div className="flex items-center gap-3">
          <span className="text-sm font-semibold tracking-wide text-amber-400">
            AI GM &amp; 2D VTT
          </span>
          <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
            {RULESET_ID.toUpperCase()} · PixiJS v8 (Phase 3)
          </span>
          <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
            Digital + Physical Dice
          </span>
        </div>

        <div className="flex items-center gap-3 text-xs">
          {health ? (
            <>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-950/80 px-2.5 py-1 text-emerald-300 ring-1 ring-emerald-700/60">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                Server Online (Phase {health.phase})
              </span>
              <span
                className={`rounded-full px-2.5 py-1 ring-1 ${
                  health.pf1eDb.mounted
                    ? 'bg-amber-950/70 text-amber-300 ring-amber-700/60'
                    : 'bg-slate-800 text-slate-400 ring-slate-700'
                }`}
              >
                {health.pf1eDb.mounted
                  ? `pf1e.sqlite: ${health.pf1eDb.rulesCount.toLocaleString()} rules`
                  : 'pf1e.sqlite: not mounted (drop into data/)'}
              </span>
            </>
          ) : (
            <span className="rounded-full bg-rose-950/70 px-2.5 py-1 text-rose-300 ring-1 ring-rose-700/50">
              {error ? `Server Offline (${error})` : 'Connecting to local server...'}
            </span>
          )}
        </div>
      </header>

      {/* Docked Tabletop Workspace Shell */}
      <div className="flex min-h-0 flex-1">
        {/* Left Dock */}
        <aside className="flex w-72 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60">
          <div className="flex border-b border-slate-800">
            {LEFT_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setLeftTab(tab)}
                className={`flex-1 px-2 py-2 text-xs font-medium transition ${
                  leftTab === tab
                    ? 'border-b-2 border-amber-400 bg-slate-800/70 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto p-3 text-xs text-slate-300">
            <p className="font-semibold text-slate-100">{leftTab}</p>
            <p className="mt-2 leading-relaxed text-slate-400">
              Docked panel ready for live unread update badges, click-to-jump diffs, and Phase 3
              interactive controls.
            </p>
          </div>
        </aside>

        {/* Center 2D Viewport Placeholder */}
        <main className="flex min-w-0 flex-1 flex-col items-center justify-center bg-slate-950 p-6">
          <div className="max-w-lg rounded-xl border border-slate-800 bg-slate-900/70 p-6 text-center shadow-xl">
            <h1 className="text-lg font-semibold text-amber-300">Phase 0 Foundation Initialized</h1>
            <p className="mt-2 text-sm text-slate-300">
              Clean All-TypeScript + Dual Local SQLite monorepo verified. PixiJS v8 2D battlemap and
              SVG Overland Hex Atlas mount here in Phase 3.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-2 text-left text-xs text-slate-400">
              <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="font-medium text-slate-200">Golden Fixture</div>
                <div className="mt-0.5">Dexter Nightshade (.por + avatar + bio)</div>
              </div>
              <div className="rounded border border-slate-800 bg-slate-950/60 p-2.5">
                <div className="font-medium text-slate-200">PF1e Light Presets</div>
                <div className="mt-0.5">{PF1E_LIGHT_PRESETS.length} canonical sources loaded</div>
              </div>
            </div>
          </div>
        </main>

        {/* Right Dock */}
        <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/60">
          <div className="flex border-b border-slate-800">
            {RIGHT_TABS.map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setRightTab(tab)}
                className={`flex-1 px-2 py-2 text-xs font-medium transition ${
                  rightTab === tab
                    ? 'border-b-2 border-amber-400 bg-slate-800/70 text-amber-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
          <div className="flex-1 overflow-y-auto p-3 text-xs text-slate-300">
            <p className="font-semibold text-slate-100">{rightTab}</p>
            <p className="mt-2 leading-relaxed text-slate-400">
              {rightTab === 'Character' &&
                'Interactive PF1e live character sheet (1 primary PC + autonomous companions/minions) mounts in Phase 3.'}
              {rightTab === 'Party Gear' &&
                'Containers (Bag of Holding I, Bandolier, Horse Saddlebags), Shared Party Stash & Loot Claim Drawer mount in Phase 3.'}
              {rightTab === 'Chat & Voice' &&
                'Voice STT (push-to-talk / hands-free) + per-NPC TTS audio queue + MCP AI GM narration feed mount in Phases 3–4.'}
            </p>
          </div>
        </aside>
      </div>
    </div>
  );
}
