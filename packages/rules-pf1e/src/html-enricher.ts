import type { AbilityScores, Actor, AttackEntry, Pf1eSize, VisionMode } from '@aigm/domain';
import type { Pf1eCompendiumRuleRow } from './types.js';

export interface ParsedPf1eSpell {
  readonly slug: string;
  readonly title: string;
  readonly school: string;
  readonly subschool: string;
  readonly descriptors: readonly string[];
  readonly classLevels: Readonly<Record<string, number>>;
  readonly castingTime: string;
  readonly components: string;
  readonly range: string;
  readonly targetOrArea: string;
  readonly duration: string;
  readonly savingThrow: string;
  readonly spellResistance: string;
  readonly description: string;
  readonly sourceBook: string;
}

export interface ParsedBestiaryBlueprint {
  readonly slug: string;
  readonly name: string;
  readonly cr: string;
  readonly crNumeric: number;
  readonly xp: number;
  readonly alignment: string;
  readonly size: Pf1eSize;
  readonly creatureType: string;
  readonly initiativeMod: number;
  readonly senses: string;
  readonly visionMode: VisionMode;
  readonly darkvisionFt: number;
  readonly ac: { readonly normal: number; readonly touch: number; readonly flatFooted: number };
  readonly hpMax: number;
  readonly hitDice: string;
  readonly saves: { readonly fort: number; readonly ref: number; readonly will: number };
  readonly speedFt: number;
  readonly attacks: readonly AttackEntry[];
  readonly abilities: AbilityScores;
  readonly bab: number;
  readonly cmb: number;
  readonly cmd: number;
  readonly feats: readonly string[];
  readonly skillsText: string;
  readonly specialAbilities: readonly string[];
  readonly imageUrl: string | null;
  readonly sourceBook: string;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&times;/gi, 'x')
    .replace(/&rsquo;|&lsquo;|&#8217;|&#8216;/gi, "'")
    .replace(/&rdquo;|&ldquo;|&#8220;|&#8221;/gi, '"')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, num: string) => String.fromCharCode(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    )
    .replace(/&amp;/gi, '&');
}

/**
 * Strips a balanced <div ...>...</div> block starting at `matchStart`.
 */
function stripBalancedDiv(html: string, startRegex: RegExp): string {
  let result = html;
  let safety = 0;
  while (safety < 20) {
    safety += 1;
    const match = startRegex.exec(result);
    if (!match || match.index === undefined) break;
    const startIdx = match.index;
    const tagRe = /<\/?div\b[^>]*>/gi;
    tagRe.lastIndex = startIdx;
    let depth = 0;
    let endIdx = -1;
    let tagMatch = tagRe.exec(result);
    while (tagMatch !== null) {
      if (tagMatch[0].toLowerCase().startsWith('</div')) {
        depth -= 1;
        if (depth <= 0) {
          endIdx = tagMatch.index + tagMatch[0].length;
          break;
        }
      } else {
        depth += 1;
      }
      tagMatch = tagRe.exec(result);
    }
    if (endIdx < 0) break;
    result = `${result.slice(0, startIdx)}${result.slice(endIdx)}`;
  }
  return result;
}

/**
 * Removes d20PFSRD breadcrumb trails, table-of-contents boxes, subpage sidebars,
 * and script/style tags so UI Codex rendering and AI lookup excerpts stay crisp.
 */
export function stripCodexChrome(html: string): string {
  let cleaned = html
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '');

  cleaned = stripBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*breadcrumbs[^"]*"[^>]*>/i);
  cleaned = stripBalancedDiv(cleaned, /<div\b[^>]*id="toc_container"[^>]*>/i);
  cleaned = stripBalancedDiv(cleaned, /<div\b[^>]*class="[^"]*ogn-childpages[^"]*"[^>]*>/i);
  return cleaned.trim();
}

export function htmlToCleanText(html: string): string {
  const withoutChrome = stripCodexChrome(html);
  const withBreaks = withoutChrome
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<\/(td|th)>/gi, ' | ')
    .replace(/<[^>]+>/g, '');

  return decodeHtmlEntities(withBreaks)
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseIntSafe(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/,/g, '').replace(/[–−]/g, '-');
  const m = cleaned.match(/-?\d+/);
  return m ? Number.parseInt(m[0], 10) : fallback;
}

