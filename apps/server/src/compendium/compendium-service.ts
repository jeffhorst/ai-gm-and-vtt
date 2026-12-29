import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  type EnrichedCompendiumRule,
  type ParsedBestiaryBlueprint,
  type Pf1eCodexNodeRow,
  type Pf1eCompendiumPort,
  type Pf1eCompendiumRuleRow,
  bestiaryBlueprintToActor,
  enrichCompendiumRule,
  parseBestiaryFromHtml,
  stripBreadcrumbsAndChrome,
} from '@aigm/rules-pf1e';
import Database from 'better-sqlite3';
import type { CampaignDbHandle, Pf1eSidecarStatus } from '../db/sqlite.js';

export const COMPENDIUM_PARSER_VERSION = 'pf1e-enricher-v1';

interface RawRuleDbRow {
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
  updated_at?: string;
}

interface RawCustomRuleDbRow {
  slug: string;
  title: string;
  category: string;
  subcategory: string;
  summary: string;
  content_html: string;
  structured_json: string;
  source_book: string;
  publisher: string;
  updated_at: string;
}

interface RawCodexDbRow {
  id: number;
  parent_path: string;
  node_path: string;
  label: string;
  is_folder: number;
  rule_id: number | null;
  child_count: number;
}

interface RawCacheDbRow {
  slug: string;
  parser_version: string;
  source_updated_at: string;
  clean_html: string;
  clean_text: string;
  parsed_json: string;
}

export interface CompendiumSearchHit {
  readonly id: number;
  readonly slug: string;
  readonly title: string;
  readonly category: string;
  readonly subcategory: string;
  readonly summary: string;
  readonly sourceBook: string;
  readonly publisher: string;
  readonly isCustom: boolean;
}

export interface CustomCompendiumEntryInput {
  readonly slug: string;
  readonly title: string;
  readonly category: string;
  readonly subcategory?: string;
  readonly summary?: string;
  readonly contentHtml: string;
  readonly structuredJson?: string;
  readonly sourceBook?: string;
  readonly publisher?: string;
}

function mapRuleRow(row: RawRuleDbRow): Pf1eCompendiumRuleRow {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    category: row.category,
    subcategory: row.subcategory ?? '',
    summary: row.summary ?? '',
    contentHtml: row.content_html ?? '',
    structuredJson: row.structured_json ?? '{}',
    sourceBook: row.source_book ?? '',
    publisher: row.publisher ?? 'Paizo',
  };
}

function mapCustomRow(row: RawCustomRuleDbRow): Pf1eCompendiumRuleRow & { isCustom: true } {
  return {
    id: -1,
    slug: row.slug,
    title: row.title,
    category: row.category,
    subcategory: row.subcategory,
    summary: row.summary,
    contentHtml: row.content_html,
    structuredJson: row.structured_json,
    sourceBook: row.source_book,
    publisher: row.publisher,
    isCustom: true,
  };
}

/**
 * Sanitizes free-text user input into a safe FTS5 MATCH expression.
 * Wraps each alphanumeric token in double quotes with prefix matching.
 */
