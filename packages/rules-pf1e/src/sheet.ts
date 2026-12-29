import type { Actor, Container, InventoryItem, Pf1eSize } from '@aigm/domain';
import { getConditionModifiers } from './conditions.js';
import {
  type EncumbranceSummary,
  type UndeadControlPoolSummary,
  computeEncumbrance,
  computeUndeadControlPool,
} from './encumbrance.js';
import { abilityModifier } from './index.js';
import {
  DEFAULT_PF1E_HOUSE_RULINGS,
  type HouseRulings,
  type ModifierTermInput,
  type StackedModifiersResult,
  stackTypedTerms,
} from './stacking.js';

export type BuffTargetStat =
  | 'ac'
  | 'ac_touch'
  | 'ac_flat_footed'
  | 'fort'
  | 'ref'
  | 'will'
  | 'saves'
  | 'melee_attack'
  | 'ranged_attack'
  | 'attack'
  | 'cmb'
  | 'cmd'
  | 'concentration'
  | 'skills'
  | 'speed_ft'
  | 'spell_dc';

export interface ActiveBuff {
  readonly id: string;
  readonly name: string;
  readonly active: boolean;
  readonly remainingRounds?: number | null;
  readonly modifiers: readonly {
    readonly target: BuffTargetStat;
    readonly term: ModifierTermInput;
  }[];
  readonly flags?: {
    readonly blocksMagicMissile?: boolean;
    readonly antHaul?: boolean;
  };
}

export const PF1E_BUFF_PRESETS: Readonly<Record<string, Omit<ActiveBuff, 'id' | 'active'>>> = {
  shield: {
    name: 'Shield',
    remainingRounds: 10,
    modifiers: [
      {
        target: 'ac',
        term: {
          label: 'Shield spell',
          value: 4,
          bonusType: 'shield',
          sourceId: 'spell:shield',
          sourceLabel: 'Shield',
        },
      },
      {
        target: 'ac_flat_footed',
        term: {
          label: 'Shield spell',
          value: 4,
          bonusType: 'shield',
          sourceId: 'spell:shield',
          sourceLabel: 'Shield',
        },
      },
    ],
    flags: { blocksMagicMissile: true },
  },
  mage_armor: {
    name: 'Mage Armor',
    remainingRounds: 600,
    modifiers: [
      {
        target: 'ac',
        term: {
          label: 'Mage Armor',
          value: 4,
          bonusType: 'armor',
          sourceId: 'spell:mage-armor',
          sourceLabel: 'Mage Armor',
        },
      },
      {
        target: 'ac_flat_footed',
        term: {
          label: 'Mage Armor',
          value: 4,
          bonusType: 'armor',
          sourceId: 'spell:mage-armor',
          sourceLabel: 'Mage Armor',
        },
      },
    ],
  },
  ant_haul: {
    name: 'Ant Haul',
    remainingRounds: 1200,
    modifiers: [],
    flags: { antHaul: true },
  },
  bless: {
    name: 'Bless',
    remainingRounds: 10,
    modifiers: [
      {
        target: 'attack',
        term: {
          label: 'Bless',
          value: 1,
          bonusType: 'morale',
          sourceId: 'spell:bless',
          sourceLabel: 'Bless',
        },
      },
    ],
  },
  haste: {
    name: 'Haste',
    remainingRounds: 5,
    modifiers: [
      {
        target: 'attack',
        term: {
          label: 'Haste',
          value: 1,
          bonusType: 'untyped',
          sourceId: 'spell:haste',
          sourceLabel: 'Haste',
        },
      },
      {
        target: 'ac',
        term: {
          label: 'Haste',
          value: 1,
          bonusType: 'dodge',
          sourceId: 'spell:haste',
          sourceLabel: 'Haste',
        },
      },
      {
        target: 'ac_touch',
        term: {
          label: 'Haste',
          value: 1,
          bonusType: 'dodge',
          sourceId: 'spell:haste',
          sourceLabel: 'Haste',
        },
      },
      {
        target: 'ref',
        term: {
          label: 'Haste',
          value: 1,
          bonusType: 'dodge',
          sourceId: 'spell:haste',
          sourceLabel: 'Haste',
        },
      },
      {
        target: 'speed_ft',
        term: {
          label: 'Haste',
          value: 30,
          bonusType: 'enhancement',
          sourceId: 'spell:haste',
          sourceLabel: 'Haste',
        },
      },
    ],
  },
};

