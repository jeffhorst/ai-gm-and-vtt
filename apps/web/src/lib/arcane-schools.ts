import type { Actor, SpellEntry } from '@aigm/domain';
import { abilityModifier } from '@aigm/rules-pf1e';

// Standard PF1e Wizard base spells per day by character level (1..20) and spell level (0..9)
const WIZARD_BASE_SLOTS: readonly (readonly number[])[] = [
  [3, 1, 0, 0, 0, 0, 0, 0, 0, 0], // Lv 1
  [4, 2, 0, 0, 0, 0, 0, 0, 0, 0], // Lv 2
  [4, 2, 1, 0, 0, 0, 0, 0, 0, 0], // Lv 3
  [4, 3, 2, 0, 0, 0, 0, 0, 0, 0], // Lv 4
  [4, 3, 2, 1, 0, 0, 0, 0, 0, 0], // Lv 5
  [4, 3, 3, 2, 0, 0, 0, 0, 0, 0], // Lv 6
  [4, 4, 3, 2, 1, 0, 0, 0, 0, 0], // Lv 7
  [4, 4, 3, 3, 2, 0, 0, 0, 0, 0], // Lv 8
  [4, 4, 4, 3, 2, 1, 0, 0, 0, 0], // Lv 9
  [4, 4, 4, 3, 3, 2, 0, 0, 0, 0], // Lv 10
  [4, 4, 4, 4, 3, 2, 1, 0, 0, 0], // Lv 11
  [4, 4, 4, 4, 3, 3, 2, 0, 0, 0], // Lv 12
  [4, 4, 4, 4, 4, 3, 2, 1, 0, 0], // Lv 13
  [4, 4, 4, 4, 4, 3, 3, 2, 0, 0], // Lv 14
  [4, 4, 4, 4, 4, 4, 3, 2, 1, 0], // Lv 15
  [4, 4, 4, 4, 4, 4, 3, 3, 2, 0], // Lv 16
  [4, 4, 4, 4, 4, 4, 4, 3, 2, 1], // Lv 17
  [4, 4, 4, 4, 4, 4, 4, 3, 3, 2], // Lv 18
  [4, 4, 4, 4, 4, 4, 4, 4, 3, 3], // Lv 19
  [4, 4, 4, 4, 4, 4, 4, 4, 4, 4], // Lv 20
];

export interface DailySpellSlotBudget {
  readonly level: number;
  readonly generalSlots: number;
  readonly schoolSlots: number;
}

export function getDailySpellSlotBudgets(
  actor: Actor,
  hasSpecialistSchool: boolean,
): readonly DailySpellSlotBudget[] {
  const cl = Math.max(1, Math.min(20, actor.casterLevel || actor.level || 1));
  const intMod = abilityModifier(actor.abilities.int);
  const row = WIZARD_BASE_SLOTS[cl - 1] ?? WIZARD_BASE_SLOTS[0];
  const budgets: DailySpellSlotBudget[] = [];

  for (let lvl = 0; lvl <= 9; lvl += 1) {
    const base = row?.[lvl] ?? 0;
    if (base <= 0) continue;
    if (lvl === 0) {
      budgets.push({ level: 0, generalSlots: base, schoolSlots: 0 });
    } else {
      const bonusFromInt = intMod >= lvl ? Math.floor((intMod - lvl) / 4) + 1 : 0;
      budgets.push({
        level: lvl,
        generalSlots: base + bonusFromInt,
        schoolSlots: hasSpecialistSchool ? 1 : 0,
      });
    }
  }
  return budgets;
}

