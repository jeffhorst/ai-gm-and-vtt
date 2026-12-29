import {
  type Actor,
  ActorSchema,
  type AttackEntry,
  type Pf1eSize,
  type SkillEntry,
  type VisionMode,
} from '@aigm/domain';
import type { Pf1eCompendiumRuleRow } from './index.js';

export interface CleanedRuleContent {
  readonly cleanHtml: string;
  readonly cleanText: string;
  readonly summaryText: string;
}

export interface ParsedSpellEntry {
  readonly kind: 'spell';
  readonly slug: string;
  readonly title: string;
  readonly school: string;
  readonly subschool: string | null;
  readonly descriptors: readonly string[];
  readonly classLevels: Readonly<Record<string, number>>;
  readonly castingTime: string;
  readonly components: string;
  readonly range: string;
  readonly areaOrTarget: string;
  readonly duration: string;
  readonly savingThrow: string;
  readonly spellResistance: string;
  readonly descriptionText: string;
  readonly cleanHtml: string;
  readonly structuredSource: 'html-enriched' | 'merged-structured-json';
}

export interface ParsedBestiaryBlueprint {
  readonly kind: 'bestiary';
  readonly slug: string;
  readonly name: string;
  readonly cr: string;
  readonly crNumeric: number;
  readonly xp: number | null;
  readonly alignment: string;
  readonly size: Pf1eSize;
  readonly creatureType: string;
  readonly subtypes: readonly string[];
  readonly classSummary: string;
  readonly level: number;
  readonly initiativeMod: number;
  readonly senses: readonly string[];
  readonly visionMode: VisionMode;
  readonly darkvisionFt: number;
  readonly perceptionMod: number;
  readonly ac: {
    readonly normal: number;
    readonly touch: number;
    readonly flatFooted: number;
    readonly breakdown: string;
  };
  readonly hpMax: number;
  readonly hitDice: string;
  readonly saves: {
    readonly fort: number;
    readonly ref: number;
    readonly will: number;
    readonly notes: readonly string[];
  };
  readonly defensiveAbilities: readonly string[];
  readonly dr: string;
  readonly immunities: readonly string[];
  readonly resistances: readonly string[];
  readonly sr: number | null;
  readonly speedFt: number;
  readonly speedsText: string;
  readonly spaceFt: number;
  readonly reachFt: number;
  readonly attacks: readonly AttackEntry[];
  readonly abilities: {
    readonly str: number;
    readonly dex: number;
    readonly con: number;
    readonly int: number;
    readonly wis: number;
    readonly cha: number;
  };
  readonly nonAbilities: readonly ('str' | 'dex' | 'con' | 'int' | 'wis' | 'cha')[];
  readonly bab: number;
  readonly cmb: number;
  readonly cmd: number;
  readonly feats: readonly string[];
  readonly skills: readonly SkillEntry[];
  readonly languages: readonly string[];
  readonly specialAbilities: readonly string[];
  readonly imageUrl: string | null;
  readonly cleanHtml: string;
  readonly cleanText: string;
}

export interface ParsedMagicItemEntry {
  readonly kind: 'magic-item';
  readonly slug: string;
  readonly title: string;
  readonly aura: string;
  readonly casterLevel: number | null;
  readonly slot: string;
  readonly priceGp: number | null;
  readonly weightLbs: number | null;
  readonly descriptionText: string;
  readonly cleanHtml: string;
}

export interface ParsedConditionDocEntry {
  readonly name: string;
  readonly summary: string;
}

export interface ParsedConditionsCatalog {
  readonly kind: 'conditions';
  readonly slug: string;
  readonly title: string;
  readonly conditions: Readonly<Record<string, ParsedConditionDocEntry>>;
  readonly cleanHtml: string;
  readonly cleanText: string;
}

export interface ParsedGenericRuleEntry {
  readonly kind: 'generic';
  readonly slug: string;
  readonly title: string;
  readonly category: string;
  readonly cleanHtml: string;
  readonly cleanText: string;
  readonly structured: Record<string, unknown>;
}

export type EnrichedRulePayload =
  | ParsedSpellEntry
  | ParsedBestiaryBlueprint
  | ParsedMagicItemEntry
  | ParsedConditionsCatalog
  | ParsedGenericRuleEntry;

export interface EnrichedCompendiumRule {
  readonly id: number;
  readonly slug: string;
  readonly title: string;
  readonly category: string;
  readonly subcategory: string;
  readonly summary: string;
  readonly sourceBook: string;
  readonly publisher: string;
  readonly isCustom?: boolean;
  readonly cleanHtml: string;
  readonly cleanText: string;
  readonly parsed: EnrichedRulePayload;
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '-',
  mdash: '—',
  minus: '-',
  times: 'x',
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
  hellip: '...',
  frac12: '1/2',
  frac13: '1/3',
  frac14: '1/4',
};

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z0-9]+);/g, (match, name: string) => {
      const mapped = NAMED_ENTITIES[name.toLowerCase()];
      return mapped ?? match;
    });
}

