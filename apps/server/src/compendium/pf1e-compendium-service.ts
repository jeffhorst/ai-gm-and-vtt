import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  type CompendiumSearchFilters,
  type ParsedBestiaryBlueprint,
  type ParsedPf1eSpell,
  type Pf1eCodexNodeRow,
  type Pf1eCompendiumPort,
  type Pf1eCompendiumRuleRow,
  htmlToCleanText,
  parseMonsterFromRule,
  parseSpellFromRule,
  stripCodexChrome,
} from '@aigm/rules-pf1e';
import Database from 'better-sqlite3';
import type { CampaignDbHandle } from '../db/sqlite.js';

interface RawRuleRow {
  id: number;
  slug: string;
  title: string;
  category: string;
  subcategory: string;
  summary: string;
  content_html: string;
  structured_json: string;
  source_book: string;
  publisher: string;
}

interface RawCodexRow {
  id: number;
  parent_path: string;
  node_path: string;
  label: string;
  is_folder: number;
  rule_id: number | null;
  child_count: number;
}

function mapRuleRow(r: RawRuleRow): Pf1eCompendiumRuleRow {
  return {
    id: r.id,
    slug: r.slug,
    title: r.title,
    category: r.category,
    subcategory: r.subcategory,
    summary: r.summary,
    contentHtml: r.content_html,
    structuredJson: r.structured_json,
    sourceBook: r.source_book,
    publisher: r.publisher,
  };
}

/**
 * Sanitizes arbitrary user/AI search terms into safe SQLite FTS5 prefix queries
 * so punctuation (commas, colons, parentheses, hyphens) never causes FTS5 syntax errors.
 */