export function computeLevelSpellsPerDay(
  actor: Actor,
  spellLevel: number,
  levelSpells: readonly SpellEntry[],
  hasSpecialistSchool: boolean,
): { remaining: number; max: number } {
  const preparedRemaining = levelSpells.reduce(
    (sum, s) => sum + (s.unlimited ? 1 : Math.max(0, s.castsLeft)),
    0,
  );
  const cl = Math.max(1, Math.min(20, actor.casterLevel || actor.level || 1));
  const base = WIZARD_BASE_SLOTS[cl - 1]?.[spellLevel] ?? 0;

  if (spellLevel === 0) {
    const max = Math.max(base, levelSpells.length);
    return { remaining: levelSpells.length, max };
  }

  const intMod = abilityModifier(actor.abilities.int);
  const bonusFromInt = intMod >= spellLevel ? Math.floor((intMod - spellLevel) / 4) + 1 : 0;
  const specialistBonus = hasSpecialistSchool && base > 0 ? 1 : 0;
  const computedMax = base > 0 ? base + bonusFromInt + specialistBonus : 0;
  const max = Math.max(computedMax, preparedRemaining, levelSpells.length);
  return { remaining: preparedRemaining, max };
}

export interface SchoolFeatureItem {
  readonly id: string;
  readonly name: string;
  readonly type: 'Benefit' | 'Su' | 'Sp' | 'Ex';
  readonly minLevel: number;
  readonly summary: string;
  readonly description: string;
  readonly uses?: { readonly current: number; readonly max: number };
}

export interface SpecialistSchoolInfo {
  readonly school: string;
  readonly subtitle: string;
  readonly features: readonly SchoolFeatureItem[];
}

const CORE_SCHOOL_ALIASES: ReadonlyArray<{
  readonly school: string;
  readonly aliases: readonly string[];
}> = [
  { school: 'Necromancy', aliases: ['necromancy', 'necromancer'] },
  { school: 'Abjuration', aliases: ['abjuration', 'abjurer'] },
  { school: 'Conjuration', aliases: ['conjuration', 'conjurer'] },
  { school: 'Divination', aliases: ['divination', 'diviner'] },
  { school: 'Enchantment', aliases: ['enchantment', 'enchanter'] },
  { school: 'Evocation', aliases: ['evocation', 'evoker'] },
  { school: 'Illusion', aliases: ['illusion', 'illusionist'] },
  { school: 'Transmutation', aliases: ['transmutation', 'transmuter'] },
];

export function detectSpecialistSchool(actor: Actor): string | null {
  const opposed = new Set(actor.oppositionSchools.map((s) => s.trim().toLowerCase()));
  const classLower = actor.classSummary.toLowerCase();

  for (const entry of CORE_SCHOOL_ALIASES) {
    if (opposed.has(entry.school.toLowerCase())) continue;
    if (entry.aliases.some((alias) => classLower.includes(alias))) {
      return entry.school;
    }
  }

  const abilityNames = [
    ...(actor.classAbilities ?? []).map((a) => a.name.toLowerCase()),
    ...actor.specialAbilities.map((s) => s.toLowerCase()),
  ];

  for (const entry of CORE_SCHOOL_ALIASES) {
    if (opposed.has(entry.school.toLowerCase())) continue;
    if (
      abilityNames.some(
        (n) =>
          n === entry.school.toLowerCase() || n.includes(`${entry.school.toLowerCase()} school`),
      )
    ) {
      return entry.school;
    }
  }

  return null;
}

function findTrackedUses(
  actor: Actor,
  keyword: string,
): { current: number; max: number } | undefined {
  const lower = keyword.toLowerCase();
  const res = actor.trackedResources.find((r) => r.name.toLowerCase().includes(lower));
  return res ? { current: res.current, max: res.max } : undefined;
}

