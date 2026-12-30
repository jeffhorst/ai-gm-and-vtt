import type { Actor, Container, InventoryItem, PendingRollRequest } from '@aigm/domain';
import {
  type ActiveBuffInput,
  type EffectiveStatBreakdown,
  abilityModifier,
  computeEffectiveActorStats,
  computeEncumbrance,
  computeUndeadControlPool,
} from '@aigm/rules-pf1e';
import { useMemo, useState } from 'react';

function parseAttackBonus(raw: string): number {
  const m = raw.match(/[+-]?\d+/);
  return m ? Number.parseInt(m[0], 10) : 0;
}

export interface PresetBuff {
  readonly id: string;
  readonly name: string;
  readonly shortLabel: string;
  readonly target: ActiveBuffInput['target'];
  readonly value: number;
  readonly bonusType: ActiveBuffInput['bonusType'];
}

export const DEFAULT_PF1E_BUFFS: readonly PresetBuff[] = [
  {
    id: 'buff-shield',
    name: 'Shield (+4 shield AC)',
    shortLabel: 'Shield +4',
    target: 'ac',
    value: 4,
    bonusType: 'shield',
  },
  {
    id: 'buff-mage-armor',
    name: 'Mage Armor (+4 armor AC)',
    shortLabel: 'Mage Armor +4',
    target: 'ac',
    value: 4,
    bonusType: 'armor',
  },
  {
    id: 'buff-bless',
    name: 'Bless (+1 morale atk)',
    shortLabel: 'Bless +1',
    target: 'attack',
    value: 1,
    bonusType: 'morale',
  },
  {
    id: 'buff-resistance',
    name: 'Resistance (+1 saves)',
    shortLabel: 'Resistance +1',
    target: 'save',
    value: 1,
    bonusType: 'resistance',
  },
  {
    id: 'buff-pro-evil',
    name: 'Protection from Evil (+2 deflection AC)',
    shortLabel: 'Pro Evil +2',
    target: 'ac',
    value: 2,
    bonusType: 'deflection',
  },
];

type SheetTab = 'vitals' | 'skills' | 'spells' | 'abilities' | 'minions' | 'bio';

interface CharacterSheetPanelProps {
  readonly campaignId: string;
  readonly actors: readonly Actor[];
  readonly selectedActorId: string | null;
  readonly sceneActorIds: readonly string[];
  readonly targetActorId: string | null;
  readonly containers: readonly Container[];
  readonly items: readonly InventoryItem[];
  readonly diceMode: 'digital' | 'physical';
  readonly activeBuffIds: ReadonlySet<string>;
  readonly onSelectActor: (actorId: string) => void;
  readonly onToggleBuff: (buffId: string) => void;
  readonly onModifyHp: (actorId: string, delta: number, reason: string) => void;
  readonly onSpendResource: (actorId: string, resourceId: string, delta: number) => void;
  readonly onRemoveCondition: (actorId: string, conditionId: string) => void;
  readonly onRollSkill: (actorId: string, skillName: string) => void;
  readonly onResolveAttack: (attackerId: string, targetId: string, attackName: string) => void;
  readonly onCastSpell: (casterId: string, spellName: string, targetId?: string) => void;
  readonly onUseGraveTouch: (casterId: string, targetId: string) => void;
  readonly onRequestPhysicalRoll: (request: PendingRollRequest) => void;
}

