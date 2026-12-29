import type {
  ActiveCondition,
  Actor,
  Container,
  InventoryItem,
  PendingRollRequest,
  RollMode,
} from '@aigm/domain';
import { applyConditionWithEscalation, getConditionModifiers } from './conditions.js';
import {
  type DiceRollReceipt,
  createPendingRollRequest,
  rollDiceDigital,
  rollFormulaDigital,
  submitPhysicalRoll,
} from './dice.js';
import {
  type ActiveBuff,
  computeSpellDc,
  isSchoolOpposition,
  recomputeCharacterSheet,
} from './sheet.js';
import {
  DEFAULT_PF1E_HOUSE_RULINGS,
  type HouseRulings,
  type ModifierTermInput,
  type StackedModifiersResult,
  stackTypedTerms,
} from './stacking.js';

export interface RollInput {
  readonly mode?: RollMode;
  readonly seed?: string;
  readonly physicalFaces?: readonly number[];
  readonly requestId?: string;
  readonly campaignId?: string;
}

function executeD20Roll(params: {
  readonly label: string;
  readonly actorId: string;
  readonly modifierTotal: number;
  readonly targetDc: number | null;
  readonly roll?: RollInput;
}): { readonly receipt?: DiceRollReceipt; readonly pendingRequest?: PendingRollRequest } {
  const mode = params.roll?.mode ?? (params.roll?.physicalFaces ? 'physical' : 'digital');

  if (mode === 'physical') {
    const req = createPendingRollRequest({
      requestId: params.roll?.requestId ?? `roll-${params.actorId}-${Date.now()}`,
      campaignId: params.roll?.campaignId ?? 'local',
      actorId: params.actorId,
      label: params.label,
      diceSides: [20],
      modifierTotal: params.modifierTotal,
      targetDc: params.targetDc,
      preferredMode: 'physical',
    });
    if (params.roll?.physicalFaces) {
      return {
        receipt: submitPhysicalRoll(req, params.roll.physicalFaces),
      };
    }
    return { pendingRequest: req };
  }

  return {
    receipt: rollDiceDigital({
      diceSides: [20],
      modifierTotal: params.modifierTotal,
      targetDc: params.targetDc,
      seed: params.roll?.seed ?? `${params.actorId}:${params.label}`,
      label: params.label,
    }),
  };
}

export interface AttackResolutionResult {
  readonly kind: 'attack';
  readonly attackerId: string;
  readonly targetId: string;
  readonly attackName: string;
  readonly attackKind: 'melee' | 'ranged' | 'special';
  readonly targetAcKind: 'normal' | 'touch' | 'flatFooted';
  readonly targetAc: number;
  readonly attackBreakdown: StackedModifiersResult;
  readonly rollReceipt?: DiceRollReceipt;
  readonly pendingRollRequest?: PendingRollRequest;
  readonly hit: boolean | null;
  readonly criticalThreat: boolean;
  readonly damageReceipt?: DiceRollReceipt;
  readonly totalDamage: number;
}

function parseCritRange(critText: string): number {
  const m = critText.replace(/[\u2012\u2013\u2212]/g, '-').match(/(\d+)\s*-\s*20/);
  if (m?.[1]) {
    const val = Number.parseInt(m[1], 10);
    if (val >= 15 && val <= 20) return val;
  }
  return 20;
}

