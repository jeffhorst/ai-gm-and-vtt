import type {
  Actor,
  AttackEntry,
  AttackModifier,
  Container,
  InventoryItem,
  SkillEntry,
} from '@aigm/domain';
import { getConditionModifiers } from './conditions.js';
import { abilityModifier, stackTypedTerms } from './stacking.js';
import type { ModifierTerm, Pf1eBonusType, TypedModifierInput } from './types.js';

type Ability = keyof Actor['abilities'];

export function maxHpBreakdown(actor: Pick<Actor, 'hpRolls' | 'hpMax' | 'abilities' | 'level'>) {
  const rolls = actor.hpRolls ?? [];
  const con = abilityModifier(actor.abilities.con);
  const rollTotal = rolls.reduce((sum, entry) => sum + entry.roll, 0);
  const complete = rolls.length === actor.level && rolls.every((entry, i) => entry.level === i + 1);
  const favored =
    complete && rolls.every((entry) => entry.favoredHp !== undefined)
      ? rolls.reduce((sum, entry) => sum + (entry.favoredHp ?? 0), 0)
      : undefined;
  const constitution = con * actor.level;
  const other = actor.hpMax - rollTotal - constitution - (favored ?? 0);
  return { rolls, con, constitution, favored, other, complete };
}
const racialAdjustments: Record<string, Partial<Record<Ability, number>>> = {
  catfolk: { dex: 2, cha: 2, wis: -2 },
  dwarf: { con: 2, wis: 2, cha: -2 },
  elf: { dex: 2, int: 2, con: -2 },
  gnome: { con: 2, cha: 2, str: -2 },
  halfling: { dex: 2, cha: 2, str: -2 },
};

// Imported scores already include racial modifiers. Break them out without
// applying them again to the scores used by skills, saves, or combat.
export function abilityAdjustments(actor: Actor, key: Ability) {
  const base = actor.baseAbilities?.[key];
  const race = actor.race.trim().toLowerCase();
  const racial = actor.racialAbilityChoice
    ? actor.racialAbilityChoice === key
      ? 2
      : 0
    : (racialAdjustments[race]?.[key] ?? 0);
  if (base === undefined) return [];
  const other = actor.abilities[key] - base - racial;
  return [
    { label: `${actor.race} (racial)`, value: racial },
    { label: racial ? 'Other adjustments' : 'Net adjustment', value: other },
  ].filter((term) => term.value !== 0);
}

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

