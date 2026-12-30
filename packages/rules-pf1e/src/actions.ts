import type { ActiveCondition, Actor, AttackModifier, InventoryItem } from '@aigm/domain';
import { applyConditionWithEscalation } from './conditions.js';
import { type AuditableRollResult, type RngFn, rollExpression } from './dice.js';
import {
  type ActiveBuffInput,
  computeEffectiveActorStats,
  modifierAppliesToAttack,
  normalizeBonusType,
} from './sheet-engine.js';
import { untrainedSkill } from './skill-catalog.js';
import { stackTypedTerms } from './stacking.js';
import type { ModifierTerm, TypedModifierInput } from './types.js';

export interface CheckResolution {
  readonly label: string;
  readonly roll: AuditableRollResult;
  readonly terms: readonly ModifierTerm[];
  readonly dc: number | null;
  readonly success: boolean | null;
}

export function resolveSkillCheck(params: {
  actor: Actor;
  skillName: string;
  dc?: number | null;
  extraModifiers?: readonly TypedModifierInput[];
  buffs?: readonly ActiveBuffInput[];
  rng?: RngFn;
}): CheckResolution {
  const {
    actor,
    skillName,
    dc = null,
    extraModifiers = [],
    buffs = [],
    rng = Math.random,
  } = params;
  const skill =
    actor.skills.find((s) => s.name.toLowerCase() === skillName.toLowerCase()) ??
    untrainedSkill(actor, skillName);
  const baseTotal = skill?.total ?? 0;
  const eff = computeEffectiveActorStats(actor, buffs);

  const stacked = stackTypedTerms([
    {
      label: skill ? skill.name : `${skillName} (untrained)`,
      value: baseTotal,
      bonusType: 'untyped',
      sourceId: `skill:${skillName.toLowerCase()}`,
      sourceLabel: 'Sheet Skill',
    },
    ...eff.skillModifier.terms
      .filter((t) => t.applied)
      .map((t) => ({
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
      })),
    ...extraModifiers,
  ]);

  const roll = rollExpression('1d20', rng, stacked.total);
  return {
    label: `${skillName} check`,
    roll,
    terms: stacked.terms,
    dc,
    success: dc === null ? null : roll.total >= dc,
  };
}

export function resolveSavingThrow(params: {
  actor: Actor;
  save: 'fort' | 'ref' | 'will';
  dc: number;
  extraModifiers?: readonly TypedModifierInput[];
  buffs?: readonly ActiveBuffInput[];
  rng?: RngFn;
}): CheckResolution {
  const { actor, save, dc, extraModifiers = [], buffs = [], rng = Math.random } = params;
  const eff = computeEffectiveActorStats(actor, buffs);
  const baseBreakdown = eff.saves[save];

  const stacked = stackTypedTerms([
    ...baseBreakdown.terms
      .filter((t) => t.applied)
      .map((t) => ({
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
      })),
    ...extraModifiers,
  ]);

  const roll = rollExpression('1d20', rng, stacked.total);
  // In PF1e, natural 20 always succeeds on a save and natural 1 always fails!
  const success = roll.naturalTwenty ? true : roll.naturalOne ? false : roll.total >= dc;

  return {
    label: `${save.toUpperCase()} saving throw`,
    roll,
    terms: stacked.terms,
    dc,
    success,
  };
}

export function resolveConcentrationCheck(params: {
  actor: Actor;
  spellLevel: number;
  reason: 'defensive' | 'damage' | 'missing_arcane_bond' | 'custom';
  damageTaken?: number;
  customDc?: number;
  rng?: RngFn;
}): CheckResolution {
  const { actor, spellLevel, reason, damageTaken = 0, customDc = 15, rng = Math.random } = params;
  const dc =
    reason === 'defensive'
      ? 15 + spellLevel * 2
      : reason === 'damage'
        ? 10 + damageTaken + spellLevel
        : reason === 'missing_arcane_bond'
          ? 20 + spellLevel
          : customDc;

  const terms: ModifierTerm[] = [
    {
      label: 'Concentration',
      value: actor.concentrationMod,
      bonusType: 'untyped',
      sourceId: 'conc:base',
      sourceLabel: 'CL + Casting Stat',
      applied: true,
    },
  ];
  const roll = rollExpression('1d20', rng, actor.concentrationMod);

  return {
    label: `Concentration (${reason})`,
    roll,
    terms,
    dc,
    success: roll.total >= dc,
  };
}