function parseCrValue(cr: string): number {
  const trimmed = cr.trim();
  if (trimmed.includes('/')) {
    const [num, den] = trimmed.split('/');
    const n = Number(num);
    const d = Number(den);
    if (Number.isFinite(n) && Number.isFinite(d) && d > 0) return n / d;
  }
  const n = Number.parseFloat(trimmed);
  return Number.isFinite(n) ? n : 1;
}

function normalizeSize(raw: string | undefined): Pf1eSize {
  const sizes: Pf1eSize[] = [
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
  return sizes.find((s) => s.toLowerCase() === (raw ?? '').toLowerCase()) ?? 'Medium';
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/**
 * Deterministically parses PF1e spell metadata from pf1e_rules.content_html (+ structured_json).
 */
export function parseSpellFromRule(row: Pf1eCompendiumRuleRow): ParsedPf1eSpell {
  const text = htmlToCleanText(row.contentHtml || row.summary);
  const flat = text.replace(/\n+/g, ' ');

  // School [subschool] [descriptors]
  let school = '';
  let subschool = '';
  let descriptors: string[] = [];
  const schoolMatch = flat.match(/School\s+([a-z]+)(?:\s*\(([^)]+)\))?(?:\s*\[([^\]]+)\])?/i);
  if (schoolMatch) {
    school = (schoolMatch[1] ?? '').toLowerCase();
    subschool = (schoolMatch[2] ?? '').trim().toLowerCase();
    if (schoolMatch[3]) {
      descriptors = schoolMatch[3]
        .split(',')
        .map((d) => d.trim().toLowerCase())
        .filter(Boolean);
    }
  }

  // Level class list
  const classLevels: Record<string, number> = {};
  const levelMatch = flat.match(
    /Level\s+([^;]+?)(?:;|Casting Time|CASTING|Domain|Subdomain|Bloodline)/i,
  );
  if (levelMatch?.[1]) {
    for (const part of levelMatch[1].split(',')) {
      const m = part.trim().match(/^([a-zA-Z/\s-]+?)\s+(\d+)$/);
      if (m?.[1] && m[2]) {
        classLevels[m[1].trim().toLowerCase()] = Number.parseInt(m[2], 10);
      }
    }
  }

  const extractField = (label: string, nextStop: string): string => {
    const re = new RegExp(`${label}\\s+([\\s\\S]+?)(?:${nextStop}|$)`, 'i');
    const m = text.match(re);
    return m?.[1]?.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim() ?? '';
  };

  const castingTime = extractField('Casting Time', '\\n|Components|EFFECT');
  const components = extractField('Components', '\\n|EFFECT|Range');
  const range = extractField('Range', '\\n|Target|Area|Effect|Duration');
  const targetOrArea =
    extractField('Targets?', '\\n|Duration|Saving Throw') ||
    extractField('Area', '\\n|Duration|Saving Throw') ||
    extractField('Effect', '\\n|Duration|Saving Throw');
  const duration = extractField('Duration', '\\n|Saving Throw|Spell Resistance|DESCRIPTION');
  const savingThrow = extractField('Saving Throw', ';|Spell Resistance|\\n|DESCRIPTION');
  const spellResistance = extractField('Spell Resistance', '\\n|DESCRIPTION');

  const descIdx = text.search(/\bDESCRIPTION\b/i);
  const description =
    descIdx >= 0 ? text.slice(descIdx + 'DESCRIPTION'.length).trim() : text.trim();

  return {
    slug: row.slug,
    title: row.title,
    school,
    subschool,
    descriptors,
    classLevels,
    castingTime,
    components,
    range,
    targetOrArea,
    duration,
    savingThrow,
    spellResistance,
    description,
    sourceBook: row.sourceBook,
  };
}

function parseAttackClause(
  actorKey: string,
  kind: 'melee' | 'ranged',
  rawClause: string,
): AttackEntry[] {
  const results: AttackEntry[] = [];
  const parts = rawClause
    .split(/\bor\b|,/i)
    .map((p) => p.trim())
    .filter((p) => p.length > 2 && /[+-]\d+/.test(p));

  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    if (!part) continue;
    const m = part.match(/^(.+?)\s+([+-]\d+(?:\/[+-]\d+)*)\s*\(([^)]+)\)/);
    if (m?.[1] && m[2] && m[3]) {
      const dmgParts = m[3].split('/');
      results.push({
        id: `${actorKey}-${kind}-${i + 1}-${slugify(m[1])}`,
        name: m[1].trim(),
        kind,
        attackBonus: m[2].trim(),
        damage: dmgParts[0]?.trim() || '1d4',
        crit: dmgParts[1]?.trim() || '20/x2',
        damageType: '',
      });
    }
  }
  return results;
}

