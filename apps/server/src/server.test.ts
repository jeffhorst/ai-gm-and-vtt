import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';
import { openCampaignDb } from './db/sqlite.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('@aigm/server Phase 0 smoke tests', () => {
  it('boots cleanly with campaign.sqlite migrations and reports unmounted pf1e sidecar gracefully', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aigm-server-'));
    tempDirs.push(dir);

    const server = await buildServer({
      campaignDbPath: join(dir, 'campaign.sqlite'),
      pf1eDbPath: join(dir, 'missing-pf1e.sqlite'),
    });

    try {
      const res = await server.app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.ok).toBe(true);
      expect(body.ruleset).toBe('pf1e');
      expect(body.renderer).toBe('2d-pixijs-v8');
      expect(body.campaignDb.ready).toBe(true);
      expect(body.campaignDb.schemaVersion).toBe('3');
      expect(body.pf1eDb.mounted).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('detects a valid read-only pf1e.sqlite sidecar database and counts rows accurately', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aigm-sidecar-'));
    tempDirs.push(dir);

    const fakeSidecarPath = join(dir, 'pf1e.sqlite');
    const sidecar = new Database(fakeSidecarPath);
    sidecar.exec(`
      CREATE TABLE pf1e_rules (id INTEGER PRIMARY KEY, slug TEXT, title TEXT);
      CREATE TABLE pf1e_codex_nodes (id INTEGER PRIMARY KEY, node_path TEXT, label TEXT);
      INSERT INTO pf1e_rules (slug, title) VALUES ('magic/all-spells/c/cause-fear', 'Cause Fear');
      INSERT INTO pf1e_codex_nodes (node_path, label) VALUES ('magic', 'Magic');
    `);
    sidecar.close();

    const server = await buildServer({
      campaignDbPath: join(dir, 'campaign.sqlite'),
      pf1eDbPath: fakeSidecarPath,
    });

    try {
      const res = await server.app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.pf1eDb.mounted).toBe(true);
      expect(body.pf1eDb.rulesCount).toBe(1);
      expect(body.pf1eDb.codexNodesCount).toBe(1);
    } finally {
      await server.close();
    }
  });
});

it('upgrades a pre-ledger campaign twice without changing its contents and refuses future revisions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aigm-ledger-'));
  tempDirs.push(dir);
  const path = join(dir, 'old.sqlite');
  const old = new Database(path);
  old.exec(
    "CREATE TABLE campaigns(id TEXT PRIMARY KEY, name TEXT,ruleset TEXT,revision INTEGER,created_at TEXT,updated_at TEXT); INSERT INTO campaigns VALUES ('c','unchanged','pf1e',0,'old','old')",
  );
  old.close();
  for (let i = 0; i < 2; i++) {
    const handle = openCampaignDb(path);
    try {
      expect(handle.sqlite.prepare('SELECT * FROM campaigns').get()).toMatchObject({
        id: 'c',
        name: 'unchanged',
        cursor_index: 0,
      });
      expect(
        handle.sqlite
          .prepare('SELECT version FROM _schema_migrations ORDER BY version')
          .pluck()
          .all(),
      ).toEqual([1, 2, 3]);
      if (i === 1) handle.sqlite.exec("INSERT INTO _schema_migrations VALUES (4,'future')");
    } finally {
      handle.close();
    }
  }
  expect(() => openCampaignDb(path)).toThrow(/migration history/);
});
it('rolls back schema changes on a failed upgrade', () => {
  const dir = mkdtempSync(join(tmpdir(), 'aigm-rollback-'));
  tempDirs.push(dir);
  const path = join(dir, 'old.sqlite');
  const old = new Database(path);
  old.exec('CREATE TABLE memory_index_ready(legacy TEXT)');
  old.close();
  expect(() => openCampaignDb(path)).toThrow(/already exists/);
  const db = new Database(path, { readonly: true });
  try {
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").pluck().all()).toEqual([
      'memory_index_ready',
    ]);
  } finally {
    db.close();
  }
});