export interface AttackResolution {
  readonly attackName: string;
  readonly attackRoll: AuditableRollResult;
  readonly targetAc: number;
  readonly hit: boolean;
  readonly criticalThreat: boolean;
  readonly criticalConfirmed: boolean;
  readonly confirmRoll: AuditableRollResult | null;
  readonly rawDamage: number;
  readonly finalDamage: number;
  readonly damageRoll: AuditableRollResult | null;
  readonly extraDamageRolls: readonly ExtraDamageRoll[];
}

export interface ExtraDamageRoll {
  readonly label: string;
  readonly damageType: string;
  readonly multipliesOnCrit: boolean;
  readonly roll: AuditableRollResult;
}

function parseCritRange(critStr: string): { minThreat: number; multiplier: number } {
  const rangeMatch = critStr.match(/(\d+)-20/);
  const multMatch = critStr.match(/[x×](\d+)/i);
  return {
    minThreat: rangeMatch?.[1] ? Number.parseInt(rangeMatch[1], 10) : 20,
    multiplier: multMatch?.[1] ? Number.parseInt(multMatch[1], 10) : 2,
  };
}

export function resolveAttack(params: {
  attacker: Actor;
  target: Actor;
  attackName: string;
  acKind?: 'normal' | 'touch' | 'flatFooted';
  damageReduction?: number;
  abilityTouch?: boolean;
  attackerBuffs?: readonly ActiveBuffInput[];
  targetBuffs?: readonly ActiveBuffInput[];
  extraAttackModifiers?: readonly TypedModifierInput[];
  activeModifiers?: readonly AttackModifier[];
  rng?: RngFn;
}): AttackResolution {
  const {
    attacker,
    target,
    attackName,
    acKind = 'normal',
    damageReduction = 0,
    attackerBuffs = [],
    targetBuffs = [],
    extraAttackModifiers = [],
    activeModifiers = [],
    rng = Math.random,
  } = params;

  const entry = attacker.attacks.find(
    (a) => a.name.toLowerCase() === attackName.trim().toLowerCase(),
  );
  if (!entry && !params.abilityTouch && attackName !== 'Generic attack') {
    throw new Error(
      `Unknown attack. Choose one of: ${[...attacker.attacks.map((a) => a.name), 'Generic attack'].join(', ')}`,
    );
  }
  const attackKind = entry?.kind ?? 'melee';
  const baseBonus = entry
    ? Number.parseInt(entry.attackBonus.split('/')[0] ?? '0', 10) || 0
    : attacker.bab;
  const damageExpr = entry?.damage ?? '1d4';
  const { minThreat, multiplier } = parseCritRange(entry?.crit ?? '20/x2');

  const atkEff = computeEffectiveActorStats(attacker, attackerBuffs);
  const tgtEff = computeEffectiveActorStats(target, targetBuffs);
  const targetAc = tgtEff.ac[acKind].total;

  const applicableMods = [...(entry?.modifiers ?? []), ...activeModifiers].filter((m) =>
    modifierAppliesToAttack(m, attackKind),
  );

  const stackedAtk = stackTypedTerms([
    {
      label: entry?.name ?? attackName,
      value: baseBonus,
      bonusType: 'untyped',
      sourceId: 'atk:base',
      sourceLabel: 'Weapon/BAB',
    },
    ...applicableMods
      .filter((m) => m.attackBonus !== 0)
      .map((m) => ({
        label: m.label,
        value: m.attackBonus,
        bonusType: normalizeBonusType(m.bonusType),
        sourceId: `atkmod:${m.id}`,
        sourceLabel: m.label,
      })),
    ...atkEff.attackModifier.terms
      .filter((t) => t.applied)
      .map((t) => ({
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
      })),
    ...extraAttackModifiers,
  ]);

  const flatDamageBonus = stackTypedTerms(
    applicableMods
      .filter((m) => m.damageBonus !== 0)
      .map((m) => ({
        label: m.label,
        value: m.damageBonus,
        bonusType: normalizeBonusType(m.bonusType),
        sourceId: `dmgmod:${m.id}`,
        sourceLabel: m.label,
      })),
  ).total;

  const attackRoll = rollExpression('1d20', rng, stackedAtk.total);
  const natRoll = attackRoll.dice[0]?.face ?? 1;
  const hit = attackRoll.naturalTwenty
    ? true
    : attackRoll.naturalOne
      ? false
      : attackRoll.total >= targetAc;
  const criticalThreat = hit && natRoll >= minThreat;

  let confirmRoll: AuditableRollResult | null = null;
  let criticalConfirmed = false;
  if (criticalThreat) {
    confirmRoll = rollExpression('1d20', rng, stackedAtk.total);
    criticalConfirmed =
      confirmRoll.naturalTwenty || (!confirmRoll.naturalOne && confirmRoll.total >= targetAc);
  }

  let damageRoll: AuditableRollResult | null = null;
  const extraDamageRolls: ExtraDamageRoll[] = [];
  let rawDamage = 0;
  let finalDamage = 0;

  if (hit) {
    damageRoll = rollExpression(damageExpr, rng, flatDamageBonus);
    rawDamage = Math.max(1, damageRoll.total);
    if (criticalConfirmed) {
      for (let i = 1; i < multiplier; i += 1) {
        rawDamage += Math.max(1, rollExpression(damageExpr, rng, flatDamageBonus).total);
      }
    }
    for (const mod of applicableMods) {
      const dice = mod.damageDice.trim();
      if (!dice) continue;
      const roll = rollExpression(dice, rng);
      extraDamageRolls.push({
        label: mod.label,
        damageType: mod.damageType.trim(),
        multipliesOnCrit: mod.multipliesOnCrit,
        roll,
      });
      rawDamage += Math.max(0, roll.total);
      // PF1e: Precision (e.g. Sneak Attack) and elemental dice do NOT multiply on crits.
      if (criticalConfirmed && mod.multipliesOnCrit) {
        for (let i = 1; i < multiplier; i += 1) {
          rawDamage += Math.max(0, rollExpression(dice, rng).total);
        }
      }
    }
    finalDamage = Math.max(0, rawDamage - damageReduction);
  }

  return {
    attackName: entry?.name ?? attackName,
    attackRoll,
    targetAc,
    hit,
    criticalThreat,
    criticalConfirmed,
    confirmRoll,
    rawDamage,
    finalDamage,
    damageRoll,
    extraDamageRolls,
  };
}