/**
 * Deterministically parses a PF1e Bestiary HTML statblock into a spawn-ready blueprint.
 */
export function parseMonsterFromRule(row: Pf1eCompendiumRuleRow): ParsedBestiaryBlueprint {
  let structured: Record<string, unknown> = {};
  try {
    structured = JSON.parse(row.structuredJson || '{}') as Record<string, unknown>;
  } catch {
    structured = {};
  }

  // Prefer the first <div class="statblock"> block when present.
  const sbMatch = row.contentHtml.match(/<div\b[^>]*class="[^"]*statblock[^"]*"[^>]*>([\s\S]*)/i);
  const text = htmlToCleanText(sbMatch ? sbMatch[0] : row.contentHtml || row.summary);

  const crMatch = text.match(/\bCR\s+([0-9/]+(?:\.\d+)?)/i);
  const cr = String(structured.cr ?? crMatch?.[1] ?? '1');
  const crNumeric = typeof structured.crSort === 'number' ? structured.crSort : parseCrValue(cr);

  const xpMatch = text.match(/\bXP\s+([\d,]+)/i);
  const xp = parseIntSafe(xpMatch?.[1], 0);

  const alignSizeMatch = text.match(
    /\b(LG|NG|CG|LN|N|CN|LE|NE|CE)\s+(Fine|Diminutive|Tiny|Small|Medium|Large|Huge|Gargantuan|Colossal)\s+([^\n]+)/i,
  );
  const alignment = (alignSizeMatch?.[1] ?? 'N').toUpperCase();
  const size = normalizeSize(alignSizeMatch?.[2]);
  const creatureType = alignSizeMatch?.[3]?.trim() ?? String(structured.creatureType ?? 'humanoid');

  const initMatch = text.match(/\bInit\s+([+-]?\d+)/i);
  const initiativeMod = parseIntSafe(initMatch?.[1], 0);

  const sensesMatch = text.match(/\bSenses\s+([^\n]+)/i);
  const senses = sensesMatch?.[1]?.trim() ?? '';
  let visionMode: VisionMode = 'normal';
  let darkvisionFt = 0;
  const dvMatch = senses.match(/darkvision\s+(\d+)\s*ft/i);
  if (dvMatch?.[1]) {
    visionMode = 'darkvision';
    darkvisionFt = Number.parseInt(dvMatch[1], 10);
  } else if (/low-light/i.test(senses)) {
    visionMode = 'low-light';
  }

  const acMatch = text.match(/\bAC\s+(\d+),\s*touch\s+(\d+),\s*flat-footed\s+(\d+)/i);
  const ac = {
    normal: parseIntSafe(acMatch?.[1], 10),
    touch: parseIntSafe(acMatch?.[2], 10),
    flatFooted: parseIntSafe(acMatch?.[3], 10),
  };

  const hpMatch = text.match(/\bhp\s+(\d+)\s*\(([^)]+)\)/i);
  const hpMax = Math.max(1, parseIntSafe(hpMatch?.[1], 6));
  const hitDice = hpMatch?.[2]?.trim() ?? '1d8';

  const savesMatch = text.match(/\bFort\s+([+-]?\d+),\s*Ref\s+([+-]?\d+),\s*Will\s+([+-]?\d+)/i);
  const saves = {
    fort: parseIntSafe(savesMatch?.[1], 0),
    ref: parseIntSafe(savesMatch?.[2], 0),
    will: parseIntSafe(savesMatch?.[3], 0),
  };

  const speedMatch = text.match(/\bSpeed\s+(\d+)\s*ft/i);
  const speedFt = parseIntSafe(speedMatch?.[1], 30);

  const actorKey = slugify(row.title);
  const meleeMatch = text.match(/\bMelee\s+([^\n]+)/i);
  const rangedMatch = text.match(/\bRanged\s+([^\n]+)/i);
  const attacks: AttackEntry[] = [
    ...(meleeMatch?.[1] ? parseAttackClause(actorKey, 'melee', meleeMatch[1]) : []),
    ...(rangedMatch?.[1] ? parseAttackClause(actorKey, 'ranged', rangedMatch[1]) : []),
  ];

  const parseStat = (label: string): number => {
    const m = text.match(new RegExp(`\\b${label}\\s+(\\d+|—|-)`, 'i'));
    if (!m?.[1] || m[1] === '—' || m[1] === '-') return 0;
    return Number.parseInt(m[1], 10);
  };
  const abilities: AbilityScores = {
    str: parseStat('Str'),
    dex: parseStat('Dex'),
    con: parseStat('Con'),
    int: parseStat('Int'),
    wis: parseStat('Wis'),
    cha: parseStat('Cha'),
  };

  const babMatch = text.match(/\bBase Atk\s+([+-]?\d+);\s*CMB\s+([+-]?\d+);\s*CMD\s+(\d+)/i);
  const bab = parseIntSafe(babMatch?.[1], 0);
  const cmb = parseIntSafe(babMatch?.[2], 0);
  const cmd = parseIntSafe(babMatch?.[3], 10);

  const featsMatch = text.match(/\bFeats\s+([^\n]+)/i);
  const feats = featsMatch?.[1]
    ? featsMatch[1]
        .split(',')
        .map((f) => f.trim())
        .filter(Boolean)
    : [];

  const skillsMatch = text.match(/\bSkills\s+([^\n]+)/i);
  const skillsText = skillsMatch?.[1]?.trim() ?? '';

  const sqMatch = text.match(/\bSQ\s+([^\n]+)/i);
  const specialAbilities = sqMatch?.[1]
    ? sqMatch[1]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
    : [];

  return {
    slug: row.slug,
    name: row.title,
    cr,
    crNumeric,
    xp,
    alignment,
    size,
    creatureType,
    initiativeMod,
    senses,
    visionMode,
    darkvisionFt,
    ac,
    hpMax,
    hitDice,
    saves,
    speedFt,
    attacks,
    abilities,
    bab,
    cmb,
    cmd,
    feats,
    skillsText,
    specialAbilities,
    imageUrl: typeof structured.imageUrl === 'string' ? structured.imageUrl : null,
    sourceBook: row.sourceBook,
  };
}