function normalizeMinusSigns(input: string): string {
  return input.replace(/[\u2012\u2013\u2212]/g, '-').replace(/\u00d7/g, 'x');
}

function stripTagsToText(html: string): string {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, '');

  return decodeHtmlEntities(withBreaks)
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripInlineTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Strips d20pfsrd navigation breadcrumbs, TOC chrome, childpages widgets,
 * portrait wrappers, and stray trailing wrappers for crisp UI Codex views
 * and lean AI GM responses.
 */
export function stripBreadcrumbsAndChrome(html: string): CleanedRuleContent {
  let cleaned = html;

  // Remove <div class="breadcrumbs">...</div>
  cleaned = cleaned.replace(
    /<div[^>]*class=["'][^"']*breadcrumbs[^"']*["'][^>]*>[\s\S]*?<\/div>/gi,
    '',
  );

  // Remove <div id="toc_container"...>...</div> (may contain nested ul/li)
  cleaned = cleaned.replace(/<div[^>]*id=["']toc_container["'][^>]*>[\s\S]*?<\/div>/gi, '');

  // Remove <div class="ogn-childpages"...>...</div>
  cleaned = cleaned.replace(
    /<div[^>]*class=["'][^"']*ogn-childpages[^"']*["'][^>]*>[\s\S]*?<\/div>/gi,
    '',
  );

  // Remove <div class="codex-portrait-wrap">...</div>
  cleaned = cleaned.replace(
    /<div[^>]*class=["'][^"']*codex-portrait-wrap[^"']*["'][^>]*>[\s\S]*?<\/div>/gi,
    '',
  );

  // Remove empty source-logo divs
  cleaned = cleaned.replace(
    /<div[^>]*>\s*<a[^>]*d20pfsrd-com-source-logos[^>]*>\s*<\/a>\s*<\/div>/gi,
    '',
  );

  // Strip stray unbalanced trailing </div> tags that come from d20pfsrd article extracts
  const openDivs = (cleaned.match(/<div\b[^>]*>/gi) ?? []).length;
  const closeDivs = (cleaned.match(/<\/div>/gi) ?? []).length;
  let extraClose = closeDivs - openDivs;
  while (extraClose > 0) {
    const lastIdx = cleaned.lastIndexOf('</div>');
    if (lastIdx < 0) break;
    cleaned = `${cleaned.slice(0, lastIdx)}${cleaned.slice(lastIdx + 6)}`;
    extraClose -= 1;
  }

  cleaned = cleaned.trim();
  const cleanText = stripTagsToText(cleaned);
  const summaryText = cleanText.replace(/\s+/g, ' ').slice(0, 280).trim();

  return {
    cleanHtml: cleaned,
    cleanText,
    summaryText,
  };
}

function parseJsonSafe(raw: string): Record<string, unknown> {
  if (!raw || raw.trim() === '' || raw.trim() === '{}') return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function capitalizeWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

function parseClassLevels(levelStr: string): Record<string, number> {
  const levels: Record<string, number> = {};
  const cleaned = levelStr
    .replace(/;\s*(Subdomain|Domain|Elemental School|Bloodline|Patron|Mystery)[\s\S]*$/i, '')
    .trim();

  for (const part of cleaned.split(',')) {
    const trimmed = part.trim();
    const match = trimmed.match(/^([a-zA-Z][a-zA-Z/\-\s]+?)\s+(\d+)$/);
    if (!match) continue;
    const rawClasses = match[1]?.trim().toLowerCase() ?? '';
    const lvl = Number.parseInt(match[2] ?? '', 10);
    if (!Number.isFinite(lvl)) continue;

    for (const cls of rawClasses.split('/')) {
      const normalized = cls.trim().replace(/\s+/g, ' ');
      if (!normalized) continue;
      levels[normalized] = lvl;
      if (normalized === 'unchained summoner') {
        levels.summoner = levels.summoner ?? lvl;
      }
    }
  }
  return levels;
}

/**
 * Deterministic spell parser extracting full PF1e spell metadata from content_html
 * even when structured_json is empty ({}).
 */
export function parseSpellFromHtml(row: Pf1eCompendiumRuleRow): ParsedSpellEntry {
  const { cleanHtml, cleanText } = stripBreadcrumbsAndChrome(row.contentHtml);
  const existingStructured = parseJsonSafe(row.structuredJson);
  const hasExistingStructured = Object.keys(existingStructured).length > 0;

  const normalizedText = normalizeMinusSigns(cleanText);
  const flatLines = normalizedText.split('\n').map((l) => l.trim());
  const joined = flatLines.join('\n');

  // Extract School (subschool) [descriptors]; Level ...
  let school = '';
  let subschool: string | null = null;
  let descriptors: string[] = [];
  let classLevels: Record<string, number> = {};

  const schoolLineMatch = joined.match(/School\s+([^\n;]+)(?:;\s*Level\s+([^\n]+))?/i);
  if (schoolLineMatch) {
    const rawSchool = (schoolLineMatch[1] ?? '').trim();
    const descMatch = rawSchool.match(/\[([^\]]+)\]/);
    if (descMatch?.[1]) {
      descriptors = descMatch[1]
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
    }
    const subMatch = rawSchool.match(/\(([^)]+)\)/);
    if (subMatch?.[1]) {
      subschool = subMatch[1].trim().toLowerCase();
    }
    const baseSchool = rawSchool
      .replace(/\[[^\]]*\]/g, '')
      .replace(/\([^)]*\)/g, '')
      .trim()
      .split(/\s+/)[0];
    if (baseSchool) {
      school = capitalizeWord(baseSchool);
    }

    if (schoolLineMatch[2]) {
      classLevels = parseClassLevels(schoolLineMatch[2]);
    }
  }

  // Fallback for Level if it appeared on a separate line
  if (Object.keys(classLevels).length === 0) {
    const levelMatch = joined.match(/\bLevel\s+([^\n;]+)/i);
    if (levelMatch?.[1]) {
      classLevels = parseClassLevels(levelMatch[1]);
    }
  }

  const extractField = (label: string): string => {
    const regex = new RegExp(
      `\\b${label}\\s+([^\\n;]+?)(?=\\s*;\\s*(?:Spell Resistance|Components|Target|Targets|Area|Effect|Duration|Saving Throw|Range|Casting Time)|\\n|$)`,
      'i',
    );
    const match = joined.match(regex);
    return match?.[1]?.trim() ?? '';
  };

  const castingTime = extractField('Casting Time') || '1 standard action';
  const components = extractField('Components');
  const range = extractField('Range');
  const areaOrTarget =
    extractField('Targets?') || extractField('Area') || extractField('Effect') || '';
  const duration = extractField('Duration');
  const savingThrow = extractField('Saving Throw');
  const spellResistance = extractField('Spell Resistance');

  const descIdx = joined.search(/\bDESCRIPTION\b/);
  const descriptionText =
    descIdx >= 0
      ? joined
          .slice(descIdx + 'DESCRIPTION'.length)
          .trim()
          .replace(/\n+/g, '\n')
      : joined;

  return {
    kind: 'spell',
    slug: row.slug,
    title: row.title,
    school: school || 'Universal',
    subschool,
    descriptors,
    classLevels,
    castingTime,
    components,
    range,
    areaOrTarget,
    duration,
    savingThrow,
    spellResistance,
    descriptionText,
    cleanHtml,
    structuredSource: hasExistingStructured ? 'merged-structured-json' : 'html-enriched',
  };
}

function parseCrNumeric(crText: string): number {
  const cleaned = crText.trim();
  if (cleaned.includes('/')) {
    const [n, d] = cleaned.split('/').map((x) => Number.parseFloat(x));
    if (n && d) return n / d;
  }
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? num : 0;
}

function parseSignedInt(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const cleaned = normalizeMinusSigns(raw).replace(/,/g, '').trim();
  const match = cleaned.match(/[+-]?\d+/);
  if (!match) return fallback;
  const val = Number.parseInt(match[0], 10);
  return Number.isFinite(val) ? val : fallback;
}

const VALID_SIZES: Readonly<Record<string, Pf1eSize>> = {
  fine: 'Fine',
  diminutive: 'Diminutive',
  tiny: 'Tiny',
  small: 'Small',
  medium: 'Medium',
  large: 'Large',
  huge: 'Huge',
  gargantuan: 'Gargantuan',
  colossal: 'Colossal',
};

const SKILL_ABILITY_MAP: Readonly<Record<string, 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha'>> = {
  acrobatics: 'dex',
  appraise: 'int',
  bluff: 'cha',
  climb: 'str',
  craft: 'int',
  diplomacy: 'cha',
  'disable device': 'dex',
  disguise: 'cha',
  'escape artist': 'dex',
  fly: 'dex',
  'handle animal': 'cha',
  heal: 'wis',
  intimidate: 'cha',
  knowledge: 'int',
  linguistics: 'int',
  perception: 'wis',
  perform: 'cha',
  profession: 'wis',
  ride: 'dex',
  'sense motive': 'wis',
  'sleight of hand': 'dex',
  spellcraft: 'int',
  stealth: 'dex',
  survival: 'wis',
  swim: 'str',
  'use magic device': 'cha',
};

function inferSkillAbility(skillName: string): 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha' {
  const lower = skillName.toLowerCase();
  for (const [prefix, ab] of Object.entries(SKILL_ABILITY_MAP)) {
    if (lower === prefix || lower.startsWith(`${prefix} (`) || lower.startsWith(`${prefix} `)) {
      return ab;
    }
  }
  return 'int';
}