export function createBuffFromPreset(
  presetKey: keyof typeof PF1E_BUFF_PRESETS,
  options: {
    readonly id?: string;
    readonly active?: boolean;
    readonly remainingRounds?: number | null;
  } = {},
): ActiveBuff {
  const preset = PF1E_BUFF_PRESETS[presetKey];
  if (!preset) {
    throw new Error(`Unknown PF1e buff preset: ${String(presetKey)}`);
  }
  return {
    id: options.id ?? `buff-${String(presetKey)}`,
    name: preset.name,
    active: options.active ?? true,
    remainingRounds:
      options.remainingRounds !== undefined ? options.remainingRounds : preset.remainingRounds,
    modifiers: preset.modifiers,
    flags: preset.flags,
  };
}

export interface ComputedAttackSummary {
  readonly id: string;
  readonly name: string;
  readonly kind: 'melee' | 'ranged' | 'special';
  readonly baseAttackBonus: number;
  readonly totalAttackBonus: number;
  readonly breakdown: StackedModifiersResult;
  readonly damage: string;
  readonly crit: string;
  readonly damageType: string;
}

export interface ComputedSkillSummary {
  readonly name: string;
  readonly ability: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha';
  readonly ranks: number;
  readonly total: number;
  readonly breakdown: StackedModifiersResult;
  readonly situational: string;
}

export interface ComputedSpellDcSummary {
  readonly spellId: string;
  readonly name: string;
  readonly level: number;
  readonly school: string;
  readonly dc: number;
  readonly breakdown: StackedModifiersResult;
  readonly isOppositionSchool: boolean;
  readonly slotCost: number;
}

export interface ComputedCharacterSheet {
  readonly actorId: string;
  readonly name: string;
  readonly abilityScores: {
    readonly str: number;
    readonly dex: number;
    readonly con: number;
    readonly int: number;
    readonly wis: number;
    readonly cha: number;
  };
  readonly abilityModifiers: {
    readonly str: number;
    readonly dex: number;
    readonly con: number;
    readonly int: number;
    readonly wis: number;
    readonly cha: number;
  };
  readonly castingAbility: 'int' | 'wis' | 'cha';
  readonly ac: {
    readonly normal: number;
    readonly touch: number;
    readonly flatFooted: number;
    readonly normalBreakdown: StackedModifiersResult;
    readonly touchBreakdown: StackedModifiersResult;
    readonly flatFootedBreakdown: StackedModifiersResult;
    readonly blocksMagicMissile: boolean;
  };
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
    readonly fortBreakdown: StackedModifiersResult;
    readonly refBreakdown: StackedModifiersResult;
    readonly willBreakdown: StackedModifiersResult;
  };
  readonly attacks: readonly ComputedAttackSummary[];
  readonly skills: readonly ComputedSkillSummary[];
  readonly cmb: number;
  readonly cmbBreakdown: StackedModifiersResult;
  readonly cmd: number;
  readonly cmdBreakdown: StackedModifiersResult;
  readonly speedFt: number;
  readonly concentration: number;
  readonly concentrationBreakdown: StackedModifiersResult;
  readonly spellDcs: readonly ComputedSpellDcSummary[];
  readonly encumbrance: EncumbranceSummary;
  readonly undeadControl: UndeadControlPoolSummary;
  readonly conditionNotes: readonly string[];
}

