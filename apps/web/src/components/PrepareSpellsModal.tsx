import type { Actor, SpellEntry } from '@aigm/domain';
import { useEffect, useMemo, useState } from 'react';
import { getDailySpellSlotBudgets, getSpecialistSchoolInfo } from '../lib/arcane-schools.js';
import { Modal } from './Modal.js';
import { SpellEntryDialog } from './SpellEntryDialog.js';

interface PrepareSpellsModalProps {
  readonly open: boolean;
  readonly actor: Actor;
  readonly onClose: () => void;
  readonly onSave: (actor: Actor, spellsPrepared: readonly SpellEntry[]) => Promise<boolean>;
}

function spellKey(level: number, name: string): string {
  return `${level}:${name.trim().toLowerCase()}`;
}

function collectAvailableSpells(actor: Actor): SpellEntry[] {
  const byKey = new Map<string, SpellEntry>();
  const add = (sp: SpellEntry) => {
    const key = spellKey(sp.level, sp.name);
    const existing = byKey.get(key);
    if (
      !existing ||
      (!existing.compendiumSlug && sp.compendiumSlug) ||
      (!existing.school && sp.school)
    ) {
      byKey.set(key, sp);
    }
  };
  for (const book of actor.spellbooks ?? []) {
    for (const sp of book.spells) add(sp);
  }
  for (const sp of actor.spellsKnown) add(sp);
  for (const sp of actor.spellsPrepared) add(sp);
  return [...byKey.values()].sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

function initialCountsFromPrepared(actor: Actor): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const sp of actor.spellsPrepared) {
    const key = spellKey(sp.level, sp.name);
    const qty = sp.unlimited ? 1 : Math.max(1, sp.castsLeft);
    counts[key] = (counts[key] ?? 0) + qty;
  }
  return counts;
}

function isSchoolMatch(spellSchool: string, targetSchool: string): boolean {
  if (!spellSchool || !targetSchool) return false;
  return spellSchool.toLowerCase().includes(targetSchool.toLowerCase());
}

