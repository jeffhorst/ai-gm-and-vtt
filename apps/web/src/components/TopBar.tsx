import { useEffect, useRef, useState } from 'react';

interface TopBarProps {
  readonly campaignName: string;
  readonly wsConnected: boolean;
  readonly centerView: 'map' | 'atlas';
  readonly isSharedMode: boolean;
  readonly isGm: boolean;
  readonly perspective: 'gm' | 'player';
  readonly primaryPcShortName: string;
  readonly diceMode: 'digital' | 'physical';
  readonly hasState: boolean;
  readonly leftDockOpen: boolean;
  readonly rightDockOpen: boolean;
  readonly onToggleLeftDock: () => void;
  readonly onToggleRightDock: () => void;
  readonly onSelectCenterView: (view: 'map' | 'atlas') => void;
  readonly onTogglePerspective: (next: 'gm' | 'player') => void;
  readonly onToggleDiceMode: () => void;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly onOpenPorImport: () => void;
  readonly onOpenModules: () => void;
  readonly onOpenMapUpload: () => void;
  readonly onSeedDemo: () => void;
  readonly onSignOut: () => void;
}

export function TopBar(props: TopBarProps) {
  const {
    campaignName,
    wsConnected,
    centerView,
    isSharedMode,
    isGm,
    perspective,
    primaryPcShortName,
    diceMode,
    hasState,
    leftDockOpen,
    rightDockOpen,
    onToggleLeftDock,
    onToggleRightDock,
    onSelectCenterView,
    onTogglePerspective,
    onToggleDiceMode,
    onUndo,
    onRedo,
    onOpenPorImport,
    onOpenModules,
    onOpenMapUpload,
    onSeedDemo,
    onSignOut,
  } = props;

  const [toolsOpen, setToolsOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!toolsOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setToolsOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setToolsOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [toolsOpen]);

  return (
    <header className="app-header flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3 py-1.5 text-xs">
      {/* Left: Dock toggle + Brand + Campaign + Live status */}
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleLeftDock}
          aria-pressed={leftDockOpen}
          title={leftDockOpen ? 'Collapse left panel' : 'Expand left panel'}
          className={`hidden rounded px-1.5 py-1 text-[11px] transition xl:inline-flex ${
            leftDockOpen
              ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40'
          }`}
        >
          ◧
        </button>
        <span className="shrink-0 font-bold tracking-tight text-amber-300">AI GM &amp; VTT</span>
        <span className="hidden text-slate-600 sm:inline">/</span>
        <span className="max-w-xs truncate font-medium text-slate-200">{campaignName}</span>
        <span
          aria-live="polite"
          className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
            wsConnected
              ? 'bg-emerald-950/80 text-emerald-300 ring-1 ring-emerald-500/40'
              : 'bg-slate-800 text-slate-400'
          }`}
        >
          {wsConnected ? '● Live' : '○ Offline'}
        </span>
      </div>

      {/* Center: Battlemap vs Overland Hex Atlas */}
      <div className="flex items-center gap-1 rounded-lg bg-slate-950 p-0.5">
        <button
          type="button"
          onClick={() => onSelectCenterView('map')}
          className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
            centerView === 'map' ? 'bg-amber-500 text-slate-950' : 'text-slate-300 hover:text-white'
          }`}
        >
          2D Battlemap
        </button>
        <button
          type="button"
          onClick={() => onSelectCenterView('atlas')}
          className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
            centerView === 'atlas'
              ? 'bg-amber-500 text-slate-950'
              : 'text-slate-300 hover:text-white'
          }`}
        >
          Overland Atlas
        </button>
      </div>

      {/* Right: Perspective, Dice Mode, Undo/Redo, GM Tools dropdown, Right Dock toggle */}
      <div className="flex flex-wrap items-center gap-1.5">
        {isSharedMode && (
          <button
            type="button"
            onClick={onSignOut}
            className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
          >
            Sign out
          </button>
        )}

        <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
          <button
            type="button"
            disabled={!isGm}
            onClick={() => onTogglePerspective('gm')}
            className={`rounded px-2 py-0.5 font-medium transition ${
              perspective === 'gm'
                ? 'bg-amber-500/25 text-amber-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            GM
          </button>
          <button
            type="button"
            onClick={() => onTogglePerspective('player')}
            className={`rounded px-2 py-0.5 font-medium transition ${
              perspective === 'player'
                ? 'bg-sky-500/25 text-sky-200'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {primaryPcShortName}
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleDiceMode}
          className={`rounded px-2 py-1 text-[11px] font-medium transition ${
            diceMode === 'physical'
              ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/60'
              : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
          }`}
          title="Switch between 1-click Digital Dice and Physical Die-Face entry"
        >
          {diceMode === 'physical' ? '🎲 Physical' : '🎲 Digital'}
        </button>

        {perspective === 'gm' && (
          <>
            <div className="flex items-center overflow-hidden rounded bg-slate-800 text-[11px]">
              <button
                type="button"
                onClick={onUndo}
                className="px-2 py-1 text-slate-300 hover:bg-slate-700"
                title="Undo last command"
              >
                ↶
              </button>
              <button
                type="button"
                onClick={onRedo}
                className="border-l border-slate-700 px-2 py-1 text-slate-300 hover:bg-slate-700"
                title="Redo"
              >
                ↷
              </button>
            </div>

            <div ref={menuRef} className="relative">
              <button
                type="button"
                aria-expanded={toolsOpen}
                onClick={() => setToolsOpen((v) => !v)}
                className={`rounded px-2.5 py-1 text-[11px] font-medium transition ${
                  toolsOpen
                    ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-400/50'
                    : 'bg-slate-800 text-amber-200 hover:bg-slate-700'
                }`}
              >
                GM Tools
              </button>
              {toolsOpen && (
                <div className="absolute right-0 z-40 mt-1.5 w-44 rounded-lg border border-slate-700 bg-slate-900 p-1 shadow-xl">
                  <button
                    type="button"
                    onClick={() => {
                      menuRef.current?.querySelector('button')?.focus();
                      setToolsOpen(false);
                      onOpenPorImport();
                    }}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-[11px] text-slate-200 hover:bg-slate-800"
                  >
                    <span>Import Hero Lab (.por)</span>
                  </button>
                  {isGm && hasState && (
                    <button
                      type="button"
                      onClick={() => {
                        menuRef.current?.querySelector('button')?.focus();
                        setToolsOpen(false);
                        onOpenModules();
                      }}
                      className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-[11px] text-slate-200 hover:bg-slate-800"
                    >
                      <span>Modules &amp; Forge</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      menuRef.current?.querySelector('button')?.focus();
                      setToolsOpen(false);
                      onOpenMapUpload();
                    }}
                    className="flex w-full items-center justify-between rounded px-2.5 py-1.5 text-left text-[11px] text-slate-200 hover:bg-slate-800"
                  >
                    <span>Upload Battlemap</span>
                  </button>
                  {!hasState && (
                    <button
                      type="button"
                      onClick={() => {
                        menuRef.current?.querySelector('button')?.focus();
                        setToolsOpen(false);
                        onSeedDemo();
                      }}
                      className="mt-0.5 flex w-full items-center justify-between rounded bg-amber-500/20 px-2.5 py-1.5 text-left text-[11px] font-semibold text-amber-200 hover:bg-amber-500/30"
                    >
                      <span>Load Demo Campaign</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        <button
          type="button"
          onClick={onToggleRightDock}
          aria-pressed={rightDockOpen}
          title={rightDockOpen ? 'Collapse right panel' : 'Expand right panel'}
          className={`hidden rounded px-1.5 py-1 text-[11px] transition xl:inline-flex ${
            rightDockOpen
              ? 'bg-slate-800 text-slate-200 hover:bg-slate-700'
              : 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/40'
          }`}
        >
          ◨
        </button>
      </div>
    </header>
  );
}