export function resolveAttack(params: {
  readonly attacker: Actor;
  readonly target: Actor;
  readonly attackId?: string;
  readonly attackName?: string;
  readonly attackKind?: 'melee' | 'ranged' | 'special';
  readonly touchAttack?: boolean;
  readonly targetFlatFooted?: boolean;
  readonly flanking?: boolean;
  readonly coverAcBonus?: number;
  readonly attackerBuffs?: readonly ActiveBuff[];
  readonly targetBuffs?: readonly ActiveBuff[];
  readonly extraAttackTerms?: readonly ModifierTermInput[];
  readonly damageFormulaOverride?: string;
  readonly houseRulings?: HouseRulings;
  readonly roll?: RollInput;
  readonly damageSeed?: string;
}): AttackResolutionResult {
  const rulings = params.houseRulings ?? DEFAULT_PF1E_HOUSE_RULINGS;
  const attackerSheet = recomputeCharacterSheet(params.attacker, { buffs: params.attackerBuffs });
  const targetSheet = recomputeCharacterSheet(params.target, { buffs: params.targetBuffs });
  const targetCond = getConditionModifiers(params.target.conditions);

  const matchedAttack =
    (params.attackId
      ? attackerSheet.attacks.find((a) => a.id === params.attackId)
      : params.attackName
        ? attackerSheet.attacks.find(
            (a) => a.name.toLowerCase() === params.attackName?.toLowerCase(),
          )
        : attackerSheet.attacks[0]) ?? null;

  const attackKind = params.attackKind ?? matchedAttack?.kind ?? 'melee';
  const attackName = params.attackName ?? matchedAttack?.name ?? 'Unarmed Strike';

  const attackTerms: ModifierTermInput[] = [];
  if (matchedAttack) {
    for (const t of matchedAttack.breakdown.applied) {
      attackTerms.push({
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
      });
    }
  } else {
    const abMod =
      attackKind === 'ranged'
        ? attackerSheet.abilityModifiers.dex
        : attackerSheet.abilityModifiers.str;
    attackTerms.push(
      {
        label: 'BAB',
        value: params.attacker.bab,
        bonusType: 'bab',
        sourceId: 'base:bab',
        sourceLabel: 'BAB',
      },
      {
        label: attackKind === 'ranged' ? 'Dex' : 'Str',
        value: abMod,
        bonusType: 'ability',
        sourceId: attackKind === 'ranged' ? 'ability:dex' : 'ability:str',
        sourceLabel: attackKind === 'ranged' ? 'Dex' : 'Str',
      },
    );
  }

  if (params.flanking && attackKind === 'melee') {
    attackTerms.push({
      label: 'Flanking',
      value: rulings.flankingAttackBonus,
      bonusType: 'untyped',
      sourceId: 'tactical:flanking',
      sourceLabel: 'Flanking',
    });
  }

  if (params.extraAttackTerms) {
    attackTerms.push(...params.extraAttackTerms);
  }

  const attackBreakdown = stackTypedTerms(attackTerms);

  const targetAcKind: 'normal' | 'touch' | 'flatFooted' = params.touchAttack
    ? 'touch'
    : params.targetFlatFooted
      ? 'flatFooted'
      : 'normal';

  const baseTargetAc =
    targetAcKind === 'touch'
      ? targetSheet.ac.touch
      : targetAcKind === 'flatFooted'
        ? targetSheet.ac.flatFooted
        : targetSheet.ac.normal;

  const tacticalAcTerms: ModifierTermInput[] = [
    {
      label: `Target ${targetAcKind} AC`,
      value: baseTargetAc,
      bonusType: 'untyped',
      sourceId: 'target:base-ac',
      sourceLabel: targetAcKind,
    },
    ...(attackKind === 'melee' ? targetCond.acMeleeOnly : targetCond.acRangedOnly),
    ...(params.coverAcBonus
      ? [
          {
            label: 'Cover',
            value: params.coverAcBonus,
            bonusType: 'untyped' as const,
            sourceId: 'tactical:cover',
            sourceLabel: 'Cover',
          },
        ]
      : []),
  ];
  const targetAc = stackTypedTerms(tacticalAcTerms).total;

  const rollRes = executeD20Roll({
    label: `${params.attacker.name}: ${attackName} vs ${params.target.name}`,
    actorId: params.attacker.id,
    modifierTotal: attackBreakdown.total,
    targetDc: targetAc,
    roll: params.roll,
  });

  if (!rollRes.receipt) {
    return {
      kind: 'attack',
      attackerId: params.attacker.id,
      targetId: params.target.id,
      attackName,
      attackKind,
      targetAcKind,
      targetAc,
      attackBreakdown,
      pendingRollRequest: rollRes.pendingRequest,
      hit: null,
      criticalThreat: false,
      totalDamage: 0,
    };
  }

  const rawD20 = rollRes.receipt.rawFaces[0] ?? 1;
  const hit =
    !rollRes.receipt.natural1 && (rollRes.receipt.natural20 || rollRes.receipt.total >= targetAc);
  const critMin = parseCritRange(matchedAttack?.crit ?? '20/x2');
  const criticalThreat = hit && rawD20 >= critMin;

  let damageReceipt: DiceRollReceipt | undefined;
  let totalDamage = 0;

  if (hit) {
    const formula = params.damageFormulaOverride ?? matchedAttack?.damage ?? '1d3';
    if (formula && formula !== '0') {
      damageReceipt = rollFormulaDigital({
        formula,
        seed: params.damageSeed ?? `${params.roll?.seed ?? params.attacker.id}:dmg`,
        label: `${attackName} damage`,
      });
      totalDamage = Math.max(1, damageReceipt.total);
    }
  }

  return {
    kind: 'attack',
    attackerId: params.attacker.id,
    targetId: params.target.id,
    attackName,
    attackKind,
    targetAcKind,
    targetAc,
    attackBreakdown,
    rollReceipt: rollRes.receipt,
    hit,
    criticalThreat,
    damageReceipt,
    totalDamage,
  };
}