export function PrepareSpellsModal({ open, actor, onClose, onSave }: PrepareSpellsModalProps) {
  const [counts, setCounts] = useState<Record<string, number>>(() =>
    initialCountsFromPrepared(actor),
  );
  const [saving, setSaving] = useState(false);
  const [preview, setPreview] = useState<SpellEntry | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCounts(initialCountsFromPrepared(actor));
      setPreview(null);
      setError(null);
    }
  }, [open, actor]);

  const specialist = useMemo(() => getSpecialistSchoolInfo(actor), [actor]);
  const specialistSchool = specialist?.school ?? null;
  const oppositionSchools = useMemo(
    () => actor.oppositionSchools.map((s) => s.trim().toLowerCase()).filter(Boolean),
    [actor.oppositionSchools],
  );
  const budgets = useMemo(
    () => getDailySpellSlotBudgets(actor, Boolean(specialistSchool)),
    [actor, specialistSchool],
  );
  const availableSpells = useMemo(() => collectAvailableSpells(actor), [actor]);

  if (!open) return null;

  const isOpposed = (sp: SpellEntry) =>
    sp.level > 0 && oppositionSchools.some((opp) => isSchoolMatch(sp.school, opp));

  const isSpecialist = (sp: SpellEntry) =>
    sp.level > 0 && Boolean(specialistSchool && isSchoolMatch(sp.school, specialistSchool));

  const computeLevelUsage = (level: number, schoolSlots: number) => {
    const levelSpells = availableSpells.filter((s) => s.level === level);
    let specialistCount = 0;
    let generalUsed = 0;

    for (const sp of levelSpells) {
      const qty = counts[spellKey(sp.level, sp.name)] ?? 0;
      if (qty <= 0) continue;
      if (level === 0) {
        generalUsed += qty;
      } else if (isSpecialist(sp)) {
        specialistCount += qty;
      } else if (isOpposed(sp)) {
        generalUsed += qty * 2;
      } else {
        generalUsed += qty;
      }
    }

    const schoolUsed = Math.min(schoolSlots, specialistCount);
    const overflowSpecialist = Math.max(0, specialistCount - schoolSlots);
    generalUsed += overflowSpecialist;

    return { generalUsed, schoolUsed };
  };

  const canIncrement = (sp: SpellEntry, generalSlots: number, schoolSlots: number): boolean => {
    const key = spellKey(sp.level, sp.name);
    const currentQty = counts[key] ?? 0;
    if (sp.level === 0 && currentQty >= 1) return false;
    const { generalUsed, schoolUsed } = computeLevelUsage(sp.level, schoolSlots);
    if (sp.level === 0) return generalUsed + 1 <= generalSlots;
    if (isSpecialist(sp)) {
      if (schoolUsed < schoolSlots) return true;
      return generalUsed + 1 <= generalSlots;
    }
    const cost = isOpposed(sp) ? 2 : 1;
    return generalUsed + cost <= generalSlots;
  };

  const adjustCount = (sp: SpellEntry, delta: -1 | 1) => {
    const key = spellKey(sp.level, sp.name);
    setCounts((prev) => {
      const next = Math.max(0, (prev[key] ?? 0) + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[key];
        return copy;
      }
      return { ...prev, [key]: next };
    });
  };

  const handleApply = async () => {
    setSaving(true);
    setError(null);
    try {
      const nextPrepared: SpellEntry[] = [];
      for (const sp of availableSpells) {
        const qty = counts[spellKey(sp.level, sp.name)] ?? 0;
        if (qty <= 0) continue;
        nextPrepared.push({
          ...sp,
          id: `${actor.id}-prep-${sp.level}-${sp.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
          castsLeft: sp.level === 0 ? 1 : qty,
          unlimited: sp.level === 0,
        });
      }
      const ok = await onSave(actor, nextPrepared);
      if (ok) onClose();
      else setError('Could not save prepared spells.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal title={`${actor.name} · Prepare Spells`} busy={saving} onDismiss={onClose}>
        <div className="mx-auto flex max-h-[85vh] w-full max-w-xl flex-col gap-3 rounded-xl border border-slate-700 bg-slate-900 p-4 text-xs text-slate-100 shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-slate-800 pb-2">
            <div>
              <h2 className="text-sm font-bold text-purple-200">{actor.name} · Prepare Spells</h2>
              <p className="text-[11px] text-slate-400">
                Choose today&apos;s memorized spells from your spellbooks. Leave slots open if
                desired.
              </p>
            </div>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCounts(initialCountsFromPrepared(actor))}
                className="rounded bg-slate-800 px-2 py-1 text-[10px] text-amber-200 hover:bg-slate-700"
                title="Reset to currently prepared spells at full casts"
              >
                Refill Current
              </button>
              <button
                type="button"
                onClick={() => setCounts({})}
                className="rounded bg-slate-800 px-2 py-1 text-[10px] text-slate-300 hover:bg-slate-700"
              >
                Clear All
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

          {/* Spell Level Buckets */}
          <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
            <div className="flex flex-col gap-2.5">
              {budgets.map((b) => {
                const levelSpells = availableSpells.filter((s) => s.level === b.level);
                const { generalUsed, schoolUsed } = computeLevelUsage(b.level, b.schoolSlots);
                const generalOver = generalUsed > b.generalSlots;
                const label = b.level === 0 ? 'Level 0 (Cantrips)' : `Level ${b.level} Spells`;

                return (
                  <section
                    key={b.level}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-2.5"
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-1.5">
                      <h3 className="font-semibold text-purple-200">{label}</h3>
                      <div className="flex items-center gap-2 font-mono text-[10px]">
                        <span
                          className={generalOver ? 'font-bold text-rose-300' : 'text-slate-300'}
                        >
                          {b.level === 0 ? 'Cantrips' : 'General'}: {generalUsed} / {b.generalSlots}
                        </span>
                        {b.schoolSlots > 0 && specialistSchool && (
                          <span className="rounded bg-purple-900/50 px-1.5 py-0.5 text-purple-200">
                            {specialistSchool}: {schoolUsed} / {b.schoolSlots}
                          </span>
                        )}
                      </div>
                    </div>

                    {levelSpells.length === 0 ? (
                      <p className="text-[11px] text-slate-500">
                        No level {b.level} spells in your spellbook yet. Open Spellbook(s) to add
                        spells.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-1">
                        {levelSpells.map((sp) => {
                          const key = spellKey(sp.level, sp.name);
                          const qty = counts[key] ?? 0;
                          const opposed = isOpposed(sp);
                          const spec = isSpecialist(sp);
                          const allowPlus = canIncrement(sp, b.generalSlots, b.schoolSlots);

                          return (
                            <div
                              key={key}
                              className={`flex items-center justify-between gap-2 rounded pr-2 transition ${
                                qty > 0
                                  ? 'bg-purple-950/40 ring-1 ring-purple-500/40'
                                  : 'bg-slate-900/70'
                              }`}
                            >
                              <button
                                type="button"
                                aria-label={`View spell entry for ${sp.name}`}
                                aria-haspopup="dialog"
                                onClick={() => setPreview(sp)}
                                className="flex min-w-0 flex-1 items-center gap-1.5 rounded px-2 py-2 text-left hover:bg-purple-900/40 focus-visible:ring-2 focus-visible:ring-purple-400"
                              >
                                <span className="flex flex-wrap items-center gap-1.5">
                                  <span
                                    className={`font-medium ${qty > 0 ? 'text-purple-100' : 'text-slate-200'}`}
                                  >
                                    {sp.name}
                                  </span>
                                  {sp.school && (
                                    <span className="text-[10px] text-slate-400">
                                      ({sp.school})
                                    </span>
                                  )}
                                  {spec && (
                                    <span className="rounded bg-purple-900/60 px-1 py-0.5 text-[10px] text-purple-200">
                                      School
                                    </span>
                                  )}
                                  {opposed && (
                                    <span className="rounded bg-rose-950/70 px-1 py-0.5 text-[10px] text-rose-200">
                                      2 slots
                                    </span>
                                  )}
                                </span>
                                <span aria-hidden="true" className="ml-auto text-purple-300">
                                  ›
                                </span>
                              </button>

                              <div className="flex shrink-0 items-center gap-1">
                                <button
                                  type="button"
                                  disabled={qty <= 0}
                                  aria-label={`Unprepare ${sp.name}`}
                                  onClick={() => adjustCount(sp, -1)}
                                  className="flex h-6 w-6 items-center justify-center rounded bg-slate-800 font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                                >
                                  −
                                </button>
                                <span className="w-5 text-center font-mono text-xs font-bold text-amber-200">
                                  {qty}
                                </span>
                                <button
                                  type="button"
                                  disabled={!allowPlus}
                                  aria-label={`Prepare ${sp.name}`}
                                  onClick={() => adjustCount(sp, 1)}
                                  className="flex h-6 w-6 items-center justify-center rounded bg-purple-700/80 font-bold text-white hover:bg-purple-600 disabled:opacity-30"
                                >
                                  +
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </section>
                );
              })}
            </div>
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
              onClick={() => void handleApply()}
              className="rounded bg-purple-600 px-3 py-1.5 font-semibold text-white hover:bg-purple-500 disabled:opacity-50"
            >
              {saving ? 'Applying…' : 'Apply Preparation'}
            </button>
          </div>
        </div>
      </Modal>
      {preview && <SpellEntryDialog spell={preview} onClose={() => setPreview(null)} />}
    </>
  );
}
