import { createHash } from 'node:crypto';
import { crc32, inflateRawSync } from 'node:zlib';
import type {
  AbilityFeature,
  AbilityScores,
  Actor,
  AttackEntry,
  Container,
  InventoryItem,
  MessageChannel,
  NpcDossier,
  Pf1eSize,
  SkillEntry,
  SpellEntry,
  TrackedResource,
} from '@aigm/domain';
import { slugify } from './slug.js';
import { type XmlNode, findChild, findChildren, findDescendant, parseXmlSafe } from './xml-safe.js';

export interface PorArchiveEntry {
  readonly name: string;
  readonly bytes: Buffer;
}

export interface ParsedBackgroundHooks {
  readonly bio: string;
  readonly starterNpcs: readonly Omit<NpcDossier, 'campaignId'>[];
  readonly relicChannelName: string | null;
  readonly relicPersona: string | null;
  readonly relicItemName: string | null;
}

export interface PorImportBundle {
  readonly sha256: string;
  readonly externalEntitiesBlocked: true;
  readonly sourceGame: string;
  readonly primaryActor: Actor;
  readonly minions: readonly Actor[];
  readonly containers: readonly Container[];
  readonly items: readonly InventoryItem[];
  readonly starterNpcs: readonly NpcDossier[];
  readonly starterChannels: readonly MessageChannel[];
}

export class PortfolioLimitError extends Error {
  readonly statusCode = 413;
}
const entryLimit = 16 * 1024 * 1024;
const totalLimit = 64 * 1024 * 1024;
/**
 * Pure-Node in-memory ZIP reader supporting store (0) and deflate (8).
 */
export function readZipEntries(zipBytes: Buffer): Map<string, Buffer> {
  if (zipBytes.length > 25 * 1024 * 1024)
    throw new PortfolioLimitError('Portfolio archive exceeds 25 MiB.');
  let eocdOffset = -1;
  const minOffset = Math.max(0, zipBytes.length - 65558);
  for (let i = zipBytes.length - 22; i >= minOffset; i -= 1) {
    if (
      zipBytes.readUInt32LE(i) === 0x06054b50 &&
      i + 22 + zipBytes.readUInt16LE(i + 20) === zipBytes.length
    ) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid .por archive: ZIP End of Central Directory signature not found.');
  }

  const totalEntries = zipBytes.readUInt16LE(eocdOffset + 10);
  let cdOffset = zipBytes.readUInt32LE(eocdOffset + 16);
  if (totalEntries > 2048) throw new PortfolioLimitError('ZIP archive exceeds 2048 entries.');
  if (
    zipBytes.readUInt32LE(eocdOffset + 4) !== 0 ||
    zipBytes.readUInt16LE(eocdOffset + 8) !== totalEntries ||
    cdOffset + zipBytes.readUInt32LE(eocdOffset + 12) !== eocdOffset
  )
    throw new Error('Invalid or multipart ZIP archive.');
  const directory = cdOffset;
  let remaining = totalLimit;
  const entries = new Map<string, Buffer>();

  for (let i = 0; i < totalEntries; i += 1) {
    if (cdOffset + 46 > eocdOffset || zipBytes.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error('Invalid ZIP directory.');
    }
    if (zipBytes.readUInt16LE(cdOffset + 8) & 1)
      throw new Error('Encrypted ZIP entries are unsupported.');
    const expanded = zipBytes.readUInt32LE(cdOffset + 24);
    const checksum = zipBytes.readUInt32LE(cdOffset + 16);
    if (expanded > Math.min(entryLimit, remaining))
      throw new PortfolioLimitError(
        'ZIP expansion limit exceeded (16 MiB per entry, 64 MiB total).',
      );
    const compression = zipBytes.readUInt16LE(cdOffset + 10);
    const compressedSize = zipBytes.readUInt32LE(cdOffset + 20);
    const nameLen = zipBytes.readUInt16LE(cdOffset + 28);
    const extraLen = zipBytes.readUInt16LE(cdOffset + 30);
    const commentLen = zipBytes.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = zipBytes.readUInt32LE(cdOffset + 42);
    const name = zipBytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');
    cdOffset += 46 + nameLen + extraLen + commentLen;

    if (
      cdOffset > eocdOffset ||
      localHeaderOffset + 30 > directory ||
      zipBytes.readUInt32LE(localHeaderOffset) !== 0x04034b50 ||
      zipBytes.readUInt16LE(localHeaderOffset + 8) !== compression ||
      zipBytes.readUInt16LE(localHeaderOffset + 6) & 1
    )
      throw new Error('Invalid ZIP local header.');
    if (name.endsWith('/')) continue;

    const lNameLen = zipBytes.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = zipBytes.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    if (
      dataStart + compressedSize > directory ||
      entries.has(name) ||
      name !== zipBytes.toString('utf8', localHeaderOffset + 30, localHeaderOffset + 30 + lNameLen)
    )
      throw new Error('Invalid ZIP entry.');
    const raw = zipBytes.subarray(dataStart, dataStart + compressedSize);
    let bytes: Buffer;
    if (compression === 0) bytes = raw;
    else if (compression === 8) {
      try {
        bytes = inflateRawSync(raw, { maxOutputLength: Math.max(1, expanded) });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE')
          throw new PortfolioLimitError('ZIP entry exceeds declared size limit.');
        throw new Error('Invalid deflated ZIP entry.');
      }
    } else throw new Error('Unsupported ZIP compression method.');
    if (bytes.length !== expanded || crc32(bytes) !== checksum)
      throw new Error('ZIP size or checksum mismatch.');
    remaining -= bytes.length;
    entries.set(name, bytes);
  }
  if (cdOffset !== eocdOffset) throw new Error('Invalid ZIP directory length.');
  return entries;
}

