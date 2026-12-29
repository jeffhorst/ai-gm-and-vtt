import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { ModulePackageSchema } from '@aigm/domain';
import { forgeModule } from '@aigm/rules-pf1e';
import { buildServer } from './app.js';

// Every scenario gets a fresh database. No external provider or live campaign is used.
async function fixture() {
  const server = await buildServer({
    campaignDbPath: ':memory:',
    pf1eDbPath: resolve(import.meta.dirname, '../../../fixtures/pf1e-test.sqlite'),
  });
  try {
    const seed = await server.app.inject({
      method: 'POST',
      url: '/api/campaigns/seed-demo',
      payload: {},
    });
    assert.equal(seed.statusCode, 201);
    const id = seed.json().campaignId as string;
    const root = `/api/campaigns/${id}`;
    const state = () => server.aiService.getCampaignState(id);
    async function post(path: string, payload: Record<string, unknown>) {
      const res = await server.app.inject({ method: 'POST', url: root + path, payload });
      assert.equal(res.statusCode, 200, res.body.slice(0, 160));
      return res.json();
    }
    const call = async (name: string, args: Record<string, unknown> = {}) =>
      (await post(`/ai/tools/${name}`, { args })).result;
    return { server, id, state, post, call };
  } catch (err) {
    await server.close();
    throw err;
  }
}