export interface SavingThrowResolutionResult {
  readonly kind: 'save';
  readonly actorId: string;
  readonly saveType: 'fort' | 'ref' | 'will';
  readonly dc: number;
  readonly breakdown: StackedModifiersResult;
  readonly rollReceipt?: DiceRollReceipt;
  readonly pendingRollRequest?: PendingRollRequest;
  readonly succeeded: boolean | null;
}

export function resolveSavingThrow(params: {
  readonly actor: Actor;
  readonly saveType: 'fort' | 'ref' | 'will';
  readonly dc: number;
  readonly buffs?: readonly ActiveBuff[];
  readonly extraTerms?: readonly ModifierTermInput[];
  readonly roll?: RollInput;
}): SavingThrowResolutionResult {
  const sheet = recomputeCharacterSheet(params.actor, { buffs: params.buffs });
  const baseBreakdown =
    params.saveType === 'fort'
      ? sheet.saves.fortBreakdown
      : params.saveType === 'ref'
        ? sheet.saves.refBreakdown
        : sheet.saves.willBreakdown;

  const breakdown = params.extraTerms?.length
    ? stackTypedTerms([
        ...baseBreakdown.applied.map((t) => ({
          label: t.label,
          value: t.value,
          bonusType: t.bonusType,
          sourceId: t.sourceId,
          sourceLabel: t.sourceLabel,
        })),
        ...params.extraTerms,
      ])
    : baseBreakdown;

  const rollRes = executeD20Roll({
    label: `${params.actor.name}: ${params.saveType.toUpperCase()} save (DC ${params.dc})`,
    actorId: params.actor.id,
    modifierTotal: breakdown.total,
    targetDc: params.dc,
    roll: params.roll,
  });

  if (!rollRes.receipt) {
    return {
      kind: 'save',
      actorId: params.actor.id,
      saveType: params.saveType,
      dc: params.dc,
      breakdown,
      pendingRollRequest: rollRes.pendingRequest,
      succeeded: null,
    };
  }

  // PF1e RAW: natural 20 always succeeds on saving throws; natural 1 always fails
  const succeeded =
    !rollRes.receipt.natural1 && (rollRes.receipt.natural20 || rollRes.receipt.total >= params.dc);

  return {
    kind: 'save',
    actorId: params.actor.id,
    saveType: params.saveType,
    dc: params.dc,
    breakdown,
    rollReceipt: rollRes.receipt,
    succeeded,
  };
}

