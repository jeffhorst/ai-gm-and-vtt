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
    if (!this.sidecar) return [];
    const limit = Math.min(100, Math.max(1, filters.limit ?? 20));
    const safeFts = toSafeFtsQuery(query);

    const whereClauses: string[] = [];
    const params: unknown[] = [];

    if (filters.category) {
      whereClauses.push('r.category = ?');
      params.push(filters.category);
    }
    if (filters.subcategory) {
      whereClauses.push('r.subcategory = ?');
      params.push(filters.subcategory);
    }
    if (filters.sourceBook) {
      whereClauses.push('lower(r.source_book) LIKE ?');
      params.push(`%${filters.sourceBook.toLowerCase()}%`);
    }

    let rows: RawRuleRow[];
    if (safeFts) {
      const extraWhere = whereClauses.length > 0 ? `AND ${whereClauses.join(' AND ')}` : '';
      const sql = `
        SELECT r.id, r.slug, r.title, r.category, r.subcategory, r.summary, r.content_html, r.structured_json, r.source_book, r.publisher
        FROM pf1e_rules r
        JOIN pf1e_rules_fts fts ON r.id = fts.rowid
        WHERE pf1e_rules_fts MATCH ? ${extraWhere}
        ORDER BY bm25(pf1e_rules_fts)
        LIMIT ?
      `;
      rows = this.sidecar.prepare(sql).all(safeFts, ...params, limit * 2) as RawRuleRow[];
    } else {
      const whereSql = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';
      const sql = `
        SELECT r.id, r.slug, r.title, r.category, r.subcategory, r.summary, r.content_html, r.structured_json, r.source_book, r.publisher
        FROM pf1e_rules r
        ${whereSql}
        ORDER BY r.title ASC
        LIMIT ?
      `;
      rows = this.sidecar.prepare(sql).all(...params, limit * 2) as RawRuleRow[];
    }

    let mapped = rows.map(mapRuleRow);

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
    return {
      slug: row.slug,
      title: row.title,
      category: row.category,
      sourceBook: row.sourceBook,
      cleanHtml: stripCodexChrome(row.contentHtml),
      cleanText: htmlToCleanText(row.contentHtml || row.summary),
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