function parseAttackLine(
  rawLine: string,
  kind: 'melee' | 'ranged',
  slugPrefix: string,
): AttackEntry[] {
  const normalized = normalizeMinusSigns(rawLine).trim();
  if (!normalized) return [];

  const entries: AttackEntry[] = [];
  // Split primary attack options on " or " or top-level commas outside parens
  const options = normalized.split(/\s+or\s+/i);
  let idx = 0;

  for (const opt of options) {
    // Split multiple weapons in a full attack by commas outside parentheses
    const segments: string[] = [];
    let depth = 0;
    let current = '';
    for (const ch of opt) {
      if (ch === '(') depth += 1;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      if (ch === ',' && depth === 0) {
        if (current.trim()) segments.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    if (current.trim()) segments.push(current.trim());

    for (const seg of segments) {
      const m = seg.match(/^(.+?)\s+([+-]\d+(?:\/[+-]\d+)*)\s*(?:\(([^)]+)\))?/);
      if (!m) continue;
      idx += 1;
      const name = (m[1] ?? '').trim();
      const attackBonus = (m[2] ?? '+0').trim();
      const paren = (m[3] ?? '').trim();

      let damage = '1d4';
      let crit = '20/x2';
      let damageType = '';

      if (paren) {
        const parts = paren.split('/').map((p) => p.trim());
        const dmgPart = parts[0] ?? '';
        const dmgMatch = dmgPart.match(/^(\d+d\d+(?:\s*[+-]\s*\d+)?)(.*)$/);
        if (dmgMatch) {
          damage = (dmgMatch[1] ?? '1d4').replace(/\s+/g, '');
          damageType = (dmgMatch[2] ?? '').trim();
        } else if (dmgPart) {
          damage = dmgPart;
        }
        if (parts[1]) {
          crit = parts[1].replace(/\s+/g, '');
        }
      }

      entries.push({
        id: `${slugPrefix}-${kind}-${idx}`,
        name,
        kind,
        attackBonus,
        damage,
        crit,
        damageType,
      });
    }
  }

  return entries;
}

function parseSkillsLine(rawLine: string): SkillEntry[] {
  const normalized = normalizeMinusSigns(rawLine)
    .replace(/;\s*Racial Modifiers[\s\S]*$/i, '')
    .trim();
  if (!normalized) return [];

  const skills: SkillEntry[] = [];
  // Split by comma outside parentheses
  const parts: string[] = [];
  let depth = 0;
  let buf = '';
  for (const ch of normalized) {
    if (ch === '(') depth += 1;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (ch === ',' && depth === 0) {
      if (buf.trim()) parts.push(buf.trim());
      buf = '';
    } else {
      buf += ch;
    }
  }
  if (buf.trim()) parts.push(buf.trim());

  for (const part of parts) {
    const m = part.match(/^(.+?)\s+([+-]\d+)(?:\s*\(([^)]+)\))?$/);
    if (!m) continue;
    const name = (m[1] ?? '').trim();
    const total = Number.parseInt(m[2] ?? '0', 10);
    const situational = (m[3] ?? '').trim();
    if (!name || !Number.isFinite(total)) continue;
    skills.push({
      name,
      total,
      ranks: 0,
      ability: inferSkillAbility(name),
      classSkill: false,
      situational,
    });
  }
  return skills;
}