function formatMod(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function formatBreakdownTooltip(label: string, breakdown: EffectiveStatBreakdown): string {
  const parts = breakdown.terms.map((t) => {
    const sign = t.value >= 0 ? `+${t.value}` : `${t.value}`;
    const suppressed = t.applied ? '' : ' [suppressed]';
    return `${t.label} ${sign} (${t.bonusType})${suppressed}`;
  });
  return `${label} = ${breakdown.total}\n${parts.join('\n')}`;
}

export function CharacterSheetPanel(props: CharacterSheetPanelProps) {
  const {
    campaignId,
    actors,
    selectedActorId,
    targetActorId,
    sceneActorIds,
    containers,
    items,
    diceMode,
    activeBuffIds,
    onSelectActor,
    onToggleBuff,
    onModifyHp,
    onSpendResource,
    onRemoveCondition,
    onRollSkill,
    onResolveAttack,
    onCastSpell,
    onUseGraveTouch,
    onRequestPhysicalRoll,
  } = props;

  const [subTab, setSubTab] = useState<SheetTab>('vitals');
  const [expandedStat, setExpandedStat] = useState<string | null>(null);
  const [skillFilter, setSkillFilter] = useState('');

  // Party & minion switcher prioritizes PCs, companions, minions, and controlled undead
  const controllableActors = useMemo(() => {
    const partyKinds = new Set(['pc', 'companion', 'minion', 'undead']);
    const party = actors.filter((a) => partyKinds.has(a.kind));
    return party.length > 0 ? party : actors;
  }, [actors]);

  const actor =
    actors.find((a) => a.id === selectedActorId) ?? controllableActors[0] ?? actors[0] ?? null;

  const hostileTargets = useMemo(
    () =>
      actors.filter(
        (a) =>
          sceneActorIds.includes(a.id) &&
          a.id !== actor?.id &&
          (a.kind === 'monster' || a.kind === 'npc'),
      ),
    [actors, actor?.id, sceneActorIds],
  );
  const defaultTarget =
    hostileTargets.find((t) => t.id === targetActorId) ?? hostileTargets[0] ?? null;

  const buffInputs = useMemo<ActiveBuffInput[]>(
    () =>
      DEFAULT_PF1E_BUFFS.map((b) => ({
        id: b.id,
        name: b.name,
        active: activeBuffIds.has(b.id),
        target: b.target,
        value: b.value,
        bonusType: b.bonusType,
      })),
    [activeBuffIds],
  );

  const effective = useMemo(
    () => (actor ? computeEffectiveActorStats(actor, buffInputs) : null),
    [actor, buffInputs],
  );

  const encumbrance = useMemo(
    () => (actor ? computeEncumbrance({ actor, containers, items }) : null),
    [actor, containers, items],
  );

  const minions = useMemo(
    () => (actor ? actors.filter((a) => a.ownerActorId === actor.id) : []),
    [actors, actor],
  );

  const undeadPool = useMemo(() => {
    if (!actor) return null;
    const controlledHd = minions
      .filter((m) => m.kind === 'undead')
      .reduce((sum, m) => sum + Math.max(1, m.level), 0);
    return computeUndeadControlPool({ actor, controlledUndeadHd: controlledHd });
  }, [actor, minions]);

  if (!actor || !effective || !encumbrance) {
    return (
      <div className="rounded border border-slate-800 bg-slate-900/50 p-3 text-xs text-slate-400">
        No character loaded yet. Import a Hero Lab .por file or seed the Roadside Ambush demo.
      </div>
    );
  }

  const triggerSkillRoll = (skillName: string, totalMod: number) => {
    if (diceMode === 'physical') {
      onRequestPhysicalRoll({
        requestId: `phys-skill-${Date.now()}`,
        campaignId,
        actorId: actor.id,
        label: `${actor.name}: ${skillName} Check`,
        diceSides: [20],
        modifierTotal: totalMod + effective.skillModifier.total,
        targetDc: null,
        preferredMode: 'physical',
        visibility: actor.visibility,
      });
    } else {
      onRollSkill(actor.id, skillName);
    }
  };

  const triggerSaveRoll = (saveLabel: string, saveMod: number) => {
    onRequestPhysicalRoll({
      requestId: `phys-save-${Date.now()}`,
      campaignId,
      actorId: actor.id,
      label: `${actor.name}: ${saveLabel} Save`,
      diceSides: [20],
      modifierTotal: saveMod,
      targetDc: null,
      preferredMode: diceMode,
      visibility: actor.visibility,
    });
  };

  const triggerAttack = (attackName: string, attackBonusStr: string) => {
    if (diceMode === 'physical') {
      const baseBonus = parseAttackBonus(attackBonusStr) + effective.attackModifier.total;
      onRequestPhysicalRoll({
        requestId: `phys-atk-${Date.now()}`,
        campaignId,
        actorId: actor.id,
        label: `${actor.name}: ${attackName} Attack${defaultTarget ? ` vs ${defaultTarget.name}` : ''}`,
        diceSides: [20],
        modifierTotal: baseBonus,
        targetDc: defaultTarget ? defaultTarget.ac.normal : null,
        preferredMode: 'physical',
        visibility: actor.visibility,
      });
    } else if (defaultTarget) {
      onResolveAttack(actor.id, defaultTarget.id, attackName);
    }
  };

  const avatarUrl = actor.avatarAssetId
    ? `/api/assets/${encodeURIComponent(actor.avatarAssetId)}`
    : null;

  const filteredSkills = actor.skills.filter((s) =>
    skillFilter.trim() === ''
      ? true
      : s.name.toLowerCase().includes(skillFilter.trim().toLowerCase()),
  );

  const statDetails: Record<string, EffectiveStatBreakdown> = {
    'AC (Normal)': effective.ac.normal,
    'AC (Touch)': effective.ac.touch,
    'AC (Flat-Footed)': effective.ac.flatFooted,
    Fortitude: effective.saves.fort,
    Reflex: effective.saves.ref,
    Will: effective.saves.will,
  };

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      {/* Quick PC / Companion / Minion Switcher */}
      <div className="flex flex-wrap gap-1">
        {controllableActors.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => onSelectActor(a.id)}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
              a.id === actor.id
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/60'
                : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {a.name}
            <span className="ml-1 text-[10px] text-slate-400">
              {a.hpCurrent}/{a.hpMax}
            </span>
          </button>
        ))}
      </div>

      {/* Header Banner */}
      <div className="flex items-center gap-2.5 rounded-lg border border-slate-800 bg-slate-900/80 p-2.5">
        {avatarUrl ? (
          <img
            src={avatarUrl}
            alt={actor.name}
            className="h-12 w-12 shrink-0 rounded-full border border-amber-500/50 object-cover"
          />
        ) : (
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-sm font-bold text-amber-300">
            {actor.name.slice(0, 2).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-bold text-slate-100">{actor.name}</div>
          <div className="truncate text-[11px] text-slate-400">
            {actor.race} {actor.classSummary} • {actor.alignment} • {actor.size}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
              Speed {actor.speedFt} ft
            </span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
              Init {formatMod(actor.initiativeMod)}
            </span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-300">
              BAB {formatMod(actor.bab)}
            </span>
            {actor.casterLevel > 0 && (
              <span className="rounded bg-purple-900/50 px-1.5 py-0.5 text-purple-200">
                CL {actor.casterLevel}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Live Buff Toggle Bar */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
        <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-slate-400">
          <span>Active Buff Toggles (PF1e Stacking)</span>
          <span className="text-amber-300/80">
            {activeBuffIds.size > 0 ? `${activeBuffIds.size} active` : 'None'}
          </span>
        </div>
        <div className="flex flex-wrap gap-1">
          {DEFAULT_PF1E_BUFFS.map((buff) => {
            const on = activeBuffIds.has(buff.id);
            return (
              <button
                key={buff.id}
                type="button"
                onClick={() => onToggleBuff(buff.id)}
                title={buff.name}
                className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                  on
                    ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-400/60'
                    : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {on ? '● ' : '○ '}
                {buff.shortLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-900/90 p-1 text-[11px]">
        {(
          [
            ['vitals', 'Vitals'],
            ['skills', `Skills (${actor.skills.length})`],
            ['spells', `Spells (${actor.spellsPrepared.length})`],
            ['abilities', 'Feats & Res'],
            ['minions', `Minions (${minions.length})`],
            ['bio', 'Bio'],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`rounded px-1.5 py-1 font-medium transition ${
              subTab === id
                ? 'bg-slate-800 text-amber-200 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* TAB 1: Combat & Vitals */}
      {subTab === 'vitals' && (
        <div className="flex flex-col gap-2">
          {/* HP Bar & Quick Controls */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-200">
                Hit Points:{' '}
                <span className="text-emerald-300">
                  {actor.hpCurrent} / {actor.hpMax}
                </span>
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onModifyHp(actor.id, -1, 'Damage')}
                  className="rounded bg-rose-900/60 px-2 py-0.5 text-rose-200 hover:bg-rose-800/70"
                >
                  -1
                </button>
                <button
                  type="button"
                  onClick={() => onModifyHp(actor.id, -3, 'Hit')}
                  className="rounded bg-rose-900/60 px-2 py-0.5 text-rose-200 hover:bg-rose-800/70"
                >
                  -3
                </button>
                <button
                  type="button"
                  onClick={() => onModifyHp(actor.id, 1, 'Heal')}
                  className="rounded bg-emerald-900/60 px-2 py-0.5 text-emerald-200 hover:bg-emerald-800/70"
                >
                  +1
                </button>
                <button
                  type="button"
                  onClick={() => onModifyHp(actor.id, actor.hpMax - actor.hpCurrent, 'Full Rest')}
                  className="rounded bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
                >
                  Full
                </button>
              </div>
            </div>
            <div className="mt-1.5 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{
                  width: `${Math.max(0, Math.min(100, (actor.hpCurrent / Math.max(1, actor.hpMax)) * 100))}%`,
                }}
              />
            </div>
          </div>

          {/* AC & Saves Grid with Clickable Formula Tooltips */}
          <div className="grid grid-cols-3 gap-1.5">
            {(
              [
                ['AC (Normal)', effective.ac.normal],
                ['AC (Touch)', effective.ac.touch],
                ['AC (Flat-Footed)', effective.ac.flatFooted],
              ] as const
            ).map(([label, stat]) => (
              <button
                key={label}
                type="button"
                title={formatBreakdownTooltip(label, stat)}
                onClick={() => setExpandedStat((prev) => (prev === label ? null : label))}
                className={`rounded-lg border p-2 text-center transition ${
                  expandedStat === label
                    ? 'border-amber-400 bg-amber-950/30'
                    : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                }`}
              >
                <div className="text-[10px] text-slate-400">{label.replace('AC ', '')}</div>
                <div className="text-base font-bold text-slate-100">{stat.total}</div>
              </button>
            ))}

            {(
              [
                ['Fortitude', effective.saves.fort],
                ['Reflex', effective.saves.ref],
                ['Will', effective.saves.will],
              ] as const
            ).map(([label, stat]) => (
              <button
                key={label}
                type="button"
                title={`${formatBreakdownTooltip(label, stat)}\nClick to inspect formula`}
                onClick={() => setExpandedStat((prev) => (prev === label ? null : label))}
                onDoubleClick={() => triggerSaveRoll(label, stat.total)}
                className={`rounded-lg border p-2 text-center transition ${
                  expandedStat === label
                    ? 'border-sky-400 bg-sky-950/30'
                    : 'border-slate-800 bg-slate-900/70 hover:border-slate-700'
                }`}
              >
                <div className="text-[10px] text-slate-400">{label}</div>
                <div className="text-sm font-bold text-sky-300">{formatMod(stat.total)}</div>
              </button>
            ))}
          </div>

          {/* Formula Breakdown Inspector */}
          {expandedStat && statDetails[expandedStat] && (
            <div className="rounded-lg border border-amber-500/40 bg-slate-950/90 p-2 text-[11px]">
              <div className="mb-1 flex items-center justify-between font-semibold text-amber-200">
                <span>
                  {expandedStat} Breakdown = {statDetails[expandedStat]?.total}
                </span>
                <button
                  type="button"
                  onClick={() => setExpandedStat(null)}
                  className="text-slate-400 hover:text-slate-200"
                >
                  ✕
                </button>
              </div>
              <div className="flex flex-col gap-0.5">
                {statDetails[expandedStat]?.terms.map((t, idx) => (
                  <div
                    key={`${t.sourceId}-${idx}`}
                    className={`flex items-center justify-between ${
                      t.applied ? 'text-slate-200' : 'text-slate-500 line-through'
                    }`}
                  >
                    <span>
                      {t.label} <span className="text-[10px] text-slate-400">({t.bonusType})</span>
                    </span>
                    <span className="font-mono">{formatMod(t.value)}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Ability Scores */}
          <div className="grid grid-cols-6 gap-1">
            {(['str', 'dex', 'con', 'int', 'wis', 'cha'] as const).map((ab) => {
              const score = actor.abilities[ab];
              const mod = abilityModifier(score);
              return (
                <div
                  key={ab}
                  className="rounded border border-slate-800 bg-slate-900/60 py-1 text-center"
                >
                  <div className="text-[9px] uppercase text-slate-400">{ab}</div>
                  <div className="font-bold text-slate-100">{score}</div>
                  <div className="text-[10px] text-amber-300">{formatMod(mod)}</div>
                </div>
              );
            })}
          </div>

          {/* Active Conditions */}
          {actor.conditions.length > 0 && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/20 p-2">
              <div className="mb-1 text-[10px] font-semibold uppercase text-rose-300">
                Active Conditions
              </div>
              <div className="flex flex-wrap gap-1">
                {actor.conditions.map((cond) => (
                  <span
                    key={cond.id}
                    className="inline-flex items-center gap-1 rounded bg-rose-900/60 px-2 py-0.5 text-[11px] text-rose-100"
                  >
                    {cond.name}
                    {cond.remainingRounds !== null ? ` (${cond.remainingRounds}r)` : ''}
                    <button
                      type="button"
                      onClick={() => onRemoveCondition(actor.id, cond.id)}
                      className="text-rose-300 hover:text-white"
                      title="Remove condition"
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            </div>
          )}

          {/* Quick Actions & Attacks */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
            <div className="mb-1.5 flex items-center justify-between">
              <span className="font-semibold text-slate-200">Quick Combat Actions</span>
              <span className="text-[10px] text-slate-400">
                Target: {defaultTarget ? defaultTarget.name : 'Select enemy'}
              </span>
            </div>
            <div className="flex flex-col gap-1">
              {actor.attacks.map((atk) => (
                <div
                  key={atk.id}
                  className="flex items-center justify-between rounded bg-slate-950/70 px-2 py-1"
                >
                  <div>
                    <div className="font-medium text-slate-100">{atk.name}</div>
                    <div className="text-[10px] text-slate-400">
                      {atk.attackBonus} • {atk.damage} ({atk.crit})
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!defaultTarget && diceMode === 'digital'}
                    onClick={() => triggerAttack(atk.name, atk.attackBonus)}
                    className="rounded bg-amber-600/80 px-2 py-1 text-[11px] font-semibold text-slate-950 hover:bg-amber-500 disabled:opacity-40"
                  >
                    {diceMode === 'physical' ? 'Phys Roll' : 'Attack'}
                  </button>
                </div>
              ))}

              {/* Signature Necromancer Action: Grave Touch */}
              {actor.trackedResources.some((r) => r.name.toLowerCase().includes('grave touch')) && (
                <div className="flex items-center justify-between rounded border border-purple-500/30 bg-purple-950/30 px-2 py-1">
                  <div>
                    <div className="font-medium text-purple-200">Grave Touch (Sp)</div>
                    <div className="text-[10px] text-purple-300/80">
                      Melee touch • Shaken (or Frightened if already shaken)
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={!defaultTarget}
                    onClick={() => defaultTarget && onUseGraveTouch(actor.id, defaultTarget.id)}
                    className="rounded bg-purple-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-purple-500 disabled:opacity-40"
                  >
                    Touch
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Clickable Tracked Resource Pips */}
          {actor.trackedResources.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
              <div className="mb-1.5 font-semibold text-slate-200">Tracked Resources</div>
              <div className="flex flex-col gap-2">
                {actor.trackedResources.map((res) => (
                  <div key={res.id} className="flex flex-col gap-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="truncate font-medium text-slate-200">{res.name}</span>
                      <div className="flex items-center gap-1">
                        <span className="font-mono text-amber-300">
                          {res.current}/{res.max}
                        </span>
                        <button
                          type="button"
                          disabled={res.current <= 0}
                          onClick={() => onSpendResource(actor.id, res.id, -1)}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                        >
                          -
                        </button>
                        <button
                          type="button"
                          disabled={res.current >= res.max}
                          onClick={() => onSpendResource(actor.id, res.id, 1)}
                          className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-200 hover:bg-slate-700 disabled:opacity-30"
                        >
                          +
                        </button>
                      </div>
                    </div>
                    {res.max <= 12 && (
                      <div className="flex flex-wrap gap-1">
                        {Array.from({ length: res.max }).map((_, idx) => {
                          const filled = idx < res.current;
                          return (
                            <button
                              key={`${res.id}-pip-${idx}`}
                              type="button"
                              aria-label={`${res.name} pip ${idx + 1}`}
                              onClick={() => onSpendResource(actor.id, res.id, filled ? -1 : 1)}
                              className={`h-3 w-3 rounded-full border transition ${
                                filled
                                  ? 'border-amber-300 bg-amber-400'
                                  : 'border-slate-600 bg-slate-900'
                              }`}
                            />
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Encumbrance Summary */}
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-slate-300">
                Load: <strong className="text-amber-200">{encumbrance.carriedWeightLb} lb</strong> /{' '}
                {encumbrance.lightMaxLb} lb ({encumbrance.loadCategory})
              </span>
              {encumbrance.carryingMultiplier > 1 && (
                <span className="rounded bg-emerald-900/60 px-1.5 py-0.5 text-[10px] text-emerald-200">
                  Heavyload ×{encumbrance.carryingMultiplier}
                </span>
              )}
            </div>
            {encumbrance.ignoredContainerWeightLb > 0 && (
              <div className="mt-0.5 text-[10px] text-sky-300">
                Extradimensional container ignoring {encumbrance.ignoredContainerWeightLb} lb
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: Skills */}
      {subTab === 'skills' && (
        <div className="flex flex-col gap-1.5">
          <input
            type="text"
            value={skillFilter}
            onChange={(e) => setSkillFilter(e.target.value)}
            placeholder="Filter skills (Perception, Spellcraft, Knowledge...)"
            className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500"
          />
          <div className="flex flex-col gap-1">
            {filteredSkills.map((sk) => {
              const effectiveMod = sk.total + effective.skillModifier.total;
              return (
                <div
                  key={sk.name}
                  className="flex items-center justify-between rounded border border-slate-800/80 bg-slate-900/60 px-2 py-1"
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium text-slate-100">
                      {sk.name}
                      {sk.classSkill && (
                        <span className="ml-1 text-[9px] text-amber-400" title="Class Skill">
                          ★
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      Ranks {sk.ranks} • {sk.ability.toUpperCase()}
                      {sk.situational ? ` • ${sk.situational}` : ''}
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={`Roll ${sk.name} ${formatMod(effectiveMod)}`}
                    onClick={() => triggerSkillRoll(sk.name, sk.total)}
                    className="ml-2 shrink-0 rounded bg-slate-800 px-2 py-1 font-mono font-semibold text-sky-300 hover:bg-sky-900/50"
                  >
                    {formatMod(effectiveMod)}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: Spells & Prep */}
      {subTab === 'spells' && (
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between rounded bg-slate-900/80 px-2 py-1 text-[11px] text-slate-300">
            <span>Concentration: {formatMod(actor.concentrationMod)}</span>
            {actor.oppositionSchools.length > 0 && (
              <span className="text-rose-300">Opp: {actor.oppositionSchools.join(', ')}</span>
            )}
          </div>
          {actor.spellsPrepared.length === 0 ? (
            <p className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-400">
              No spells prepared on this actor.
            </p>
          ) : (
            actor.spellsPrepared.map((sp) => {
              const computedDc = effective.spellDcByLevel(sp.level, sp.school);
              const displayDc = sp.saveDc ?? computedDc.total;
              return (
                <div key={sp.id} className="rounded-lg border border-slate-800 bg-slate-900/70 p-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold text-purple-200">
                        {sp.name}{' '}
                        <span className="text-[10px] text-slate-400">
                          (Lvl {sp.level} {sp.school})
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-400">
                        DC {displayDc} • {sp.castingTime}
                        {sp.saveText ? ` • ${sp.saveText}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!sp.unlimited && sp.castsLeft <= 0}
                      onClick={() => onCastSpell(actor.id, sp.name, defaultTarget?.id)}
                      className="rounded bg-purple-600/80 px-2 py-1 text-[11px] font-semibold text-white hover:bg-purple-500 disabled:opacity-40"
                    >
                      Cast ({sp.unlimited ? '∞' : sp.castsLeft})
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* TAB 4: Abilities & Feats */}
      {subTab === 'abilities' && (
        <div className="flex flex-col gap-2">
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
            <div className="mb-1 font-semibold text-amber-200">Feats ({actor.feats.length})</div>
            <div className="flex flex-wrap gap-1">
              {actor.feats.map((f) => (
                <span
                  key={f}
                  className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200"
                >
                  {f}
                </span>
              ))}
            </div>
          </div>
          {actor.traits.length > 0 && (
            <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
              <div className="mb-1 font-semibold text-sky-200">Traits</div>
              <div className="flex flex-wrap gap-1">
                {actor.traits.map((t) => (
                  <span
                    key={t}
                    className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200"
                  >
                    {t}
                  </span>
                ))}
              </div>
            </div>
          )}
          <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
            <div className="mb-1 font-semibold text-purple-200">Special Abilities</div>
            <ul className="list-disc space-y-0.5 pl-4 text-[11px] text-slate-300">
              {actor.specialAbilities.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* TAB 5: Minions & Undead Control Pool */}
      {subTab === 'minions' && (
        <div className="flex flex-col gap-2">
          {undeadPool && actor.casterLevel > 0 && (
            <div className="rounded-lg border border-purple-500/40 bg-purple-950/20 p-2.5">
              <div className="flex items-center justify-between font-semibold text-purple-200">
                <span>Undead Control Pool</span>
                {undeadPool.hasUndeadMaster && (
                  <span className="rounded bg-purple-800/70 px-1.5 py-0.5 text-[10px]">
                    Undead Master (+4 CL)
                  </span>
                )}
              </div>
              <div className="mt-1 grid grid-cols-2 gap-1.5 text-[11px] text-slate-300">
                <div>
                  Control Cap: {undeadPool.controlledHd} / {undeadPool.maxControlPoolHd} HD
                </div>
                <div>Single Cast: up to {undeadPool.maxAnimateSingleCastHd} HD</div>
              </div>
            </div>
          )}

          {minions.length === 0 ? (
            <p className="rounded border border-slate-800 bg-slate-900/50 p-3 text-slate-400">
              No minions or companions currently linked to {actor.name}.
            </p>
          ) : (
            minions.map((m) => (
              <div
                key={m.id}
                className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 p-2"
              >
                <div>
                  <div className="font-semibold text-slate-100">{m.name}</div>
                  <div className="text-[10px] text-slate-400">
                    {m.kind} • HP {m.hpCurrent}/{m.hpMax} • AC {m.ac.normal} • Speed {m.speedFt} ft
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectActor(m.id)}
                  className="rounded bg-slate-800 px-2 py-1 text-[11px] text-amber-200 hover:bg-slate-700"
                >
                  Open Sheet
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {/* TAB 6: Bio */}
      {subTab === 'bio' && (
        <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-2.5 text-[11px] leading-relaxed text-slate-300">
          <div className="mb-1 font-semibold text-amber-200">Languages</div>
          <div className="mb-2 text-slate-400">
            {actor.languages.length > 0 ? actor.languages.join(', ') : 'Common'}
          </div>
          <div className="mb-1 font-semibold text-amber-200">Background & Notes</div>
          <div className="max-h-72 overflow-y-auto whitespace-pre-wrap text-slate-300">
            {actor.bio || 'No biography recorded.'}
          </div>
        </div>
      )}
    </div>
  );
}