function parseSignedInt(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const match = raw.match(/-?\d+/);
  return match ? Number.parseInt(match[0], 10) : fallback;
}

function parseFloatSafe(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/,/g, '');
  const match = cleaned.match(/-?\d+(\.\d+)?/);
  return match ? Number.parseFloat(match[0]) : fallback;
}

function normalizeSize(raw: string | undefined): Pf1eSize {
  const allowed: Pf1eSize[] = [
    'Fine',
    'Diminutive',
    'Tiny',
    'Small',
    'Medium',
    'Large',
    'Huge',
    'Gargantuan',
    'Colossal',
  ];
  const found = allowed.find((s) => s.toLowerCase() === (raw ?? '').toLowerCase());
  return found ?? 'Medium';
}

function normalizeAlignment(raw: string | undefined): string {
  const map: Record<string, string> = {
    'lawful good': 'LG',
    'neutral good': 'NG',
    'chaotic good': 'CG',
    'lawful neutral': 'LN',
    neutral: 'N',
    'chaotic neutral': 'CN',
    'lawful evil': 'LE',
    'neutral evil': 'NE',
    'chaotic evil': 'CE',
  };
  const key = (raw ?? '').trim().toLowerCase();
  return map[key] ?? raw ?? 'N';
}

function mapAbilityAbbr(raw: string | undefined): keyof AbilityScores {
  const key = (raw ?? '').trim().toLowerCase();
  if (key.startsWith('str')) return 'str';
  if (key.startsWith('dex')) return 'dex';
  if (key.startsWith('con')) return 'con';
  if (key.startsWith('int')) return 'int';
  if (key.startsWith('wis')) return 'wis';
  if (key.startsWith('cha')) return 'cha';
  return 'int';
}

function isContainerItemName(name: string): { isContainer: boolean; ignoresWeight: boolean } {
  const lower = name.toLowerCase();
  if (lower.includes('bag of holding') || lower.includes('handy haversack')) {
    return { isContainer: true, ignoresWeight: true };
  }
  if (
    lower.includes('bandolier') ||
    lower.includes('belt pouch') ||
    lower.includes('saddlebags') ||
    lower.includes('backpack') ||
    lower.includes('sack') ||
    lower.includes('chest')
  ) {
    return { isContainer: true, ignoresWeight: false };
  }
  return { isContainer: false, ignoresWeight: false };
}

function stripContainerCountSuffix(name: string): string {
  return name.replace(/\s*\(\d+\s*@\s*[\d.]+\s*lbs?\)|\s*\(empty\)/gi, '').trim();
}

function detectEquippedSlot(name: string): string | null {
  const lower = name.toLowerCase();
  if (lower.includes('belt') && !lower.includes('pouch')) return 'belt';
  if (lower.includes('ring')) return 'ring';
  if (lower.includes('cloak') || lower.includes('cape')) return 'shoulders';
  if (lower.includes('amulet') || lower.includes('necklace')) return 'neck';
  if (lower.includes('boots')) return 'feet';
  if (lower.includes('headband') || lower.includes('crown')) return 'headband';
  if (lower.includes('armor') || lower.includes('chain') || lower.includes('leather'))
    return 'armor';
  return null;
}