function extractStatblockHtml(html: string): string {
  const startMatch = html.match(/<div[^>]*class=["'][^"']*statblock[^"']*["'][^>]*>/i);
  if (!startMatch || startMatch.index === undefined) {
    return html;
  }
  const startIdx = startMatch.index;
  let depth = 0;
  const tagRegex = /<\/?div\b[^>]*>/gi;
  tagRegex.lastIndex = startIdx;
  let match = tagRegex.exec(html);
  while (match) {
    if (match[0].startsWith('</')) {
      depth -= 1;
      if (depth <= 0) {
        return html.slice(startIdx, match.index + match[0].length);
      }
    } else {
      depth += 1;
    }
    match = tagRegex.exec(html);
  }
  return html.slice(startIdx);
}

/**
 * Deterministic PF1e Bestiary HTML + structured_json parser producing a spawn-ready blueprint.
 */
export function parseBestiaryFromHtml(row: Pf1eCompendiumRuleRow): ParsedBestiaryBlueprint {
  const { cleanHtml, cleanText } = stripBreadcrumbsAndChrome(row.contentHtml);
  const structured = parseJsonSafe(row.structuredJson);

  const statblockHtml = extractStatblockHtml(cleanHtml);
  const statText = normalizeMinusSigns(stripTagsToText(statblockHtml));
  const lines = statText
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  // Title & CR
  const titleMatch = statblockHtml.match(
    /<p[^>]*class=["'][^"']*title[^"']*["'][^>]*>([\s\S]*?)<\/p>/i,
  );
  let name = row.title;
  let cr = typeof structured.cr === 'string' ? structured.cr : '1';
  if (titleMatch?.[1]) {
    const titleText = stripInlineTags(titleMatch[1]);
    const crInTitle = titleText.match(/^(.*?)\s+CR\s+([\d/]+|—|-)$/i);
    if (crInTitle) {
      if (crInTitle[1]?.trim()) name = crInTitle[1].trim();
      if (crInTitle[2]?.trim()) cr = crInTitle[2].trim();
    }
  }

  // XP
  const xpMatch = statText.match(/\bXP\s+([\d,]+)/i);
  const xp = xpMatch?.[1] ? Number.parseInt(xpMatch[1].replace(/,/g, ''), 10) : null;

  // Alignment, Size, Creature Type (subtypes)
  let alignment = 'N';
  let size: Pf1eSize = 'Medium';
  let creatureType =
    typeof structured.creatureType === 'string'
      ? structured.creatureType.toLowerCase()
      : 'humanoid';
  let subtypes: string[] = [];
  let classSummary = '';

  const alignTypeRegex =
    /\b(LG|NG|CG|LN|N|CN|LE|NE|CE)\s+(Fine|Diminutive|Tiny|Small|Medium|Large|Huge|Gargantuan|Colossal)\s+([a-zA-Z\s]+?)(?:\s*\(([^)]+)\))?$/i;

  for (let i = 0; i < Math.min(lines.length, 8); i += 1) {
    const line = lines[i] ?? '';
    const m = line.match(alignTypeRegex);
    if (m) {
      alignment = (m[1] ?? 'N').toUpperCase();
      size = VALID_SIZES[(m[2] ?? 'medium').toLowerCase()] ?? 'Medium';
      creatureType = (m[3] ?? 'humanoid').trim().toLowerCase();
      if (m[4]) {
        subtypes = m[4]
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean);
      }
      // Preceding line (after XP) is often class level e.g. "Goblin warrior 1" or "Human warrior 2"
      if (i > 0) {
        const prev = lines[i - 1] ?? '';
        if (!/^XP\b/i.test(prev) && !/\bCR\b/i.test(prev)) {
          classSummary = prev;
        }
      }
      break;
    }
  }

  // Init, Senses, Perception
  const initMatch = statText.match(/\bInit\s+([+-]\d+)/i);
  const initiativeMod = parseSignedInt(initMatch?.[1], 0);

  const sensesMatch = statText.match(/\bSenses\s+([^\n]+)/i);
  const sensesLine = sensesMatch?.[1] ?? '';
  const perceptionMatch = sensesLine.match(/\bPerception\s+([+-]\d+)/i);
  const perceptionMod = parseSignedInt(perceptionMatch?.[1], 0);
  const sensesPart = sensesLine.replace(/;?\s*Perception\s+[+-]\d+.*$/i, '').trim();
  const senses = sensesPart
    ? sensesPart
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  let visionMode: VisionMode = 'normal';
  let darkvisionFt = 0;
  const dvMatch = sensesPart.match(/darkvision\s+(\d+)\s*ft/i);
  if (dvMatch?.[1]) {
    visionMode = 'darkvision';
    darkvisionFt = Number.parseInt(dvMatch[1], 10);
  } else if (/low-light vision/i.test(sensesPart)) {
    visionMode = 'low-light';
  }

  // AC
  const acMatch = statText.match(
    /\bAC\s+(\d+),\s*touch\s+(\d+),\s*flat-footed\s+(\d+)(?:\s*\(([^)]+)\))?/i,
  );
  const ac = {
    normal: acMatch?.[1] ? Number.parseInt(acMatch[1], 10) : 10,
    touch: acMatch?.[2] ? Number.parseInt(acMatch[2], 10) : 10,
    flatFooted: acMatch?.[3] ? Number.parseInt(acMatch[3], 10) : 10,
    breakdown: acMatch?.[4]?.trim() ?? '',
  };

  // HP & HD
  const hpMatch = statText.match(/\bhp\s+(\d+)\s*(?:\(([^)]+)\))?/i);
  const hpMax = Math.max(1, hpMatch?.[1] ? Number.parseInt(hpMatch[1], 10) : 1);
  const hitDice = hpMatch?.[2]?.trim() ?? '1d8';
  const hdCountMatch = hitDice.match(/(\d+)d\d+/i);
  const level = hdCountMatch?.[1] ? Number.parseInt(hdCountMatch[1], 10) : 1;

  // Saves
  const savesMatch = statText.match(
    /\bFort\s+([+-]\d+),\s*Ref\s+([+-]\d+),\s*Will\s+([+-]\d+)(?:;\s*([^\n]+))?/i,
  );
  const saves = {
    fort: parseSignedInt(savesMatch?.[1], 0),
    ref: parseSignedInt(savesMatch?.[2], 0),
    will: parseSignedInt(savesMatch?.[3], 0),
    notes: savesMatch?.[4] ? [savesMatch[4].trim()] : [],
  };

  // Defenses (DR, Immune, Resist, SR, Defensive Abilities)
  const drMatch = statText.match(/\bDR\s+([^\n;]+)/i);
  const dr = drMatch?.[1]?.trim() ?? '';
  const immuneMatch = statText.match(/\bImmune\s+([^\n;]+)/i);
  const immunities = immuneMatch?.[1]
    ? immuneMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const resistMatch = statText.match(/\bResist\s+([^\n;]+)/i);
  const resistances = resistMatch?.[1]
    ? resistMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const srMatch = statText.match(/\bSR\s+(\d+)/i);
  const sr = srMatch?.[1] ? Number.parseInt(srMatch[1], 10) : null;
  const defAbilMatch = statText.match(/\bDefensive Abilities\s+([^\n;]+)/i);
  const defensiveAbilities = defAbilMatch?.[1]
    ? defAbilMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  // Speed, Space, Reach
  const speedLineMatch = statText.match(/\bSpeed\s+([^\n]+)/i);
  const speedsText = speedLineMatch?.[1]?.trim() ?? '30 ft.';
  const baseSpeedMatch = speedsText.match(/(\d+)\s*ft/i);
  const speedFt = baseSpeedMatch?.[1] ? Number.parseInt(baseSpeedMatch[1], 10) : 30;

  const spaceMatch = statText.match(/\bSpace\s+(\d+)\s*ft/i);
  const reachMatch = statText.match(/\bReach\s+(\d+)\s*ft/i);
  const spaceFt = spaceMatch?.[1]
    ? Number.parseInt(spaceMatch[1], 10)
    : size === 'Large'
      ? 10
      : size === 'Huge'
        ? 15
        : 5;
  const reachFt = reachMatch?.[1] ? Number.parseInt(reachMatch[1], 10) : 5;

  // Attacks
  const slugPrefix = row.slug.split('/').pop() ?? 'monster';
  const meleeMatch = statText.match(/\bMelee\s+([^\n]+)/i);
  const rangedMatch = statText.match(/\bRanged\s+([^\n]+)/i);
  const attacks: AttackEntry[] = [
    ...(meleeMatch?.[1] ? parseAttackLine(meleeMatch[1], 'melee', slugPrefix) : []),
    ...(rangedMatch?.[1] ? parseAttackLine(rangedMatch[1], 'ranged', slugPrefix) : []),
  ];

  // Ability Scores (handles "Con —" / "Int —" for Undead & Constructs)
  const abilMatch = statText.match(
    /\bStr\s+(\d+|—|-),\s*Dex\s+(\d+|—|-),\s*Con\s+(\d+|—|-),\s*Int\s+(\d+|—|-),\s*Wis\s+(\d+|—|-),\s*Cha\s+(\d+|—|-)/i,
  );
  const nonAbilities: ('str' | 'dex' | 'con' | 'int' | 'wis' | 'cha')[] = [];
  const parseAbil = (
    val: string | undefined,
    key: 'str' | 'dex' | 'con' | 'int' | 'wis' | 'cha',
  ): number => {
    if (!val || val === '—' || val === '-') {
      nonAbilities.push(key);
      return 0;
    }
    const n = Number.parseInt(val, 10);
    return Number.isFinite(n) ? n : 10;
  };
  const abilities = abilMatch
    ? {
        str: parseAbil(abilMatch[1], 'str'),
        dex: parseAbil(abilMatch[2], 'dex'),
        con: parseAbil(abilMatch[3], 'con'),
        int: parseAbil(abilMatch[4], 'int'),
        wis: parseAbil(abilMatch[5], 'wis'),
        cha: parseAbil(abilMatch[6], 'cha'),
      }
    : { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 };

  // BAB / CMB / CMD
  const babMatch = statText.match(/\bBase\s+Atk\s+([+-]\d+)/i);
  const cmbMatch = statText.match(/\bCMB\s+([+-]\d+)/i);
  const cmdMatch = statText.match(/\bCMD\s+(\d+)/i);
  const bab = parseSignedInt(babMatch?.[1], 0);
  const cmb = parseSignedInt(cmbMatch?.[1], 0);
  const cmd = cmdMatch?.[1] ? Number.parseInt(cmdMatch[1], 10) : 10;

  // Feats
  const featsMatch = statText.match(/\bFeats\s+([^\n]+)/i);
  const feats = featsMatch?.[1]
    ? featsMatch[1]
        .split(',')
        .map((f) => f.replace(/\s*B$/i, '').trim())
        .filter(Boolean)
    : [];

  // Skills
  const skillsMatch = statText.match(/\bSkills\s+([^\n]+)/i);
  const skills = skillsMatch?.[1] ? parseSkillsLine(skillsMatch[1]) : [];

  // Languages
  const langMatch = statText.match(/\bLanguages\s+([^\n]+)/i);
  const languages = langMatch?.[1]
    ? langMatch[1]
        .split(',')
        .map((l) => l.trim())
        .filter(Boolean)
    : [];

  // Special Attacks / SQ / Special Abilities
  const specialAbilities: string[] = [];
  const specAtkMatch = statText.match(/\bSpecial Attacks\s+([^\n]+)/i);
  if (specAtkMatch?.[1]) specialAbilities.push(`Special Attacks: ${specAtkMatch[1].trim()}`);
  const sqMatch = statText.match(/\bSQ\s+([^\n]+)/i);
  if (sqMatch?.[1]) specialAbilities.push(`SQ: ${sqMatch[1].trim()}`);
  if (dr) specialAbilities.push(`DR ${dr}`);
  if (immunities.length > 0) specialAbilities.push(`Immune ${immunities.join(', ')}`);
  if (resistances.length > 0) specialAbilities.push(`Resist ${resistances.join(', ')}`);
  if (sr !== null) specialAbilities.push(`SR ${sr}`);
  for (const da of defensiveAbilities) specialAbilities.push(da);

  const imageUrl = typeof structured.imageUrl === 'string' ? structured.imageUrl : null;

  return {
    kind: 'bestiary',
    slug: row.slug,
    name,
    cr,
    crNumeric: parseCrNumeric(cr),
    xp,
    alignment,
    size,
    creatureType,
    subtypes,
    classSummary: classSummary || `${capitalizeWord(creatureType)} (${hitDice})`,
    level,
    initiativeMod,
    senses,
    visionMode,
    darkvisionFt,
    perceptionMod,
    ac,
    hpMax,
    hitDice,
    saves,
    defensiveAbilities,
    dr,
    immunities,
    resistances,
    sr,
    speedFt,
    speedsText,
    spaceFt,
    reachFt,
    attacks,
    abilities,
    nonAbilities,
    bab,
    cmb,
    cmd,
    feats,
    skills,
    languages,
    specialAbilities,
    imageUrl,
    cleanHtml,
    cleanText,
  };
}