export function racialSkillSource(actor: Actor, skill: string) {
  const race = actor.race.trim().toLowerCase();
  if (race === 'catfolk' && ['perception', 'stealth', 'survival'].includes(skill)) {
    const replaced = [...actor.traits, ...actor.specialAbilities].some((name) =>
      /^(cat['’]s claws|clever cat|curiosity)\b/i.test(name),
    );
    if (!replaced) return 'Natural Hunter';
  }
  if (skill === 'perception' && ['elf', 'half-elf', 'gnome', 'halfling'].includes(race))
    return 'Keen Senses';
  if (race === 'halfling' && ['climb', 'acrobatics'].includes(skill)) return 'Sure-Footed';
  if (race === 'half-orc' && skill === 'intimidate') return 'Intimidating';
}

/** Explain the imported total, then include the same live modifiers as the roll. */
export function skillBreakdown(actor: Actor, skill: SkillEntry, live: EffectiveStatBreakdown) {
  const name = skill.name.toLowerCase();
  const terms = [
    {
      label: `${skill.ability.toUpperCase()} modifier`,
      value: skill.abilityBonus ?? abilityModifier(actor.abilities[skill.ability]),
    },
    { label: 'Ranks', value: skill.ranks },
  ];
  if (skill.classSkill && skill.ranks > 0) terms.push({ label: 'Class skill', value: 3 });
  if (skill.armorCheckPenalty)
    terms.push({ label: 'Armor check penalty', value: skill.armorCheckPenalty });
  if (name === 'disable device') {
    const trapfinding = actor.specialAbilities.find((s) => /^Trapfinding \+\d+/i.test(s));
    const bonus = Number(trapfinding?.match(/\+(\d+)/)?.[1]);
    if (bonus) terms.push({ label: 'Trapfinding', value: bonus });
  }
  let remaining = skill.total - terms.reduce((sum, term) => sum + term.value, 0);
  const racial = racialSkillSource(actor, name);
  if (racial && remaining >= 2) {
    terms.push({ label: `${racial} (racial)`, value: 2 });
    remaining -= 2;
  }
  if (remaining) terms.push({ label: 'Other sheet modifiers', value: remaining });
  for (const term of live.terms) {
    if (term.applied && term.value) terms.push({ label: term.label, value: term.value });
  }
  return { terms, total: skill.total + live.total };
}

export interface EffectiveActorStats {
  readonly hpMax: EffectiveStatBreakdown;
  readonly abilities: {
    readonly str: EffectiveStatBreakdown;
    readonly dex: EffectiveStatBreakdown;
    readonly con: EffectiveStatBreakdown;
    readonly int: EffectiveStatBreakdown;
    readonly wis: EffectiveStatBreakdown;
    readonly cha: EffectiveStatBreakdown;
  };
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
  readonly combat: {
    readonly initiative: EffectiveStatBreakdown;
    readonly bab: EffectiveStatBreakdown;
    readonly cmb: EffectiveStatBreakdown;
    readonly cmd: EffectiveStatBreakdown;
    readonly rangedTouch: EffectiveStatBreakdown;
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

  // Personal coins weigh 50 to the pound. Party funds aren't carried here.
  let carriedWeightLb = Object.values(actor.currency).reduce((sum, n) => sum + n, 0) / 50;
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
  const sheetMods = (actor.sheetModifiers ?? []).filter((m) => m.enabled);
  const toSheetInputs = (targets: readonly string[]): TypedModifierInput[] =>
    sheetMods
      .filter((m) => targets.includes(m.target))
      .map((m) => ({
        label: m.label,
        value: m.value,
        bonusType: (m.bonusType || 'untyped') as Pf1eBonusType,
        sourceId: `sheet-mod:${m.id}`,
        sourceLabel: m.label,
        active: m.enabled,
      }));

  const buildAbility = (key: Ability, label: string): EffectiveStatBreakdown =>
    stackTypedTerms([
      {
        label: `Base ${label}`,
        value: actor.abilities[key],
        bonusType: 'untyped',
        sourceId: `ab:${key}:base`,
        sourceLabel: 'Sheet',
      },
      ...toSheetInputs([key]),
    ]);

  const effectiveAbilities = {
    str: buildAbility('str', 'Strength'),
    dex: buildAbility('dex', 'Dexterity'),
    con: buildAbility('con', 'Constitution'),
    int: buildAbility('int', 'Intelligence'),
    wis: buildAbility('wis', 'Wisdom'),
    cha: buildAbility('cha', 'Charisma'),
  };

  const hpMaxBreakdownStats = stackTypedTerms([
    {
      label: 'Base Max HP',
      value: actor.hpMax,
      bonusType: 'untyped',
      sourceId: 'hp:base',
      sourceLabel: 'Sheet',
    },
    ...toSheetInputs(['hp_max']),
  ]);

  const baseStrMod = abilityModifier(actor.abilities.str);
  const baseDexMod = abilityModifier(actor.abilities.dex);
  const strMod = abilityModifier(effectiveAbilities.str.total);
  const dexMod = abilityModifier(effectiveAbilities.dex.total);
  const intMod = abilityModifier(effectiveAbilities.int.total);
  const conModDelta =
    abilityModifier(effectiveAbilities.con.total) - abilityModifier(actor.abilities.con);
  const dexModDelta = dexMod - baseDexMod;
  const wisModDelta =
    abilityModifier(effectiveAbilities.wis.total) - abilityModifier(actor.abilities.wis);
  const sizeMod = SIZE_AC_MOD[actor.size] ?? 0;
  const specialSizeMod = -sizeMod;

  const condAc = getConditionModifiers(actor.conditions, 'ac');
  const condAtk = getConditionModifiers(actor.conditions, 'attack');
  const condSave = getConditionModifiers(actor.conditions, 'save');
  const condSkill = getConditionModifiers(actor.conditions, 'skill');

  const acBuffs: TypedModifierInput[] = [
    ...buffs
      .filter((b) => b.target === 'ac')
      .map((b) => ({
        label: b.name,
        value: b.value,
        bonusType: b.bonusType,
        sourceId: `buff:${b.id}`,
        sourceLabel: b.name,
        active: b.active,
      })),
    ...toSheetInputs(['ac']),
  ];

  // Derive inherent base armor/natural/misc from imported AC baseline minus (10 + baseDex + size)
  const baselineInherentAc = actor.ac.normal - (10 + baseDexMod + sizeMod);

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

  const buildSave = (
    key: 'fort' | 'ref' | 'will',
    label: string,
    ability: string,
  ): EffectiveStatBreakdown => {
    const parts = actor.saves.components?.[key];
    const terms: TypedModifierInput[] = [];
    function add(name: string, value: number, bonusType: TypedModifierInput['bonusType']) {
      terms.push({
        label: name,
        value,
        bonusType,
        sourceId: `save:${key}:${bonusType}`,
        sourceLabel: 'Sheet',
      });
    }
    if (parts) {
      add(`Base ${label}`, parts.class, 'class');
      add(ability, parts.ability, 'ability');
      if (parts.resistance) add('Resistance', parts.resistance, 'resistance');
      const other = actor.saves[key] - parts.class - parts.ability - parts.resistance;
      if (other) add('Other sheet modifiers', other, 'untyped');
    } else {
      add(`Base ${label}`, actor.saves[key], 'untyped');
    }
    const saveAbilityDelta =
      key === 'fort' ? conModDelta : key === 'ref' ? dexModDelta : wisModDelta;
    if (saveAbilityDelta !== 0) {
      add('Ability modifier change', saveAbilityDelta, 'untyped');
    }
    return stackTypedTerms([
      ...terms,
      ...saveBuffs,
      ...toSheetInputs([key, 'all_saves']),
      ...condSave.modifiers,
    ]);
  };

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

  const otherInit = actor.initiativeMod - baseDexMod;
  const initiativeInputs: TypedModifierInput[] = [
    {
      label: 'Dexterity',
      value: dexMod,
      bonusType: 'ability',
      sourceId: 'init:dex',
      sourceLabel: 'Dex',
    },
    ...(otherInit !== 0
      ? [
          {
            label: 'Other sheet modifiers',
            value: otherInit,
            bonusType: 'untyped' as const,
            sourceId: 'init:other',
            sourceLabel: 'Sheet',
          },
        ]
      : []),
    ...toSheetInputs(['initiative']),
  ];

  const babInputs: TypedModifierInput[] = [
    {
      label: actor.classSummary ? `Class (${actor.classSummary})` : 'Base Attack Bonus',
      value: actor.bab,
      bonusType: 'bab',
      sourceId: 'combat:bab',
      sourceLabel: 'Sheet',
    },
    ...toSheetInputs(['bab']),
  ];

  const otherCmb = actor.cmb - (actor.bab + baseStrMod + specialSizeMod);
  const cmbInputs: TypedModifierInput[] = [
    {
      label: 'Base Attack Bonus',
      value: actor.bab,
      bonusType: 'bab',
      sourceId: 'cmb:bab',
      sourceLabel: 'BAB',
    },
    {
      label: 'Strength',
      value: strMod,
      bonusType: 'ability',
      sourceId: 'cmb:str',
      sourceLabel: 'Str',
    },
    ...(specialSizeMod !== 0
      ? [
          {
            label: `Special Size (${actor.size})`,
            value: specialSizeMod,
            bonusType: 'size' as const,
            sourceId: 'cmb:size',
            sourceLabel: actor.size,
          },
        ]
      : []),
    ...(otherCmb !== 0
      ? [
          {
            label: 'Other sheet modifiers',
            value: otherCmb,
            bonusType: 'untyped' as const,
            sourceId: 'cmb:other',
            sourceLabel: 'Sheet',
          },
        ]
      : []),
    ...attackBuffs,
    ...toSheetInputs(['cmb']),
    ...condAtk.modifiers,
  ];

  const otherCmd = actor.cmd - (10 + actor.bab + baseStrMod + baseDexMod + specialSizeMod);
  const cmdAcLive = [...acBuffs, ...condAc.modifiers].filter(
    (m) =>
      m.bonusType !== 'armor' &&
      m.bonusType !== 'shield' &&
      m.bonusType !== 'natural-armor' &&
      m.bonusType !== 'size' &&
      !(condAc.losesDexToAc && m.bonusType === 'dodge'),
  );
  const cmdInputs: TypedModifierInput[] = [
    {
      label: 'Base',
      value: 10,
      bonusType: 'untyped',
      sourceId: 'cmd:base',
      sourceLabel: 'Base',
    },
    {
      label: 'Base Attack Bonus',
      value: actor.bab,
      bonusType: 'bab',
      sourceId: 'cmd:bab',
      sourceLabel: 'BAB',
    },
    {
      label: 'Strength',
      value: strMod,
      bonusType: 'ability',
      sourceId: 'cmd:str',
      sourceLabel: 'Str',
    },
    ...(condAc.losesDexToAc && dexMod > 0
      ? []
      : [
          {
            label: 'Dexterity',
            value: dexMod,
            bonusType: 'ability' as const,
            sourceId: 'cmd:dex',
            sourceLabel: 'Dex',
          },
        ]),
    ...(specialSizeMod !== 0
      ? [
          {
            label: `Special Size (${actor.size})`,
            value: specialSizeMod,
            bonusType: 'size' as const,
            sourceId: 'cmd:size',
            sourceLabel: actor.size,
          },
        ]
      : []),
    ...(otherCmd !== 0
      ? [
          {
            label: 'Other sheet modifiers',
            value: otherCmd,
            bonusType: 'untyped' as const,
            sourceId: 'cmd:other',
            sourceLabel: 'Sheet',
          },
        ]
      : []),
    ...cmdAcLive,
    ...toSheetInputs(['cmd']),
  ];

  const rangedTouchInputs: TypedModifierInput[] = [
    {
      label: 'Base Attack Bonus',
      value: actor.bab,
      bonusType: 'bab',
      sourceId: 'ranged-touch:bab',
      sourceLabel: 'BAB',
    },
    {
      label: 'Dexterity',
      value: dexMod,
      bonusType: 'ability',
      sourceId: 'ranged-touch:dex',
      sourceLabel: 'Dex',
    },
    ...(sizeMod !== 0
      ? [
          {
            label: `Size (${actor.size})`,
            value: sizeMod,
            bonusType: 'size' as const,
            sourceId: 'ranged-touch:size',
            sourceLabel: actor.size,
          },
        ]
      : []),
    ...attackBuffs,
    ...condAtk.modifiers,
  ];

  return {
    hpMax: hpMaxBreakdownStats,
    abilities: effectiveAbilities,
    ac: {
      normal: stackTypedTerms(normalAcInputs),
      touch: stackTypedTerms(touchAcInputs),
      flatFooted: stackTypedTerms(ffAcInputs),
    },
    saves: {
      fort: buildSave('fort', 'Fortitude', 'Constitution'),
      ref: buildSave('ref', 'Reflex', 'Dexterity'),
      will: buildSave('will', 'Will', 'Wisdom'),
    },
    combat: {
      initiative: stackTypedTerms(initiativeInputs),
      bab: stackTypedTerms(babInputs),
      cmb: stackTypedTerms(cmbInputs),
      cmd: stackTypedTerms(cmdInputs),
      rangedTouch: stackTypedTerms(rangedTouchInputs),
    },
    attackModifier: stackTypedTerms([...attackBuffs, ...condAtk.modifiers]),
    skillModifier: stackTypedTerms([...skillBuffs, ...condSkill.modifiers]),
    spellDcByLevel,
    losesDexToAc: condAc.losesDexToAc,
  };
}

const KNOWN_BONUS_TYPES = new Set<string>([
  'class',
  'untyped',
  'dodge',
  'circumstance',
  'penalty',
  'enhancement',
  'morale',
  'deflection',
  'armor',
  'shield',
  'natural-armor',
  'resistance',
  'luck',
  'insight',
  'sacred',
  'profane',
  'competence',
  'alchemical',
  'size',
  'trait',
  'bab',
  'ability',
]);

export function normalizeBonusType(raw?: string): Pf1eBonusType {
  return raw && KNOWN_BONUS_TYPES.has(raw) ? (raw as Pf1eBonusType) : 'untyped';
}

export function modifierAppliesToAttack(mod: AttackModifier, kind: AttackEntry['kind']): boolean {
  if (!mod.enabled) return false;
  if (mod.appliesTo === 'all') return true;
  return mod.appliesTo === kind;
}

/**
 * Derives situational combat toggles from an actor's features and feats (e.g. Sneak Attack,
 * Power Attack, Deadly Aim, Point-Blank Shot) plus universal PF1e tactical toggles.
 */
export function deriveCombatToggles(actor: Actor): AttackModifier[] {
  const toggles: AttackModifier[] = [];

  const allAbilities = [
    ...(actor.classAbilities ?? []).map((a) => a.name),
    ...actor.specialAbilities,
  ];
  const sneakMatch = allAbilities
    .map((name) => name.match(/sneak attack[^+]*\+\s*(\d+d\d+)/i))
    .find(Boolean);
  if (sneakMatch?.[1]) {
    toggles.push({
      id: 'toggle:sneak-attack',
      label: 'Sneak Attack',
      attackBonus: 0,
      damageBonus: 0,
      damageDice: sneakMatch[1],
      damageType: 'precision',
      bonusType: 'untyped',
      multipliesOnCrit: false,
      appliesTo: 'all',
      enabled: false,
    });
  }

  const featsLower = actor.feats.map((f) => f.toLowerCase());
  const scale = 1 + Math.floor(Math.max(0, actor.bab) / 4);
  if (featsLower.some((f) => f.startsWith('power attack'))) {
    toggles.push({
      id: 'toggle:power-attack',
      label: 'Power Attack',
      attackBonus: -scale,
      damageBonus: scale * 2,
      damageDice: '',
      damageType: '',
      bonusType: 'untyped',
      multipliesOnCrit: true,
      appliesTo: 'melee',
      enabled: false,
    });
  }
  if (featsLower.some((f) => f.startsWith('deadly aim'))) {
    toggles.push({
      id: 'toggle:deadly-aim',
      label: 'Deadly Aim',
      attackBonus: -scale,
      damageBonus: scale * 2,
      damageDice: '',
      damageType: '',
      bonusType: 'untyped',
      multipliesOnCrit: true,
      appliesTo: 'ranged',
      enabled: false,
    });
  }
  if (featsLower.some((f) => f.startsWith('point-blank shot'))) {
    toggles.push({
      id: 'toggle:point-blank-shot',
      label: 'Point-Blank Shot',
      attackBonus: 1,
      damageBonus: 1,
      damageDice: '',
      damageType: '',
      bonusType: 'untyped',
      multipliesOnCrit: true,
      appliesTo: 'ranged',
      enabled: false,
    });
  }

  toggles.push(
    {
      id: 'toggle:flanking',
      label: 'Flanking',
      attackBonus: 2,
      damageBonus: 0,
      damageDice: '',
      damageType: '',
      bonusType: 'untyped',
      multipliesOnCrit: false,
      appliesTo: 'melee',
      enabled: false,
    },
    {
      id: 'toggle:charge',
      label: 'Charge',
      attackBonus: 2,
      damageBonus: 0,
      damageDice: '',
      damageType: '',
      bonusType: 'untyped',
      multipliesOnCrit: false,
      appliesTo: 'melee',
      enabled: false,
    },
    {
      id: 'toggle:high-ground',
      label: 'High Ground',
      attackBonus: 1,
      damageBonus: 0,
      damageDice: '',
      damageType: '',
      bonusType: 'untyped',
      multipliesOnCrit: false,
      appliesTo: 'melee',
      enabled: false,
    },
  );

  return toggles;
}

export interface EffectiveAttackPreview {
  readonly baseBonus: number;
  readonly attackTotal: number;
  readonly attackDisplay: string;
  readonly attackBreakdown: EffectiveStatBreakdown;
  readonly flatDamageBonus: number;
  readonly extraDamageDice: readonly {
    readonly id: string;
    readonly label: string;
    readonly dice: string;
    readonly damageType: string;
    readonly multipliesOnCrit: boolean;
  }[];
  readonly damageDisplay: string;
}

function adjustDamageExpression(expr: string, delta: number): string {
  if (!delta) return expr;
  const match = expr.match(/^(\d+d\d+)(\s*[+-]\s*\d+)?(.*)$/i);
  if (!match) return `${expr}${delta > 0 ? `+${delta}` : delta}`;
  const [, dice, modPart, tail] = match;
  const existing = modPart ? Number.parseInt(modPart.replace(/\s+/g, ''), 10) : 0;
  const next = existing + delta;
  const modStr = next === 0 ? '' : next > 0 ? `+${next}` : `${next}`;
  return `${dice}${modStr}${tail ?? ''}`;
}

export function computeEffectiveAttack(
  actor: Actor,
  attack: AttackEntry,
  activeModifiers: readonly AttackModifier[],
  effectiveAttackMod: EffectiveStatBreakdown,
): EffectiveAttackPreview {
  const iteratives = attack.attackBonus
    .split('/')
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((n) => !Number.isNaN(n));
  const baseBonus = iteratives[0] ?? 0;

  const strMod = abilityModifier(actor.abilities.str);
  const dexMod = abilityModifier(actor.abilities.dex);
  const sizeMod = SIZE_AC_MOD[actor.size] ?? 0;
  const featsLower = actor.feats.map((f) => f.trim().toLowerCase());
  const attackNameLower = attack.name.trim().toLowerCase();

  const hasWeaponFinesse = featsLower.some((f) => f === 'weapon finesse');
  const hasWeaponFocus = featsLower.some(
    (f) =>
      f === `weapon focus (${attackNameLower})` || f.startsWith(`weapon focus (${attackNameLower}`),
  );
  const hasGreaterWeaponFocus = featsLower.some(
    (f) =>
      f === `greater weapon focus (${attackNameLower})` ||
      f.startsWith(`greater weapon focus (${attackNameLower}`),
  );

  const focusBonus = (hasWeaponFocus ? 1 : 0) + (hasGreaterWeaponFocus ? 1 : 0);
  const useFinesse =
    attack.kind === 'melee' &&
    hasWeaponFinesse &&
    dexMod > strMod &&
    Math.abs(baseBonus - (actor.bab + dexMod + sizeMod + focusBonus)) <=
      Math.abs(baseBonus - (actor.bab + strMod + sizeMod + focusBonus));

  const abilityTerm: TypedModifierInput =
    attack.kind === 'ranged'
      ? {
          label: 'Dexterity',
          value: dexMod,
          bonusType: 'ability',
          sourceId: 'atk:ability',
          sourceLabel: 'Dex',
        }
      : useFinesse
        ? {
            label: 'Dexterity (Weapon Finesse)',
            value: dexMod,
            bonusType: 'ability',
            sourceId: 'atk:ability',
            sourceLabel: 'Weapon Finesse',
          }
        : {
            label: 'Strength',
            value: strMod,
            bonusType: 'ability',
            sourceId: 'atk:ability',
            sourceLabel: 'Str',
          };

  const baseTerms: TypedModifierInput[] = [
    {
      label: 'Base Attack Bonus',
      value: actor.bab,
      bonusType: 'bab',
      sourceId: 'atk:bab',
      sourceLabel: 'Class',
    },
    abilityTerm,
    ...(sizeMod !== 0
      ? [
          {
            label: `Size (${actor.size})`,
            value: sizeMod,
            bonusType: 'size' as const,
            sourceId: 'atk:size',
            sourceLabel: actor.size,
          },
        ]
      : []),
    ...(hasWeaponFocus
      ? [
          {
            label: `Weapon Focus (${attack.name})`,
            value: 1,
            bonusType: 'untyped' as const,
            sourceId: 'atk:weapon-focus',
            sourceLabel: 'Feat',
          },
        ]
      : []),
    ...(hasGreaterWeaponFocus
      ? [
          {
            label: `Greater Weapon Focus (${attack.name})`,
            value: 1,
            bonusType: 'untyped' as const,
            sourceId: 'atk:greater-weapon-focus',
            sourceLabel: 'Feat',
          },
        ]
      : []),
  ];

  const explainedBase = baseTerms.reduce((sum, t) => sum + t.value, 0);
  const otherBase = baseBonus - explainedBase;
  if (otherBase !== 0) {
    baseTerms.push({
      label: 'Other sheet modifiers',
      value: otherBase,
      bonusType: 'untyped',
      sourceId: 'atk:other',
      sourceLabel: 'Sheet',
    });
  }

  const matching = [...(attack.modifiers ?? []), ...activeModifiers].filter((m) =>
    modifierAppliesToAttack(m, attack.kind),
  );

  const attackInputs: TypedModifierInput[] = [
    ...baseTerms,
    ...matching
      .filter((m) => m.attackBonus !== 0)
      .map((m) => ({
        label: m.label,
        value: m.attackBonus,
        bonusType: normalizeBonusType(m.bonusType),
        sourceId: `atkmod:${m.id}`,
        sourceLabel: m.label,
      })),
    ...effectiveAttackMod.terms
      .filter((t) => t.applied)
      .map((t) => ({
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
      })),
  ];

  const attackBreakdown = stackTypedTerms(attackInputs);
  const delta = attackBreakdown.total - baseBonus;
  const attackDisplay =
    iteratives.length > 1
      ? iteratives.map((b) => (b + delta >= 0 ? `+${b + delta}` : `${b + delta}`)).join('/')
      : attackBreakdown.total >= 0
        ? `+${attackBreakdown.total}`
        : `${attackBreakdown.total}`;

  const flatDamageInputs: TypedModifierInput[] = matching
    .filter((m) => m.damageBonus !== 0)
    .map((m) => ({
      label: m.label,
      value: m.damageBonus,
      bonusType: normalizeBonusType(m.bonusType),
      sourceId: `dmgmod:${m.id}`,
      sourceLabel: m.label,
    }));
  const flatDamageBonus = stackTypedTerms(flatDamageInputs).total;

  const extraDamageDice = matching
    .filter((m) => m.damageDice.trim().length > 0)
    .map((m) => ({
      id: m.id,
      label: m.label,
      dice: m.damageDice.trim(),
      damageType: m.damageType.trim(),
      multipliesOnCrit: m.multipliesOnCrit,
    }));

  const baseDamageStr = adjustDamageExpression(attack.damage, flatDamageBonus);
  const extraStr = extraDamageDice
    .map((d) => `+ ${d.dice}${d.damageType ? ` ${d.damageType}` : ''}`)
    .join(' ');
  const damageDisplay = extraStr ? `${baseDamageStr} ${extraStr}` : baseDamageStr;

  return {
    baseBonus,
    attackTotal: attackBreakdown.total,
    attackDisplay,
    attackBreakdown,
    flatDamageBonus,
    extraDamageDice,
    damageDisplay,
  };
}
