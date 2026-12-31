import type {
  Actor,
  AttackEntry,
  AttackModifier,
  InventoryItem,
  PendingRollRequest,
} from '@aigm/domain';
import {
  type EffectiveActorStats,
  type EffectiveStatBreakdown,
  computeEffectiveAttack,
} from '@aigm/rules-pf1e';
import { type ReactNode, useMemo, useState } from 'react';

function formatMod(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function formatBreakdownTooltip(label: string, breakdown: EffectiveStatBreakdown): string {
  const parts = breakdown.terms
    .filter((t) => t.applied)
    .map((t) => `${t.label} ${formatMod(t.value)} (${t.bonusType})`);
  return `${label} = ${breakdown.total}\n${parts.join('\n')}`;
}

function summarizeModifier(mod: AttackModifier): string {
  const parts: string[] = [];
  if (mod.attackBonus !== 0) parts.push(`${formatMod(mod.attackBonus)} atk`);
  if (mod.damageBonus !== 0) parts.push(`${formatMod(mod.damageBonus)} dmg`);
  if (mod.damageDice.trim()) {
    parts.push(`+${mod.damageDice.trim()}${mod.damageType ? ` ${mod.damageType}` : ''}`);
  }
  return parts.join(' / ');
}

interface AttackDraft {
  id: string | null;
  name: string;
  kind: AttackEntry['kind'];
  attackBonus: string;
  damage: string;
  crit: string;
  damageType: string;
  modifiers: AttackModifier[];
}

interface ModifierDraft {
  label: string;
  attackBonus: string;
  damageBonus: string;
  damageDice: string;
  damageType: string;
  bonusType: string;
  multipliesOnCrit: boolean;
  appliesTo: AttackModifier['appliesTo'];
}

const EMPTY_ATTACK_DRAFT: AttackDraft = {
  id: null,
  name: '',
  kind: 'melee',
  attackBonus: '+0',
  damage: '1d6',
  crit: '20/×2',
  damageType: '',
  modifiers: [],
};

const EMPTY_MOD_DRAFT: ModifierDraft = {
  label: '',
  attackBonus: '0',
  damageBonus: '0',
  damageDice: '',
  damageType: '',
  bonusType: 'untyped',
  multipliesOnCrit: false,
  appliesTo: 'all',
};

const WEAPON_PRESETS: readonly Omit<AttackModifier, 'id'>[] = [
  {
    label: 'Masterwork',
    attackBonus: 1,
    damageBonus: 0,
    damageDice: '',
    damageType: '',
    bonusType: 'enhancement',
    multipliesOnCrit: false,
    appliesTo: 'all',
    enabled: true,
  },
  {
    label: '+1 Magic',
    attackBonus: 1,
    damageBonus: 1,
    damageDice: '',
    damageType: '',
    bonusType: 'enhancement',
    multipliesOnCrit: true,
    appliesTo: 'all',
    enabled: true,
  },
  {
    label: 'Flaming',
    attackBonus: 0,
    damageBonus: 0,
    damageDice: '1d6',
    damageType: 'fire',
    bonusType: 'untyped',
    multipliesOnCrit: false,
    appliesTo: 'all',
    enabled: true,
  },
];

interface CombatSectionProps {
  readonly campaignId: string;
  readonly actor: Actor;
  readonly items?: readonly InventoryItem[];
  readonly effective: EffectiveActorStats;
  readonly defaultTarget: Actor | null;
  readonly diceMode: 'digital' | 'physical';
  readonly expandedStat: string | null;
  readonly onToggleStat: (label: string) => void;
  readonly onResolveAttack: (
    attackerId: string,
    targetId: string,
    attackName: string,
    activeModifiers?: readonly AttackModifier[],
  ) => void;
  readonly onRequestPhysicalRoll: (request: PendingRollRequest) => void;
  readonly onSaveAttacks: (actor: Actor, attacks: readonly AttackEntry[]) => Promise<boolean>;
  readonly onSaveCombatModifiers: (
    actor: Actor,
    combatModifiers: readonly AttackModifier[],
  ) => Promise<boolean>;
  readonly headerAction?: ReactNode;
  readonly modifierDrawer?: ReactNode;
  readonly children: ReactNode;
}

export function CombatSection({
  campaignId,
  actor,
  items,
  effective,
  defaultTarget,
  diceMode,
  expandedStat,
  onToggleStat,
  onResolveAttack,
  onRequestPhysicalRoll,
  onSaveAttacks,
  onSaveCombatModifiers,
  headerAction,
  modifierDrawer,
  children,
}: CombatSectionProps) {
  const [managing, setManaging] = useState(false);
  const [draft, setDraft] = useState<AttackDraft | null>(null);
  const [weaponModDraft, setWeaponModDraft] = useState<ModifierDraft | null>(null);
  const [customModDraft, setCustomModDraft] = useState<ModifierDraft | null>(null);
  const [expandedAttackId, setExpandedAttackId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const customMods = actor.combatModifiers ?? [];

  const enabledSituationalMods = useMemo(() => customMods.filter((m) => m.enabled), [customMods]);

  const visibleAttacks = actor.attacks.filter((a) => !a.hidden);
  const hiddenCount = actor.attacks.length - visibleAttacks.length;
  const displayedAttacks = managing ? actor.attacks : visibleAttacks;

  const commitAttacks = async (next: readonly AttackEntry[]) => {
    setBusy(true);
    try {
      await onSaveAttacks(actor, next);
    } finally {
      setBusy(false);
    }
  };

  const toggleSituational = (mod: AttackModifier) => {
    const next = customMods.map((m) => (m.id === mod.id ? { ...m, enabled: !m.enabled } : m));
    void onSaveCombatModifiers(actor, next);
  };

  const removeCustomModifier = (modId: string) => {
    const next = customMods.filter((m) => m.id !== modId);
    void onSaveCombatModifiers(actor, next);
  };

  const saveCustomModifier = async () => {
    if (!customModDraft || !customModDraft.label.trim()) return;
    const mod: AttackModifier = {
      id: `custom-${Date.now()}`,
      label: customModDraft.label.trim(),
      attackBonus: Number.parseInt(customModDraft.attackBonus, 10) || 0,
      damageBonus: Number.parseInt(customModDraft.damageBonus, 10) || 0,
      damageDice: customModDraft.damageDice.trim(),
      damageType: customModDraft.damageType.trim(),
      bonusType: customModDraft.bonusType,
      multipliesOnCrit: customModDraft.multipliesOnCrit,
      appliesTo: customModDraft.appliesTo,
      enabled: true,
    };
    setBusy(true);
    try {
      const ok = await onSaveCombatModifiers(actor, [...customMods, mod]);
      if (ok) setCustomModDraft(null);
    } finally {
      setBusy(false);
    }
  };

  const moveAttack = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= actor.attacks.length) return;
    const next = [...actor.attacks];
    const [moved] = next.splice(index, 1);
    if (!moved) return;
    next.splice(target, 0, moved);
    void commitAttacks(next);
  };

  const toggleHidden = (attackId: string) => {
    const next = actor.attacks.map((atk) =>
      atk.id === attackId ? { ...atk, hidden: atk.hidden ? undefined : true } : atk,
    );
    void commitAttacks(next);
  };

  const deleteAttack = (attackId: string) => {
    const next = actor.attacks.filter((atk) => atk.id !== attackId);
    if (draft?.id === attackId) setDraft(null);
    void commitAttacks(next);
  };

  const startEdit = (atk: AttackEntry) => {
    setWeaponModDraft(null);
    setDraft({
      id: atk.id,
      name: atk.name,
      kind: atk.kind,
      attackBonus: atk.attackBonus,
      damage: atk.damage,
      crit: atk.crit,
      damageType: atk.damageType,
      modifiers: [...(atk.modifiers ?? [])],
    });
  };

  const addWeaponModifierFromDraft = () => {
    if (!draft || !weaponModDraft || !weaponModDraft.label.trim()) return;
    const mod: AttackModifier = {
      id: `wmod-${Date.now()}`,
      label: weaponModDraft.label.trim(),
      attackBonus: Number.parseInt(weaponModDraft.attackBonus, 10) || 0,
      damageBonus: Number.parseInt(weaponModDraft.damageBonus, 10) || 0,
      damageDice: weaponModDraft.damageDice.trim(),
      damageType: weaponModDraft.damageType.trim(),
      bonusType: weaponModDraft.bonusType,
      multipliesOnCrit: weaponModDraft.multipliesOnCrit,
      appliesTo: 'all',
      enabled: true,
    };
    setDraft({ ...draft, modifiers: [...draft.modifiers, mod] });
    setWeaponModDraft(null);
  };

  const saveDraft = async () => {
    if (!draft || !draft.name.trim()) return;
    const cleaned: AttackEntry = {
      id: draft.id ?? `${actor.id}-atk-${Date.now()}`,
      name: draft.name.trim(),
      kind: draft.kind,
      attackBonus: draft.attackBonus.trim() || '+0',
      damage: draft.damage.trim() || '1d4',
      crit: draft.crit.trim() || '20/×2',
      damageType: draft.damageType.trim(),
      ...(draft.modifiers.length > 0 ? { modifiers: draft.modifiers } : {}),
    };
    const next = draft.id
      ? actor.attacks.map((atk) =>
          atk.id === draft.id
            ? { ...cleaned, ammunition: atk.ammunition, ...(atk.hidden ? { hidden: true } : {}) }
            : atk,
        )
      : [...actor.attacks, cleaned];
    setBusy(true);
    try {
      const ok = await onSaveAttacks(actor, next);
      if (ok) {
        setDraft(null);
        setWeaponModDraft(null);
      }
    } finally {
      setBusy(false);
    }
  };

  const triggerAttack = (atk: AttackEntry, effectiveAttackTotal: number, damageDisplay: string) => {
    if (diceMode === 'digital' && defaultTarget) {
      onResolveAttack(actor.id, defaultTarget.id, atk.name, enabledSituationalMods);
      return;
    }
    onRequestPhysicalRoll({
      requestId: `atk-${Date.now()}`,
      ...(atk.ammunition ? { attackId: atk.id } : {}),
      campaignId,
      actorId: actor.id,
      label: `${actor.name}: ${atk.name} (${damageDisplay})${defaultTarget ? ` vs ${defaultTarget.name}` : ''}`,
      diceSides: [20],
      modifierTotal: effectiveAttackTotal,
      targetDc: defaultTarget ? defaultTarget.ac.normal : null,
      preferredMode: diceMode,
      visibility: actor.visibility,
    });
  };

  const kindLabel = (kind: AttackEntry['kind']) =>
    kind === 'ranged' ? 'Ranged' : kind === 'special' ? 'Special' : 'Melee';

  return (
    <section
      aria-label="Combat"
      className="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-2.5"
    >
      <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-1">
        <h3 className="text-xs font-semibold text-slate-200">Combat</h3>
        <div className="flex items-center gap-1">
          {managing && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setWeaponModDraft(null);
                setDraft(EMPTY_ATTACK_DRAFT);
              }}
              className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-medium text-amber-200 hover:bg-amber-500/30 disabled:opacity-50"
            >
              + Add
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setManaging((prev) => !prev);
              setDraft(null);
              setWeaponModDraft(null);
            }}
            className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
              managing
                ? 'bg-amber-400 text-slate-950 hover:bg-amber-300'
                : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
            }`}
          >
            {managing ? 'Done' : 'Edit'}
          </button>
          {headerAction}
        </div>
      </div>

      {modifierDrawer}

      {/* Initiative & Speed */}
      <div className="grid grid-cols-2 gap-1.5">
        <button
          type="button"
          aria-expanded={expandedStat === 'Initiative'}
          title={`${formatBreakdownTooltip('Initiative', effective.combat.initiative)}\nClick to inspect formula`}
          onClick={() => onToggleStat('Initiative')}
          className={`rounded-lg border p-2 text-center transition ${
            expandedStat === 'Initiative'
              ? 'border-amber-400 bg-amber-950/30'
              : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
          }`}
        >
          <div className="text-[10px] text-slate-400">Initiative</div>
          <div className="text-sm font-bold text-amber-200">
            {formatMod(effective.combat.initiative.total)}
          </div>
        </button>
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2 text-center">
          <div className="text-[10px] text-slate-400">Speed</div>
          <div className="text-sm font-bold text-slate-100">{actor.speedFt} ft</div>
        </div>
      </div>

      {/* BAB / CMB / CMD */}
      <div className="grid grid-cols-3 gap-1.5">
        {(
          [
            ['BAB', effective.combat.bab, true],
            ['CMB', effective.combat.cmb, true],
            ['CMD', effective.combat.cmd, false],
          ] as const
        ).map(([label, stat, signed]) => (
          <button
            key={label}
            type="button"
            aria-expanded={expandedStat === label}
            title={`${formatBreakdownTooltip(label, stat)}\nClick to inspect formula`}
            onClick={() => onToggleStat(label)}
            className={`rounded-lg border p-2 text-center transition ${
              expandedStat === label
                ? 'border-amber-400 bg-amber-950/30'
                : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
            }`}
          >
            <div className="text-[10px] text-slate-400">{label}</div>
            <div className="text-sm font-bold text-amber-200">
              {signed ? formatMod(stat.total) : stat.total}
            </div>
          </button>
        ))}
      </div>

      {children}

      {/* Custom Combat Buffs (shown when custom buffs exist or in Edit mode) */}
      {(customMods.length > 0 || managing) && (
        <div className="flex flex-wrap items-center gap-1 border-t border-slate-800 pt-1.5">
          {customMods.map((mod) => {
            const summary = summarizeModifier(mod);
            return (
              <span key={mod.id} className="inline-flex items-center">
                <button
                  type="button"
                  aria-pressed={mod.enabled}
                  onClick={() => toggleSituational(mod)}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition ${
                    mod.enabled
                      ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-400/60'
                      : 'bg-slate-800/90 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {mod.label}
                  {summary ? ` (${summary})` : ''}
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${mod.label}`}
                  onClick={() => removeCustomModifier(mod.id)}
                  className="ml-0.5 rounded px-1 text-[10px] text-slate-400 hover:text-rose-300"
                >
                  ×
                </button>
              </span>
            );
          })}
          {managing && (
            <button
              type="button"
              onClick={() => setCustomModDraft((prev) => (prev ? null : EMPTY_MOD_DRAFT))}
              className="rounded border border-dashed border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-400 hover:border-amber-400/60 hover:text-amber-200"
            >
              + Buff
            </button>
          )}
        </div>
      )}

      {/* Add Custom Combat Buff Form */}
      {customModDraft && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveCustomModifier();
          }}
          className="flex flex-col gap-1.5 rounded-md border border-emerald-500/40 bg-slate-950/90 p-2 text-[11px]"
        >
          <div className="font-semibold text-emerald-200">Add Combat Buff / Modifier</div>
          <div className="grid grid-cols-[1fr_auto] gap-1.5">
            <input
              type="text"
              aria-label="Buff name"
              placeholder="e.g. Bless, Inspire Courage"
              required
              value={customModDraft.label}
              onChange={(e) => setCustomModDraft({ ...customModDraft, label: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100 focus:border-emerald-400 focus:outline-none"
            />
            <select
              aria-label="Applies to"
              value={customModDraft.appliesTo}
              onChange={(e) =>
                setCustomModDraft({
                  ...customModDraft,
                  appliesTo: e.target.value as AttackModifier['appliesTo'],
                })
              }
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-100"
            >
              <option value="all">All</option>
              <option value="melee">Melee</option>
              <option value="ranged">Ranged</option>
            </select>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            <input
              type="number"
              aria-label="Attack bonus modifier"
              placeholder="Atk (e.g. 1)"
              value={customModDraft.attackBonus}
              onChange={(e) =>
                setCustomModDraft({ ...customModDraft, attackBonus: e.target.value })
              }
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
            />
            <input
              type="number"
              aria-label="Damage bonus modifier"
              placeholder="Dmg (e.g. 1)"
              value={customModDraft.damageBonus}
              onChange={(e) =>
                setCustomModDraft({ ...customModDraft, damageBonus: e.target.value })
              }
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
            />
            <select
              aria-label="Bonus type"
              value={customModDraft.bonusType}
              onChange={(e) => setCustomModDraft({ ...customModDraft, bonusType: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-1 py-1 text-slate-100"
            >
              <option value="untyped">Untyped</option>
              <option value="morale">Morale</option>
              <option value="competence">Competence</option>
              <option value="enhancement">Enhancement</option>
              <option value="luck">Luck</option>
              <option value="insight">Insight</option>
              <option value="sacred">Sacred</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              aria-label="Extra damage dice"
              placeholder="Extra dice (e.g. 1d6)"
              value={customModDraft.damageDice}
              onChange={(e) => setCustomModDraft({ ...customModDraft, damageDice: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100"
            />
            <input
              type="text"
              aria-label="Extra damage type"
              placeholder="Type (e.g. fire, precision)"
              value={customModDraft.damageType}
              onChange={(e) => setCustomModDraft({ ...customModDraft, damageType: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100"
            />
          </div>
          <div className="flex items-center justify-between pt-0.5">
            <label className="flex items-center gap-1.5 text-[10px] text-slate-300">
              <input
                type="checkbox"
                checked={customModDraft.multipliesOnCrit}
                onChange={(e) =>
                  setCustomModDraft({ ...customModDraft, multipliesOnCrit: e.target.checked })
                }
                className="accent-emerald-400"
              />
              Multiplies extra dice on crit
            </label>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => setCustomModDraft(null)}
                className="rounded bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy || !customModDraft.label.trim()}
                className="rounded bg-emerald-400 px-2.5 py-1 font-semibold text-slate-950 hover:bg-emerald-300 disabled:opacity-50"
              >
                Add
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Inline Add / Edit Attack Form (with Per-Weapon Gear/Feature Modifiers) */}
      {draft && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveDraft();
          }}
          className="flex flex-col gap-1.5 rounded-md border border-amber-500/40 bg-slate-950/90 p-2 text-[11px]"
        >
          <div className="font-semibold text-amber-200">
            {draft.id ? 'Edit Attack' : 'Add Attack'}
          </div>
          <div className="grid grid-cols-[1fr_auto] gap-1.5">
            <input
              type="text"
              aria-label="Attack name"
              placeholder="Weapon or attack name"
              required
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <select
              aria-label="Attack kind"
              value={draft.kind}
              onChange={(e) => setDraft({ ...draft, kind: e.target.value as AttackEntry['kind'] })}
              className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-slate-100 focus:border-amber-400 focus:outline-none"
            >
              <option value="melee">Melee</option>
              <option value="ranged">Ranged</option>
              <option value="special">Special</option>
            </select>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              aria-label="Attack bonus"
              placeholder="Bonus (e.g. +5)"
              value={draft.attackBonus}
              onChange={(e) => setDraft({ ...draft, attackBonus: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="text"
              aria-label="Damage"
              placeholder="Damage (e.g. 1d6+2)"
              value={draft.damage}
              onChange={(e) => setDraft({ ...draft, damage: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="text"
              aria-label="Critical"
              placeholder="Crit (e.g. 19-20/×2)"
              value={draft.crit}
              onChange={(e) => setDraft({ ...draft, crit: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100 focus:border-amber-400 focus:outline-none"
            />
            <input
              type="text"
              aria-label="Damage type"
              placeholder="Type (e.g. P/S)"
              value={draft.damageType}
              onChange={(e) => setDraft({ ...draft, damageType: e.target.value })}
              className="min-w-0 rounded border border-slate-700 bg-slate-900 px-2 py-1 text-slate-100 focus:border-amber-400 focus:outline-none"
            />
          </div>

          {/* Per-Weapon Gear / Enchantment / Feature Modifiers */}
          <div className="flex flex-col gap-1 border-t border-slate-800 pt-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-semibold text-slate-300">
                Weapon Modifiers (Gear / Features)
              </span>
              <div className="flex flex-wrap gap-1">
                {WEAPON_PRESETS.map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() =>
                      setDraft({
                        ...draft,
                        modifiers: [
                          ...draft.modifiers,
                          { ...preset, id: `preset-${Date.now()}-${preset.label}` },
                        ],
                      })
                    }
                    className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-amber-200 hover:bg-slate-700"
                  >
                    +{preset.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setWeaponModDraft((prev) => (prev ? null : EMPTY_MOD_DRAFT))}
                  className="rounded bg-slate-800 px-1.5 py-0.5 text-[9px] text-sky-300 hover:bg-slate-700"
                >
                  +Custom
                </button>
              </div>
            </div>

            {draft.modifiers.map((mod) => (
              <div
                key={mod.id}
                className="flex items-center justify-between rounded bg-slate-900 px-2 py-1 text-[10px]"
              >
                <label className="flex items-center gap-1.5 text-slate-200">
                  <input
                    type="checkbox"
                    checked={mod.enabled}
                    onChange={() =>
                      setDraft({
                        ...draft,
                        modifiers: draft.modifiers.map((m) =>
                          m.id === mod.id ? { ...m, enabled: !m.enabled } : m,
                        ),
                      })
                    }
                    className="accent-amber-400"
                  />
                  <span>
                    {mod.label}{' '}
                    <span className="text-slate-400">
                      ({summarizeModifier(mod)} · {mod.bonusType})
                    </span>
                  </span>
                </label>
                <button
                  type="button"
                  aria-label={`Remove ${mod.label}`}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      modifiers: draft.modifiers.filter((m) => m.id !== mod.id),
                    })
                  }
                  className="text-rose-300 hover:text-white"
                >
                  ×
                </button>
              </div>
            ))}

            {weaponModDraft && (
              <div className="flex flex-col gap-1 rounded border border-slate-700 bg-slate-900/90 p-1.5 text-[10px]">
                <input
                  type="text"
                  placeholder="Label (e.g. Weapon Focus, Bane)"
                  value={weaponModDraft.label}
                  onChange={(e) => setWeaponModDraft({ ...weaponModDraft, label: e.target.value })}
                  className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-100"
                />
                <div className="grid grid-cols-3 gap-1">
                  <input
                    type="number"
                    placeholder="Atk"
                    value={weaponModDraft.attackBonus}
                    onChange={(e) =>
                      setWeaponModDraft({ ...weaponModDraft, attackBonus: e.target.value })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-slate-100"
                  />
                  <input
                    type="number"
                    placeholder="Dmg"
                    value={weaponModDraft.damageBonus}
                    onChange={(e) =>
                      setWeaponModDraft({ ...weaponModDraft, damageBonus: e.target.value })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-slate-100"
                  />
                  <input
                    type="text"
                    placeholder="Dice (1d6)"
                    value={weaponModDraft.damageDice}
                    onChange={(e) =>
                      setWeaponModDraft({ ...weaponModDraft, damageDice: e.target.value })
                    }
                    className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 font-mono text-slate-100"
                  />
                </div>
                <div className="flex items-center justify-between gap-1">
                  <input
                    type="text"
                    placeholder="Dmg type (e.g. fire)"
                    value={weaponModDraft.damageType}
                    onChange={(e) =>
                      setWeaponModDraft({ ...weaponModDraft, damageType: e.target.value })
                    }
                    className="min-w-0 flex-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-100"
                  />
                  <button
                    type="button"
                    onClick={addWeaponModifierFromDraft}
                    className="rounded bg-sky-500 px-2 py-1 font-semibold text-slate-950 hover:bg-sky-400"
                  >
                    Apply
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-1.5 pt-0.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setWeaponModDraft(null);
              }}
              className="rounded bg-slate-800 px-2 py-1 text-slate-300 hover:bg-slate-700"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || !draft.name.trim()}
              className="rounded bg-amber-400 px-2.5 py-1 font-semibold text-slate-950 hover:bg-amber-300 disabled:opacity-50"
            >
              Save
            </button>
          </div>
        </form>
      )}

      {/* Attacks List */}
      <div className="flex flex-col gap-2 border-t border-slate-800 pt-2">
        {displayedAttacks.length === 0 ? (
          <p className="py-1 text-xs text-slate-400">
            {actor.attacks.length > 0
              ? 'All attacks are hidden. Click Edit to show or manage them.'
              : 'No attacks recorded.'}
          </p>
        ) : (
          displayedAttacks.map((atk) => {
            const fullIndex = actor.attacks.findIndex((a) => a.id === atk.id);
            const preview = computeEffectiveAttack(
              actor,
              atk,
              enabledSituationalMods,
              effective.attackModifier,
            );
            const ammoInfo = (() => {
              if (!atk.ammunition || !items) return null;
              const targetName = atk.ammunition.name.trim().toLowerCase();
              const matching = items.filter(
                (item) =>
                  item.ownerActorId === actor.id && item.name.trim().toLowerCase() === targetName,
              );
              const total = matching.reduce((sum, item) => sum + Math.max(0, item.quantity), 0);
              const ready = atk.ammunition.preferredContainerId
                ? matching
                    .filter((item) => item.containerId === atk.ammunition?.preferredContainerId)
                    .reduce((sum, item) => sum + Math.max(0, item.quantity), 0)
                : total;
              return {
                name: atk.ammunition.name,
                ready,
                total,
                hasPreferred: Boolean(atk.ammunition.preferredContainerId),
              };
            })();
            const open = !managing && expandedAttackId === atk.id;
            return (
              <div
                key={atk.id}
                className={`rounded-lg border transition ${
                  atk.hidden
                    ? 'border-slate-800/70 bg-slate-950/40 opacity-60'
                    : open
                      ? 'border-amber-400/60 bg-slate-950/80'
                      : 'border-slate-800 bg-slate-950/70'
                }`}
              >
                <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() =>
                      !managing && setExpandedAttackId((prev) => (prev === atk.id ? null : atk.id))
                    }
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-slate-100">
                        {atk.name}
                      </span>
                      <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                        {kindLabel(atk.kind)}
                      </span>
                      {ammoInfo && (
                        <span
                          title={
                            ammoInfo.hasPreferred && ammoInfo.ready !== ammoInfo.total
                              ? `${ammoInfo.name}: ${ammoInfo.ready} ready, ${ammoInfo.total} total`
                              : `${ammoInfo.name}: ${ammoInfo.total} remaining`
                          }
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
                            ammoInfo.total === 0
                              ? 'bg-rose-950/80 text-rose-300'
                              : ammoInfo.ready === 0
                                ? 'bg-amber-950/80 text-amber-300'
                                : 'bg-slate-800/90 text-sky-300'
                          }`}
                        >
                          {ammoInfo.total === 0
                            ? '0 left'
                            : ammoInfo.hasPreferred && ammoInfo.ready !== ammoInfo.total
                              ? `${ammoInfo.ready}/${ammoInfo.total}`
                              : `${ammoInfo.total} left`}
                        </span>
                      )}
                      {atk.hidden && (
                        <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-300/80">
                          Hidden
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 truncate text-xs text-slate-300">
                      {[preview.damageDisplay, atk.crit, atk.damageType]
                        .filter(Boolean)
                        .join(' • ')}
                    </div>
                  </button>

                  {managing ? (
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={busy || fullIndex <= 0}
                        aria-label={`Move ${atk.name} up`}
                        title="Move up"
                        onClick={() => moveAttack(fullIndex, -1)}
                        className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                      >
                        ↑
                      </button>
                      <button
                        type="button"
                        disabled={busy || fullIndex >= actor.attacks.length - 1}
                        aria-label={`Move ${atk.name} down`}
                        title="Move down"
                        onClick={() => moveAttack(fullIndex, 1)}
                        className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                      >
                        ↓
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`${atk.hidden ? 'Show' : 'Hide'} ${atk.name}`}
                        onClick={() => toggleHidden(atk.id)}
                        className="rounded bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
                      >
                        {atk.hidden ? 'Show' : 'Hide'}
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Edit ${atk.name}`}
                        onClick={() => startEdit(atk)}
                        className="rounded bg-slate-800 px-2 py-1 text-[11px] text-sky-300 hover:bg-slate-700"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Delete ${atk.name}`}
                        onClick={() => deleteAttack(atk.id)}
                        className="rounded bg-rose-950/70 px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-900"
                      >
                        Del
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      title={
                        defaultTarget
                          ? `Roll ${atk.name} (${preview.attackDisplay}) vs ${defaultTarget.name}`
                          : `Roll ${atk.name} (${preview.attackDisplay})`
                      }
                      onClick={() => triggerAttack(atk, preview.attackTotal, preview.damageDisplay)}
                      className="min-w-12 shrink-0 rounded-md border border-amber-500/40 bg-amber-950/35 px-3 py-1.5 font-mono text-xs font-bold text-amber-200 transition hover:border-amber-400/70 hover:bg-amber-900/45"
                    >
                      {preview.attackDisplay}
                    </button>
                  )}
                </div>

                {/* Expandable Attack & Damage Breakdown */}
                {open && (
                  <div className="border-t border-slate-800 bg-slate-950/90 px-3 py-2.5 text-xs">
                    <div className="mb-1.5 flex justify-between font-semibold text-amber-200">
                      <span>Attack = {preview.attackDisplay}</span>
                      <span className="text-slate-300">Damage = {preview.damageDisplay}</span>
                    </div>
                    {preview.attackBreakdown.terms
                      .filter((t) => t.applied)
                      .map((t, idx) => (
                        <div
                          key={`${t.sourceId}-${idx}`}
                          className="flex justify-between py-0.5 text-slate-200"
                        >
                          <span>
                            {t.label}{' '}
                            <span className="text-[11px] text-slate-400">({t.bonusType})</span>
                          </span>
                          <span className="font-mono">{formatMod(t.value)}</span>
                        </div>
                      ))}
                    {preview.extraDamageDice.length > 0 && (
                      <div className="mt-1.5 border-t border-slate-800 pt-1.5 text-[11px] text-emerald-300">
                        {preview.extraDamageDice.map((d) => (
                          <div key={d.id} className="flex justify-between py-0.5">
                            <span>
                              {d.label}
                              {!d.multipliesOnCrit ? ' (no crit mult)' : ''}
                            </span>
                            <span className="font-mono">
                              +{d.dice}
                              {d.damageType ? ` ${d.damageType}` : ''}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}

        {!managing && hiddenCount > 0 && (
          <div className="pt-0.5 text-right text-[11px] text-slate-400">
            {hiddenCount} hidden ·{' '}
            <button
              type="button"
              onClick={() => setManaging(true)}
              className="text-amber-300 hover:underline"
            >
              Manage
            </button>
          </div>
        )}
      </div>
    </section>
  );
}