/**
 * Converts a parsed Bestiary blueprint into a schema-validated PF1e Actor ready to spawn.
 */
export function bestiaryBlueprintToActor(
  blueprint: ParsedBestiaryBlueprint,
  params: {
    readonly actorId: string;
    readonly campaignId: string;
    readonly nameOverride?: string;
    readonly kind?: Actor['kind'];
    readonly ownerActorId?: string | null;
    readonly visibility?: Actor['visibility'];
  },
): Actor {
  const inferredKind: Actor['kind'] =
    params.kind ?? (blueprint.creatureType.includes('undead') ? 'undead' : 'monster');

  return ActorSchema.parse({
    id: params.actorId,
    campaignId: params.campaignId,
    name: params.nameOverride ?? blueprint.name,
    kind: inferredKind,
    ownerActorId: params.ownerActorId ?? null,
    race: blueprint.creatureType,
    alignment: blueprint.alignment,
    classSummary: blueprint.classSummary,
    level: blueprint.level,
    size: blueprint.size,
    visionMode: blueprint.visionMode,
    darkvisionFt: blueprint.darkvisionFt,
    speedFt: blueprint.speedFt,
    hpCurrent: blueprint.hpMax,
    hpMax: blueprint.hpMax,
    ac: {
      normal: blueprint.ac.normal,
      touch: blueprint.ac.touch,
      flatFooted: blueprint.ac.flatFooted,
    },
    saves: {
      fort: blueprint.saves.fort,
      ref: blueprint.saves.ref,
      will: blueprint.saves.will,
      notes: [...blueprint.saves.notes],
    },
    bab: blueprint.bab,
    cmb: blueprint.cmb,
    cmd: blueprint.cmd,
    initiativeMod: blueprint.initiativeMod,
    casterLevel: 0,
    concentrationMod: 0,
    abilities: { ...blueprint.abilities },
    attacks: [...blueprint.attacks],
    skills: [...blueprint.skills],
    feats: [...blueprint.feats],
    traits: [],
    languages: [...blueprint.languages],
    specialAbilities: [...blueprint.specialAbilities],
    oppositionSchools: [],
    spellsPrepared: [],
    spellsKnown: [],
    trackedResources: [],
    conditions: [],
    currency: { pp: 0, gp: 0, sp: 0, cp: 0 },
    bio: `Compendium: ${blueprint.slug} (CR ${blueprint.cr}, ${blueprint.hitDice})`,
    avatarAssetId: null,
    visibility: params.visibility ?? 'gm_only',
  });
}

