import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { buildServer } from './app.js';

it('validates and imports private modules atomically with visibility, replay, undo and restore', async () => {
  const srv = await buildServer({
    campaignDbPath: ':memory:',
    pf1eDbPath: resolve(import.meta.dirname, '../../../fixtures/pf1e-test.sqlite'),
  });
  try {
    const { app, engine, auth } = srv;
    const campaignId = 'table';
    const gm = auth.getSoloGmUser();
    engine.createCampaign({ id: campaignId, name: 'Table', ownerUserId: gm.id });
    const player = auth.registerUser({
      username: 'guest',
      displayName: 'Guest',
      password: 'player-pass',
    });
    auth.setCampaignMember({ campaignId, userId: player.id, role: 'player' });
    const headers = { authorization: `Bearer ${auth.login('guest', 'player-pass')?.token}` };
    const root = '/api/campaigns/table';
    const assets = [
      'chapter',
      'room',
      'encounter',
      'npc',
      'statblock',
      'handout',
      'read-aloud',
      'loot',
    ].map((kind) => ({
      kind,
      title: `Private ${kind}`,
      source: 'sample.pdf',
      page: 4,
      text: kind === 'statblock' ? 'Moonshard CR 2\nAC 16 hp 21' : 'Moonshard',
    }));
    const pkg = { title: 'GM secret', ruleset: 'pf1e', version: 1, kind: 'adventure-path', assets };
    const payload = {
      opId: 'review-1',
      type: 'module.import',
      payload: { approved: true, package: pkg },
    };
    const cmd = { method: 'POST' as const, url: `${root}/commands`, payload };
    expect((await app.inject({ ...cmd, headers })).statusCode).toBe(403);
    for (const invalid of [
      { approved: false, package: pkg },
      { approved: true, package: { ...pkg, assets: [] } },
      {
        approved: true,
        package: {
          ...pkg,
          assets: [
            ...assets,
            {
              ...assets[0],
              kind: 'map',
              map: { grid: {}, jpeg: '/9j/AA==', width: 10, height: 10, checked: false },
            },
          ],
        },
      },
    ]) {
      expect(
        (await app.inject({ ...cmd, payload: { ...payload, payload: invalid } })).statusCode,
      ).toBe(400);
    }
    expect((await app.inject(`${root}/state`)).json().state.campaign.revision).toBe(0);
    const receipt = (await app.inject(cmd)).json();
    expect(receipt.event.visibility).toBe('gm_only');
    expect(receipt.event.payload).not.toHaveProperty('package');
    expect(Object.keys(receipt.state.journals)).toHaveLength(8);
    expect(Object.keys(receipt.state.npcs)).toHaveLength(1);
    expect(Object.keys(receipt.state.encounterBlueprints)).toHaveLength(2);
    expect((await app.inject(cmd)).json().idempotentReplay).toBe(true);
    const stored = {
      ...pkg,
      assets: assets.map((a) =>
        a.kind === 'statblock' ? { ...a, stats: { cr: '2', ac: 16, hp: 21 } } : a,
      ),
    };
    const url = `${root}/modules/${receipt.event.eventId}`;
    expect((await app.inject(url)).json()).toEqual(stored);
    expect((await app.inject({ url, headers })).statusCode).toBe(403);
    for (const path of ['/state', '/events', '/memory/search?q=Moonshard']) {
      const result = await app.inject({ url: root + path, headers });
      expect(result.statusCode).toBe(200);
      expect(result.body).not.toMatch(/Moonshard|GM secret|Private room|sample.pdf/);
    }
    expect(
      (await app.inject(`${root}/memory/search?q=Moonshard`)).json().hits.length,
    ).toBeGreaterThan(0);
    const backup = engine.exportCampaignJson(campaignId);
    engine.undo(campaignId, gm.id);
    expect((await app.inject(url)).statusCode).toBe(404);
    expect((await app.inject(`${root}/memory/search?q=Moonshard`)).json().hits).toEqual([]);
    engine.redo(campaignId, gm.id);
    expect((await app.inject(url)).json()).toEqual(stored);
    expect(() => engine.restoreCampaignJson(backup, gm.id)).toThrow(/already exists/);
    engine.restoreCampaignJson(backup, gm.id, 'copy');
    expect((await app.inject(url.replace('/table/', '/copy/'))).json()).toEqual(stored);
  } finally {
    await srv.close();
  }
});