export const PF1E_SIZE_AC_ATTACK_MOD: Readonly<Record<Pf1eSize, number>> = {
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

export function inferCastingAbility(actor: Actor): 'int' | 'wis' | 'cha' {
  const cls = actor.classSummary.toLowerCase();
  if (/\b(wizard|witch|magus|alchemist|arcanist|investigator|psychic)\b/.test(cls)) return 'int';
  if (/\b(cleric|druid|ranger|inquisitor|shaman|warpriest|hunter)\b/.test(cls)) return 'wis';
  if (
    /\b(sorcerer|bard|oracle|paladin|summoner|bloodrager|skald|antipaladin|mesmerist)\b/.test(cls)
  ) {
    return 'cha';
  }
  // Fallback to highest mental ability
  const { int, wis, cha } = actor.abilities;
  if (int >= wis && int >= cha) return 'int';
  if (wis >= cha) return 'wis';
  return 'cha';
}

export function extractPrimarySchool(schoolText: string): string {
  const cleaned = schoolText.split(/[,([;]/)[0]?.trim() ?? '';
  return cleaned.toLowerCase();
}

export function isSchoolOpposition(
  schoolText: string,
  oppositionSchools: readonly string[],
): boolean {
  const primary = extractPrimarySchool(schoolText);
  if (!primary) return false;
  return oppositionSchools.some((opp) => opp.trim().toLowerCase() === primary);
}

/**
 * Computes exact PF1e Spell Save DC: 10 + spellLevel + castingStatMod + Spell Focus (+1) + Greater Spell Focus (+1) + buffs.
 */
export function computeSpellDc(params: {
  readonly actor: Actor;
  readonly spellLevel: number;
  readonly school: string;
  readonly buffs?: readonly ActiveBuff[];
  readonly extraTerms?: readonly ModifierTermInput[];
}): StackedModifiersResult {
  const castingAbility = inferCastingAbility(params.actor);
  const castingMod = abilityModifier(params.actor.abilities[castingAbility]);
  const primarySchool = extractPrimarySchool(params.school);

  const terms: ModifierTermInput[] = [
    {
      label: 'Base DC',
      value: 10,
      bonusType: 'untyped',
      sourceId: 'base:spell-dc',
      sourceLabel: 'Base',
    },
    {
      label: 'Spell Level',
      value: params.spellLevel,
      bonusType: 'untyped',
      sourceId: 'base:spell-level',
      sourceLabel: `Level ${params.spellLevel}`,
    },
    {
      label: `${castingAbility.toUpperCase()} modifier`,
      value: castingMod,
      bonusType: 'ability',
      sourceId: `ability:${castingAbility}`,
      sourceLabel: castingAbility.toUpperCase(),
    },
  ];

  // Check Spell Focus (<school>) & Greater Spell Focus (<school>)
  if (primarySchool) {
    const hasSpellFocus = params.actor.feats.some((f) => {
      const low = f.toLowerCase();
      return (
        low.includes('spell focus') &&
        !low.includes('greater spell focus') &&
        low.includes(primarySchool)
      );
    });
    if (hasSpellFocus) {
      terms.push({
        label: `Spell Focus (${primarySchool})`,
        value: 1,
        bonusType: 'untyped',
        sourceId: `feat:spell-focus:${primarySchool}`,
        sourceLabel: `Spell Focus (${primarySchool})`,
      });
    }

    const hasGreaterSpellFocus = params.actor.feats.some((f) => {
      const low = f.toLowerCase();
      return low.includes('greater spell focus') && low.includes(primarySchool);
    });
    if (hasGreaterSpellFocus) {
      terms.push({
        label: `Greater Spell Focus (${primarySchool})`,
        value: 1,
        bonusType: 'untyped',
        sourceId: `feat:greater-spell-focus:${primarySchool}`,
        sourceLabel: `Greater Spell Focus (${primarySchool})`,
      });
    }
  }

  for (const buff of params.buffs ?? []) {
    if (!buff.active) continue;
    for (const mod of buff.modifiers) {
      if (mod.target === 'spell_dc') {
        terms.push(mod.term);
      }
    }
  }

  if (params.extraTerms) {
    terms.push(...params.extraTerms);
  }

  return stackTypedTerms(terms);
}

const ACP_SKILLS = new Set([
  'acrobatics',
  'climb',
  'disable device',
  'escape artist',
  'fly',
  'ride',
  'sleight of hand',
  'stealth',
  'swim',
]);

function reduceSpeedForEncumbrance(baseSpeedFt: number): number {
  if (baseSpeedFt <= 0) return 0;
  if (baseSpeedFt === 30) return 20;
  if (baseSpeedFt === 20) return 15;
  return Math.max(5, Math.floor((baseSpeedFt * 2) / 3 / 5) * 5);
}

function collectBuffTerms(
  buffs: readonly ActiveBuff[],
  targets: readonly BuffTargetStat[],
): ModifierTermInput[] {
  const targetSet = new Set(targets);
  const out: ModifierTermInput[] = [];
  for (const buff of buffs) {
    for (const m of buff.modifiers) {
      if (targetSet.has(m.target)) {
        out.push({
          ...m.term,
          active: buff.active && (m.term.active ?? true),
        });
      }
    }
  }
  return out;
}

function parseLeadingAttackBonus(raw: string): number {
  const m = raw.replace(/[\u2012\u2013\u2212]/g, '-').match(/[+-]?\d+/);
  return m ? Number.parseInt(m[0], 10) : 0;
}

/**
 * Live deterministic PF1e Character Sheet recomputation engine.
 * Recomputes AC (normal/touch/FF), saves, attacks, skills, CMB/CMD, speed,
 * concentration, spell DCs, encumbrance (Heavyload Belt + Bag of Holding),
 * and Necromancy Undead HD control pool with full applied/suppressed breakdowns.
 */
export function recomputeCharacterSheet(
  actor: Actor,
  options: {
    readonly items?: readonly InventoryItem[];
    readonly containers?: readonly Container[];
    readonly buffs?: readonly ActiveBuff[];
    readonly controlledUndead?: readonly Actor[];
    readonly houseRulings?: HouseRulings;
  } = {},
): ComputedCharacterSheet {
  const items = options.items ?? [];
  const containers = options.containers ?? [];
  const buffs = options.buffs ?? [];
  const rulings = options.houseRulings ?? DEFAULT_PF1E_HOUSE_RULINGS;

  const condMods = getConditionModifiers(actor.conditions);

  const effectiveAbilities = {
    str: Math.max(0, actor.abilities.str + condMods.strScoreDelta),
    dex: Math.max(0, actor.abilities.dex + condMods.dexScoreDelta),
    con: actor.abilities.con,
    int: actor.abilities.int,
    wis: actor.abilities.wis,
    cha: actor.abilities.cha,
  };

  const baseDexMod = abilityModifier(actor.abilities.dex);
  const rawEffDexMod = abilityModifier(effectiveAbilities.dex);
  const baseStrMod = abilityModifier(actor.abilities.str);
  const effStrMod = abilityModifier(effectiveAbilities.str);

  const hasAntHaulBuff = buffs.some((b) => b.active && b.flags?.antHaul);
  const encumbrance = computeEncumbrance({
    actor,
    items,
    containers,
    effectiveStrength: effectiveAbilities.str,
    hasAntHaul: hasAntHaulBuff,
  });

  const effectiveDexToAc =
    condMods.deniesDexToAc && rawEffDexMod > 0
      ? 0
      : encumbrance.maxDexBonus !== null
        ? Math.min(rawEffDexMod, encumbrance.maxDexBonus)
        : rawEffDexMod;

  const dexAcDeltaFromBase = effectiveDexToAc - baseDexMod;

  // AC recompute: build from actor's recorded baseline AC + live dex/condition/buff deltas
  const acNormalTerms: ModifierTermInput[] = [
    {
      label: 'Base AC',
      value: actor.ac.normal,
      bonusType: 'untyped',
      sourceId: 'base:ac-normal',
      sourceLabel: 'Sheet Base AC',
    },
    ...(dexAcDeltaFromBase !== 0
      ? [
          {
            label: condMods.deniesDexToAc ? 'Dex denied to AC' : 'Dex AC adjustment',
            value: dexAcDeltaFromBase,
            bonusType: 'ability' as const,
            sourceId: 'live:dex-ac-delta',
            sourceLabel: 'Effective Dex',
          },
        ]
      : []),
    ...condMods.ac,
    ...collectBuffTerms(buffs, ['ac']),
  ];

  const acTouchTerms: ModifierTermInput[] = [
    {
      label: 'Base Touch AC',
      value: actor.ac.touch,
      bonusType: 'untyped',
      sourceId: 'base:ac-touch',
      sourceLabel: 'Sheet Base Touch AC',
    },
    ...(dexAcDeltaFromBase !== 0
      ? [
          {
            label: condMods.deniesDexToAc ? 'Dex denied to Touch AC' : 'Dex Touch AC adjustment',
            value: dexAcDeltaFromBase,
            bonusType: 'ability' as const,
            sourceId: 'live:dex-ac-delta',
            sourceLabel: 'Effective Dex',
          },
        ]
      : []),
    ...condMods.ac,
    ...collectBuffTerms(buffs, ['ac_touch']),
  ];

  const acFfTerms: ModifierTermInput[] = [
    {
      label: 'Base Flat-Footed AC',
      value: actor.ac.flatFooted,
      bonusType: 'untyped',
      sourceId: 'base:ac-ff',
      sourceLabel: 'Sheet Base FF AC',
    },
    ...condMods.ac,
    ...collectBuffTerms(buffs, ['ac_flat_footed']),
  ];

  const normalBreakdown = stackTypedTerms(acNormalTerms);
  const touchBreakdown = stackTypedTerms(acTouchTerms);
  const flatFootedBreakdown = stackTypedTerms(acFfTerms);
  const blocksMagicMissile = buffs.some((b) => b.active && b.flags?.blocksMagicMissile);

  // Saves recompute
  const dexModDelta = rawEffDexMod - baseDexMod;
  const fortBreakdown = stackTypedTerms([
    {
      label: 'Base Fortitude',
      value: actor.saves.fort,
      bonusType: 'untyped',
      sourceId: 'base:save-fort',
      sourceLabel: 'Sheet Base Fort',
    },
    ...condMods.saves,
    ...collectBuffTerms(buffs, ['saves', 'fort']),
  ]);

  const refBreakdown = stackTypedTerms([
    {
      label: 'Base Reflex',
      value: actor.saves.ref,
      bonusType: 'untyped',
      sourceId: 'base:save-ref',
      sourceLabel: 'Sheet Base Ref',
    },
    ...(dexModDelta !== 0
      ? [
          {
            label: 'Dex penalty (condition)',
            value: dexModDelta,
            bonusType: 'ability' as const,
            sourceId: 'live:dex-ref-delta',
            sourceLabel: 'Effective Dex',
          },
        ]
      : []),
    ...condMods.saves,
    ...condMods.reflexSave,
    ...collectBuffTerms(buffs, ['saves', 'ref']),
  ]);

  const willBreakdown = stackTypedTerms([
    {
      label: 'Base Will',
      value: actor.saves.will,
      bonusType: 'untyped',
      sourceId: 'base:save-will',
      sourceLabel: 'Sheet Base Will',
    },
    ...condMods.saves,
    ...collectBuffTerms(buffs, ['saves', 'will']),
  ]);

  // Attacks recompute
  const strModDelta = effStrMod - baseStrMod;
  const attacks: ComputedAttackSummary[] = actor.attacks.map((atk) => {
    const baseAtk = parseLeadingAttackBonus(atk.attackBonus);
    const isRanged = atk.kind === 'ranged';
    const terms: ModifierTermInput[] = [
      {
        label: `Base ${atk.name}`,
        value: baseAtk,
        bonusType: 'untyped',
        sourceId: `base:atk:${atk.id}`,
        sourceLabel: atk.name,
      },
      ...(!isRanged && strModDelta !== 0
        ? [
            {
              label: 'Str adjustment',
              value: strModDelta,
              bonusType: 'ability' as const,
              sourceId: 'live:str-atk-delta',
              sourceLabel: 'Effective Str',
            },
          ]
        : []),
      ...(isRanged && dexModDelta !== 0
        ? [
            {
              label: 'Dex adjustment',
              value: dexModDelta,
              bonusType: 'ability' as const,
              sourceId: 'live:dex-atk-delta',
              sourceLabel: 'Effective Dex',
            },
          ]
        : []),
      ...(isRanged ? condMods.rangedAttack : condMods.meleeAttack),
      ...collectBuffTerms(buffs, ['attack', isRanged ? 'ranged_attack' : 'melee_attack']),
    ];
    const breakdown = stackTypedTerms(terms);
    return {
      id: atk.id,
      name: atk.name,
      kind: atk.kind,
      baseAttackBonus: baseAtk,
      totalAttackBonus: breakdown.total,
      breakdown,
      damage: atk.damage,
      crit: atk.crit,
      damageType: atk.damageType,
    };
  });

  // Skills recompute
  const skills: ComputedSkillSummary[] = actor.skills.map((sk) => {
    const isAcpSkill = ACP_SKILLS.has(sk.name.toLowerCase());
    const abDelta = sk.ability === 'str' ? strModDelta : sk.ability === 'dex' ? dexModDelta : 0;
    const terms: ModifierTermInput[] = [
      {
        label: `Base ${sk.name}`,
        value: sk.total,
        bonusType: 'untyped',
        sourceId: `base:skill:${sk.name.toLowerCase()}`,
        sourceLabel: sk.name,
      },
      ...(abDelta !== 0
        ? [
            {
              label: `${sk.ability.toUpperCase()} adjustment`,
              value: abDelta,
              bonusType: 'ability' as const,
              sourceId: `live:skill-ab:${sk.ability}`,
              sourceLabel: `Effective ${sk.ability.toUpperCase()}`,
            },
          ]
        : []),
      ...(isAcpSkill && encumbrance.armorCheckPenalty < 0
        ? [
            {
              label: `Encumbrance (${encumbrance.band})`,
              value: encumbrance.armorCheckPenalty,
              bonusType: 'penalty' as const,
              sourceId: 'encumbrance:acp',
              sourceLabel: `Encumbrance (${encumbrance.band})`,
            },
          ]
        : []),
      ...condMods.skills,
      ...collectBuffTerms(buffs, ['skills']),
    ];
    const breakdown = stackTypedTerms(terms);
    return {
      name: sk.name,
      ability: sk.ability,
      ranks: sk.ranks,
      total: breakdown.total,
      breakdown,
      situational: sk.situational,
    };
  });

  // CMB / CMD
  const cmbBreakdown = stackTypedTerms([
    {
      label: 'Base CMB',
      value: actor.cmb,
      bonusType: 'untyped',
      sourceId: 'base:cmb',
      sourceLabel: 'Sheet Base CMB',
    },
    ...(strModDelta !== 0
      ? [
          {
            label: 'Str adjustment',
            value: strModDelta,
            bonusType: 'ability' as const,
            sourceId: 'live:str-cmb-delta',
            sourceLabel: 'Effective Str',
          },
        ]
      : []),
    ...condMods.meleeAttack,
    ...collectBuffTerms(buffs, ['cmb', 'attack']),
  ]);

  const cmdBreakdown = stackTypedTerms([
    {
      label: 'Base CMD',
      value: actor.cmd,
      bonusType: 'untyped',
      sourceId: 'base:cmd',
      sourceLabel: 'Sheet Base CMD',
    },
    ...(strModDelta !== 0
      ? [
          {
            label: 'Str adjustment',
            value: strModDelta,
            bonusType: 'ability' as const,
            sourceId: 'live:str-cmd-delta',
            sourceLabel: 'Effective Str',
          },
        ]
      : []),
    ...(dexAcDeltaFromBase !== 0
      ? [
          {
            label: 'Dex adjustment',
            value: dexAcDeltaFromBase,
            bonusType: 'ability' as const,
            sourceId: 'live:dex-cmd-delta',
            sourceLabel: 'Effective Dex',
          },
        ]
      : []),
    ...condMods.ac,
    ...collectBuffTerms(buffs, ['cmd']),
  ]);

  // Speed
  const speedBonus = stackTypedTerms(collectBuffTerms(buffs, ['speed_ft'])).total;
  let speedFt = actor.speedFt + speedBonus;
  if (encumbrance.speedReduced) {
    speedFt = reduceSpeedForEncumbrance(speedFt);
  }
  if (condMods.speedMultiplier < 1) {
    speedFt = Math.max(5, Math.floor((speedFt * condMods.speedMultiplier) / 5) * 5);
  }
  if (condMods.cannotAct) {
    speedFt = 0;
  }

  // Concentration
  const castingAbility = inferCastingAbility(actor);
  const castingMod = abilityModifier(effectiveAbilities[castingAbility]);
  const baseConcentration =
    actor.concentrationMod > 0 ? actor.concentrationMod : actor.casterLevel + castingMod;
  const concentrationBreakdown = stackTypedTerms([
    {
      label: 'Base Concentration',
      value: baseConcentration,
      bonusType: 'untyped',
      sourceId: 'base:concentration',
      sourceLabel: 'CL + Casting Mod',
    },
    ...collectBuffTerms(buffs, ['concentration']),
  ]);

  // Spell DCs
  const allSpells = [...actor.spellsPrepared, ...actor.spellsKnown];
  const seenSpellIds = new Set<string>();
  const spellDcs: ComputedSpellDcSummary[] = [];
  for (const sp of allSpells) {
    if (seenSpellIds.has(sp.id)) continue;
    seenSpellIds.add(sp.id);
    const breakdown = computeSpellDc({
      actor,
      spellLevel: sp.level,
      school: sp.school,
      buffs,
    });
    const isOpp = isSchoolOpposition(sp.school, actor.oppositionSchools);
    spellDcs.push({
      spellId: sp.id,
      name: sp.name,
      level: sp.level,
      school: sp.school,
      dc: breakdown.total,
      breakdown,
      isOppositionSchool: isOpp,
      slotCost: isOpp ? rulings.oppositionSchoolSlotCost : 1,
    });
  }

  // Undead HD Control Pool
  const undeadControl = computeUndeadControlPool({
    caster: actor,
    controlledUndead: options.controlledUndead,
    houseRulings: rulings,
  });

  return {
    actorId: actor.id,
    name: actor.name,
    abilityScores: effectiveAbilities,
    abilityModifiers: {
      str: effStrMod,
      dex: rawEffDexMod,
      con: abilityModifier(effectiveAbilities.con),
      int: abilityModifier(effectiveAbilities.int),
      wis: abilityModifier(effectiveAbilities.wis),
      cha: abilityModifier(effectiveAbilities.cha),
    },
    castingAbility,
    ac: {
      normal: normalBreakdown.total,
      touch: touchBreakdown.total,
      flatFooted: flatFootedBreakdown.total,
      normalBreakdown,
      touchBreakdown,
      flatFootedBreakdown,
      blocksMagicMissile,
    },
    saves: {
      fort: fortBreakdown.total,
      ref: refBreakdown.total,
      will: willBreakdown.total,
      fortBreakdown,
      refBreakdown,
      willBreakdown,
    },
    attacks,
    skills,
    cmb: cmbBreakdown.total,
    cmbBreakdown,
    cmd: cmdBreakdown.total,
    cmdBreakdown,
    speedFt,
    concentration: concentrationBreakdown.total,
    concentrationBreakdown,
    spellDcs,
    encumbrance,
    undeadControl,
    conditionNotes: condMods.notes,
  };
}