export interface SpellCastResolution {
  readonly spellName: string;
  readonly school: string;
  readonly spellLevel: number;
  readonly slotCost: number;
  readonly isOppositionSchool: boolean;
  readonly arcaneBondConcentrationCheck: CheckResolution | null;
  readonly castSucceeded: boolean;
  readonly saveDc: number;
  readonly saveDcTerms: readonly ModifierTerm[];
  readonly targetSave: CheckResolution | null;
  readonly appliedCondition: ActiveCondition | null;
  readonly notes: string;
}

/**
 * Checks whether an actor with an Arcane Bond object currently has their bonded item equipped.
 */
export function hasArcaneBondEquipped(actor: Actor, items: readonly InventoryItem[]): boolean {
  const bondAbility = actor.specialAbilities.find((s) => s.toLowerCase().includes('arcane bond'));
  if (!bondAbility) return true;
  const match = bondAbility.match(/\(([^)]+)\)/);
  const bondHint = (match?.[1] ?? 'ring').toLowerCase();
  const actorItems = items.filter((i) => i.ownerActorId === actor.id && i.equippedSlot !== null);
  return actorItems.some(
    (i) =>
      i.name.toLowerCase().includes(bondHint) ||
      i.notes.toLowerCase().includes('intelligent heirloom') ||
      (bondHint.includes('ring') && i.equippedSlot === 'ring'),
  );
}

/**
 * Resolves a PF1e spell cast deterministically:
 * - Enforces opposition school 2-slot preparation/cast cost rule.
 * - Enforces missing Arcane Bond DC (20 + spell level) concentration check.
 * - Computes exact Spell Save DC (10 + spell level + Int mod + Spell Focus).
 * - Resolves target saving throw (e.g., Cause Fear -> frightened 1d4 rds on fail, shaken 1 rd on pass).
 */