export function parseMagicItemFromHtml(row: Pf1eCompendiumRuleRow): ParsedMagicItemEntry {
  const { cleanHtml, cleanText } = stripBreadcrumbsAndChrome(row.contentHtml);
  const structured = parseJsonSafe(row.structuredJson);

  const auraMatch = cleanText.match(/\bAura\s+([^;\n]+)/i);
  const clMatch = cleanText.match(/\bCL\s+(\d+)/i);
  const slotMatch = cleanText.match(/\bSlot\s+([^;\n]+)/i);
  const priceMatch = cleanText.match(/\bPrice\s+([\d,]+)\s*gp/i);
  const weightMatch = cleanText.match(/\bWeight\s+([\d.]+)\s*lbs?/i);

  const descIdx = cleanText.search(/\bDESCRIPTION\b/);
  const descriptionText =
    descIdx >= 0 ? cleanText.slice(descIdx + 'DESCRIPTION'.length).trim() : cleanText;

  return {
    kind: 'magic-item',
    slug: row.slug,
    title: row.title,
    aura:
      typeof structured.aura === 'string' && structured.aura
        ? structured.aura
        : (auraMatch?.[1]?.trim() ?? ''),
    casterLevel:
      typeof structured.casterLevel === 'number'
        ? structured.casterLevel
        : clMatch?.[1]
          ? Number.parseInt(clMatch[1], 10)
          : null,
    slot:
      typeof structured.slot === 'string' && structured.slot
        ? structured.slot
        : (slotMatch?.[1]?.trim() ?? ''),
    priceGp:
      typeof structured.priceGp === 'number'
        ? structured.priceGp
        : priceMatch?.[1]
          ? Number.parseInt(priceMatch[1].replace(/,/g, ''), 10)
          : null,
    weightLbs:
      typeof structured.weightLbs === 'number'
        ? structured.weightLbs
        : weightMatch?.[1]
          ? Number.parseFloat(weightMatch[1])
          : null,
    descriptionText,
    cleanHtml,
  };
}

