import type { Actor } from '@aigm/domain';
import { maxHpBreakdown } from '@aigm/rules-pf1e';
import { type ReactNode, useState } from 'react';

export interface HpControls {
  onModifyHp: (actorId: string, delta: number, reason: string) => void;
  onSetHp: (actorId: string, field: 'hpCurrent' | 'hpTemp', value: number) => Promise<boolean>;
}

function HpInput({
  actor,
  field,
  onSetHp,
}: Pick<HpControls, 'onSetHp'> & {
  actor: Actor;
  field: 'hpCurrent' | 'hpTemp';
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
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
      setError(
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
    <label className="flex min-w-0 flex-col items-center gap-1 text-[10px] text-slate-400">
      {label}
      <input
        type="text"
        inputMode={current ? 'text' : 'numeric'}
        aria-label={label}
        value={draft ?? String(value)}
        className={`h-8 w-full min-w-0 rounded border border-slate-700 bg-slate-950 px-1 text-center font-mono text-sm font-bold focus:border-amber-400 focus:outline-none ${current ? (value <= 0 ? 'text-rose-300' : 'text-emerald-300') : 'text-sky-300'}`}
        onFocus={(e) => {
          e.target.select();
          setError('');
        }}
        onChange={(e) => {
          setDraft(e.target.value);
          setError('');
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
            setError('');
          }
        }}
      />
      {error && (
        <span role="alert" className="text-rose-300">
          {error}
        </span>
      )}
    </label>
  );
}

export function HitPoints({
  actor,
  onModifyHp,
  onSetHp,
  expanded,
  onToggle,
  children,
}: HpControls & { actor: Actor; expanded: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <section
      aria-label="Hit Points"
      className="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2"
    >
      <h3 className="text-xs font-semibold text-slate-200">Hit Points</h3>
      <div className="grid grid-cols-[2rem_1.15fr_2rem_1fr_1fr] items-start gap-1.5">
        <button
          type="button"
          aria-label="Decrease HP"
          title="Apply 1 damage"
          onClick={() => onModifyHp(actor.id, -1, 'Damage')}
          className="mt-[19px] size-8 rounded bg-rose-900/50 text-lg font-semibold text-rose-200 hover:bg-rose-800"
        >
          −
        </button>
        <HpInput actor={actor} field="hpCurrent" onSetHp={onSetHp} />
        <button
          type="button"
          aria-label="Increase HP"
          title="Heal 1 HP"
          disabled={actor.hpCurrent >= actor.hpMax}
          onClick={() => onModifyHp(actor.id, 1, 'Heal')}
          className="mt-[19px] size-8 rounded bg-emerald-900/60 text-lg font-semibold text-emerald-200 hover:bg-emerald-800 disabled:opacity-50"
        >
          +
        </button>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={onToggle}
          title="Show or hide maximum HP breakdown"
          className="text-center text-[10px] text-slate-400"
        >
          Max HP
          <span
            className={`mt-1 block h-8 rounded border font-mono text-sm font-bold leading-[30px] text-slate-100 transition ${expanded ? 'border-amber-400 bg-amber-950/30' : 'border-slate-800 hover:border-slate-600'}`}
          >
            {actor.hpMax}
          </span>
        </button>
        <HpInput actor={actor} field="hpTemp" onSetHp={onSetHp} />
      </div>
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
