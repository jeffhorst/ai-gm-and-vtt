import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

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