function parseCharacterNode(params: {
  charNode: XmlNode;
  campaignId: string;
  actorId: string;
  kind: Actor['kind'];
  ownerActorId: string | null;
  avatarAssetId: string | null;
  bio: string;
}): {
  actor: Actor;
  containers: Container[];
  items: InventoryItem[];
} {
  const { charNode, campaignId, actorId, kind, ownerActorId, avatarAssetId, bio } = params;
  const name = charNode.attrs.name || 'Unnamed Character';

  const raceNode = findChild(charNode, 'race');
  const personal = findChild(charNode, 'personal');
  const alignNode = findChild(charNode, 'alignment');
  const sizeNode = findChild(charNode, 'size');
  const classesNode = findChild(charNode, 'classes');
  const healthNode = findChild(charNode, 'health');
  const acNode = findChild(charNode, 'armorclass');
  const maneuversNode = findChild(charNode, 'maneuvers');
  const initNode = findChild(charNode, 'initiative');
  const attackNode = findChild(charNode, 'attack');
  const movementNode = findChild(charNode, 'movement');
  const speedNode = findChild(movementNode, 'speed');
  const moneyNode = findChild(charNode, 'money');
  const sensesNode = findChild(charNode, 'senses');

  // Vision detection
  let visionMode: Actor['visionMode'] = 'normal';
  let darkvisionFt = 0;
  for (const sense of findChildren(sensesNode, 'special')) {
    const sn = (sense.attrs.name ?? '').toLowerCase();
    if (sn.includes('darkvision')) {
      visionMode = 'darkvision';
      darkvisionFt = Math.max(darkvisionFt, parseSignedInt(sense.attrs.name, 60));
    } else if (sn.includes('low-light') && visionMode === 'normal') {
      visionMode = 'low-light';
    }
  }

  // Abilities
  const abilities: AbilityScores = { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };
  const attrsNode = findChild(charNode, 'attributes');
  for (const attr of findChildren(attrsNode, 'attribute')) {
    const key = mapAbilityAbbr(attr.attrs.name);
    const valNode = findChild(attr, 'attrvalue');
    abilities[key] = parseSignedInt(valNode?.attrs.modified ?? valNode?.attrs.base, 10);
  }

  // Saves
  const savesNode = findChild(charNode, 'saves');
  const saveNotes: string[] = [];
  const components: NonNullable<Actor['saves']['components']> = {};
  let fort = 0;
  let ref = 0;
  let will = 0;
  for (const save of findChildren(savesNode, 'save')) {
    const abbr = (save.attrs.abbr ?? '').toLowerCase();
    const total = parseSignedInt(save.attrs.save, 0);
    if (
      (abbr === 'fort' || abbr === 'ref' || abbr === 'will') &&
      'base' in save.attrs &&
      'fromattr' in save.attrs
    ) {
      components[abbr] = {
        class: parseSignedInt(save.attrs.base),
        ability: parseSignedInt(save.attrs.fromattr),
        resistance: parseSignedInt(save.attrs.fromresist),
      };
    }
    if (abbr === 'fort') fort = total;
    else if (abbr === 'ref') ref = total;
    else if (abbr === 'will') will = total;
    const sit = findChild(save, 'situationalmodifiers')?.attrs.text;
    if (sit) saveNotes.push(sit);
  }
  const allSavesSit = findChild(findChild(savesNode, 'allsaves'), 'situationalmodifiers')?.attrs
    .text;
  if (allSavesSit) saveNotes.push(allSavesSit);

  // Attacks
  const attacks: AttackEntry[] = [];
  const meleeNode = findChild(charNode, 'melee');
  for (const w of findChildren(meleeNode, 'weapon')) {
    const wName = w.attrs.name || 'Weapon';
    attacks.push({
      id: `${actorId}-atk-${slugify(wName)}`,
      name: wName,
      kind: 'melee',
      attackBonus: w.attrs.attack || '+0',
      damage: w.attrs.damage || '1d4',
      crit: w.attrs.crit || '20/x2',
      damageType: w.attrs.typetext || '',
    });
  }
  const rangedNode = findChild(charNode, 'ranged');
  for (const w of findChildren(rangedNode, 'weapon')) {
    const wName = w.attrs.name || 'Ranged Weapon';
    attacks.push({
      id: `${actorId}-ratk-${slugify(wName)}`,
      name: wName,
      kind: 'ranged',
      attackBonus: w.attrs.attack || '+0',
      damage: w.attrs.damage || '1d4',
      crit: w.attrs.crit || '20/x2',
      damageType: w.attrs.typetext || '',
    });
  }

  // Skills
  const skills: SkillEntry[] = [];
  const skillsNode = findChild(charNode, 'skills');
  const armorPenalty = findChildren(findChild(charNode, 'penalties'), 'penalty').find(
    (entry) => entry.attrs.name === 'Armor Check Penalty',
  );
  for (const sk of findChildren(skillsNode, 'skill')) {
    const skName = sk.attrs.name;
    if (!skName) continue;
    skills.push({
      name: skName,
      total: parseSignedInt(sk.attrs.value, 0),
      ranks: parseSignedInt(sk.attrs.ranks, 0),
      ability: mapAbilityAbbr(sk.attrs.attrname),
      classSkill: sk.attrs.classskill === 'yes',
      armorCheckPenalty:
        sk.attrs.armorcheck === 'yes'
          ? Math.min(0, parseSignedInt(armorPenalty?.attrs.value))
          : undefined,
      abilityBonus: sk.attrs.attrbonus ? parseSignedInt(sk.attrs.attrbonus) : undefined,
      situational: findChild(sk, 'situationalmodifiers')?.attrs.text ?? '',
    });
  }

  // Feats, Traits, Languages
  const actorLevel = Math.max(1, parseSignedInt(classesNode?.attrs.level, 1));
  const featNodes = findChildren(findChild(charNode, 'feats'), 'feat');
  const feats = featNodes.map((f) => f.attrs.name ?? '').filter(Boolean);
  const featDescriptions: Record<string, string> = {};
  const featLevels: Record<string, number> = {};
  let generalFeatSlot = 0;
  for (const f of featNodes) {
    const name = f.attrs.name ?? '';
    if (!name) continue;
    const desc = findChild(f, 'description')?.text.trim() ?? '';
    if (desc) featDescriptions[name] = desc;
    const explicitLevel = parseSignedInt(f.attrs.level, 0);
    if (explicitLevel > 0) {
      featLevels[name] = explicitLevel;
    } else if (f.attrs.profgroup === 'yes' || f.attrs.useradded === 'no') {
      featLevels[name] = 1;
    } else {
      featLevels[name] = Math.min(actorLevel, 1 + generalFeatSlot * 2);
      generalFeatSlot += 1;
    }
  }

  const traitNodes = findChildren(findChild(charNode, 'traits'), 'trait');
  const traits = traitNodes.map((t) => t.attrs.name ?? '').filter(Boolean);
  const traitDescriptions: Record<string, string> = {};
  const traitLevels: Record<string, number> = {};
  for (const t of traitNodes) {
    const name = t.attrs.name ?? '';
    if (!name) continue;
    const desc = findChild(t, 'description')?.text.trim() ?? '';
    if (desc) traitDescriptions[name] = desc;
    const explicitLevel = parseSignedInt(t.attrs.level, 0);
    traitLevels[name] = explicitLevel > 0 ? explicitLevel : 1;
  }

  const languages = findChildren(findChild(charNode, 'languages'), 'language')
    .map((l) => l.attrs.name ?? '')
    .filter(Boolean);

  // Class, Racial, and Special abilities & Opposition schools
  const specialAbilities: string[] = [];
  const classAbilities: AbilityFeature[] = [];
  const racialAbilities: AbilityFeature[] = [];
  const oppositionSchools: string[] = [];
  const raceNameLower = (raceNode?.attrs.name ?? '').trim().toLowerCase();

  function inferClassAbilityLevel(name: string, source: string, maxLevel: number): number {
    const n = name.toLowerCase();
    const s = source.toLowerCase();
    if (n.startsWith('improved evasion')) return Math.min(maxLevel, 10);
    if (n.startsWith('evasion') && (s.includes('rogue') || s.includes('monk')))
      return Math.min(maxLevel, 2);
    if (n.startsWith('evasion') && s.includes('ranger')) return Math.min(maxLevel, 9);
    if (n.startsWith('improved uncanny dodge'))
      return Math.min(maxLevel, s.includes('barbarian') ? 5 : 8);
    if (n.startsWith('uncanny dodge')) return Math.min(maxLevel, s.includes('rogue') ? 4 : 2);
    if (n.startsWith('danger sense') || n.startsWith('trap sense')) return Math.min(maxLevel, 3);
    if (n.startsWith('bravery')) return Math.min(maxLevel, 2);
    if (n.startsWith('rogue talent')) return Math.min(maxLevel, 2);
    return 1;
  }

  const seenSpecials = new Set<string>();
  const specialSections = [
    ['senses', findChildren(findChild(charNode, 'senses'), 'special')],
    ['attack', findChildren(findChild(charNode, 'attack'), 'special')],
    ['defensive', findChildren(findChild(charNode, 'defensive'), 'special')],
    ['spelllike', findChildren(findChild(charNode, 'spelllike'), 'special')],
    ['otherspecials', findChildren(findChild(charNode, 'otherspecials'), 'special')],
  ] as const;

  for (const [section, nodes] of specialSections) {
    for (const sp of nodes) {
      const spName = sp.attrs.name?.trim() ?? '';
      if (!spName) continue;
      const desc = findChild(sp, 'description')?.text.trim() ?? '';
      if (section === 'spelllike' || section === 'otherspecials') {
        specialAbilities.push(spName);
        const oppMatch = desc.match(/spend 2 slots to cast spells from the ([A-Za-z]+) school/i);
        if (oppMatch?.[1] && !oppositionSchools.includes(oppMatch[1])) {
          oppositionSchools.push(oppMatch[1]);
        }
      }
      if (seenSpecials.has(spName)) continue;
      seenSpecials.add(spName);

      const source = sp.attrs.sourcetext?.trim() || findChild(sp, 'specsource')?.text.trim() || '';
      const sourceLower = source.toLowerCase();
      const explicitLevel = parseSignedInt(sp.attrs.level, 0);

      if (
        (raceNameLower && sourceLower === raceNameLower) ||
        (section === 'senses' && (!sourceLower || sourceLower === raceNameLower))
      ) {
        racialAbilities.push({
          name: spName,
          description: desc,
          level: explicitLevel > 0 ? explicitLevel : 1,
          ...(source ? { source } : {}),
        });
      } else if (source && sourceLower !== 'trait' && sourceLower !== 'feat') {
        classAbilities.push({
          name: spName,
          description: desc,
          level:
            explicitLevel > 0 ? explicitLevel : inferClassAbilityLevel(spName, source, actorLevel),
          source,
        });
      }
    }
  }

  // Hero Lab bakes passive racial skill traits into skill totals without emitting <special> nodes.
  const raceLabel = raceNode?.attrs.name?.trim() || '';
  const allTraitAndSpecialNames = [
    ...traits,
    ...specialAbilities,
    ...racialAbilities.map((a) => a.name),
  ];
  const addPassiveRacial = (name: string, description: string) => {
    if (seenSpecials.has(name)) return;
    seenSpecials.add(name);
    racialAbilities.push({
      name,
      description,
      level: 1,
      ...(raceLabel ? { source: raceLabel } : {}),
    });
  };
  if (raceNameLower === 'catfolk') {
    const replaced = allTraitAndSpecialNames.some((n) =>
      /^(cat['’]s claws|clever cat|curiosity)\b/i.test(n),
    );
    if (!replaced) {
      addPassiveRacial(
        'Natural Hunter',
        'Catfolk receive a +2 racial bonus on Perception, Stealth, and Survival checks.',
      );
    }
  } else if (['elf', 'half-elf', 'gnome', 'halfling'].includes(raceNameLower)) {
    addPassiveRacial('Keen Senses', 'You receive a +2 racial bonus on Perception checks.');
    if (raceNameLower === 'halfling') {
      addPassiveRacial(
        'Sure-Footed',
        'Halflings receive a +2 racial bonus on Acrobatics and Climb checks.',
      );
    }
  } else if (raceNameLower === 'half-orc') {
    addPassiveRacial(
      'Intimidating',
      'Half-orcs receive a +2 racial bonus on Intimidate checks due to their fearsome nature.',
    );
  }

  // Prepared spells & caster level
  let casterLevel = 0;
  const spellsPrepared: SpellEntry[] = [];
  for (const sp of findChildren(findChild(charNode, 'spellsmemorized'), 'spell')) {
    const spName = sp.attrs.name ?? '';
    if (!spName) continue;
    const cl = parseSignedInt(sp.attrs.casterlevel, 0);
    casterLevel = Math.max(casterLevel, cl);
    const unlimited = sp.attrs.unlimited === 'yes';
    spellsPrepared.push({
      id: `${actorId}-spell-${slugify(spName)}-${sp.attrs.level ?? '0'}`,
      name: spName,
      level: parseSignedInt(sp.attrs.level, 0),
      school: sp.attrs.schooltext ?? '',
      saveDc: sp.attrs.dc ? parseSignedInt(sp.attrs.dc) : null,
      saveText: sp.attrs.savetext ?? sp.attrs.save ?? '',
      spellResistance: sp.attrs.resisttext ?? sp.attrs.resist ?? '',
      castingTime: sp.attrs.casttime ?? '1 standard action',
      range: sp.attrs.range ?? '',
      duration: sp.attrs.duration ?? '',
      castsLeft: unlimited ? 1 : parseSignedInt(sp.attrs.castsleft, 1),
      unlimited,
      compendiumSlug: null,
    });
  }

  const intMod = Math.floor((abilities.int - 10) / 2);
  const concentrationMod = casterLevel > 0 ? casterLevel + intMod : 0;

  // Tracked resources (handles Hero Lab Turn Undead quirk where used=0, left=0, max=7)
  const trackedResources: TrackedResource[] = [];
  const chargeMap = new Map<string, { current: number; max: number }>();
  for (const tr of findChildren(findChild(charNode, 'trackedresources'), 'trackedresource')) {
    const trName = tr.attrs.name ?? '';
    if (!trName) continue;
    const max = parseSignedInt(tr.attrs.max, 0);
    const used = parseSignedInt(tr.attrs.used, 0);
    const rawLeft = parseSignedInt(tr.attrs.left, 0);
    const current = rawLeft === 0 && used === 0 && max > 0 ? max : Math.max(0, max - used);
    const lower = trName.toLowerCase();
    const resetOn: TrackedResource['resetOn'] =
      lower.includes('/day') || lower.includes('arcane bond') || lower.includes('turn undead')
        ? 'daily'
        : lower.includes('potion') ||
            lower.includes('ration') ||
            lower.includes('wand') ||
            lower.includes('water')
          ? 'consumable'
          : 'manual';

    trackedResources.push({
      id: `${actorId}-res-${slugify(trName)}`,
      name: trName,
      current,
      max,
      resetOn,
    });
    chargeMap.set(lower, { current, max });
  }

  // Containers & Inventory items
  const containers: Container[] = [];
  const items: InventoryItem[] = [];
  const seenItemNames = new Set<string>();

  const processItemNodes = (nodes: XmlNode[], isMagic: boolean) => {
    for (const node of nodes) {
      const rawName = node.attrs.name ?? '';
      if (!rawName) continue;
      const cleanName = stripContainerCountSuffix(rawName);
      const qty = Math.max(1, parseSignedInt(node.attrs.quantity, 1));
      const weightVal = parseFloatSafe(findChild(node, 'weight')?.attrs.value, 0);
      const costVal = parseFloatSafe(findChild(node, 'cost')?.attrs.value, 0);
      const valueGp = qty > 0 ? Number((costVal / qty).toFixed(2)) : costVal;

      const contInfo = isContainerItemName(cleanName);
      if (contInfo.isContainer) {
        containers.push({
          id: `${actorId}-cont-${slugify(cleanName)}`,
          ownerActorId: actorId,
          parentContainerId: null,
          name: cleanName,
          ignoresContentWeight: contInfo.ignoresWeight,
          maxWeightLb: cleanName.toLowerCase().includes('bag of holding i') ? 250 : null,
          baseWeightLb: weightVal,
        });
      }

      const lower = cleanName.toLowerCase();
      if (seenItemNames.has(lower)) continue;
      seenItemNames.add(lower);

      const trackedCharges = lower.includes('wand') ? chargeMap.get(lower) : undefined;
      items.push({
        id: `${actorId}-item-${slugify(cleanName)}`,
        name: cleanName,
        ownerActorId: actorId,
        containerId: null,
        equippedSlot: detectEquippedSlot(cleanName),
        quantity: qty,
        charges: trackedCharges ? trackedCharges.current : null,
        maxCharges: trackedCharges ? trackedCharges.max : null,
        // Hero Lab exports the weight of one item, even for a stack.
        weightEachLb: weightVal,
        valueGp,
        identified: true,
        isMagic,
        compendiumSlug: null,
        notes: '',
      });
    }
  };

  processItemNodes(findChildren(findChild(charNode, 'magicitems'), 'item'), true);
  processItemNodes(findChildren(findChild(charNode, 'gear'), 'item'), false);

  // Also include melee/ranged weapons as inventory items if not already listed
  for (const w of [...findChildren(meleeNode, 'weapon'), ...findChildren(rangedNode, 'weapon')]) {
    const wName = w.attrs.name ?? '';
    if (!wName || seenItemNames.has(wName.toLowerCase())) continue;
    seenItemNames.add(wName.toLowerCase());
    items.push({
      id: `${actorId}-item-${slugify(wName)}`,
      name: wName,
      ownerActorId: actorId,
      containerId: null,
      equippedSlot: w.attrs.equipped ? 'weapon' : null,
      quantity: Math.max(1, parseSignedInt(w.attrs.quantity, 1)),
      charges: null,
      maxCharges: null,
      weightEachLb: parseFloatSafe(findChild(w, 'weight')?.attrs.value, 0),
      valueGp: parseFloatSafe(findChild(w, 'cost')?.attrs.value, 0),
      identified: true,
      isMagic: false,
      compendiumSlug: null,
      notes: '',
    });
  }

  const hpMax = Math.max(1, parseSignedInt(healthNode?.attrs.hitpoints, 1));
  const hpCurrent = parseSignedInt(healthNode?.attrs.currenthp, hpMax);

  const actor: Actor = {
    id: actorId,
    campaignId,
    name,
    kind,
    ownerActorId,
    race: raceNode?.attrs.name ?? '',
    personal: personal
      ? {
          gender: personal.attrs.gender?.trim(),
          age: personal.attrs.age?.trim(),
          height: findChild(personal, 'charheight')?.attrs.text?.trim(),
          weight: findChild(personal, 'charweight')?.attrs.text?.trim(),
          hair: personal.attrs.hair?.trim(),
          skin: personal.attrs.skin?.trim(),
          eyes: personal.attrs.eyes?.trim(),
        }
      : undefined,
    alignment: normalizeAlignment(alignNode?.attrs.name),
    ...(findChild(charNode, 'deity')?.attrs.name?.trim()
      ? { deity: findChild(charNode, 'deity')?.attrs.name?.trim() }
      : {}),
    classSummary: classesNode?.attrs.summary ?? charNode.attrs.type ?? '',
    level: parseSignedInt(classesNode?.attrs.level, 1),
    size: normalizeSize(sizeNode?.attrs.name),
    visionMode,
    darkvisionFt,
    speedFt: parseSignedInt(speedNode?.attrs.value, 30),
    hpCurrent,
    hpMax,
    ac: {
      normal: parseSignedInt(acNode?.attrs.ac, 10),
      touch: parseSignedInt(acNode?.attrs.touch, 10),
      flatFooted: parseSignedInt(acNode?.attrs.flatfooted, 10),
    },
    saves: {
      components,
      fort,
      ref,
      will,
      notes: saveNotes,
    },
    bab: parseSignedInt(attackNode?.attrs.baseattack, 0),
    cmb: parseSignedInt(maneuversNode?.attrs.cmb, 0),
    cmd: parseSignedInt(maneuversNode?.attrs.cmd, 10),
    initiativeMod: parseSignedInt(initNode?.attrs.total, 0),
    casterLevel,
    concentrationMod,
    abilities,
    attacks,
    skills,
    feats,
    ...(Object.keys(featDescriptions).length > 0 ? { featDescriptions } : {}),
    ...(Object.keys(featLevels).length > 0 ? { featLevels } : {}),
    traits,
    ...(Object.keys(traitDescriptions).length > 0 ? { traitDescriptions } : {}),
    ...(Object.keys(traitLevels).length > 0 ? { traitLevels } : {}),
    languages,
    ...(classAbilities.length > 0 ? { classAbilities } : {}),
    ...(racialAbilities.length > 0 ? { racialAbilities } : {}),
    specialAbilities,
    oppositionSchools,
    spellsPrepared,
    spellsKnown: [],
    trackedResources,
    conditions: [],
    currency: {
      pp: parseSignedInt(moneyNode?.attrs.pp, 0),
      gp: parseSignedInt(moneyNode?.attrs.gp, 0),
      sp: parseSignedInt(moneyNode?.attrs.sp, 0),
      cp: parseSignedInt(moneyNode?.attrs.cp, 0),
    },
    bio,
    avatarAssetId,
    visibility: 'party',
  };

  return { actor, containers, items };
}

/**
 * Extracts structured campaign hooks (starter NPCs & intelligent relic channel) from a
 * plain-text character background file such as dexter_background.txt.
 */
export function parseCharacterBackground(backgroundText: string): ParsedBackgroundHooks {
  const bio = backgroundText.trim();
  const starterNpcs: Omit<NpcDossier, 'campaignId'>[] = [];

  // Detect Governor / named antagonist
  const govMatch = bio.match(/Governor\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)/);
  if (govMatch?.[1]) {
    const fullName = `Governor ${govMatch[1]}`;
    starterNpcs.push({
      id: `npc-${slugify(fullName)}`,
      name: fullName,
      actorId: null,
      factionId: null,
      locationSiteId: null,
      attitude: 'hostile',
      voiceProfileId: 'aristocrat-cold',
      publicSummary: 'Provincial governor responsible for the ruin of House Nightshade.',
      gmSecrets: 'Knowingly burned the proof of Aldous Nightshade innocence out of pride.',
      history: [],
      visibility: 'party',
    });
  }

  // Detect loyal steward (e.g., Old Bram)
  const bramMatch = bio.match(/\b(Old Bram)\b/);
  if (bramMatch?.[1]) {
    starterNpcs.push({
      id: `npc-${slugify(bramMatch[1])}`,
      name: bramMatch[1],
      actorId: null,
      factionId: null,
      locationSiteId: null,
      attitude: 'helpful',
      voiceProfileId: 'elder-steward',
      publicSummary:
        'Longtime family steward who salvaged ancestral gold and the heirloom signet before drawing patrols away.',
      gmSecrets: 'Fate after drawing the provincial patrol east remains unknown.',
      history: [],
      visibility: 'party',
    });
  }

  // Detect Intelligent Heirloom section
  let relicItemName: string | null = null;
  let relicPersona: string | null = null;
  let relicChannelName: string | null = null;

  // The narrative biography uses a numbered heading instead of the legacy label.
  const relicHeader =
    bio.match(/Intelligent Heirloom:\s*([^\r\n(]+)/i) ??
    bio.match(/^(?:[IVXLCDM]+\.[ \t]+)?(The Pale Signet of Nightshade)[ \t]*\r?$/im);
  if (relicHeader?.[1]) {
    relicItemName = relicHeader[1].trim();
    relicChannelName = relicItemName;
  }

  const personaMatch = bio.match(
    /(?:echoes of|crystallized presence of)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})/i,
  );
  if (personaMatch?.[1]) {
    relicPersona = personaMatch[1].trim();
  }

  return {
    bio,
    starterNpcs,
    relicChannelName,
    relicPersona,
    relicItemName,
  };
}