export function getSpecialistSchoolInfo(actor: Actor): SpecialistSchoolInfo | null {
  const school = detectSpecialistSchool(actor);
  if (!school) return null;

  const level = Math.max(1, actor.casterLevel || actor.level || 1);
  const intMod = abilityModifier(actor.abilities.int);
  const chaMod = abilityModifier(actor.abilities.cha);
  const dailyUses = Math.max(1, 3 + intMod);
  const halfLevel = Math.max(1, Math.floor(level / 2));
  const schoolDc = 10 + Math.floor(level / 2) + intMod;
  const channelDc = 10 + Math.floor(level / 2) + chaMod;

  const bonusSlotFeature: SchoolFeatureItem = {
    id: 'bonus-school-slot',
    name: `Bonus ${school} Spell Slot`,
    type: 'Benefit',
    minLevel: 1,
    summary: `+1 ${school} spell/level per day`,
    description: `As a ${school} specialist, you receive 1 additional spell slot of each spell level you can cast (starting at 1st level) that must be used to prepare a spell from the ${school} school. You also gain a +2 bonus on Spellcraft checks made to identify spells or magic items of your specialist school when applicable.`,
  };

  switch (school) {
    case 'Necromancy': {
      const lifeSightFt = level >= 12 ? 10 + (1 + Math.floor((level - 12) / 4)) * 10 : 10;
      const powerUses =
        findTrackedUses(actor, 'turn undead') ?? findTrackedUses(actor, 'command undead');
      const graveUses = findTrackedUses(actor, 'grave touch');
      return {
        school,
        subtitle: 'Specialist Arcane School',
        features: [
          bonusSlotFeature,
          {
            id: 'power-over-undead',
            name: 'Power over Undead',
            type: 'Su',
            minLevel: 1,
            summary: `${dailyUses}/day • DC ${channelDc}`,
            uses: powerUses,
            description: `You receive Command Undead or Turn Undead as a bonus feat. You can channel energy ${dailyUses} times per day (3 + Int modifier), solely to use the selected feat. The save DC is ${channelDc} (10 + 1/2 wizard level + Cha modifier). You may take feats such as Extra Channel and Improved Channel, but not feats that alter channeling (such as Elemental Channel or Alignment Channel). At 20th level, undead cannot add their channel resistance to the save against this ability.`,
          },
          {
            id: 'grave-touch',
            name: 'Grave Touch',
            type: 'Sp',
            minLevel: 1,
            summary: `${dailyUses}/day • Shaken ${halfLevel} rd${halfLevel === 1 ? '' : 's'}`,
            uses: graveUses,
            description: `As a standard action, make a melee touch attack that causes a living creature to become shaken for ${halfLevel} round${halfLevel === 1 ? '' : 's'} (1/2 wizard level, minimum 1). If you touch a creature that is already shaken with this ability, it becomes frightened for 1 round if it has fewer Hit Dice than your wizard level (${level}). Usable ${dailyUses} times per day (3 + Int modifier).`,
          },
          {
            id: 'life-sight',
            name: 'Life Sight',
            type: 'Su',
            minLevel: 8,
            summary: `${lifeSightFt} ft blindsight • ${level} rds/day`,
            description: `At 8th level, you gain blindsight to a range of ${lifeSightFt} feet (10 ft at 8th level, +10 ft at 12th level and every 4 levels thereafter) for ${level} rounds per day (wizard level; rounds need not be consecutive). This ability only detects living and undead creatures and tells you whether each is living or undead; constructs and creatures neither living nor undead cannot be seen.`,
          },
        ],
      };
    }
    case 'Abjuration':
      return {
        school,
        subtitle: 'Specialist Arcane School',
        features: [
          bonusSlotFeature,
          {
            id: 'resistance',
            name: 'Resistance',
            type: 'Ex',
            minLevel: 1,
            summary: `Energy resist ${level >= 11 ? 10 : 5}${level >= 20 ? ' (immunity)' : ''}`,
            description:
              'Gain resistance 5 to an energy type of your choice, chosen each day when you prepare spells. Increases to resistance 10 at 11th level and immunity at 20th level.',
          },
          {
            id: 'protective-ward',
            name: 'Protective Ward',
            type: 'Su',
            minLevel: 1,
            summary: `${dailyUses}/day • +${1 + Math.floor(level / 5)} deflection AC`,
            description: `As a standard action, create a 10-foot-radius field for ${Math.max(1, intMod)} rounds granting allies a +${1 + Math.floor(level / 5)} deflection bonus to AC (+1 per 5 wizard levels). Usable ${dailyUses} times per day.`,
          },
          {
            id: 'energy-absorption',
            name: 'Energy Absorption',
            type: 'Su',
            minLevel: 6,
            summary: `Absorb ${level * 3} energy dmg/day`,
            description: `At 6th level, absorb up to ${level * 3} points of energy damage per day (3 × wizard level) from acid, cold, electricity, fire, or sonic attacks.`,
          },
        ],
      };
    case 'Conjuration':
      return {
        school,
        subtitle: 'Specialist Arcane School',
        features: [
          bonusSlotFeature,
          {
            id: 'summoners-charm',
            name: "Summoner's Charm",
            type: 'Su',
            minLevel: 1,
            summary: `+${halfLevel} rd${halfLevel === 1 ? '' : 's'} duration`,
            description: `Conjuration (summoning) spells you cast last an additional ${halfLevel} round${halfLevel === 1 ? '' : 's'} (1/2 wizard level, min 1). At 20th level, you can change the duration of all summon monster spells to permanent (one active at a time).`,
          },
          {
            id: 'acid-dart',
            name: 'Acid Dart',
            type: 'Sp',
            minLevel: 1,
            summary: `${dailyUses}/day • 1d6+${Math.floor(level / 2)} acid`,
            description: `As a standard action, fire an acid dart (ranged touch, 30 ft) dealing 1d6 + ${Math.floor(level / 2)} acid damage. Usable ${dailyUses} times per day.`,
          },
          {
            id: 'dimensional-steps',
            name: 'Dimensional Steps',
            type: 'Sp',
            minLevel: 8,
            summary: `${level * 30} ft/day teleport`,
            description: `At 8th level, teleport up to ${level * 30} feet per day (30 ft per wizard level) in 5-foot increments as a standard action.`,
          },
        ],
      };
    case 'Divination':
      return {
        school,
        subtitle: 'Specialist Arcane School',
        features: [
          bonusSlotFeature,
          {
            id: 'forewarned',
            name: 'Forewarned',
            type: 'Su',
            minLevel: 1,
            summary: `+${halfLevel} Init • Always act in surprise`,
            description: `You can always act in the surprise round (still flat-footed until you act) and gain a +${halfLevel} bonus on initiative checks (1/2 wizard level, min +1). At 20th level, treat initiative d20 rolls as natural 20s.`,
          },
          {
            id: 'diviners-fortune',
            name: "Diviner's Fortune",
            type: 'Sp',
            minLevel: 1,
            summary: `${dailyUses}/day • +${halfLevel} insight`,
            description: `Touch a creature as a standard action to grant a +${halfLevel} insight bonus on attack rolls, skill checks, ability checks, and saves for 1 round. Usable ${dailyUses} times per day.`,
          },
          {
            id: 'scrying-adept',
            name: 'Scrying Adept',
            type: 'Su',
            minLevel: 8,
            summary: 'Always aware of scrying',
            description:
              'At 8th level, you are always aware when observed by scrying spells and may attempt a caster level check to scry back on the caster.',
          },
        ],
      };
    case 'Enchantment':
      return {
        school,
        subtitle: 'Specialist Arcane School',
        features: [
          bonusSlotFeature,
          {
            id: 'enchanting-smile',
            name: 'Enchanting Smile',
            type: 'Su',
            minLevel: 1,
            summary: `+${2 + Math.floor(level / 5)} Bluff/Diplomacy/Intimidate`,
            description: `Gain a +${2 + Math.floor(level / 5)} enhancement bonus on Bluff, Diplomacy, and Intimidate checks (+2, plus +1 per 5 wizard levels). At 20th level, reflect failed enchantment spells back at their caster.`,
          },
          {
            id: 'dazing-touch',
            name: 'Dazing Touch',
            type: 'Sp',
            minLevel: 1,
            summary: `${dailyUses}/day • Daze 1 rd`,
            description: `Melee touch attack dazing a living creature with HD ≤ ${level} for 1 round (no save). Usable ${dailyUses} times per day.`,
          },
          {
            id: 'aura-of-despair',
            name: 'Aura of Despair',
            type: 'Su',
            minLevel: 8,
            summary: `30 ft • -2 penalty • ${level} rds/day`,
            description: `At 8th level, emit a 30-foot aura for ${level} rounds/day imposing a -2 penalty on enemy ability checks, attack rolls, damage rolls, saves, and skill checks.`,
          },
        ],
      };
    case 'Evocation':
      return {
        school,
        subtitle: 'Specialist Arcane School',
        features: [
          bonusSlotFeature,
          {
            id: 'intense-spells',
            name: 'Intense Spells',
            type: 'Su',
            minLevel: 1,
            summary: `+${halfLevel} dmg to evocations`,
            description: `Add +${halfLevel} damage (1/2 wizard level, min +1) to any evocation spell that deals hit point damage (once per spell). At 20th level, roll twice to overcome spell resistance with evocations.`,
          },
          {
            id: 'force-missile',
            name: 'Force Missile',
            type: 'Sp',
            minLevel: 1,
            summary: `${dailyUses}/day • 1d4+${halfLevel} force`,
            description: `As a standard action, unleash an unerring force missile dealing 1d4 + ${halfLevel} force damage (range 30 ft). Usable ${dailyUses} times per day.`,
          },
          {
            id: 'elemental-wall',
            name: 'Elemental Wall',
            type: 'Sp',
            minLevel: 8,
            summary: `${level} rds/day`,
            description: `At 8th level, create a wall of acid, cold, electricity, or fire for ${level} rounds/day (as wall of fire, dealing 2d6 + ${level} damage).`,
          },
        ],
      };
    case 'Illusion':
      return {
        school,
        subtitle: 'Specialist Arcane School',
        features: [
          bonusSlotFeature,
          {
            id: 'extended-illusions',
            name: 'Extended Illusions',
            type: 'Su',
            minLevel: 1,
            summary: `+${halfLevel} rd${halfLevel === 1 ? '' : 's'} after concentration`,
            description: `Illusion spells with a duration of concentration last an extra ${halfLevel} round${halfLevel === 1 ? '' : 's'} after you stop concentrating. At 20th level, make one illusion spell permanent.`,
          },
          {
            id: 'blinding-ray',
            name: 'Blinding Ray',
            type: 'Sp',
            minLevel: 1,
            summary: `${dailyUses}/day • Blind/Dazzle 1 rd`,
            description: `Ranged touch attack (30 ft) that blinds a creature with HD ≤ ${level} for 1 round (or dazzles if higher HD). Usable ${dailyUses} times per day.`,
          },
          {
            id: 'invisibility-field',
            name: 'Invisibility Field',
            type: 'Sp',
            minLevel: 8,
            summary: `Greater Invisibility • ${level} rds/day`,
            description: `At 8th level, turn invisible as a swift action (as greater invisibility) for ${level} rounds per day.`,
          },
        ],
      };
    case 'Transmutation':
      return {
        school,
        subtitle: 'Specialist Arcane School',
        features: [
          bonusSlotFeature,
          {
            id: 'physical-enhancement',
            name: 'Physical Enhancement',
            type: 'Su',
            minLevel: 1,
            summary: `+${1 + Math.floor(level / 5)} Str/Dex/Con`,
            description: `Gain a +${1 + Math.floor(level / 5)} enhancement bonus to Str, Dex, or Con (chosen when preparing spells; +1 per 5 wizard levels). At 20th level, apply it to two physical ability scores.`,
          },
          {
            id: 'telekinetic-fist',
            name: 'Telekinetic Fist',
            type: 'Sp',
            minLevel: 1,
            summary: `${dailyUses}/day • 1d4+${Math.floor(level / 2)} bludgeoning`,
            description: `Ranged touch attack (30 ft) dealing 1d4 + ${Math.floor(level / 2)} bludgeoning damage. Usable ${dailyUses} times per day.`,
          },
          {
            id: 'change-shape',
            name: 'Change Shape',
            type: 'Sp',
            minLevel: 8,
            summary: `Beast Shape / Elemental Body • ${level} rds/day (DC ${schoolDc})`,
            description: `At 8th level, change shape as beast shape II or elemental body I (improving to beast shape III / elemental body II at 12th level) for ${level} rounds per day.`,
          },
        ],
      };
    default:
      return null;
  }
}
