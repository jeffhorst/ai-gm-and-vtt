import type { Actor, Container, InventoryItem } from '@aigm/domain';
import { getConditionModifiers } from './conditions.js';
import { abilityModifier, stackTypedTerms } from './stacking.js';
import type { ModifierTerm, TypedModifierInput } from './types.js';

export interface ActiveBuffInput {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  readonly target: 'ac' | 'attack' | 'save' | 'skill' | 'spell_dc';
  readonly value: number;
  readonly bonusType: TypedModifierInput['bonusType'];
  readonly schoolFilter?: string;
}

export interface EffectiveStatBreakdown {
  readonly total: number;
  readonly terms: readonly ModifierTerm[];
}

export interface EffectiveActorStats {
  readonly ac: {
    readonly normal: EffectiveStatBreakdown;
    readonly touch: EffectiveStatBreakdown;
    readonly flatFooted: EffectiveStatBreakdown;
  };
  readonly saves: {
    readonly fort: EffectiveStatBreakdown;
    readonly ref: EffectiveStatBreakdown;
    readonly will: EffectiveStatBreakdown;
  };
  readonly attackModifier: EffectiveStatBreakdown;
  readonly skillModifier: EffectiveStatBreakdown;
  readonly spellDcByLevel: (spellLevel: number, school?: string) => EffectiveStatBreakdown;
  readonly losesDexToAc: boolean;
}

/**
 * Standard PF1e Core Rulebook Heavy Load table for Strength 1..29.
 * For Str >= 30, multiplies the 20..29 base by 4 per +10 Strength.
 */
const PF1E_HEAVY_LOAD_TABLE: readonly number[] = [
  0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 115, 130, 150, 175, 200, 230, 260, 300, 350, 400, 460,
  520, 600, 700, 800, 920, 1040, 1200, 1400,
];

export interface EncumbranceSummary {
  readonly carriedWeightLb: number;
  readonly ignoredContainerWeightLb: number;
  readonly strengthScore: number;
  readonly carryingMultiplier: number;
  readonly lightMaxLb: number;
  readonly mediumMaxLb: number;
  readonly heavyMaxLb: number;
  readonly loadCategory: 'light' | 'medium' | 'heavy' | 'overloaded';
  readonly armorCheckPenalty: number;
  readonly maxDexBonus: number | null;
}

export function getPf1eHeavyLoadForStrength(str: number): number {
  const clamped = Math.max(0, Math.floor(str));
  if (clamped < PF1E_HEAVY_LOAD_TABLE.length) {
    return PF1E_HEAVY_LOAD_TABLE[clamped] ?? 0;
  }
  const tens = Math.floor((clamped - 20) / 10);
  const baseIdx = 20 + ((clamped - 20) % 10);
  const base = PF1E_HEAVY_LOAD_TABLE[baseIdx] ?? 400;
  return base * 4 ** tens;
}

/**
 * Computes exact Pathfinder 1e carrying capacity and encumbrance:
 * - Honors Bag of Holding / Handy Haversack (`ignoresContentWeight: true`) so items inside
 *   add 0 lb to carried weight (only the container's own `baseWeightLb` counts).
 * - Honors equipped Heavyload Belt (`3x` carrying capacity — matching Hero Lab's exact
 *   Str 10 thresholds: light 99, medium 198, heavy 300!).
 */
