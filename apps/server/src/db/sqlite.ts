import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { type BetterSQLite3Database, drizzle } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema.js';

export interface Pf1eSidecarStatus {
  readonly mounted: boolean;
  readonly path: string;
  readonly rulesCount: number;
  readonly codexNodesCount: number;
  readonly error?: string;
}

export interface CampaignDbHandle {
  readonly sqlite: Database.Database;
  readonly db: BetterSQLite3Database<typeof schema>;
  readonly path: string;
  close(): void;
}

export function openCampaignDb(dbPath: string): CampaignDbHandle {
  const resolvedPath = dbPath === ':memory:' ? ':memory:' : resolve(dbPath);
  if (resolvedPath !== ':memory:') {
    mkdirSync(dirname(resolvedPath), { recursive: true });
  }

  const sqlite = new Database(resolvedPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');

  // Phase 0 baseline migration (expanded into full domain tables in Phase 1).
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS _schema_meta (
      key TEXT PRIMARY KEY NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS campaigns (
      id TEXT PRIMARY KEY NOT NULL,
      name TEXT NOT NULL,
      ruleset TEXT NOT NULL DEFAULT 'pf1e',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 0
    );
  `);

  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO _schema_meta (key, value, updated_at)
       VALUES ('schema_version', '0.1.0-phase0', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(now);

  const db = drizzle(sqlite, { schema });

  return {
    sqlite,
    db,
    path: resolvedPath,
    close: () => sqlite.close(),
  };
}

/**
 * Probes the optional read-only pf1e.sqlite sidecar database without ever writing to it.
 */
export function inspectPf1eSidecar(sidecarPath: string): Pf1eSidecarStatus {
  const resolvedPath = resolve(sidecarPath);
  if (!existsSync(resolvedPath)) {
    return {
      mounted: false,
      path: resolvedPath,
      rulesCount: 0,
      codexNodesCount: 0,
    };
  }

  let sidecar: Database.Database | null = null;
  try {
    sidecar = new Database(resolvedPath, { readonly: true, fileMustExist: true });
    const rulesRow = sidecar.prepare('SELECT COUNT(*) AS cnt FROM pf1e_rules').get() as
      | { cnt: number }
      | undefined;
    const codexRow = sidecar.prepare('SELECT COUNT(*) AS cnt FROM pf1e_codex_nodes').get() as
      | { cnt: number }
      | undefined;

    return {
      mounted: true,
      path: resolvedPath,
      rulesCount: rulesRow?.cnt ?? 0,
      codexNodesCount: codexRow?.cnt ?? 0,
    };
  } catch (err) {
    return {
      mounted: false,
      path: resolvedPath,
      rulesCount: 0,
      codexNodesCount: 0,
      error: err instanceof Error ? err.message : 'Unable to read pf1e.sqlite sidecar',
    };
  } finally {
    sidecar?.close();
  }
}