export function parseConditionsFromHtml(row: Pf1eCompendiumRuleRow): ParsedConditionsCatalog {
  const { cleanHtml, cleanText } = stripBreadcrumbsAndChrome(row.contentHtml);
  const conditions: Record<string, ParsedConditionDocEntry> = {};

  // Match headings like <h3 id="shaken">...Shaken</h3> followed by paragraphs
  const headingRegex = /<h[2-4][^>]*>([\s\S]*?)<\/h[2-4]>([\s\S]*?)(?=<h[2-4]\b|$)/gi;
  let match = headingRegex.exec(cleanHtml);
  while (match) {
    const rawName = stripInlineTags(match[1] ?? '').trim();
    const bodyText = stripTagsToText(match[2] ?? '').trim();
    if (
      rawName &&
      bodyText &&
      !rawName.toLowerCase().includes('from other publishers') &&
      rawName.length <= 40
    ) {
      const key = rawName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
      if (!conditions[key]) {
        conditions[key] = {
          name: rawName,
          summary: bodyText.slice(0, 600),
        };
      }
    }
    match = headingRegex.exec(cleanHtml);
  }

  return {
    kind: 'conditions',
    slug: row.slug,
    title: row.title,
    conditions,
    cleanHtml,
    cleanText,
  };
}

