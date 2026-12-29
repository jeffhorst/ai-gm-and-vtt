import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const TEST_PF1E_DB = resolve(import.meta.dirname, '../../../fixtures/pf1e-test.sqlite');

describe('Phase 5 Integration: Episodic FTS5 Memory, Chapter Compaction, Hex Travel & Party Rest', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('enforces visibility-scoped FTS5 memory recall, compacts chapters, resolves hex travel + clock ticks, and performs PF1e rest recovery', async () => {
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
    const { campaignId, dexterActorId } = seedRes.json() as {
      campaignId: string;
      dexterActorId: string;
    };

    // 1. Visibility-scoped SQLite FTS5 Campaign Memory Search
    // GM recalls Marek's gm_only bounty writ secret
    const gmMemRes = await srv.app.inject({
      method: 'GET',
      url: `/api/campaigns/${campaignId}/memory/search?q=bounty+writ`,
    });
    expect(gmMemRes.statusCode).toBe(200);
    const gmHits = (gmMemRes.json() as { hits: Array<{ entityType: string; snippet: string }> })
      .hits;
    expect(gmHits.some((h) => h.entityType === 'npc_secret')).toBe(true);

    // Player (Dexter) CANNOT recall gm_only bounty writ secret!
    const playerSecretRes = await srv.app.inject({
      method: 'GET',
      url: `/api/campaigns/${campaignId}/memory/search?q=bounty+writ&viewAs=player&actorId=${dexterActorId}`,
    });
    expect(playerSecretRes.statusCode).toBe(200);
    expect((playerSecretRes.json() as { hits: unknown[] }).hits).toHaveLength(0);

    // Dexter CAN recall his own private Pale Signet whisper ("ancestral road"), while another player CANNOT!
    const dexterRelicRes = await srv.app.inject({
      method: 'GET',
      url: `/api/campaigns/${campaignId}/memory/search?q=ancestral+road&viewAs=player&actorId=${dexterActorId}`,
    });
    expect(
      (dexterRelicRes.json() as { hits: Array<{ entityType: string }> }).hits.length,
    ).toBeGreaterThanOrEqual(1);

    const otherPlayerRelicRes = await srv.app.inject({
      method: 'GET',
      url: `/api/campaigns/${campaignId}/memory/search?q=ancestral+road&viewAs=player&actorId=actor-other-pc`,
    });
    expect((otherPlayerRelicRes.json() as { hits: unknown[] }).hits).toHaveLength(0);

    // 2. Chapter Compaction via AI tool + Live Snapshot inclusion + FTS5 recall
    const compactRes = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/tools/compact_chapter`,
      payload: {
        args: {
          title: 'Chapter 1: Ambush at the River Road Tollhouse',
        },
      },
    });
    expect(compactRes.statusCode).toBe(200);
    const compactResult = (compactRes.json() as { result: { ok: boolean } }).result;
    expect(compactResult.ok).toBe(true);

    const snapRes = await srv.app.inject({
      method: 'GET',
      url: `/api/campaigns/${campaignId}/ai/snapshot`,
    });
    const { snapshot } = snapRes.json() as {
      snapshot: {
        chapters: Array<{ title: string }>;
        factionClocks: Array<{ id: string; filledSegments: number }>;
      };
    };
    expect(snapshot.chapters.some((c) => c.title.includes('River Road Tollhouse'))).toBe(true);
    expect(snapshot.factionClocks.some((c) => c.id === 'clock-voss-patrols')).toBe(true);

    // Recall compacted chapter via search_campaign_memory AI tool
    const memToolRes = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/tools/search_campaign_memory`,
      payload: { args: { query: 'Tollhouse', entityType: 'chapter' } },
    });
    expect(memToolRes.statusCode).toBe(200);
    const memToolData = (memToolRes.json() as { result: { ok: boolean; data: unknown[] } }).result;
    expect(memToolData.ok).toBe(true);
    expect(memToolData.data.length).toBeGreaterThanOrEqual(1);

    // 3. Overland Hex Travel + Faction Clock Tick
    const travelRes = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/tools/travel_to_hex`,
      payload: {
        args: {
          targetHexId: 'hex-oakhaven',
          forage: true,
          advanceClockId: 'clock-voss-patrols',
        },
      },
    });
    expect(travelRes.statusCode).toBe(200);
    const travelOut = (travelRes.json() as { result: { ok: boolean; summary: string } }).result;
    expect(travelOut.ok).toBe(true);
    expect(travelOut.summary).toContain('Oakhaven Market');

    const afterTravelState = srv.aiService.getCampaignState(campaignId);
    expect(afterTravelState.atlasHexes['hex-oakhaven']?.surveyed).toBe(true);
    expect(afterTravelState.atlasRoutes[afterTravelState.atlasRoutes.length - 1]?.siteId).toBe(
      'hex-oakhaven',
    );
    expect(afterTravelState.factions['clock-voss-patrols']?.filledSegments).toBe(3);

    // 4. PF1e Party Rest Recovery (8h overnight + 24h full bed rest)
    // First damage Dexter, spend Grave Touch, consume Cause Fear slot, and apply timed shaken
    await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/tools/modify_hp`,
      payload: { args: { actorId: dexterActorId, delta: -3, reason: 'Bandit arrow' } },
    });
    await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/tools/spend_resource`,
      payload: { args: { actorId: dexterActorId, resourceNameOrId: 'grave touch', delta: -2 } },
    });
    await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/tools/apply_condition`,
      payload: { args: { actorId: dexterActorId, conditionName: 'shaken', remainingRounds: 2 } },
    });
    await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/tools/resolve_spell_cast`,
      payload: { args: { casterId: dexterActorId, spellName: 'Cause Fear' } },
    });

    const beforeRest = srv.aiService.getCampaignState(campaignId).actors[dexterActorId];
    expect(beforeRest?.hpCurrent).toBe(3);
    expect(beforeRest?.conditions.length).toBeGreaterThanOrEqual(1);

    // 8-hour overnight rest: Level 1 heals +1 HP (3 -> 4), restores daily resources & Cause Fear, clears timed shaken
    const rest8Res = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/tools/rest_party`,
      payload: { args: { hours: 8, note: 'Camp outside Oakhaven' } },
    });
    expect(rest8Res.statusCode).toBe(200);
    const after8 = srv.aiService.getCampaignState(campaignId).actors[dexterActorId];
    expect(after8?.hpCurrent).toBe(4);
    expect(after8?.conditions).toHaveLength(0);
    const gtAfter = after8?.trackedResources.find((r) =>
      r.name.toLowerCase().includes('grave touch'),
    );
    expect(gtAfter?.current).toBe(gtAfter?.max);
    const cfAfter = after8?.spellsPrepared.find((s) => s.name.toLowerCase() === 'cause fear');
    expect(cfAfter?.castsLeft).toBeGreaterThanOrEqual(1);

    // 24-hour full bed rest: heals 2 × level = +2 HP (4 -> 6 max)
    await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/overland/rest`,
      payload: { hours: 24 },
    });
    const after24 = srv.aiService.getCampaignState(campaignId).actors[dexterActorId];
    expect(after24?.hpCurrent).toBe(6);
  });
});