/**
 * Converts a parsed Bestiary blueprint into a full spawn-ready Domain Actor.
 */
export function monsterBlueprintToActor(
  bp: ParsedBestiaryBlueprint,
  params: { campaignId: string; actorId: string; visibility?: Actor['visibility'] },
): Actor {
  return {
    id: params.actorId,
    campaignId: params.campaignId,
    name: bp.name,
    kind: 'monster',
    ownerActorId: null,
    race: bp.creatureType,
    alignment: bp.alignment,
    classSummary: `CR ${bp.cr} (${bp.hitDice})`,
    level: Math.max(1, Math.round(bp.crNumeric)),
    size: bp.size,
    visionMode: bp.visionMode,
    darkvisionFt: bp.darkvisionFt,
    speedFt: bp.speedFt,
    hpCurrent: bp.hpMax,
    hpMax: bp.hpMax,
    ac: { ...bp.ac },
    saves: {
      fort: bp.saves.fort,
      ref: bp.saves.ref,
      will: bp.saves.will,
      notes: [],
    },
    bab: bp.bab,
    cmb: bp.cmb,
    cmd: bp.cmd,
    initiativeMod: bp.initiativeMod,
    casterLevel: 0,
    concentrationMod: 0,
    abilities: { ...bp.abilities },
    attacks: [...bp.attacks],
    skills: [],
    feats: [...bp.feats],
    traits: [],
    languages: [],
    specialAbilities: [...bp.specialAbilities],
    oppositionSchools: [],
    spellsPrepared: [],
    spellsKnown: [],
    trackedResources: [],
    conditions: [],
    currency: { pp: 0, gp: 0, sp: 0, cp: 0 },
    bio: `Compendium: ${bp.slug}${bp.sourceBook ? ` (${bp.sourceBook})` : ''}`,
    avatarAssetId: null,
    visibility: params.visibility ?? 'gm_only',
  };
}
