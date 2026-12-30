import type { Actor } from '@aigm/domain';
import { maxHpBreakdown } from '@aigm/rules-pf1e';
import { type ReactNode, useState } from 'react';
import { cardSurface, sectionHeader } from './panel-styles.js';

export interface HpControls {
  onModifyHp: (actorId: string, delta: number, reason: string) => void;
  onSetHp: (actorId: string, field: 'hpCurrent' | 'hpTemp', value: number) => Promise<boolean>;
}

function HpField({
  actor,
  field,
  onSetHp,
  onError,
}: Pick<HpControls, 'onSetHp'> & {
  actor: Actor;
  field: 'hpCurrent' | 'hpTemp';
  onError: (msg: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = actor[field] ?? 0;
  const current = field === 'hpCurrent';
  const label = current ? 'Current HP' : 'Temp HP';

  async function commit() {
    if (draft === null) return;
    const n = Number(draft);
    if (
      !/^-?\d+$/.test(draft.trim()) ||
      !Number.isSafeInteger(n) ||
      (current ? n > actor.hpMax : n < 0)
    ) {
      onError(
        current
          ? `Enter a whole number up to ${actor.hpMax}.`
          : 'Enter zero or a positive whole number.',
      );
      setDraft(null);
      return;
    }
    if (n !== value) await onSetHp(actor.id, field, n);
    setDraft((text) => (text === draft ? null : text));
  }

  return (
    <input
      id={`${actor.id}-${field}`}
      type="text"
      inputMode={current ? 'text' : 'numeric'}
      aria-label={label}
      value={draft ?? String(value)}
      className={`h-8 w-full min-w-0 rounded border border-slate-700 bg-slate-950 px-1 text-center font-mono text-sm font-bold focus:border-amber-400 focus:outline-none ${
        current ? (value <= 0 ? 'text-rose-300' : 'text-emerald-300') : 'text-sky-300'
      }`}
      onFocus={(e) => {
        e.target.select();
        onError('');
      }}
      onChange={(e) => {
        setDraft(e.target.value);
        onError('');
      }}
      onBlur={() => void commit()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === 'Escape') {
          e.preventDefault();
          setDraft(null);
          onError('');
        }
      }}
    />
  );
}

export function HitPoints({
  actor,
  effectiveHpMax,
  onModifyHp,
  onSetHp,
  expanded,
  onToggle,
  headerAction,
  modifierDrawer,
  children,
}: HpControls & {
  actor: Actor;
  effectiveHpMax?: number;
  expanded: boolean;
  onToggle: () => void;
  headerAction?: ReactNode;
  modifierDrawer?: ReactNode;
  children: ReactNode;
}) {
  const [error, setError] = useState('');
  const maxHpDisplay = effectiveHpMax ?? actor.hpMax;

  return (
    <section aria-label="Hit Points" className={`flex flex-col gap-1.5 ${cardSurface}`}>
      <div className={`flex items-center justify-between gap-2 ${sectionHeader}`}>
        <h3>Hit Points</h3>
        {headerAction}
      </div>
      {modifierDrawer}
      <div className="grid grid-cols-[2rem_1.15fr_2rem_1fr_1fr] items-stretch gap-x-1.5 gap-y-1">
        {/* Row 1: Aligned single-line labels */}
        <span aria-hidden="true" />
        <label
          htmlFor={`${actor.id}-hpCurrent`}
          className="whitespace-nowrap text-center text-[10px] text-slate-400"
        >
          Current HP
        </label>
        <span aria-hidden="true" />
        <span className="whitespace-nowrap text-center text-[10px] text-slate-400">Max HP</span>
        <label
          htmlFor={`${actor.id}-hpTemp`}
          className="whitespace-nowrap text-center text-[10px] text-slate-400"
        >
          Temp HP
        </label>

        {/* Row 2: Identical h-8 boxes aligned across the grid row */}
        <button
          type="button"
          aria-label="Decrease HP"
          title="Apply 1 damage"
          onClick={() => onModifyHp(actor.id, -1, 'Damage')}
          className="flex h-8 w-full items-center justify-center rounded border border-rose-800/60 bg-rose-900/50 text-base font-semibold leading-none text-rose-200 transition hover:bg-rose-800"
        >
          −
        </button>
        <HpField actor={actor} field="hpCurrent" onSetHp={onSetHp} onError={setError} />
        <button
          type="button"
          aria-label="Increase HP"
          title="Heal 1 HP"
          disabled={actor.hpCurrent >= maxHpDisplay}
          onClick={() => onModifyHp(actor.id, 1, 'Heal')}
          className="flex h-8 w-full items-center justify-center rounded border border-emerald-800/60 bg-emerald-900/60 text-base font-semibold leading-none text-emerald-200 transition hover:bg-emerald-800 disabled:opacity-50"
        >
          +
        </button>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          title="Show or hide maximum HP breakdown"
          className={`flex h-8 w-full items-center justify-center rounded border font-mono text-sm font-bold text-slate-100 transition ${
            expanded
              ? 'border-amber-400 bg-amber-950/30'
              : 'border-slate-800 bg-slate-950/60 hover:border-slate-600'
          }`}
        >
          {maxHpDisplay}
        </button>
        <HpField actor={actor} field="hpTemp" onSetHp={onSetHp} onError={setError} />
      </div>
      {error && (
        <span role="alert" className="text-[10px] text-rose-300">
          {error}
        </span>
      )}
      {expanded && children}
    </section>
  );
}

export function MaxHpTerms({ actor }: { actor: Actor }) {
  const { rolls, con, constitution, favored, other, complete } = maxHpBreakdown(actor);
  const signed = (n: number) => (n >= 0 ? `+${n}` : String(n));
  return (
    <>
      {rolls.map(({ level, roll }) => (
        <div key={level} className="flex justify-between">
          <span>Level {level} HP roll</span>
          <span className="font-mono">{roll}</span>
        </div>
      ))}
      {!complete && <span className="text-slate-400">Some HP rolls are not recorded.</span>}
      <div className="flex justify-between">
        <span>
          Constitution ({signed(con)} × {actor.level})
        </span>
        <span className="font-mono">{signed(constitution)}</span>
      </div>
      <div className="flex justify-between">
        <span>Favored class bonus</span>
        <span className="font-mono">
          {favored === undefined ? 'Not recorded' : signed(favored)}
        </span>
      </div>
      {other !== 0 && (
        <div className="flex justify-between">
          <span>{favored === undefined ? 'Unattributed HP' : 'Other adjustments'}</span>
          <span className="font-mono">{signed(other)}</span>
        </div>
      )}
    </>
  );
}