/**
 * Deterministic dispatcher enriching any pf1e_rules row into structured metadata + clean HTML/text.
 */
export function enrichCompendiumRule(
  row: Pf1eCompendiumRuleRow & { readonly isCustom?: boolean },
): EnrichedCompendiumRule {
  const cleaned = stripBreadcrumbsAndChrome(row.contentHtml);
  let parsed: EnrichedRulePayload;

  if (row.category === 'bestiary' && /<div[^>]*statblock/i.test(row.contentHtml)) {
    parsed = parseBestiaryFromHtml(row);
  } else if (
    row.category === 'magic' &&
    (row.slug.includes('all-spells/') || /\bSchool\b[\s\S]*?\bLevel\b/i.test(cleaned.cleanText))
  ) {
    parsed = parseSpellFromHtml(row);
  } else if (row.category === 'magic-items') {
    parsed = parseMagicItemFromHtml(row);
  } else if (row.slug === 'gamemastering/conditions') {
    parsed = parseConditionsFromHtml(row);
  } else {
    parsed = {
      kind: 'generic',
      slug: row.slug,
      title: row.title,
      category: row.category,
      cleanHtml: cleaned.cleanHtml,
      cleanText: cleaned.cleanText,
      structured: parseJsonSafe(row.structuredJson),
    };
  }

  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    category: row.category,
    subcategory: row.subcategory,
    summary: row.summary || cleaned.summaryText,
    sourceBook: row.sourceBook,
    publisher: row.publisher,
    isCustom: row.isCustom ?? false,
    cleanHtml: cleaned.cleanHtml,
    cleanText: cleaned.cleanText,
    parsed,
  };
}