function toSafeFtsQuery(raw: string): string {
  const tokens = raw
    .replace(/[^a-zA-Z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"*`).join(' ');
}

const SPELL_CLASS_ALIASES: Readonly<Record<string, readonly string[]>> = {
  wizard: ['sorcerer/wizard', 'wizard', 'sorcerer'],
  sorcerer: ['sorcerer/wizard', 'sorcerer', 'wizard'],
  arcanist: ['sorcerer/wizard', 'arcanist', 'wizard', 'sorcerer'],
  cleric: ['cleric/oracle', 'cleric', 'oracle'],
  oracle: ['cleric/oracle', 'oracle', 'cleric'],
  warpriest: ['cleric/oracle', 'cleric', 'oracle', 'warpriest'],
  druid: ['druid'],
  hunter: ['druid', 'ranger', 'hunter'],
  ranger: ['ranger'],
  bard: ['bard', 'skald'],
  skald: ['bard', 'skald'],
  alchemist: ['alchemist'],
  investigator: ['alchemist', 'investigator'],
  witch: ['witch'],
  magus: ['magus'],
  paladin: ['paladin'],
  antipaladin: ['antipaladin'],
  inquisitor: ['inquisitor'],
  shaman: ['shaman'],
  summoner: ['summoner', 'summoner (unchained)'],
  bloodrager: ['bloodrager'],
  psychic: ['psychic'],
  mesmerist: ['mesmerist'],
  occultist: ['occultist'],
  spiritualist: ['spiritualist'],
  medium: ['medium'],
};

function matchSpellClassLevel(row: Pf1eCompendiumRuleRow, spellClass: string): number | null {
  const normalized = spellClass.trim().toLowerCase();
  const keys = SPELL_CLASS_ALIASES[normalized] ?? [normalized];
  const parsed = parseSpellFromRule(row);
  for (const key of keys) {
    const lvl = parsed.classLevels[key];
    if (typeof lvl === 'number' && lvl >= 0 && lvl <= 9) return lvl;
  }
  return null;
}

export class Pf1eCompendiumService implements Pf1eCompendiumPort {
  private readonly sidecar: Database.Database | null;
  public readonly sidecarPath: string;

  constructor(
    sidecarPath: string,
    private readonly campaignDb: CampaignDbHandle,
  ) {
    this.sidecarPath = resolve(sidecarPath);
    if (existsSync(this.sidecarPath)) {
      this.sidecar = new Database(this.sidecarPath, { readonly: true, fileMustExist: true });
    } else {
      this.sidecar = null;
    }
  }

  isMounted(): boolean {
    return this.sidecar !== null;
  }

  close(): void {
    this.sidecar?.close();
  }

  upsertCustomEntry(entry: {
    slug: string;
    title: string;
    category: string;
    subcategory?: string;
    summary?: string;
    contentHtml?: string;
    structuredJson?: string;
    sourceBook?: string;
  }): void {
    const now = new Date().toISOString();
    this.campaignDb.sqlite
      .prepare(
        `INSERT INTO custom_compendium_entries
         (slug, title, category, subcategory, summary, content_html, structured_json, source_book, publisher, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Custom', ?)
         ON CONFLICT(slug) DO UPDATE SET
           title = excluded.title,
           category = excluded.category,
           subcategory = excluded.subcategory,
           summary = excluded.summary,
           content_html = excluded.content_html,
           structured_json = excluded.structured_json,
           source_book = excluded.source_book,
           updated_at = excluded.updated_at`,
      )
      .run(
        entry.slug,
        entry.title,
        entry.category,
        entry.subcategory ?? '',
        entry.summary ?? '',
        entry.contentHtml ?? '',
        entry.structuredJson ?? '{}',
        entry.sourceBook ?? 'Homebrew',
        now,
      );
    // Invalidate parsed cache for this slug
    this.campaignDb.sqlite
      .prepare('DELETE FROM compendium_parsed_cache WHERE slug = ?')
      .run(entry.slug);
  }

  getBySlug(slug: string): Pf1eCompendiumRuleRow | null {
    const custom = this.campaignDb.sqlite
      .prepare(
        `SELECT 0 AS id, slug, title, category, subcategory, summary, content_html, structured_json, source_book, publisher
         FROM custom_compendium_entries WHERE slug = ?`,
      )
      .get(slug) as RawRuleRow | undefined;
    if (custom) return mapRuleRow(custom);

    if (!this.sidecar) return null;
    const row = this.sidecar
      .prepare(
        `SELECT id, slug, title, category, subcategory, summary, content_html, structured_json, source_book, publisher
         FROM pf1e_rules WHERE slug = ?`,
      )
      .get(slug) as RawRuleRow | undefined;
    return row ? mapRuleRow(row) : null;
  }

  searchFts(query: string, filters: CompendiumSearchFilters = {}): Pf1eCompendiumRuleRow[] {
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const safeFts = toSafeFtsQuery(query);

    const whereClauses: string[] = [];
    const params: unknown[] = [];
    const spellClass = filters.spellClass?.trim().toLowerCase();
    const spellLevelFilter =
      typeof filters.spellLevel === 'number' &&
      Number.isInteger(filters.spellLevel) &&
      filters.spellLevel >= 0 &&
      filters.spellLevel <= 9
        ? filters.spellLevel
        : undefined;

    if (filters.category) {
      whereClauses.push('r.category = ?');
      params.push(filters.category);
    }
    if (filters.subcategory) {
      whereClauses.push('r.subcategory = ?');
      params.push(filters.subcategory);
    } else if (spellClass) {
      whereClauses.push("r.subcategory = 'all-spells'");
    }
    if (filters.sourceBook) {
      whereClauses.push('lower(r.source_book) LIKE ?');
      params.push(`%${filters.sourceBook.toLowerCase()}%`);
    }
    // Custom spells may only list class levels in the HTML. Use the parsed
    // class filter below instead of the sidecar's summary shortcut.
    const customWhere = ['r.title = ? COLLATE NOCASE', ...whereClauses].join(' AND ');
    const custom = this.campaignDb.sqlite
      .prepare(
        `SELECT 0 AS id, r.* FROM custom_compendium_entries r WHERE ${customWhere} ORDER BY r.slug`,
      )
      .all(query.trim(), ...params) as RawRuleRow[];
    if (spellClass && spellLevelFilter !== undefined) {
      const keys = SPELL_CLASS_ALIASES[spellClass] ?? [spellClass];
      const likeParts = keys.map(() => 'lower(r.summary) LIKE ?');
      whereClauses.push(`(${likeParts.join(' OR ')})`);
      for (const k of keys) {
        params.push(`%${k} ${spellLevelFilter}%`);
      }
    }

    const fetchLimit =
      spellClass && spellLevelFilter !== undefined
        ? Math.max(limit * 4, 200)
        : spellClass
          ? Math.max(limit * 12, 120)
          : limit * 2;
    let rows: RawRuleRow[];
    if (!this.sidecar) {
      rows = [];
    } else if (safeFts) {
      const normalized = query.trim().toLowerCase();
      const extraWhere = whereClauses.length > 0 ? `AND ${whereClauses.join(' AND ')}` : '';
      const sql = `
        SELECT r.id, r.slug, r.title, r.category, r.subcategory, r.summary, r.content_html, r.structured_json, r.source_book, r.publisher
        FROM pf1e_rules r
        JOIN pf1e_rules_fts fts ON r.id = fts.rowid
        WHERE pf1e_rules_fts MATCH ? ${extraWhere}
        ORDER BY
          CASE
            WHEN lower(r.title) = ? THEN 0
            WHEN lower(r.title) LIKE ? AND lower(r.title) NOT LIKE '%(mythic)%' THEN 1
            WHEN lower(r.title) LIKE ? THEN 2
            ELSE 3
          END,
          bm25(pf1e_rules_fts)
        LIMIT ?
      `;
      rows = this.sidecar
        .prepare(sql)
        .all(
          safeFts,
          ...params,
          normalized,
          `${normalized} (%`,
          `${normalized}%`,
          fetchLimit,
        ) as RawRuleRow[];
    } else {
      const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
      const sql = `
        SELECT r.id, r.slug, r.title, r.category, r.subcategory, r.summary, r.content_html, r.structured_json, r.source_book, r.publisher
        FROM pf1e_rules r
        ${whereSql}
        ORDER BY r.title ASC
        LIMIT ?
      `;
      rows = this.sidecar.prepare(sql).all(...params, fetchLimit) as RawRuleRow[];
    }

    const customSlugs = new Set(custom.map((row) => row.slug));
    let mapped = [...custom, ...rows.filter((row) => !customSlugs.has(row.slug))].map(mapRuleRow);

    if (spellClass) {
      const seenTitles = new Set<string>();
      const filtered: Pf1eCompendiumRuleRow[] = [];
      for (const row of mapped) {
        const titleKey = row.title.trim().toLowerCase();
        if (seenTitles.has(titleKey)) continue;
        const level = matchSpellClassLevel(row, spellClass);
        if (level === null) continue;
        if (spellLevelFilter !== undefined && level !== spellLevelFilter) continue;
        seenTitles.add(titleKey);
        filtered.push({ ...row, spellLevel: level });
      }
      mapped = filtered;
    }

    if (filters.crMin !== undefined || filters.crMax !== undefined) {
      mapped = mapped.filter((r) => {
        try {
          const parsed = JSON.parse(r.structuredJson || '{}') as { crSort?: number };
          if (typeof parsed.crSort !== 'number') return false;
          if (filters.crMin !== undefined && parsed.crSort < filters.crMin) return false;
          if (filters.crMax !== undefined && parsed.crSort > filters.crMax) return false;
          return true;
        } catch {
          return false;
        }
      });
    }

    return mapped.slice(0, limit);
  }

  getCodexChildren(parentPath: string): Pf1eCodexNodeRow[] {
    if (!this.sidecar) return [];
    const normalized = parentPath === '/' ? '' : parentPath;
    const rows = this.sidecar
      .prepare(
        `SELECT id, parent_path, node_path, label, is_folder, rule_id, child_count
         FROM pf1e_codex_nodes
         WHERE parent_path = ?
         ORDER BY sort_order ASC, label ASC
         LIMIT 200`,
      )
      .all(normalized) as RawCodexRow[];

    return rows.map((r) => ({
      id: r.id,
      parentPath: r.parent_path,
      nodePath: r.node_path,
      label: r.label,
      isFolder: Boolean(r.is_folder),
      ruleId: r.rule_id,
      childCount: r.child_count,
    }));
  }

  getCleanRuleExcerpt(slug: string): {
    readonly slug: string;
    readonly title: string;
    readonly category: string;
    readonly sourceBook: string;
    readonly cleanHtml: string;
    readonly cleanText: string;
  } | null {
    const row = this.getBySlug(slug);
    if (!row) return null;
    const cleanText = htmlToCleanText(row.contentHtml || row.summary).replace(
      /\s*\[Source\]\s*$/i,
      '',
    );
    return {
      slug: row.slug,
      title: row.title,
      category: row.category,
      sourceBook: row.sourceBook || row.publisher,
      cleanHtml: stripCodexChrome(row.contentHtml),
      cleanText,
    };
  }

  getParsedSpell(slug: string): ParsedPf1eSpell | null {
    const cached = this.campaignDb.sqlite
      .prepare('SELECT parsed_json FROM compendium_parsed_cache WHERE slug = ? AND kind = ?')
      .get(slug, 'spell') as { parsed_json: string } | undefined;
    if (cached) {
      return JSON.parse(cached.parsed_json) as ParsedPf1eSpell;
    }

    const row = this.getBySlug(slug);
    if (!row) return null;
    const parsed = parseSpellFromRule(row);
    this.campaignDb.sqlite
      .prepare(
        `INSERT INTO compendium_parsed_cache (slug, kind, parsed_json, cached_at)
         VALUES (?, 'spell', ?, ?)
         ON CONFLICT(slug) DO UPDATE SET parsed_json = excluded.parsed_json, cached_at = excluded.cached_at`,
      )
      .run(slug, JSON.stringify(parsed), new Date().toISOString());
    return parsed;
  }

  getParsedMonsterBlueprint(slug: string): ParsedBestiaryBlueprint | null {
    const cached = this.campaignDb.sqlite
      .prepare('SELECT parsed_json FROM compendium_parsed_cache WHERE slug = ? AND kind = ?')
      .get(slug, 'monster') as { parsed_json: string } | undefined;
    if (cached) {
      return JSON.parse(cached.parsed_json) as ParsedBestiaryBlueprint;
    }

    const row = this.getBySlug(slug);
    if (!row) return null;
    const parsed = parseMonsterFromRule(row);
    this.campaignDb.sqlite
      .prepare(
        `INSERT INTO compendium_parsed_cache (slug, kind, parsed_json, cached_at)
         VALUES (?, 'monster', ?, ?)
         ON CONFLICT(slug) DO UPDATE SET parsed_json = excluded.parsed_json, cached_at = excluded.cached_at`,
      )
      .run(slug, JSON.stringify(parsed), new Date().toISOString());
    return parsed;
  }

  getRaceTraits(raceName: string): {
    readonly race: string;
    readonly slug: string;
    readonly sourceBook: string;
    readonly traits: ReadonlyArray<{
      readonly name: string;
      readonly description: string;
      readonly level: number;
      readonly source: string;
    }>;
  } | null {
    if (!this.sidecar) return null;
    const cleaned = raceName.trim().toLowerCase();
    if (!cleaned) return null;
    const slugTail = cleaned.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

    const row = this.sidecar
      .prepare(
        `SELECT id, slug, title, category, subcategory, summary, content_html, structured_json, source_book, publisher
         FROM pf1e_rules
         WHERE slug LIKE 'races/%'
           AND (
             lower(slug) LIKE ?
             OR lower(title) = ?
             OR lower(title) = ?
           )
         ORDER BY
           CASE
             WHEN lower(slug) LIKE 'races/core-races/%' THEN 0
             WHEN lower(slug) LIKE 'races/featured-races/%' THEN 1
             WHEN lower(slug) LIKE 'races/uncommon-races/%' THEN 2
             ELSE 3
           END,
           length(slug) ASC
         LIMIT 1`,
      )
      .get(`%/${slugTail}`, cleaned, `${cleaned}s`) as RawRuleRow | undefined;

    if (!row) return null;

    const html = row.content_html || '';
    const startIdx = html.lastIndexOf('Standard Racial Traits');
    if (startIdx < 0) return null;
    const altIdx = html.indexOf('Alternate Racial Traits', startIdx);
    const section = html.slice(startIdx, altIdx > startIdx ? altIdx : startIdx + 8000);

    const traits: Array<{ name: string; description: string; level: number; source: string }> = [];
    const seen = new Set<string>();
    const liPattern =
      /<li[^>]*>\s*<(?:b|strong)[^>]*>([\s\S]*?)<\/(?:b|strong)>\s*:?\s*([\s\S]*?)<\/li>/gi;
    let match = liPattern.exec(section);
    while (match) {
      const name = htmlToCleanText(match[1] ?? '')
        .replace(/:\s*$/, '')
        .trim();
      const description = htmlToCleanText(match[2] ?? '').trim();
      const key = name.toLowerCase();
      if (name && description && !seen.has(key)) {
        seen.add(key);
        traits.push({
          name,
          description,
          level: 1,
          source: row.source_book || 'PF1e Core Rulebook',
        });
      }
      match = liPattern.exec(section);
    }

    return {
      race: row.title,
      slug: row.slug,
      sourceBook: row.source_book || 'PF1e Core Rulebook',
      traits,
    };
  }

  getKingdomBuildingRules(query = '', limit = 15): Pf1eCompendiumRuleRow[] {
    if (!this.sidecar) return [];
    const safeFts = toSafeFtsQuery(query);
    if (safeFts) {
      const rows = this.sidecar
        .prepare(
          `SELECT r.id, r.slug, r.title, r.category, r.subcategory, r.summary, r.content_html, r.structured_json, r.source_book, r.publisher
           FROM pf1e_rules r
           JOIN pf1e_rules_fts fts ON r.id = fts.rowid
           WHERE pf1e_rules_fts MATCH ? AND r.slug LIKE 'gamemastering/other-rules/kingdom-building%'
           ORDER BY bm25(pf1e_rules_fts)
           LIMIT ?`,
        )
        .all(safeFts, limit) as RawRuleRow[];
      return rows.map(mapRuleRow);
    }

    const rows = this.sidecar
      .prepare(
        `SELECT id, slug, title, category, subcategory, summary, content_html, structured_json, source_book, publisher
         FROM pf1e_rules
         WHERE slug LIKE 'gamemastering/other-rules/kingdom-building%'
         ORDER BY slug ASC
         LIMIT ?`,
      )
      .all(limit) as RawRuleRow[];
    return rows.map(mapRuleRow);
  }
}