export function resolveSpellCast(params: {
  caster: Actor;
  spellName: string;
  spellLevel?: number;
  school?: string;
  casterItems?: readonly InventoryItem[];
  casterBuffs?: readonly ActiveBuffInput[];
  target?: Actor;
  targetSaveType?: 'fort' | 'ref' | 'will';
  targetBuffs?: readonly ActiveBuffInput[];
  rng?: RngFn;
}): SpellCastResolution {
  const {
    caster,
    spellName,
    casterItems,
    casterBuffs = [],
    target,
    targetSaveType,
    targetBuffs = [],
    rng = Math.random,
  } = params;

  const prepared = caster.spellsPrepared.find(
    (s) => s.name.toLowerCase() === spellName.toLowerCase(),
  );
  const level = params.spellLevel ?? prepared?.level ?? 1;
  const school =
    (params.school ?? prepared?.school ?? 'universal').split(',')[0]?.trim() ?? 'universal';

  const isOppositionSchool = caster.oppositionSchools.some(
    (opp) => opp.toLowerCase() === school.toLowerCase(),
  );
  const slotCost = level > 0 && isOppositionSchool ? 2 : 1;

  // Check Arcane Bond concentration requirement if casterItems supplied and bond is unequipped
  let arcaneBondConcentrationCheck: CheckResolution | null = null;
  let castSucceeded = true;
  if (casterItems && !hasArcaneBondEquipped(caster, casterItems)) {
    arcaneBondConcentrationCheck = resolveConcentrationCheck({
      actor: caster,
      spellLevel: level,
      reason: 'missing_arcane_bond',
      rng,
    });
    if (!arcaneBondConcentrationCheck.success) {
      castSucceeded = false;
    }
  }

  const effCaster = computeEffectiveActorStats(caster, casterBuffs);
  const dcBreakdown = effCaster.spellDcByLevel(level, school);

  let targetSave: CheckResolution | null = null;
  let appliedCondition: ActiveCondition | null = null;
  let notes = castSucceeded
    ? `Cast ${spellName} (Lvl ${level} ${school}, DC ${dcBreakdown.total}, slot cost ${slotCost}).`
    : `Failed concentration check (missing Arcane Bond, DC ${20 + level}); ${spellName} fizzled.`;

  if (castSucceeded && target) {
    const saveType =
      targetSaveType ?? (spellName.toLowerCase() === 'cause fear' ? 'will' : undefined);

    if (saveType) {
      targetSave = resolveSavingThrow({
        actor: target,
        save: saveType,
        dc: dcBreakdown.total,
        buffs: targetBuffs,
        rng,
      });

      if (spellName.toLowerCase() === 'cause fear') {
        if (targetSave.success) {
          appliedCondition = {
            id: `cond-cause-fear-${Date.now()}`,
            name: 'shaken',
            remainingRounds: 1,
            source: 'Cause Fear',
          };
          notes += ' Target succeeded Will save -> shaken for 1 round.';
        } else {
          const dur = rollExpression('1d4', rng).total;
          appliedCondition = {
            id: `cond-cause-fear-${Date.now()}`,
            name: 'frightened',
            remainingRounds: dur,
            source: 'Cause Fear',
          };
          notes += ` Target failed Will save -> frightened for ${dur} round(s).`;
        }
      }
    }
  }

  return {
    spellName,
    school,
    spellLevel: level,
    slotCost,
    isOppositionSchool,
    arcaneBondConcentrationCheck,
    castSucceeded,
    saveDc: dcBreakdown.total,
    saveDcTerms: dcBreakdown.terms,
    targetSave,
    appliedCondition,
    notes,
  };
}

export interface GraveTouchResolution {
  readonly resourceId: string;
  readonly remainingUses: number;
  readonly maxUses: number;
  readonly touchAttack: AttackResolution;
  readonly appliedCondition: string | null;
  readonly escalatedToFrightened: boolean;
  readonly nextTargetConditions: ActiveCondition[];
}

/**
 * Resolves Dexter's Necromancy School power Grave Touch:
 * - Consumes 1/7 daily uses.
 * - Melee touch attack vs target Touch AC.
 * - On hit against a living foe: applies `shaken` for 1 round (or escalates to `frightened`
 *   for 1 round if already shaken!).
 */
export function resolveGraveTouch(params: {
  caster: Actor;
  target: Actor;
  rng?: RngFn;
}): GraveTouchResolution {
  const { caster, target, rng = Math.random } = params;
  const resource = caster.trackedResources.find((r) =>
    r.name.toLowerCase().includes('grave touch'),
  );
  if (!resource || resource.current < 1) {
    throw new Error('No Grave Touch uses remaining.');
  }

  const touchAttack = resolveAttack({
    attacker: caster,
    target,
    attackName: 'Grave Touch',
    abilityTouch: true,
    acKind: 'touch',
    rng,
  });

  let nextTargetConditions = target.conditions.map((c) => ({ ...c }));
  let appliedCondition: string | null = null;
  let escalatedToFrightened = false;

  if (touchAttack.hit) {
    const res = applyConditionWithEscalation(nextTargetConditions, {
      id: `cond-grave-touch-${Date.now()}`,
      name: 'shaken',
      remainingRounds: 1,
      source: 'Grave Touch',
    });
    nextTargetConditions = res.conditions;
    appliedCondition = res.appliedName;
    escalatedToFrightened = res.escalated && res.appliedName === 'frightened';
  }

  return {
    resourceId: resource.id,
    remainingUses: resource.current - 1,
    maxUses: resource.max,
    touchAttack,
    appliedCondition,
    escalatedToFrightened,
    nextTargetConditions,
  };
}