export interface SkillCheckResolutionResult {
  readonly kind: 'skill';
  readonly actorId: string;
  readonly skillName: string;
  readonly dc: number | null;
  readonly breakdown: StackedModifiersResult;
  readonly rollReceipt?: DiceRollReceipt;
  readonly pendingRollRequest?: PendingRollRequest;
  readonly succeeded: boolean | null;
}

export function resolveSkillCheck(params: {
  readonly actor: Actor;
  readonly skillName: string;
  readonly dc?: number | null;
  readonly items?: readonly InventoryItem[];
  readonly containers?: readonly Container[];
  readonly buffs?: readonly ActiveBuff[];
  readonly extraTerms?: readonly ModifierTermInput[];
  readonly roll?: RollInput;
}): SkillCheckResolutionResult {
  const sheet = recomputeCharacterSheet(params.actor, {
    items: params.items,
    containers: params.containers,
    buffs: params.buffs,
  });

  const skill = sheet.skills.find(
    (s) => s.name.toLowerCase() === params.skillName.trim().toLowerCase(),
  );

  const terms: ModifierTermInput[] = skill
    ? skill.breakdown.applied.map((t) => ({
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
      }))
    : [
        {
          label: `Untrained ${params.skillName}`,
          value: 0,
          bonusType: 'untyped',
          sourceId: `base:skill:${params.skillName.toLowerCase()}`,
          sourceLabel: params.skillName,
        },
        ...getConditionModifiers(params.actor.conditions).skills,
      ];

  if (params.extraTerms) {
    terms.push(...params.extraTerms);
  }

  const breakdown = stackTypedTerms(terms);
  const dc = params.dc ?? null;

  const rollRes = executeD20Roll({
    label: `${params.actor.name}: ${params.skillName}${dc !== null ? ` (DC ${dc})` : ''}`,
    actorId: params.actor.id,
    modifierTotal: breakdown.total,
    targetDc: dc,
    roll: params.roll,
  });

  if (!rollRes.receipt) {
    return {
      kind: 'skill',
      actorId: params.actor.id,
      skillName: params.skillName,
      dc,
      breakdown,
      pendingRollRequest: rollRes.pendingRequest,
      succeeded: null,
    };
  }

  return {
    kind: 'skill',
    actorId: params.actor.id,
    skillName: params.skillName,
    dc,
    breakdown,
    rollReceipt: rollRes.receipt,
    succeeded: dc !== null ? rollRes.receipt.total >= dc : null,
  };
}

export function arcaneBondRemovalConcentrationDc(
  spellLevel: number,
  houseRulings: HouseRulings = DEFAULT_PF1E_HOUSE_RULINGS,
): number {
  return houseRulings.arcaneBondMissingBaseDc + spellLevel;
}

export interface ConcentrationCheckResult {
  readonly kind: 'concentration';
  readonly actorId: string;
  readonly reason: string;
  readonly dc: number;
  readonly breakdown: StackedModifiersResult;
  readonly rollReceipt?: DiceRollReceipt;
  readonly pendingRollRequest?: PendingRollRequest;
  readonly succeeded: boolean | null;
}

export function resolveConcentrationCheck(params: {
  readonly actor: Actor;
  readonly dc: number;
  readonly reason: string;
  readonly castingDefensively?: boolean;
  readonly buffs?: readonly ActiveBuff[];
  readonly extraTerms?: readonly ModifierTermInput[];
  readonly roll?: RollInput;
}): ConcentrationCheckResult {
  const sheet = recomputeCharacterSheet(params.actor, { buffs: params.buffs });
  const terms: ModifierTermInput[] = sheet.concentrationBreakdown.applied.map((t) => ({
    label: t.label,
    value: t.value,
    bonusType: t.bonusType,
    sourceId: t.sourceId,
    sourceLabel: t.sourceLabel,
  }));

  if (params.castingDefensively && params.actor.feats.some((f) => /combat casting/i.test(f))) {
    terms.push({
      label: 'Combat Casting',
      value: 4,
      bonusType: 'untyped',
      sourceId: 'feat:combat-casting',
      sourceLabel: 'Combat Casting',
    });
  }

  if (params.extraTerms) {
    terms.push(...params.extraTerms);
  }

  const breakdown = stackTypedTerms(terms);
  const rollRes = executeD20Roll({
    label: `${params.actor.name}: Concentration (${params.reason}, DC ${params.dc})`,
    actorId: params.actor.id,
    modifierTotal: breakdown.total,
    targetDc: params.dc,
    roll: params.roll,
  });

  if (!rollRes.receipt) {
    return {
      kind: 'concentration',
      actorId: params.actor.id,
      reason: params.reason,
      dc: params.dc,
      breakdown,
      pendingRollRequest: rollRes.pendingRequest,
      succeeded: null,
    };
  }

  return {
    kind: 'concentration',
    actorId: params.actor.id,
    reason: params.reason,
    dc: params.dc,
    breakdown,
    rollReceipt: rollRes.receipt,
    succeeded: rollRes.receipt.total >= params.dc,
  };
}