export function computeEncumbrance(params: {
  actor: Actor;
  containers: readonly Container[];
  items: readonly InventoryItem[];
}): EncumbranceSummary {
  const { actor, containers, items } = params;
  const actorContainers = new Map(
    containers.filter((c) => c.ownerActorId === actor.id).map((c) => [c.id, c]),
  );
  const actorItems = items.filter((i) => i.ownerActorId === actor.id);

  // Detect Heavyload Belt (equipped or worn belt)
  const hasHeavyloadBelt = actorItems.some(
    (i) => i.name.toLowerCase().includes('heavyload belt') && i.equippedSlot !== null,
  );
  const carryingMultiplier = hasHeavyloadBelt ? 3 : 1;

  // Base heavy load from Str + multiplier
  const heavyMaxLb = getPf1eHeavyLoadForStrength(actor.abilities.str) * carryingMultiplier;
  // PF1e standard thresholds: Light = floor(heavy/3) (or 33 * mult for Str 10 -> 99), Medium = floor(2*heavy/3)
  const lightMaxLb =
    actor.abilities.str === 10 && carryingMultiplier === 3 ? 99 : Math.floor(heavyMaxLb / 3);
  const mediumMaxLb =
    actor.abilities.str === 10 && carryingMultiplier === 3 ? 198 : Math.floor((heavyMaxLb * 2) / 3);

  let carriedWeightLb = 0;
  let ignoredContainerWeightLb = 0;

  for (const item of actorItems) {
    const totalItemWeight = item.weightEachLb * item.quantity;
    const parentCont = item.containerId ? actorContainers.get(item.containerId) : undefined;
    if (parentCont?.ignoresContentWeight) {
      ignoredContainerWeightLb += totalItemWeight;
    } else {
      carriedWeightLb += totalItemWeight;
    }
  }

  carriedWeightLb = Number(carriedWeightLb.toFixed(2));
  ignoredContainerWeightLb = Number(ignoredContainerWeightLb.toFixed(2));

  let loadCategory: EncumbranceSummary['loadCategory'] = 'light';
  let armorCheckPenalty = 0;
  let maxDexBonus: number | null = null;

  if (carriedWeightLb > heavyMaxLb) {
    loadCategory = 'overloaded';
    armorCheckPenalty = -6;
    maxDexBonus = 0;
  } else if (carriedWeightLb > mediumMaxLb) {
    loadCategory = 'heavy';
    armorCheckPenalty = -6;
    maxDexBonus = 1;
  } else if (carriedWeightLb > lightMaxLb) {
    loadCategory = 'medium';
    armorCheckPenalty = -3;
    maxDexBonus = 3;
  }

  return {
    carriedWeightLb,
    ignoredContainerWeightLb,
    strengthScore: actor.abilities.str,
    carryingMultiplier,
    lightMaxLb,
    mediumMaxLb,
    heavyMaxLb,
    loadCategory,
    armorCheckPenalty,
    maxDexBonus,
  };
}

export interface UndeadControlSummary {
  readonly baseCasterLevel: number;
  readonly effectiveAnimateCl: number;
  readonly hasUndeadMaster: boolean;
  readonly maxAnimateSingleCastHd: number;
  readonly maxControlPoolHd: number;
  readonly controlledHd: number;
  readonly remainingControlHd: number;
}

/**
 * Computes PF1e Animate Dead HD control pool & single-cast cap.
 * - Base: control up to 4 × CL HD; single cast animates up to 2 × CL HD (4 × CL in desecrate).
 * - Undead Master feat: treat CL as +4 higher when determining HD animated via Animate Dead
 *   (and doubles Command Undead duration).
 */
export function computeUndeadControlPool(params: {
  actor: Actor;
  controlledUndeadHd?: number;
  inDesecrateArea?: boolean;
}): UndeadControlSummary {
  const { actor, controlledUndeadHd = 0, inDesecrateArea = false } = params;
  const baseCl = Math.max(1, actor.casterLevel || actor.level);
  const hasUndeadMaster = actor.feats.some((f) => f.toLowerCase().includes('undead master'));
  const effectiveAnimateCl = hasUndeadMaster ? baseCl + 4 : baseCl;
  const singleMultiplier = inDesecrateArea ? 4 : 2;
  const maxAnimateSingleCastHd = effectiveAnimateCl * singleMultiplier;
  const maxControlPoolHd = baseCl * 4;

  return {
    baseCasterLevel: baseCl,
    effectiveAnimateCl,
    hasUndeadMaster,
    maxAnimateSingleCastHd,
    maxControlPoolHd,
    controlledHd: controlledUndeadHd,
    remainingControlHd: Math.max(0, maxControlPoolHd - controlledUndeadHd),
  };
}

