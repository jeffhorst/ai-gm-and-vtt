import type { Actor, CombatEncounter, Token } from '@aigm/domain';
import { useState } from 'react';
import { fieldSurface } from './panel-styles.js';

const COMMON_CONDITIONS = [
  'shaken',
  'frightened',
  'flat-footed',
  'prone',
  'sickened',
  'entangled',
  'blinded',
  'dazed',
  'staggered',
] as const;

interface CombatTrackerPanelProps {
  readonly combat: CombatEncounter | null;
  readonly sceneId: string | null;
  readonly sceneTokens: readonly Token[];
  readonly actors: Readonly<Record<string, Actor>>;
  readonly perspective: 'gm' | 'player';
  readonly onStartCombat: () => void;
  readonly onAdvanceTurn: (combatId: string) => void;
  readonly onEndCombat: (combatId: string) => void;
  readonly onSelectToken: (tokenId: string | null) => void;
  readonly onModifyHp: (actorId: string, delta: number, reason: string) => void;
  readonly onAddCondition: (actorId: string, name: string, rounds: number | null) => void;
  readonly onRemoveCondition: (actorId: string, conditionId: string) => void;
  readonly onRestParty: (hours: number) => Promise<void>;
}

export function CombatTrackerPanel(props: CombatTrackerPanelProps) {
  const {
    combat,
    sceneId,
    sceneTokens,
    actors,
    perspective,
    onStartCombat,
    onAdvanceTurn,
    onEndCombat,
    onSelectToken,
    onModifyHp,
    onAddCondition,
    onRemoveCondition,
    onRestParty,
  } = props;

  const [condChoice, setCondChoice] = useState<string>('shaken');
  const [condRounds, setCondRounds] = useState<string>('2');

  const campCard = perspective === 'gm' && (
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
  );

  if (!combat || !combat.active) {
    return (
      <div className="flex flex-col gap-2 text-xs">
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3 text-center">
          <p className="text-slate-300">No active combat encounter on this map.</p>
          <p className="mt-1 text-[11px] text-slate-500">
            {sceneTokens.length} tokens in active scene ready for initiative.
          </p>
          {perspective === 'gm' && (
            <button
              type="button"
              disabled={!sceneId || sceneTokens.length === 0}
              onClick={onStartCombat}
              className="mt-2.5 rounded-md bg-amber-500 px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
            >
              Roll Initiative & Start Combat
            </button>
          )}
        </div>
        {campCard}
      </div>
    );
  }

  const activeCombatant = combat.combatants[combat.turnIndex] ?? null;

  return (
    <div className="flex flex-col gap-2 text-xs">
      {/* Round & Controls Header */}
      <div className="flex items-center justify-between rounded-lg border border-amber-500/40 bg-amber-950/20 px-2.5 py-2">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
            Round {combat.round}
          </div>
          <div className="font-bold text-slate-100">Turn: {activeCombatant?.name ?? '—'}</div>
        </div>
        {perspective === 'gm' && (
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onAdvanceTurn(combat.id)}
              className="rounded bg-amber-500 px-2.5 py-1 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
            >
              Next Turn →
            </button>
            <button
              type="button"
              onClick={() => onEndCombat(combat.id)}
              className="rounded bg-slate-800 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-950"
            >
              End
            </button>
          </div>
        )}
      </div>

      {/* Quick Condition Controls (GM) */}
      {perspective === 'gm' && (
        <div className="flex items-center gap-1 rounded border border-slate-800 bg-slate-900/60 p-1.5 text-[10px]">
          <span className="text-slate-400">Apply:</span>
          <select
            aria-label="Condition to apply"
            value={condChoice}
            onChange={(e) => setCondChoice(e.target.value)}
            className={`flex-1 ${fieldSurface} px-1.5 py-0.5 text-slate-200`}
          >
            {COMMON_CONDITIONS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <input
            type="number"
            min={0}
            max={20}
            value={condRounds}
            onChange={(e) => setCondRounds(e.target.value)}
            className={`w-10 ${fieldSurface} px-1 py-0.5 text-center text-slate-200`}
            title="Duration in rounds (0 = indefinite)"
          />
          <span className="text-slate-500">r</span>
        </div>
      )}

      {/* Initiative Order List */}
      <div className="flex flex-col gap-1.5">
        {combat.combatants.map((c, idx) => {
          const actor = actors[c.actorId];
          const isActive = idx === combat.turnIndex;
          return (
            <div
              key={c.id}
              className={`rounded-lg border p-2 transition ${
                isActive
                  ? 'border-amber-400 bg-amber-950/30 shadow-sm'
                  : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => c.tokenId && onSelectToken(c.tokenId)}
                  className="flex items-center gap-2 text-left"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-800 font-mono text-[11px] font-bold text-amber-300">
                    {c.initiative}
                  </span>
                  <div>
                    <div className="font-semibold text-slate-100">
                      {c.name}
                      {isActive && (
                        <span className="ml-1.5 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-bold text-amber-200">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    {actor && (
                      <div className="text-[10px] text-slate-400">
                        HP {actor.hpCurrent}/{actor.hpMax} • AC {actor.ac.normal}
                      </div>
                    )}
                  </div>
                </button>

                {perspective === 'gm' && actor && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onModifyHp(actor.id, -2, 'Combat hit')}
                      className="rounded bg-rose-900/70 px-1.5 py-0.5 text-[10px] text-rose-200 hover:bg-rose-800"
                    >
                      -2
                    </button>
                    <button
                      type="button"
                      onClick={() => onModifyHp(actor.id, 2, 'Heal')}
                      className="rounded bg-emerald-900/70 px-1.5 py-0.5 text-[10px] text-emerald-200 hover:bg-emerald-800"
                    >
                      +2
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const r = Number.parseInt(condRounds, 10);
                        onAddCondition(
                          actor.id,
                          condChoice,
                          Number.isFinite(r) && r > 0 ? r : null,
                        );
                      }}
                      className="rounded bg-purple-900/70 px-1.5 py-0.5 text-[10px] text-purple-200 hover:bg-purple-800"
                      title={`Apply ${condChoice}`}
                    >
                      +{condChoice.slice(0, 4)}
                    </button>
                  </div>
                )}
              </div>

              {actor && actor.conditions.length > 0 && (
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {actor.conditions.map((cond) => (
                    <span
                      key={cond.id}
                      className="inline-flex items-center gap-1 rounded bg-rose-950/70 px-1.5 py-0.5 text-[10px] text-rose-200"
                    >
                      {cond.name}
                      {cond.remainingRounds !== null ? ` (${cond.remainingRounds}r)` : ''}
                      {perspective === 'gm' && (
                        <button
                          type="button"
                          onClick={() => onRemoveCondition(actor.id, cond.id)}
                          className="text-rose-400 hover:text-white"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {campCard}
    </div>
  );
}