export interface SpellCastResolutionResult {
  readonly kind: 'spell-cast';
  readonly casterId: string;
  readonly spellName: string;
  readonly spellLevel: number;
  readonly school: string;
  readonly saveDc: number;
  readonly saveDcBreakdown: StackedModifiersResult;
  readonly isOppositionSchool: boolean;
  readonly slotsRequired: number;
  readonly usedArcaneBond: boolean;
  readonly arcaneBondConcentrationCheck?: ConcentrationCheckResult;
  readonly castSucceeded: boolean;
  readonly failureReason?: string;
  readonly resourceDeltas: readonly {
    readonly kind: 'prepared_spell' | 'tracked_resource';
    readonly id: string;
    readonly delta: number;
  }[];
}

/**
 * Deterministic PF1e spell casting resolver supporting:
 * - Opposition school 2-slot rule (when preparing/casting an opposition school spell)
 * - Arcane Bond 1/day spontaneous cast of any spellbook spell
 * - Arcane Bond item missing/unequipped concentration check (DC 20 + spell level)
 * - Live Spell DC calculation (`10 + spellLevel + statMod + Spell Focus`)
 */
export function resolveSpellCast(params: {
  readonly caster: Actor;
  readonly spellName: string;
  readonly spellLevel?: number;
  readonly school?: string;
  readonly useArcaneBond?: boolean;
  readonly wearingArcaneBondItem?: boolean;
  readonly items?: readonly InventoryItem[];
  readonly buffs?: readonly ActiveBuff[];
  readonly houseRulings?: HouseRulings;
  readonly roll?: RollInput;
}): SpellCastResolutionResult {
  const rulings = params.houseRulings ?? DEFAULT_PF1E_HOUSE_RULINGS;
  const prepared = params.caster.spellsPrepared.find(
    (s) => s.name.toLowerCase() === params.spellName.trim().toLowerCase(),
  );

  const spellLevel = params.spellLevel ?? prepared?.level ?? 1;
  const school = params.school ?? prepared?.school ?? 'Universal';
  const isOpposition = isSchoolOpposition(school, params.caster.oppositionSchools);
  const slotsRequired = spellLevel === 0 ? 0 : isOpposition ? rulings.oppositionSchoolSlotCost : 1;

  const saveDcBreakdown = computeSpellDc({
    actor: params.caster,
    spellLevel,
    school,
    buffs: params.buffs,
  });

  // Determine whether the caster has an Arcane Bond and is wearing/holding it
  const arcaneBondRes = params.caster.trackedResources.find((r) => /arcane bond/i.test(r.name));
  const hasArcaneBondFeature =
    Boolean(arcaneBondRes) || params.caster.specialAbilities.some((s) => /arcane bond/i.test(s));

  let wearingBondItem = params.wearingArcaneBondItem;
  if (wearingBondItem === undefined && hasArcaneBondFeature && params.items) {
    // Check if an Arcane Bond ring (e.g. Ring of sustenance / signet) is equipped
    const bondNameMatch = arcaneBondRes?.name.match(/Arcane Bond\s*\(([^)]+)\)/i);
    const bondItemName = bondNameMatch?.[1]?.trim().toLowerCase();
    if (bondItemName) {
      const bondItem = params.items.find(
        (i) => i.ownerActorId === params.caster.id && i.name.toLowerCase() === bondItemName,
      );
      if (bondItem) {
        wearingBondItem = bondItem.equippedSlot !== null;
      }
    }
  }

  const useArcaneBond = params.useArcaneBond ?? false;
  const resourceDeltas: {
    readonly kind: 'prepared_spell' | 'tracked_resource';
    readonly id: string;
    readonly delta: number;
  }[] = [];

  // Arcane Bond cannot cast spells from opposition schools (PF1e RAW)
  if (useArcaneBond) {
    if (!arcaneBondRes || arcaneBondRes.current < 1) {
      return {
        kind: 'spell-cast',
        casterId: params.caster.id,
        spellName: params.spellName,
        spellLevel,
        school,
        saveDc: saveDcBreakdown.total,
        saveDcBreakdown,
        isOppositionSchool: isOpposition,
        slotsRequired,
        usedArcaneBond: true,
        castSucceeded: false,
        failureReason: 'No Arcane Bond daily uses remaining.',
        resourceDeltas: [],
      };
    }
    if (isOpposition) {
      return {
        kind: 'spell-cast',
        casterId: params.caster.id,
        spellName: params.spellName,
        spellLevel,
        school,
        saveDc: saveDcBreakdown.total,
        saveDcBreakdown,
        isOppositionSchool: true,
        slotsRequired,
        usedArcaneBond: true,
        castSucceeded: false,
        failureReason: `Arcane Bond cannot be used to cast spells from opposition school (${school}).`,
        resourceDeltas: [],
      };
    }
    resourceDeltas.push({
      kind: 'tracked_resource',
      id: arcaneBondRes.id,
      delta: -1,
    });
  } else if (spellLevel > 0) {
    if (!prepared) {
      return {
        kind: 'spell-cast',
        casterId: params.caster.id,
        spellName: params.spellName,
        spellLevel,
        school,
        saveDc: saveDcBreakdown.total,
        saveDcBreakdown,
        isOppositionSchool: isOpposition,
        slotsRequired,
        usedArcaneBond: false,
        castSucceeded: false,
        failureReason: `Spell "${params.spellName}" is not prepared.`,
        resourceDeltas: [],
      };
    }
    if (!prepared.unlimited && prepared.castsLeft < slotsRequired) {
      return {
        kind: 'spell-cast',
        casterId: params.caster.id,
        spellName: params.spellName,
        spellLevel,
        school,
        saveDc: saveDcBreakdown.total,
        saveDcBreakdown,
        isOppositionSchool: isOpposition,
        slotsRequired,
        usedArcaneBond: false,
        castSucceeded: false,
        failureReason: isOpposition
          ? `Opposition school "${school}" requires ${slotsRequired} prepared slots (only ${prepared.castsLeft} available).`
          : `No prepared uses remaining for "${params.spellName}".`,
        resourceDeltas: [],
      };
    }
    if (!prepared.unlimited) {
      resourceDeltas.push({
        kind: 'prepared_spell',
        id: prepared.id,
        delta: -slotsRequired,
      });
    }
  }

  // If bonded item is removed / not worn, PF1e requires a Concentration check DC 20 + spell level!
  let arcaneBondConcentrationCheck: ConcentrationCheckResult | undefined;
  let castSucceeded = true;
  let failureReason: string | undefined;

  if (hasArcaneBondFeature && wearingBondItem === false) {
    const dc = arcaneBondRemovalConcentrationDc(spellLevel, rulings);
    arcaneBondConcentrationCheck = resolveConcentrationCheck({
      actor: params.caster,
      dc,
      reason: `Casting ${params.spellName} without Arcane Bond item`,
      buffs: params.buffs,
      roll: params.roll,
    });
    if (arcaneBondConcentrationCheck.succeeded === false) {
      castSucceeded = false;
      failureReason = `Failed Arcane Bond concentration check (DC ${dc}). Spell lost.`;
    }
  }

  return {
    kind: 'spell-cast',
    casterId: params.caster.id,
    spellName: params.spellName,
    spellLevel,
    school,
    saveDc: saveDcBreakdown.total,
    saveDcBreakdown,
    isOppositionSchool: isOpposition,
    slotsRequired,
    usedArcaneBond: useArcaneBond,
    arcaneBondConcentrationCheck,
    castSucceeded,
    failureReason,
    resourceDeltas,
  };
}

