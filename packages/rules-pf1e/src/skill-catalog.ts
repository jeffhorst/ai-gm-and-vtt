import type { Actor, SkillEntry } from '@aigm/domain';
import { racialSkillSource } from './sheet-engine.js';
import { abilityModifier } from './stacking.js';

// PF1e Core Rulebook, Skills. Keep the open-ended specialties separate
// from the basic list so portfolios can also supply their own specialties.
const specialties = {
  Craft:
    'alchemy,armor,baskets,books,bows,calligraphy,carpentry,cloth,clothing,glass,jewelry,leather,locks,paintings,pottery,sculptures,ships,shoes,stonemasonry,traps,weapons',
  Perform:
    'act,comedy,dance,keyboard instruments,oratory,percussion instruments,sing,string instruments,wind instruments',
  Profession:
    'architect,baker,barrister,brewer,butcher,clerk,cook,courtesan,driver,engineer,farmer,fisherman,gambler,gardener,herbalist,innkeeper,librarian,merchant,midwife,miller,miner,porter,sailor,scribe,shepherd,stable master,soldier,tanner,trapper,woodcutter',
};

const skillsByAbility: Record<SkillEntry['ability'], string[]> = {
  str: ['Climb', 'Swim'],
  dex: [
    'Acrobatics',
    'Disable Device',
    'Escape Artist',
    'Fly',
    'Ride',
    'Sleight of Hand',
    'Stealth',
  ],
  con: [],
  int: [
    'Appraise',
    'Craft',
    'Linguistics',
    'Spellcraft',
    ...'arcana,dungeoneering,engineering,geography,history,local,nature,nobility,planes,religion'
      .split(',')
      .map((field) => `Knowledge (${field})`),
  ],
  wis: ['Heal', 'Perception', 'Profession', 'Sense Motive', 'Survival'],
  cha: [
    'Bluff',
    'Diplomacy',
    'Disguise',
    'Handle Animal',
    'Intimidate',
    'Perform',
    'Use Magic Device',
  ],
};

const catalog = new Map<string, { name: string; ability: SkillEntry['ability'] }>();
for (const ability of Object.keys(skillsByAbility) as SkillEntry['ability'][]) {
  for (const name of skillsByAbility[ability]) {
    catalog.set(name.toLowerCase(), { name, ability });
    if (Object.hasOwn(specialties, name)) {
      for (const field of specialties[name as keyof typeof specialties].split(',')) {
        const full = `${name} (${field})`;
        catalog.set(full.toLowerCase(), { name: full, ability });
      }
    }
  }
}

export function specialtyGroup(name: string) {
  return /^(Craft|Perform|Profession) \(/i.exec(name)?.[1]?.toLowerCase();
}

export function requiresTraining(name: string) {
  return /^(Disable Device|Linguistics|Profession|Spellcraft|Use Magic Device)\b/i.test(name);
}

function skillTrainingNote(name: string) {
  if (/^Knowledge \(/i.test(name))
    return 'Untrained checks are limited to DC 10 without an extensive library.';
  if (/^Handle Animal$/i.test(name))
    return 'Untrained use is limited to handling or pushing domestic animals.';
  if (/^Sleight of Hand$/i.test(name))
    return 'Untrained use is limited to checks of DC 10 or less.';
  if (requiresTraining(name)) return 'Trained only';
  return '';
}

export function untrainedSkill(actor: Actor, skillName: string): SkillEntry | undefined {
  const entry = catalog.get(skillName.toLowerCase());
  if (!entry) return undefined;
  const { name, ability } = entry;
  const armorCheckPenalty =
    ability === 'str' || ability === 'dex'
      ? (actor.skills.find((s) => s.armorCheckPenalty !== undefined)?.armorCheckPenalty ?? 0)
      : undefined;
  const racial = racialSkillSource(actor, name.toLowerCase()) ? 2 : 0;
  const group = specialtyGroup(name) ?? name.toLowerCase();
  const classSkill =
    actor.skills.some(
      (s) => s.classSkill && (specialtyGroup(s.name) ?? s.name.toLowerCase()) === group,
    ) ||
    (/\brogue\b/i.test(actor.classSummary) &&
      ['craft', 'perform', 'profession', 'knowledge (local)', 'knowledge (dungeoneering)'].includes(
        group,
      )) ||
    (/\bwizard\b/i.test(actor.classSummary) &&
      (group.startsWith('knowledge (') || ['craft', 'profession'].includes(group)));
  return {
    name,
    ability,
    ranks: 0,
    classSkill,
    armorCheckPenalty,
    total: abilityModifier(actor.abilities[ability]) + (armorCheckPenalty ?? 0) + racial,
    situational: skillTrainingNote(name),
  };
}

export function skillCatalog(actor: Actor): SkillEntry[] {
  const skills = new Map(actor.skills.map((skill) => [skill.name.toLowerCase(), skill]));
  for (const key of catalog.keys()) {
    if (skills.has(key)) continue;
    const skill = untrainedSkill(actor, key);
    if (skill) skills.set(key, skill);
  }
  return [...skills.values()].sort((a, b) => a.name.localeCompare(b.name));
}