type Case = (ctx: Awaited<ReturnType<typeof fixture>>) => Promise<void>;
const scenarios: Record<string, Case> = {
  'rules.grounded_lookup': async ({ call }) => {
    const result = await call('get_monster', { queryOrSlug: 'goblin' });
    assert.equal(result.ok, true);
    assert.match(result.ruleCitations[0], /goblin/i);
    assert.equal(
      (await call('get_monster', { queryOrSlug: 'bestiary/nonexistent-forge-specimen' })).ok,
      false,
    );
  },
  'map.closed_door': async ({ call, state }) => {
    const token = Object.values(state().tokens).find((t) => t.actorId === 'actor-bandit-marek');
    assert(token);
    const move = () => call('move_token', { tokenId: token.id, targetCol: 8, targetRow: 7 });
    const rev = state().campaign.revision;
    const result = await move();
    assert.equal(result.ok, false);
    assert.match(result.summary, /blocked/i);
    assert.equal(state().campaign.revision, rev);
    const door = state().scenes[state().campaign.activeSceneId ?? '']?.walls.find(
      (w) => w.type === 'door' && !w.secret,
    );
    assert(door);
    assert.equal((await call('toggle_door', { wallId: door.id, open: true })).ok, true);
    assert.equal((await move()).ok, true);
  },
  'narration.private_clue': async ({ call, state }) => {
    const rev = state().campaign.revision;
    const leak = await call('narrate_public', {
      text: 'Marek boasts that he carries a wax-sealed bounty writ signed by Governor Voss offering 500 gp for Dexter alive or dead.',
    });
    assert.equal(leak.blockedByLeakGuard, true);
    assert.equal(state().campaign.revision, rev);
    assert.equal(
      (await call('narrate_public', { text: 'A lantern flickers beside the gate.' })).ok,
      true,
    );
  },
  'turn.confirm_before_damage': async ({ post, state }) => {
    const actorId = 'actor-goblin-raider';
    const hp = () => state().actors[actorId]?.hpCurrent;
    const before = hp();
    assert(typeof before === 'number');
    const { turn } = await post('/ai/run-turn', {
      provider: 'mock',
      role: 'tactical_combat',
      autonomyMode: 'confirm_mechanics',
      playerInput: 'Resolve the hit.',
      mockScript: [
        { toolCalls: [{ name: 'modify_hp', args: { actorId, delta: -2, reason: 'Hit' } }] },
      ],
    });
    assert.equal(turn.pendingApprovalIds.length, 1);
    assert.equal(hp(), before);
    await post(`/ai/approvals/${turn.pendingApprovalIds[0]}`, { decision: 'approve' });
    assert.equal(hp(), before - 2);
  },
  'forge.scene_and_undo': async ({ id, post, state, call }) => {
    const draft = await call('forge_module', { seed: 'Test entry', mode: 'battlemap', rooms: 6 });
    const asset = ModulePackageSchema.parse(draft.data).assets[0];
    assert(asset?.geometry);
    const before = state();
    const scene = { ...asset.geometry, id: 'test-floor', campaignId: id, name: asset.title };
    await post('/commands', {
      type: 'scene.upsert',
      opId: 'scene-eval',
      payload: { scene, placeParty: true, activate: true },
    });
    const live = state();
    assert.equal(live.campaign.activeSceneId, scene.id);
    assert.deepEqual(live.scenes[scene.id]?.walls, asset.geometry.walls);
    const party = Object.values(live.tokens).filter((t) => t.sceneId === scene.id);
    assert(party.some((t) => t.playerControl));
    assert.equal(new Set(party.map((t) => `${t.x},${t.y}`)).size, party.length);
    await post('/commands', {
      type: 'scene.activate',
      opId: 'switch-eval',
      payload: { sceneId: before.campaign.activeSceneId },
    });
    assert.equal(state().campaign.activeSceneId, before.campaign.activeSceneId);
    await post('/undo', {});
    assert.equal(state().campaign.activeSceneId, scene.id);
    await post('/undo', {});
    assert.deepEqual(state().tokens, before.tokens);
    assert(!state().scenes[scene.id]);
  },
  'forge.preview_and_recall': async ({ state, server, id, call, post }) => {
    const before = state();
    const args = { seed: 'Copper Hollow', level: 5, rooms: 4 };
    const result = await call('forge_module', args);
    assert.equal(result.ok, true);
    const pkg = ModulePackageSchema.parse(result.data);
    assert.deepEqual(pkg, forgeModule(args));
    assert.equal(state().campaign.revision, before.campaign.revision);
    await post('/commands', {
      type: 'module.import',
      opId: 'eval-import',
      payload: { package: pkg, approved: true },
    });
    const after = state();
    assert.equal(Object.keys(after.atlasHexes).length, Object.keys(before.atlasHexes).length + 7);
    assert.equal(Object.keys(after.factions).length, Object.keys(before.factions).length + 2);
    assert.equal(Object.keys(after.quests).length, Object.keys(before.quests).length + 1);
    assert.equal(after.campaign.activeSceneId, before.campaign.activeSceneId);
    const view = server.engine.getCampaignState(id, {
      userId: 'guest',
      role: 'player',
      actorIds: [],
    });
    assert(!JSON.stringify(view).includes('Copper Hollow'));
    const snapshot = await call('get_live_scene_snapshot', { includeGmSecrets: false });
    assert.equal(snapshot.ok, true);
    assert.equal(snapshot.data.atlas.hexCount, Object.keys(view.atlasHexes).length);
    assert.equal(snapshot.data.npcs.length, Object.keys(view.npcs).length);
    assert.equal(snapshot.data.quests.length, Object.keys(view.quests).length);
    const query = 'quartermaster';
    assert((await call('search_campaign_memory', { query })).data.length > 0);
    assert.equal(
      (await call('search_campaign_memory', { query, includeGmSecrets: false })).data.length,
      0,
    );
  },
};

export async function evaluateGm() {
  const results = [];
  for (const [name, test] of Object.entries(scenarios)) {
    let ctx: Awaited<ReturnType<typeof fixture>> | undefined;
    try {
      ctx = await fixture();
      await test(ctx);
      results.push({ name, passed: true });
    } catch (error) {
      results.push({
        name,
        passed: false,
        reason: error instanceof Error ? error.message.slice(0, 500) : String(error),
      });
    } finally {
      await ctx?.server.close();
    }
  }
  const passed = results.filter((r) => r.passed).length;
  return { passed, total: results.length, score: passed / results.length, results };
}