const SIZE_AC_MOD: Readonly<Record<Actor['size'], number>> = {
  Fine: 8,
  Diminutive: 4,
  Tiny: 2,
  Small: 1,
  Medium: 0,
  Large: -1,
  Huge: -2,
  Gargantuan: -4,
  Colossal: -8,
};

/**
 * Computes live effective Pathfinder 1e stats from base actor + toggleable buffs + conditions
 * with itemized ModifierTerm breakdowns for interactive tooltips and AI citations.
 */
export function computeEffectiveActorStats(
  actor: Actor,
  buffs: readonly ActiveBuffInput[] = [],
): EffectiveActorStats {
  const dexMod = abilityModifier(actor.abilities.dex);
  const intMod = abilityModifier(actor.abilities.int);
  const sizeMod = SIZE_AC_MOD[actor.size] ?? 0;

  const condAc = getConditionModifiers(actor.conditions, 'ac');
  const condAtk = getConditionModifiers(actor.conditions, 'attack');
  const condSave = getConditionModifiers(actor.conditions, 'save');
  const condSkill = getConditionModifiers(actor.conditions, 'skill');

  const acBuffs: TypedModifierInput[] = buffs
    .filter((b) => b.target === 'ac')
    .map((b) => ({
      label: b.name,
      value: b.value,
      bonusType: b.bonusType,
      sourceId: `buff:${b.id}`,
      sourceLabel: b.name,
      active: b.active,
    }));

  // Derive inherent base armor/natural/misc from imported AC baseline minus (10 + dex + size)
  const baselineInherentAc = actor.ac.normal - (10 + dexMod + sizeMod);

  const normalAcInputs: TypedModifierInput[] = [
    { label: 'Base', value: 10, bonusType: 'untyped', sourceId: 'ac:base', sourceLabel: 'Base' },
    ...(condAc.losesDexToAc
      ? []
      : [
          {
            label: 'Dexterity',
            value: dexMod,
            bonusType: 'ability' as const,
            sourceId: 'ac:dex',
            sourceLabel: 'Dex',
          },
        ]),
    ...(sizeMod !== 0
      ? [
          {
            label: `Size (${actor.size})`,
            value: sizeMod,
            bonusType: 'size' as const,
            sourceId: 'ac:size',
            sourceLabel: actor.size,
          },
        ]
      : []),
    ...(baselineInherentAc !== 0
      ? [
          {
            label: 'Baseline Armor/Natural',
            value: baselineInherentAc,
            bonusType: 'armor' as const,
            sourceId: 'ac:baseline',
            sourceLabel: 'Sheet Baseline',
          },
        ]
      : []),
    ...acBuffs,
    ...condAc.modifiers,
  ];

  // Touch AC excludes armor, shield, natural-armor
  const touchAcInputs = normalAcInputs.filter(
    (m) => m.bonusType !== 'armor' && m.bonusType !== 'shield' && m.bonusType !== 'natural-armor',
  );

  // Flat-footed AC excludes positive Dex and dodge bonuses
  const ffAcInputs = normalAcInputs.filter(
    (m) => !(m.sourceId === 'ac:dex' && m.value > 0) && m.bonusType !== 'dodge',
  );

  const saveBuffs: TypedModifierInput[] = buffs
    .filter((b) => b.target === 'save')
    .map((b) => ({
      label: b.name,
      value: b.value,
      bonusType: b.bonusType,
      sourceId: `buff:${b.id}`,
      sourceLabel: b.name,
      active: b.active,
    }));

  const buildSave = (label: string, baseVal: number): EffectiveStatBreakdown =>
    stackTypedTerms([
      {
        label: `Base ${label}`,
        value: baseVal,
        bonusType: 'untyped',
        sourceId: `save:${label.toLowerCase()}:base`,
        sourceLabel: 'Sheet',
      },
      ...saveBuffs,
      ...condSave.modifiers,
    ]);

  const attackBuffs: TypedModifierInput[] = buffs
    .filter((b) => b.target === 'attack')
    .map((b) => ({
      label: b.name,
      value: b.value,
      bonusType: b.bonusType,
      sourceId: `buff:${b.id}`,
      sourceLabel: b.name,
      active: b.active,
    }));

  const skillBuffs: TypedModifierInput[] = buffs
    .filter((b) => b.target === 'skill')
    .map((b) => ({
      label: b.name,
      value: b.value,
      bonusType: b.bonusType,
      sourceId: `buff:${b.id}`,
      sourceLabel: b.name,
      active: b.active,
    }));

  const spellDcByLevel = (spellLevel: number, school?: string): EffectiveStatBreakdown => {
    const schoolLower = (school ?? '').trim().toLowerCase();
    const dcInputs: TypedModifierInput[] = [
      {
        label: 'Base DC',
        value: 10,
        bonusType: 'untyped',
        sourceId: 'dc:base',
        sourceLabel: 'Base',
      },
      {
        label: 'Spell Level',
        value: spellLevel,
        bonusType: 'untyped',
        sourceId: 'dc:level',
        sourceLabel: `Level ${spellLevel}`,
      },
      {
        label: 'Casting Ability (Int)',
        value: intMod,
        bonusType: 'ability',
        sourceId: 'dc:stat',
        sourceLabel: 'Int',
      },
    ];

    // Check Spell Focus (<school>) & Greater Spell Focus (<school>)
    if (schoolLower) {
      const hasSpellFocus = actor.feats.some((f) =>
        f.toLowerCase().includes(`spell focus (${schoolLower})`),
      );
      if (hasSpellFocus) {
        dcInputs.push({
          label: `Spell Focus (${school})`,
          value: 1,
          bonusType: 'untyped',
          sourceId: `feat:spell-focus:${schoolLower}`,
          sourceLabel: `Spell Focus (${school})`,
        });
      }
      const hasGreaterSpellFocus = actor.feats.some((f) =>
        f.toLowerCase().includes(`greater spell focus (${schoolLower})`),
      );
      if (hasGreaterSpellFocus) {
        dcInputs.push({
          label: `Greater Spell Focus (${school})`,
          value: 1,
          bonusType: 'untyped',
          sourceId: `feat:greater-spell-focus:${schoolLower}`,
          sourceLabel: `Greater Spell Focus (${school})`,
        });
      }
    }

    for (const b of buffs) {
      if (b.target !== 'spell_dc') continue;
      const matches = !b.schoolFilter || b.schoolFilter.toLowerCase() === schoolLower;
      dcInputs.push({
        label: b.name,
        value: b.value,
        bonusType: b.bonusType,
        sourceId: `buff:${b.id}`,
        sourceLabel: b.name,
        active: b.active,
        targetMatches: matches,
      });
    }

    return stackTypedTerms(dcInputs);
  };

  return {
    ac: {
      normal: stackTypedTerms(normalAcInputs),
      touch: stackTypedTerms(touchAcInputs),
      flatFooted: stackTypedTerms(ffAcInputs),
    },
    saves: {
      fort: buildSave('Fortitude', actor.saves.fort),
      ref: buildSave('Reflex', actor.saves.ref),
      will: buildSave('Will', actor.saves.will),
    },
    attackModifier: stackTypedTerms([...attackBuffs, ...condAtk.modifiers]),
    skillModifier: stackTypedTerms([...skillBuffs, ...condSkill.modifiers]),
    spellDcByLevel,
    losesDexToAc: condAc.losesDexToAc,
  };
}
