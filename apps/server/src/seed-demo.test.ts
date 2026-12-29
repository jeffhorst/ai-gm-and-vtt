import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const TEST_PF1E_DB = resolve(import.meta.dirname, '../../../fixtures/pf1e-test.sqlite');

describe('Phase 3 Roadside Ambush Demo Seeder & Perspective API', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('seeds complete playable Roadside Ambush campaign and enforces GM vs Player perspective masking', async () => {
    const srv = await buildServer({
      campaignDbPath: ':memory:',
      pf1eDbPath: TEST_PF1E_DB,
      allowSoloFallback: true,
    });
    cleanups.push(async () => srv.close());

    const seedRes = await srv.app.inject({
      method: 'POST',
      url: '/api/campaigns/seed-demo',
      payload: {},
    });
    expect(seedRes.statusCode).toBe(201);
    const seeded = seedRes.json() as {
      campaignId: string;
      sceneId: string;
      dexterActorId: string;
      state: {
        actors: Record<string, { name: string }>;
        tokens: Record<string, { label: string; visibility: string }>;
        scenes: Record<
          string,
          { walls: Array<{ secret: boolean; revealed: boolean; type: string }> }
        >;
        atlasHexes: Record<string, unknown>;
        quests: Record<string, unknown>;
        npcs: Record<string, { gmSecrets: string }>;
        lootDrops: Record<string, unknown>;
        channels: Record<string, { kind: string }>;
      };
    };

    expect(seeded.dexterActorId).toBeTruthy();
    expect(Object.keys(seeded.state.atlasHexes).length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(seeded.state.quests).length).toBeGreaterThanOrEqual(2);
    expect(Object.keys(seeded.state.lootDrops).length).toBeGreaterThanOrEqual(1);
    expect(Object.values(seeded.state.channels).some((c) => c.kind === 'relic')).toBe(true);

    // GM sees hidden scout token & secret ambush door
    const gmTokens = Object.values(seeded.state.tokens);
    expect(gmTokens.some((t) => t.visibility === 'gm_only')).toBe(true);
    const gmScene = seeded.state.scenes[seeded.sceneId];
    expect(gmScene?.walls.some((w) => w.secret && !w.revealed)).toBe(true);

    // Player (Dexter) perspective masks hidden scout, turns secret door into plain wall, and strips NPC gmSecrets
    const playerRes = await srv.app.inject({
      method: 'GET',
      url: `/api/campaigns/${seeded.campaignId}/state?viewAs=player&actorId=${seeded.dexterActorId}`,
    });
    expect(playerRes.statusCode).toBe(200);
    const playerState = (playerRes.json() as { state: typeof seeded.state }).state;

    expect(Object.values(playerState.tokens).some((t) => t.visibility === 'gm_only')).toBe(false);
    const playerScene = playerState.scenes[seeded.sceneId];
    expect(playerScene?.walls.some((w) => w.secret)).toBe(false);
    expect(Object.values(playerState.npcs).every((n) => n.gmSecrets === '')).toBe(true);
    // Dexter STILL sees his private Pale Signet relic channel!
    expect(Object.values(playerState.channels).some((c) => c.kind === 'relic')).toBe(true);
  });
});