function buildSafeFtsQuery(rawQuery: string): string | null {
  const tokens = rawQuery
    .trim()
    .split(/[^a-zA-Z0-9]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return null;
  return tokens.map((t) => `"${t}"*`).join(' AND ');
}

/**
 * Read-only adapter for data/pf1e.sqlite paired with campaign.sqlite overlay tables
 * (`custom_compendium_entries` and `compendium_parsed_cache`).
 * Never opens pf1e.sqlite in writable mode.
 */
export class CompendiumService implements Pf1eCompendiumPort {
  private readonly sidecar: Database.Database | null;
  private readonly status: Pf1eSidecarStatus;
  private readonly hasFullRuleSchema: boolean;
  private readonly hasFtsTable: boolean;

  constructor(
    private readonly campaignDb: CampaignDbHandle,
    sidecarPath: string,
  ) {
    const resolvedPath = resolve(sidecarPath);
    if (!existsSync(resolvedPath)) {
      this.sidecar = null;
      this.hasFullRuleSchema = false;
      this.hasFtsTable = false;
      this.status = {
        mounted: false,
        path: resolvedPath,
        rulesCount: 0,
        codexNodesCount: 0,
      };
      return;
    }

    try {
      // Strictly read-only handle — never writes to pf1e.sqlite
      const db = new Database(resolvedPath, { readonly: true, fileMustExist: true });
      const rulesRow = db.prepare('SELECT COUNT(*) AS cnt FROM pf1e_rules').get() as
        | { cnt: number }
        | undefined;
      const codexRow = db.prepare('SELECT COUNT(*) AS cnt FROM pf1e_codex_nodes').get() as
        | { cnt: number }
        | undefined;

      const cols = db.prepare('PRAGMA table_info(pf1e_rules)').all() as { name: string }[];
      const colNames = new Set(cols.map((c) => c.name));
      this.hasFullRuleSchema =
        colNames.has('category') && colNames.has('content_html') && colNames.has('structured_json');

      const ftsRow = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'pf1e_rules_fts'")
        .get() as { name: string } | undefined;
      this.hasFtsTable = Boolean(ftsRow);

      this.sidecar = db;
      this.status = {
        mounted: true,
        path: resolvedPath,
        rulesCount: rulesRow?.cnt ?? 0,
        codexNodesCount: codexRow?.cnt ?? 0,
      };
    } catch (err) {
      this.sidecar = null;
      this.hasFullRuleSchema = false;
      this.hasFtsTable = false;
      this.status = {
        mounted: false,
        path: resolvedPath,
        rulesCount: 0,
        codexNodesCount: 0,
        error: err instanceof Error ? err.message : 'Unable to open pf1e.sqlite read-only',
      };
    }
  }

  getStatus(): Pf1eSidecarStatus {
    return this.status;
  }

  close(): void {
    this.sidecar?.close();
  }

  private getCustomBySlug(slug: string): RawCustomRuleDbRow | null {
    const row = this.campaignDb.sqlite
      .prepare('SELECT * FROM custom_compendium_entries WHERE slug = ?')
      .get(slug) as RawCustomRuleDbRow | undefined;
    return row ?? null;
  }

  private getSidecarRowBySlug(slug: string): RawRuleDbRow | null {
    if (!this.sidecar || !this.hasFullRuleSchema) return null;
    const row = this.sidecar
      .prepare(
        `SELECT id, slug, title, category, subcategory, summary, content_html, structured_json, source_book, publisher, updated_at
         FROM pf1e_rules WHERE slug = ?`,
      )
      .get(slug) as RawRuleDbRow | undefined;
    return row ?? null;
  }

  getBySlug(slug: string): Pf1eCompendiumRuleRow | null {
    const normalizedSlug = slug.replace(/^\/+|\/+$/g, '');
    const custom = this.getCustomBySlug(normalizedSlug);
    if (custom) {
      return mapCustomRow(custom);
    }
    const sidecarRow = this.getSidecarRowBySlug(normalizedSlug);
    return sidecarRow ? mapRuleRow(sidecarRow) : null;
  }

  /**
   * Retrieves a rule by slug, returning deterministically enriched structured metadata
   * + breadcrumb-stripped HTML/text, cached in campaign.sqlite's compendium_parsed_cache.
   */
  getEnrichedBySlug(slug: string): EnrichedCompendiumRule | null {
    const normalizedSlug = slug.replace(/^\/+|\/+$/g, '');
    const custom = this.getCustomBySlug(normalizedSlug);
    const sidecarRow = custom ? null : this.getSidecarRowBySlug(normalizedSlug);
    if (!custom && !sidecarRow) return null;

    const ruleRow = custom ? mapCustomRow(custom) : mapRuleRow(sidecarRow as RawRuleDbRow);
    const sourceUpdatedAt = custom
      ? `custom:${custom.updated_at}`
      : `sidecar:${sidecarRow?.updated_at ?? 'static'}`;
    const isCustom = Boolean(custom);

    // Check campaign.sqlite parsed cache
    const cached = this.campaignDb.sqlite
      .prepare('SELECT * FROM compendium_parsed_cache WHERE slug = ?')
      .get(normalizedSlug) as RawCacheDbRow | undefined;

    if (
      cached &&
      cached.parser_version === COMPENDIUM_PARSER_VERSION &&
      cached.source_updated_at === sourceUpdatedAt
    ) {
      return {
        id: ruleRow.id,
        slug: ruleRow.slug,
        title: ruleRow.title,
        category: ruleRow.category,
        subcategory: ruleRow.subcategory,
        summary: ruleRow.summary,
        sourceBook: ruleRow.sourceBook,
        publisher: ruleRow.publisher,
        isCustom,
        cleanHtml: cached.clean_html,
        cleanText: cached.clean_text,
        parsed: JSON.parse(cached.parsed_json),
      };
    }

    const enriched = enrichCompendiumRule({ ...ruleRow, isCustom });
    this.campaignDb.sqlite
      .prepare(
        `INSERT INTO compendium_parsed_cache (
           slug, parser_version, source_updated_at, clean_html, clean_text, parsed_json, cached_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           parser_version = excluded.parser_version,
           source_updated_at = excluded.source_updated_at,
           clean_html = excluded.clean_html,
           clean_text = excluded.clean_text,
           parsed_json = excluded.parsed_json,
           cached_at = excluded.cached_at`,
      )
      .run(
        normalizedSlug,
        COMPENDIUM_PARSER_VERSION,
        sourceUpdatedAt,
        enriched.cleanHtml,
        enriched.cleanText,
        JSON.stringify(enriched.parsed),
        new Date().toISOString(),
      );

    return enriched;
  }

  /**
   * Resolves a Bestiary slug (full slug, URL-decoded slug, trailing slug segment, or title)
   * into a spawn-ready PF1e Bestiary Blueprint + Actor template.
   */
  getMonsterBlueprint(slugOrName: string): {
    readonly blueprint: ParsedBestiaryBlueprint;
    readonly actorTemplate: ReturnType<typeof bestiaryBlueprintToActor>;
  } | null {
    const decoded = decodeURIComponent(slugOrName).replace(/^\/+|\/+$/g, '');

    // 1. Exact slug lookup (checks custom overlay then sidecar)
    let enriched = this.getEnrichedBySlug(decoded);

    // 2. Fallback: match by trailing slug segment or title in category='bestiary'
    if (!enriched && this.sidecar && this.hasFullRuleSchema) {
      const candidate = this.sidecar
        .prepare(
          `SELECT slug FROM pf1e_rules
           WHERE category = 'bestiary'
             AND (slug = ? OR lower(title) = lower(?) OR slug LIKE ?)
           ORDER BY
             CASE WHEN lower(title) = lower(?) THEN 0 ELSE 1 END,
             length(slug) ASC
           LIMIT 1`,
        )
        .get(decoded, decoded, `%/${decoded.toLowerCase()}`, decoded) as
        | { slug: string }
        | undefined;

      if (candidate) {
        enriched = this.getEnrichedBySlug(candidate.slug);
      }
    }

    if (!enriched) return null;

    let blueprint: ParsedBestiaryBlueprint;
    if (enriched.parsed.kind === 'bestiary') {
      blueprint = enriched.parsed;
    } else if (enriched.category === 'bestiary') {
      const raw = this.getBySlug(enriched.slug);
      if (!raw) return null;
      blueprint = parseBestiaryFromHtml(raw);
    } else {
      return null;
    }

    const shortKey = blueprint.slug.split('/').pop() ?? 'monster';
    const actorTemplate = bestiaryBlueprintToActor(blueprint, {
      actorId: `actor-${shortKey}`,
      campaignId: 'template',
    });

    return { blueprint, actorTemplate };
  }

  searchFts(query: string, limit = 25): readonly Pf1eCompendiumRuleRow[] {
    return this.search(query, { limit }).map((hit) => {
      const full = this.getBySlug(hit.slug);
      return (
        full ?? {
          id: hit.id,
          slug: hit.slug,
          title: hit.title,
          category: hit.category,
          subcategory: hit.subcategory,
          summary: hit.summary,
          contentHtml: '',
          structuredJson: '{}',
          sourceBook: hit.sourceBook,
          publisher: hit.publisher,
        }
      );
    });
  }

  /**
   * Lean, fast (<30ms) compendium search across custom_compendium_entries + FTS5 sidecar.
   */
  search(
    query: string,
    options: { readonly category?: string; readonly limit?: number } = {},
  ): readonly CompendiumSearchHit[] {
    const limit = Math.max(1, Math.min(100, options.limit ?? 25));
    const trimmed = query.trim();
    const category = options.category?.trim() || undefined;

    const hits: CompendiumSearchHit[] = [];
    const seenSlugs = new Set<string>();

    // 1. Search custom overlay entries first so custom overrides shadow sidecar rows
    const likePattern = `%${trimmed}%`;
    const customRows = (
      category
        ? this.campaignDb.sqlite
            .prepare(
              `SELECT slug, title, category, subcategory, summary, source_book, publisher
               FROM custom_compendium_entries
               WHERE category = ? AND (title LIKE ? OR summary LIKE ? OR slug LIKE ?)
               ORDER BY title ASC LIMIT ?`,
            )
            .all(category, likePattern, likePattern, likePattern, limit)
        : this.campaignDb.sqlite
            .prepare(
              `SELECT slug, title, category, subcategory, summary, source_book, publisher
               FROM custom_compendium_entries
               WHERE title LIKE ? OR summary LIKE ? OR slug LIKE ?
               ORDER BY title ASC LIMIT ?`,
            )
            .all(likePattern, likePattern, likePattern, limit)
    ) as Array<{
      slug: string;
      title: string;
      category: string;
      subcategory: string;
      summary: string;
      source_book: string;
      publisher: string;
    }>;

    for (const r of customRows) {
      seenSlugs.add(r.slug);
      hits.push({
        id: -1,
        slug: r.slug,
        title: r.title,
        category: r.category,
        subcategory: r.subcategory,
        summary: stripBreadcrumbsAndChrome(r.summary).cleanText || r.summary,
        sourceBook: r.source_book,
        publisher: r.publisher,
        isCustom: true,
      });
    }

    if (!this.sidecar || !this.hasFullRuleSchema || hits.length >= limit) {
      return hits;
    }

    const remaining = limit - hits.length;
    const ftsQuery = buildSafeFtsQuery(trimmed);

    let sidecarRows: Array<{
      id: number;
      slug: string;
      title: string;
      category: string;
      subcategory: string;
      summary: string;
      source_book: string;
      publisher: string;
    }> = [];

    if (ftsQuery && this.hasFtsTable) {
      try {
        sidecarRows = (
          category
            ? this.sidecar
                .prepare(
                  `SELECT r.id, r.slug, r.title, r.category, r.subcategory, r.summary, r.source_book, r.publisher
                   FROM pf1e_rules_fts f
                   JOIN pf1e_rules r ON r.id = f.rowid
                   WHERE pf1e_rules_fts MATCH ? AND r.category = ?
                   ORDER BY CASE WHEN lower(r.title) = lower(?) THEN 0 ELSE 1 END, bm25(pf1e_rules_fts), length(r.slug) ASC
                   LIMIT ?`,
                )
                .all(ftsQuery, category, trimmed, remaining + seenSlugs.size)
            : this.sidecar
                .prepare(
                  `SELECT r.id, r.slug, r.title, r.category, r.subcategory, r.summary, r.source_book, r.publisher
                   FROM pf1e_rules_fts f
                   JOIN pf1e_rules r ON r.id = f.rowid
                   WHERE pf1e_rules_fts MATCH ?
                   ORDER BY CASE WHEN lower(r.title) = lower(?) THEN 0 ELSE 1 END, bm25(pf1e_rules_fts), length(r.slug) ASC
                   LIMIT ?`,
                )
                .all(ftsQuery, trimmed, remaining + seenSlugs.size)
        ) as typeof sidecarRows;
      } catch {
        // Fallback to LIKE search if FTS query syntax fails on edge input
        sidecarRows = [];
      }
    }

    if (sidecarRows.length === 0) {
      sidecarRows = (
        category
          ? this.sidecar
              .prepare(
                `SELECT id, slug, title, category, subcategory, summary, source_book, publisher
                 FROM pf1e_rules
                 WHERE category = ? AND (title LIKE ? OR slug LIKE ?)
                 ORDER BY CASE WHEN lower(title) = lower(?) THEN 0 ELSE 1 END, length(slug) ASC
                 LIMIT ?`,
              )
              .all(category, likePattern, likePattern, trimmed, remaining + seenSlugs.size)
          : this.sidecar
              .prepare(
                `SELECT id, slug, title, category, subcategory, summary, source_book, publisher
                 FROM pf1e_rules
                 WHERE title LIKE ? OR slug LIKE ?
                 ORDER BY CASE WHEN lower(title) = lower(?) THEN 0 ELSE 1 END, length(slug) ASC
                 LIMIT ?`,
              )
              .all(likePattern, likePattern, trimmed, remaining + seenSlugs.size)
      ) as typeof sidecarRows;
    }

    for (const r of sidecarRows) {
      if (seenSlugs.has(r.slug)) continue;
      seenSlugs.add(r.slug);
      hits.push({
        id: r.id,
        slug: r.slug,
        title: r.title,
        category: r.category,
        subcategory: r.subcategory,
        summary: stripBreadcrumbsAndChrome(r.summary).cleanText || r.summary,
        sourceBook: r.source_book,
        publisher: r.publisher,
        isCustom: false,
      });
      if (hits.length >= limit) break;
    }

    return hits;
  }

  getCodexChildren(parentPath: string): readonly Pf1eCodexNodeRow[] {
    if (!this.sidecar) return [];
    const normalized = parentPath.replace(/^\/+|\/+$/g, '');
    try {
      const rows = this.sidecar
        .prepare(
          `SELECT id, parent_path, node_path, label, is_folder, rule_id, child_count
           FROM pf1e_codex_nodes
           WHERE parent_path = ?
           ORDER BY sort_order ASC, label ASC`,
        )
        .all(normalized) as RawCodexDbRow[];

      return rows.map((r) => ({
        id: r.id,
        parentPath: r.parent_path,
        nodePath: r.node_path,
        label: r.label,
        isFolder: r.is_folder === 1,
        ruleId: r.rule_id,
        childCount: r.child_count,
      }));
    } catch {
      return [];
    }
  }

  upsertCustomEntry(input: CustomCompendiumEntryInput): EnrichedCompendiumRule {
    const slug = input.slug.replace(/^\/+|\/+$/g, '');
    const now = new Date().toISOString();
    const cleanedSummary =
      input.summary?.trim() || stripBreadcrumbsAndChrome(input.contentHtml).summaryText;

    this.campaignDb.sqlite
      .prepare(
        `INSERT INTO custom_compendium_entries (
           slug, title, category, subcategory, summary, content_html, structured_json, source_book, publisher, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           title = excluded.title,
           category = excluded.category,
           subcategory = excluded.subcategory,
           summary = excluded.summary,
           content_html = excluded.content_html,
           structured_json = excluded.structured_json,
           source_book = excluded.source_book,
           publisher = excluded.publisher,
           updated_at = excluded.updated_at`,
      )
      .run(
        slug,
        input.title,
        input.category,
        input.subcategory ?? '',
        cleanedSummary,
        input.contentHtml,
        input.structuredJson ?? '{}',
        input.sourceBook ?? 'Homebrew',
        input.publisher ?? 'Custom',
        now,
        now,
      );

    // Invalidate parsed cache for this slug so it re-enriches cleanly
    this.campaignDb.sqlite.prepare('DELETE FROM compendium_parsed_cache WHERE slug = ?').run(slug);

    const enriched = this.getEnrichedBySlug(slug);
    if (!enriched) {
      throw new Error(`Failed to reload custom compendium entry: ${slug}`);
    }
    return enriched;
  }

  deleteCustomEntry(slug: string): boolean {
    const normalized = slug.replace(/^\/+|\/+$/g, '');
    const info = this.campaignDb.sqlite
      .prepare('DELETE FROM custom_compendium_entries WHERE slug = ?')
      .run(normalized);
    this.campaignDb.sqlite
      .prepare('DELETE FROM compendium_parsed_cache WHERE slug = ?')
      .run(normalized);
    return info.changes > 0;
  }
}
