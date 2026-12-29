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

const PHASE1_DDL = `
CREATE TABLE IF NOT EXISTS _schema_meta (
  key TEXT PRIMARY KEY NOT NULL,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY NOT NULL,
  username TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS campaigns (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  ruleset TEXT NOT NULL DEFAULT 'pf1e',
  active_scene_id TEXT,
  active_combat_id TEXT,
  revision INTEGER NOT NULL DEFAULT 0,
  cursor_index INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS module_packages (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  package_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS campaign_members (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'player',
  actor_ids_json TEXT NOT NULL DEFAULT '[]',
  joined_at TEXT NOT NULL,
  PRIMARY KEY (campaign_id, user_id)
);

CREATE TABLE IF NOT EXISTS maps (
  id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  width_px INTEGER,
  height_px INTEGER,
  size_bytes INTEGER NOT NULL,
  data_blob BLOB NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scenes (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS encounter_blueprints (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'gm_only',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS atlas_hexes (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  q INTEGER NOT NULL,
  r INTEGER NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'party',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS atlas_routes (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  site_id TEXT NOT NULL,
  position TEXT NOT NULL DEFAULT '',
  arrived_at TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS actors (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  owner_actor_id TEXT,
  visibility TEXT NOT NULL DEFAULT 'party',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS tokens (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  scene_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'party',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS containers (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  owner_actor_id TEXT,
  name TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS items (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  owner_actor_id TEXT,
  container_id TEXT,
  name TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS party_treasury (
  campaign_id TEXT PRIMARY KEY NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  pp INTEGER NOT NULL DEFAULT 0,
  gp INTEGER NOT NULL DEFAULT 0,
  sp INTEGER NOT NULL DEFAULT 0,
  cp INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS loot_drops (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'party',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS npcs (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  attitude TEXT NOT NULL DEFAULT 'indifferent',
  visibility TEXT NOT NULL DEFAULT 'party',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS quests (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'known',
  visibility TEXT NOT NULL DEFAULT 'party',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS factions (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  faction_name TEXT NOT NULL,
  title TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'gm_only',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS combats (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  scene_id TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS journals (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'party',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS chapters (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  from_seq INTEGER NOT NULL,
  to_seq INTEGER NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'party',
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS channels (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'public',
  visibility TEXT NOT NULL DEFAULT 'party',
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  channel_id TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'party',
  created_at TEXT NOT NULL,
  data_json TEXT NOT NULL,
  PRIMARY KEY (campaign_id, id)
);

CREATE TABLE IF NOT EXISTS domain_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  seq INTEGER NOT NULL,
  op_id TEXT NOT NULL,
  type TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'party',
  payload_json TEXT NOT NULL,
  ui_attention_json TEXT,
  occurred_at TEXT NOT NULL,
  UNIQUE(campaign_id, op_id),
  UNIQUE(campaign_id, seq)
);

CREATE TABLE IF NOT EXISTS snapshots (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id) ON DELETE CASCADE,
  history_index INTEGER NOT NULL,
  seq INTEGER NOT NULL,
  state_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (campaign_id, history_index)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id TEXT,
  user_id TEXT,
  action TEXT NOT NULL,
  details_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS custom_compendium_entries (
  slug TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  subcategory TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  content_html TEXT NOT NULL DEFAULT '',
  structured_json TEXT NOT NULL DEFAULT '{}',
  source_book TEXT NOT NULL DEFAULT 'Homebrew',
  publisher TEXT NOT NULL DEFAULT 'Custom',
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS compendium_parsed_cache (
  slug TEXT PRIMARY KEY NOT NULL,
  kind TEXT NOT NULL,
  parsed_json TEXT NOT NULL,
  cached_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_domain_events_campaign_seq ON domain_events(campaign_id, seq);
CREATE INDEX IF NOT EXISTS idx_audit_log_campaign ON audit_log(campaign_id, id);

CREATE VIRTUAL TABLE IF NOT EXISTS campaign_memory_fts USING fts5(
  campaign_id UNINDEXED,
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  visibility UNINDEXED,
  title,
  body,
  updated_at UNINDEXED
);
`;

export function openCampaignDb(dbPath: string): CampaignDbHandle {
  const resolvedPath = dbPath === ':memory:' ? ':memory:' : resolve(dbPath);
  if (resolvedPath !== ':memory:') {
    mkdirSync(dirname(resolvedPath), { recursive: true });
  }

  const sqlite = new Database(resolvedPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.exec(PHASE1_DDL);

  // Additive upgrade safety for any Phase 0 campaign.sqlite file.
  const campCols = sqlite.prepare('PRAGMA table_info(campaigns)').all() as { name: string }[];
  const colNames = new Set(campCols.map((c) => c.name));
  if (!colNames.has('active_scene_id')) {
    sqlite.exec('ALTER TABLE campaigns ADD COLUMN active_scene_id TEXT;');
  }
  if (!colNames.has('active_combat_id')) {
    sqlite.exec('ALTER TABLE campaigns ADD COLUMN active_combat_id TEXT;');
  }
  if (!colNames.has('cursor_index')) {
    sqlite.exec('ALTER TABLE campaigns ADD COLUMN cursor_index INTEGER NOT NULL DEFAULT 0;');
  }

  const now = new Date().toISOString();
  sqlite
    .prepare(
      `INSERT INTO _schema_meta (key, value, updated_at)
       VALUES ('schema_version', '0.4.0-phase5', ?)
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