export interface GraveTouchResolutionResult {
  readonly kind: 'grave-touch';
  readonly casterId: string;
  readonly targetId: string;
  readonly resourceId: string;
  readonly usesBefore: number;
  readonly usesAfter: number;
  readonly maxUses: number;
  readonly touchAttack: AttackResolutionResult;
  readonly appliedCondition: ActiveCondition | null;
  readonly escalatedToFrightened: boolean;
  readonly nextTargetConditions: ActiveCondition[];
}

/**
 * Deterministic PF1e Necromancy School Power: Grave Touch (Sp).
 * - Consumes 1 daily use (e.g. 7/day -> 6/7 -> 5/7).
 * - Resolves melee touch attack against target Touch AC.
 * - On hit: applies `shaken` for max(1, floor(wizardLevel / 2)) rounds.
 * - If target is already shaken (and target HD <= wizardLevel, or per escalation), escalates to `frightened` for 1 round.
 */
export function resolveGraveTouch(params: {
  readonly caster: Actor;
  readonly target: Actor;
  readonly conditionId?: string;
  readonly casterBuffs?: readonly ActiveBuff[];
  readonly targetBuffs?: readonly ActiveBuff[];
  readonly roll?: RollInput;
}): GraveTouchResolutionResult {
  const res = params.caster.trackedResources.find((r) => /grave touch/i.test(r.name));
  if (!res) {
    throw new Error(`Actor "${params.caster.name}" does not have Grave Touch tracked resource.`);
  }
  if (res.current <= 0) {
    throw new Error(`No Grave Touch uses remaining (${res.current}/${res.max}).`);
  }

  const touchAttack = resolveAttack({
    attacker: params.caster,
    target: params.target,
    attackName: 'Grave Touch (Melee Touch)',
    attackKind: 'melee',
    touchAttack: true,
    damageFormulaOverride: '0',
    attackerBuffs: params.casterBuffs,
    targetBuffs: params.targetBuffs,
    roll: params.roll,
  });

  let appliedCondition: ActiveCondition | null = null;
  let escalatedToFrightened = false;
  let nextTargetConditions = params.target.conditions.map((c) => ({ ...c }));

  if (touchAttack.hit) {
    const durationRounds = Math.max(1, Math.floor(Math.max(1, params.caster.level) / 2));
    const alreadyShaken = params.target.conditions.some(
      (c) => c.name.trim().toLowerCase() === 'shaken',
    );
    const canEscalate = alreadyShaken && params.target.level <= Math.max(1, params.caster.level);

    const incoming: ActiveCondition = {
      id: params.conditionId ?? `cond-grave-touch-${params.target.id}`,
      name: 'shaken',
      remainingRounds: canEscalate ? 1 : durationRounds,
      source: `Grave Touch (${params.caster.name})`,
    };

    const escalation = applyConditionWithEscalation(params.target.conditions, incoming, {
      allowFearEscalation: canEscalate,
    });
    nextTargetConditions = escalation.conditions;
    appliedCondition = escalation.appliedCondition;
    escalatedToFrightened = escalation.appliedCondition.name === 'frightened';
  }

  return {
    kind: 'grave-touch',
    casterId: params.caster.id,
    targetId: params.target.id,
    resourceId: res.id,
    usesBefore: res.current,
    usesAfter: res.current - 1,
    maxUses: res.max,
    touchAttack,
    appliedCondition,
    escalatedToFrightened,
    nextTargetConditions,
  };
}