/**
 * Pure-Node XXE-safe Hero Lab Classic .por importer.
 * Extracts the primary PC, nested <minions>, containers, inventory, tracked resources,
 * prepared spells, and optional background hooks (NPCs + private intelligent relic channel).
 */
export function importHeroLabPor(params: {
  porBytes: Buffer;
  campaignId: string;
  avatarAssetId?: string | null;
  backgroundText?: string;
}): PorImportBundle {
  const { porBytes, campaignId, avatarAssetId = null, backgroundText = '' } = params;
  const sha256 = createHash('sha256').update(porBytes).digest('hex');
  const entries = readZipEntries(porBytes);

  let sourceGame = 'Pathfinder Roleplaying Game';
  const indexBuf = entries.get('index.xml');
  if (indexBuf) {
    const indexDoc = parseXmlSafe(indexBuf.toString('utf8'));
    const gameNode = findDescendant(indexDoc, 'game');
    if (gameNode?.attrs.name) sourceGame = gameNode.attrs.name;
  }

  const xmlEntry = [...entries.entries()].find(
    ([path]) => path.startsWith('statblocks_xml/') && path.endsWith('.xml'),
  );
  if (!xmlEntry) {
    throw new Error('No statblocks_xml/*.xml found inside .por portfolio.');
  }

  const statDoc = parseXmlSafe(xmlEntry[1].toString('utf8'));
  const publicNode = findDescendant(statDoc, 'public') ?? statDoc;
  const primaryCharNode =
    findChild(publicNode, 'character') ?? findDescendant(statDoc, 'character');
  if (!primaryCharNode) {
    throw new Error('No <character> element found in Hero Lab XML statblock.');
  }

  const bgHooks = backgroundText ? parseCharacterBackground(backgroundText) : null;
  const primaryActorId = `actor-${slugify(primaryCharNode.attrs.name ?? 'hero')}`;

  const parsedPrimary = parseCharacterNode({
    charNode: primaryCharNode,
    campaignId,
    actorId: primaryActorId,
    kind: 'pc',
    ownerActorId: null,
    avatarAssetId,
    bio: bgHooks?.bio ?? '',
  });

  // The stat block already includes permanent adjustments. The matching
  // portfolio hero stores the original entered scores in aUser fields.
  const index = primaryCharNode.attrs.characterindex ?? '1';
  const lead = entries.get(`herolab/lead${index}.xml`);
  if (lead) {
    const hero = findDescendant(parseXmlSafe(lead.toString('utf8')), 'hero');
    if (hero?.attrs.heroname === parsedPrimary.actor.name) {
      const picks = findChildren(findChild(hero, 'container'), 'pick');
      const hpRolls = picks
        .filter((p) => p.attrs.source === 'clsTable')
        .flatMap((pick) => {
          const fields = findChildren(pick, 'field');
          const level = Number(
            (
              fields.find((f) => f.attrs.id === 'cIndexUser') ??
              fields.find((f) => f.attrs.id === 'cIndex')
            )?.attrs.value,
          );
          const roll = Number(fields.find((f) => f.attrs.id === 'cHP')?.attrs.user);
          // Hero Lab can repeat the same selection in cFavorChc2.
          const choice = fields.find((f) => f.attrs.id === 'cFavorChc')?.attrs.menuthing;
          const favoredHp = choice ? Number(choice === 'fcHP') : undefined;
          return Number.isInteger(level) && level > 0 && Number.isInteger(roll) && roll > 0
            ? [{ level, roll, favoredHp }]
            : [];
        })
        .sort((a, b) => a.level - b.level);
      if (hpRolls.length) parsedPrimary.actor.hpRolls = hpRolls;
      const racialChoice = findChildren(
        picks.find((p) => p.attrs.thing === 'raAttr2Sel'),
        'field',
      ).find((f) => f.attrs.id === 'usrChosen1')?.attrs.menuthing;
      const base: Partial<AbilityScores> = {};
      for (const key of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
        if (racialChoice === `a${key.toUpperCase()}`) parsedPrimary.actor.racialAbilityChoice = key;
        const pick = picks.find((p) => p.attrs.thing === `a${key.toUpperCase()}`);
        const field = findChildren(pick, 'field').find((f) => f.attrs.id === 'aUser');
        const score = Number(field?.attrs.user);
        if (Number.isSafeInteger(score) && score > 0) base[key] = score;
      }
      if (Object.keys(base).length) parsedPrimary.actor.baseAbilities = base;
      const hasRogueBonusFeat = picks.some(
        (p) =>
          p.attrs.source === 'ClsBonFeat' &&
          (p.attrs.agentid === 'cHelpRogUn' || p.attrs.agentid === 'cHelpRog'),
      );
      let linkedRogueBonusFeat: string | null = null;
      if (hasRogueBonusFeat && parsedPrimary.actor.level >= 2 && parsedPrimary.actor.featLevels) {
        const userFeats = findChildren(findChild(primaryCharNode, 'feats'), 'feat')
          .filter((f) => f.attrs.profgroup !== 'yes' && f.attrs.useradded !== 'no')
          .map((f) => f.attrs.name ?? '')
          .filter(Boolean);
        if (userFeats.length === 1 && userFeats[0]) {
          parsedPrimary.actor.featLevels[userFeats[0]] = 2;
          linkedRogueBonusFeat = userFeats[0];
        }
      }

      // Extract class talents (e.g. Rogue Talent (Combat Trick), Rage Powers, Discoveries)
      // listed in Hero Lab's SQ line when omitted from <otherspecials>.
      const txtEntry = [...entries.entries()].find(
        ([path]) => path.startsWith(`statblocks_text/${index}_`) && path.endsWith('.txt'),
      );
      const sqLine = txtEntry?.[1].toString('utf8').match(/^SQ\s+(.+)$/m)?.[1];
      if (sqLine) {
        const talentGroups = [
          ...sqLine.matchAll(
            /\b(rogue talents?|rage powers?|discover(?:y|ies)|arcane discover(?:y|ies)|magus arcana|slayer talents?|investigator talents?|ninja tricks?|merc(?:y|ies)|hex(?:es)?|revelations?|vigilante talents?|exploits?)\s*\(([^)]+)\)/gi,
          ),
        ];
        const existingClass = [...(parsedPrimary.actor.classAbilities ?? [])];
        const existingNames = new Set(existingClass.map((a) => a.name.toLowerCase()));
        const classSource =
          existingClass[0]?.source ||
          parsedPrimary.actor.classSummary.replace(/\s+\d+$/, '').trim() ||
          undefined;
        const toTitle = (s: string) => s.trim().replace(/\b[a-z]/g, (ch) => ch.toUpperCase());

        for (const [, rawGroup, rawItems] of talentGroups) {
          if (!rawGroup || !rawItems) continue;
          const groupLabel = toTitle(rawGroup.replace(/s$/i, ''));
          const items = rawItems
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean);
          items.forEach((rawItem, idx) => {
            const itemTitle = toTitle(rawItem);
            const isCombatTrick = rawItem.toLowerCase() === 'combat trick';
            const displayName =
              isCombatTrick && linkedRogueBonusFeat
                ? `${groupLabel}: ${itemTitle} (${linkedRogueBonusFeat})`
                : `${groupLabel}: ${itemTitle}`;
            if (
              existingNames.has(displayName.toLowerCase()) ||
              existingNames.has(itemTitle.toLowerCase())
            ) {
              return;
            }
            existingNames.add(displayName.toLowerCase());
            const level = Math.min(parsedPrimary.actor.level, (idx + 1) * 2);
            const description = isCombatTrick
              ? linkedRogueBonusFeat
                ? `A rogue that selects this talent gains a bonus combat feat (${linkedRogueBonusFeat}).`
                : 'A rogue that selects this talent gains a bonus combat feat.'
              : '';
            existingClass.push({
              name: displayName,
              description,
              level: Math.max(1, level),
              ...(classSource ? { source: classSource } : {}),
            });
          });
        }
        if (existingClass.length > 0) parsedPrimary.actor.classAbilities = existingClass;
      }
    }
  }
  const containers: Container[] = [...parsedPrimary.containers];
  const items: InventoryItem[] = [...parsedPrimary.items];
  const minions: Actor[] = [];

  // Recursively import nested <minions><character> entries (e.g., Dexter's Horse, light!)
  const minionsNode = findChild(primaryCharNode, 'minions');
  for (const minionNode of findChildren(minionsNode, 'character')) {
    const minionName = minionNode.attrs.name ?? 'Minion';
    const minionId = `${primaryActorId}-minion-${slugify(minionName)}`;
    const parsedMinion = parseCharacterNode({
      charNode: minionNode,
      campaignId,
      actorId: minionId,
      kind: 'minion',
      ownerActorId: primaryActorId,
      avatarAssetId: null,
      bio: '',
    });
    minions.push(parsedMinion.actor);
    containers.push(...parsedMinion.containers);
    items.push(...parsedMinion.items);
  }

  const starterNpcs: NpcDossier[] = (bgHooks?.starterNpcs ?? []).map((npc) => ({
    ...npc,
    campaignId,
  }));

  const starterChannels: MessageChannel[] = [];
  if (bgHooks?.relicChannelName) {
    starterChannels.push({
      id: `chan-relic-${slugify(bgHooks.relicChannelName)}`,
      campaignId,
      name: bgHooks.relicChannelName,
      kind: 'relic',
      visibility: `actor:${primaryActorId}`,
    });

    // Attach intelligent heirloom note to the Arcane Bond ring if present, or add it as a ring item
    const existingRing = items.find(
      (i) => i.ownerActorId === primaryActorId && i.equippedSlot === 'ring',
    );
    if (existingRing) {
      existingRing.notes = `Intelligent Heirloom: ${bgHooks.relicItemName}${bgHooks.relicPersona ? ` (${bgHooks.relicPersona})` : ''}`;
    } else if (bgHooks.relicItemName) {
      items.push({
        id: `${primaryActorId}-item-${slugify(bgHooks.relicItemName)}`,
        name: bgHooks.relicItemName,
        ownerActorId: primaryActorId,
        containerId: null,
        equippedSlot: 'ring',
        quantity: 1,
        charges: null,
        maxCharges: null,
        weightEachLb: 0,
        valueGp: 0,
        identified: true,
        isMagic: true,
        compendiumSlug: null,
        notes: bgHooks.relicPersona ? `Persona: ${bgHooks.relicPersona}` : '',
      });
    }
  }

  return {
    sha256,
    externalEntitiesBlocked: true,
    sourceGame,
    primaryActor: parsedPrimary.actor,
    minions,
    containers,
    items,
    starterNpcs,
    starterChannels,
  };
}
