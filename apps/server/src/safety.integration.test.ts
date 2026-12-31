import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { type BuiltServer, buildServer } from './app.js';

const config = {
  campaignDbPath: ':memory:',
  pf1eDbPath: resolve(import.meta.dirname, '../../../fixtures/pf1e-test.sqlite'),
};
let srv: BuiltServer;
let id: string;
const raider = 'actor-goblin-raider';
const target = 'actor-bandit-marek';
const state = () => srv.aiService.getCampaignState(id);
const root = () => `/api/campaigns/${id}`;
const post = (path: string, payload: Record<string, unknown>, headers = {}) =>
  srv.app.inject({ method: 'POST', url: root() + path, payload, headers });
const attack = (opId: string, attackName = state().actors[raider]?.attacks[0]?.name) =>
  post('/rules/attack', { opId, attackerId: raider, targetId: target, attackName });
const hp = () => state().actors[target]?.hpCurrent;
const gm = () => srv.auth.getSoloGmUser().id;
function guest(actorIds: string[] = []) {
  const p = srv.auth.registerUser({
    username: 'guest',
    displayName: 'Guest',
    password: 'test-only',
  });
  srv.auth.setCampaignMember({ campaignId: id, userId: p.id, role: 'player', actorIds });
  return { authorization: `Bearer ${srv.auth.login('guest', 'test-only')?.token}` };
}
beforeEach(async () => {
  srv = await buildServer(config);
  id = (
    await srv.app.inject({ method: 'POST', url: '/api/campaigns/seed-demo', payload: {} })
  ).json().campaignId;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await srv.close();
});

it('spends one owned bolt per shot across attacks, physical rolls, retries and undo', async () => {
  const name = 'Light crossbow';
  const ammunition = { name: 'Crossbow bolts', preferredContainerId: 'case' };
  const weapon = { id: 'xbow', name, kind: 'ranged', attackBonus: '+2', damage: '1d8', ammunition };
  const actor = state().actors[raider];
  if (!actor) throw new Error('Missing attacker');
  const setup = async (type: string, payload: Record<string, unknown>, opId: string) =>
    expect((await post('/commands', { type, payload, opId })).statusCode).toBe(200);
  await setup(
    'actor.upsert',
    { actor: { ...actor, attacks: [...actor.attacks, weapon] } },
    'equip',
  );
  await setup(
    'inventory.upsert_container',
    { container: { id: 'case', name: 'Bolt case', ownerActorId: raider } },
    'case',
  );
  for (const id of ['reserve', 'ready', 'other']) {
    await setup(
      'inventory.upsert_item',
      {
        item: {
          id,
          name: ammunition.name,
          quantity: id === 'reserve' ? 2 : 1,
          containerId: id === 'ready' ? 'case' : null,
          ownerActorId: id === 'other' ? target : raider,
        },
      },
      id,
    );
  }
  const rng = vi.spyOn(Math, 'random').mockReturnValue(0.01);
  const miss = await attack('miss', name);
  expect(miss.json().result.hit).toBe(false);
  expect(state().items.ready).toBeUndefined();
  expect((await attack('miss', name)).json()).toEqual(miss.json());
  expect(state().items.reserve?.quantity).toBe(2);
  srv.engine.undo(id, gm());
  expect(state().items.ready?.quantity).toBe(1);
  srv.engine.redo(id, gm());
  rng.mockReturnValue(0.99);
  const args = { attackerId: raider, targetId: target, attackName: name };
  const hit = await post('/ai/tools/resolve_attack', { args, opId: 'ai-shot' });
  expect(hit.json().result.data.hit).toBe(true);
  expect(state().items.reserve?.quantity).toBe(1);
  const physical = {
    opId: 'manual',
    request: {
      campaignId: id,
      actorId: raider,
      requestId: 'manual',
      attackId: 'xbow',
      label: name,
      diceSides: [20],
      modifierTotal: 2,
    },
    reportedFaces: [6],
  };
  expect((await post('/rules/physical-roll', physical)).statusCode).toBe(200);
  expect(state().items.reserve).toBeUndefined();
  const before = state();
  expect((await attack('empty', name)).json().error).toMatch(/out of ammunition/i);
  expect(state()).toEqual(before);
  expect(state().items.other?.quantity).toBe(1);
});

it('replays the original miss before rerolling and rejects conflicting input', async () => {
  const before = hp();
  const rng = vi.spyOn(Math, 'random').mockReturnValue(0.01);
  const first = await attack('swing');
  expect(first.json().result.hit).toBe(false);
  rng.mockReturnValue(0.99);
  expect((await attack('swing')).json()).toEqual(first.json());
  expect(hp()).toBe(before);
  expect((await attack('swing', 'other')).statusCode).toBe(409);
});
it('groups damage with its roll across undo, redo and hit retries', async () => {
  const before = hp();
  const rng = vi.spyOn(Math, 'random').mockReturnValue(0.99);
  const hit = await attack('hit');
  const after = hp();
  expect(after).not.toBe(before);
  rng.mockReturnValue(0.01);
  expect((await attack('hit')).json()).toEqual(hit.json());
  srv.engine.undo(id, gm());
  expect(hp()).toBe(before);
  srv.engine.redo(id, gm());
  expect(hp()).toBe(after);
});
it('publishes nothing on a failed second effect', async () => {
  const before = hp();
  const events: string[] = [];
  srv.engine.subscribe((_, event) => events.push(event.type));
  srv.campaignDb.sqlite.exec(
    "CREATE TEMP TRIGGER fail_roll BEFORE INSERT ON domain_events WHEN NEW.type='rules.record_roll' BEGIN SELECT RAISE(ABORT,'simulated failure'); END",
  );
  vi.spyOn(Math, 'random').mockReturnValue(0.99);
  expect((await attack('aborted')).statusCode).toBeGreaterThanOrEqual(400);
  expect(events).toEqual([]);
  expect(hp()).toBe(before);
});
it('rejects unknown attacks before rolling', async () => {
  expect((await attack('bad', 'nonexistent')).statusCode).toBe(400);
});
it('delivers a real roll exactly once to the waiting GM', async () => {
  const payload = { opId: 'check', actorId: raider, skillName: 'Perception' };
  const waiting = srv.aiService.waitForPlayerAction(id, 250);
  const rng = vi.spyOn(Math, 'random').mockReturnValue(0.1);
  const first = await post('/rules/skill-check', payload);
  rng.mockReturnValue(0.85);
  expect((await post('/rules/skill-check', payload)).json()).toEqual(first.json());
  expect((await waiting).actions.map((x) => x.kind)).toEqual(['roll']);
  expect(srv.aiService.getPendingPlayerActions(id)).toHaveLength(1);
});
it('correlates physical rolls rather than consuming the oldest request', async () => {
  const request = {
    campaignId: id,
    requestId: 'second',
    actorId: raider,
    label: 'Test',
    diceSides: [20],
    modifierTotal: 0,
    targetDc: null,
    preferredMode: 'physical' as const,
    visibility: 'party' as const,
  };
  srv.aiService.addPendingRollRequest(id, { ...request, requestId: 'first' });
  srv.aiService.addPendingRollRequest(id, request);
  expect(
    (await post('/rules/physical-roll', { opId: 'physical', request, reportedFaces: [10] }))
      .statusCode,
  ).toBe(200);
  expect(srv.aiService.getPendingRollRequests(id).map((r) => r.requestId)).toEqual(['first']);
});
it('preserves occupied campaigns and reopens an independent full SQLite backup', async () => {
  const asset = srv.engine.saveMapAsset({
    campaignId: id,
    name: 'marker',
    mimeType: 'image/png',
    bytes: Buffer.from([42]),
  });
  const bundle = srv.engine.exportCampaignJson(id);
  const dir = mkdtempSync(resolve(tmpdir(), 'vtt-drill-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const path = resolve(dir, 'copy.sqlite');
  await srv.engine.backupSqlite(path);
  const copy = await buildServer({ ...config, campaignDbPath: path });
  try {
    expect(copy.engine.exportCampaignJson(id).events).toEqual(bundle.events);
    expect(copy.engine.getMapAsset(asset.id)?.bytes[0]).toBe(42);
    copy.engine.undo(id, gm());
    copy.engine.redo(id, gm());
    expect(copy.aiService.getCampaignState(id)).toEqual(state());
  } finally {
    await copy.close();
  }
  const res = await srv.app.inject({
    method: 'POST',
    url: '/api/campaigns/restore',
    payload: { bundle },
  });
  expect(res.statusCode).toBe(409);
  expect(srv.engine.exportCampaignJson(id).events).toEqual(bundle.events);
  expect(srv.engine.getMapAsset(asset.id)?.bytes[0]).toBe(42);
});
it('reports the monotonic stream head after undo', async () => {
  const undo = srv.engine.undo(id, gm());
  const result = (await srv.app.inject(`${root()}/state`)).json();
  expect(result.stream.seq).toBe(undo.event.seq);
  expect(result.stream.generation).toBeTruthy();
  expect(result.state.campaign.revision).toBeLessThan(result.stream.seq);
});
it('projects NPC private fields and nested actor history through events and search', async () => {
  const headers = guest(['other']);
  const npc = {
    id: 'private-test',
    campaignId: id,
    name: 'Scholar',
    gmSecrets: 'gmneedle',
    history: [
      {
        id: 'h',
        visibility: 'actor:pc',
        text: 'actorneedle',
        occurredAt: new Date().toISOString(),
      },
    ],
  };
  expect(
    (await post('/commands', { type: 'npc.upsert', opId: 'npc', payload: { npc } })).statusCode,
  ).toBe(200);
  for (const path of ['/state', '/events', '/memory/search?q=actorneedle']) {
    const res = await srv.app.inject({ url: root() + path, headers });
    expect(res.statusCode).toBe(200);
    expect(res.body).not.toMatch(/actorneedle|gmneedle/);
  }
  expect(
    (await srv.app.inject(`${root()}/memory/search?q=actorneedle&viewAs=player&actorId=pc`)).body,
  ).toContain('actorneedle');
});
it('scopes listing, assets and actions to the actual membership', async () => {
  const headers = guest(['pc']);
  srv.engine.createCampaign({ id: 'other', name: 'Other', ownerUserId: gm() });
  const asset = srv.engine.saveMapAsset({
    campaignId: 'other',
    name: 'only',
    mimeType: 'image/png',
    bytes: Buffer.from([42]),
  });
  expect((await srv.app.inject({ url: '/api/campaigns', headers })).json().campaigns).toHaveLength(
    1,
  );
  expect((await srv.app.inject({ url: `/api/assets/${asset.id}`, headers })).statusCode).toBe(404);
  expect(
    (
      await post(
        '/rules/skill-check',
        { opId: 'check', actorId: raider, skillName: 'Perception' },
        headers,
      )
    ).statusCode,
  ).toBe(403);
  expect(
    (
      await post(
        '/commands',
        {
          opId: 'slot',
          type: 'actor.consume_spell_slot',
          payload: { actorId: 'actor-dexter-nightshade', spellName: 'Cause Fear' },
        },
        headers,
      )
    ).statusCode,
  ).toBe(403);
});
it('denies non-local solo requests and foreign browser origins', async () => {
  for (const opts of [
    { remoteAddress: '192.0.2.1' },
    { headers: { origin: 'https://example.invalid' } },
  ]) {
    expect((await srv.app.inject({ url: '/api/campaigns', ...opts })).statusCode).toBe(403);
  }
});

it('requires configured shared credentials, accepts a same-origin cookie, and revokes it on logout', async () => {
  const shared = await buildServer({
    ...config,
    allowSoloFallback: false,
    gmPassword: 'synthetic-only-password',
    webOrigin: 'https://table.example',
  });
  try {
    const { app } = shared;
    expect((await app.inject('/api/campaigns')).statusCode).toBe(401);
    const login = (password: string) =>
      app.inject({ method: 'POST', url: '/api/auth/login', payload: { username: 'gm', password } });
    expect((await login('local-gm')).statusCode).toBe(401);
    const session = await login('synthetic-only-password');
    expect(session.statusCode).toBe(200);
    const cookie = String(session.headers['set-cookie']).split(';')[0] ?? '';
    expect(cookie).toContain('vtt_session=');
    const headers = { cookie, origin: 'https://table.example' };
    expect((await app.inject({ url: '/api/campaigns', headers })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: 'POST', url: '/api/auth/logout', headers })).statusCode,
    ).toBe(204);
    expect((await app.inject({ url: '/api/campaigns', headers })).statusCode).toBe(401);
  } finally {
    await shared.close();
  }
});

it('commits spell cost once across retry and grouped undo', async () => {
  const casterId = 'actor-dexter-nightshade';
  const payload = { opId: 'cast', casterId, spellName: 'Cause Fear', targetId: raider, seed: 99 };
  const before = state();
  const cast = await post('/rules/cast-spell', payload);
  expect(cast.statusCode).toBe(200);
  const after = state();
  expect(after.actors[casterId]?.spellsPrepared).not.toEqual(
    before.actors[casterId]?.spellsPrepared,
  );
  expect((await post('/rules/cast-spell', payload)).json()).toEqual(cast.json());
  expect(state()).toEqual(after);
  srv.engine.undo(id, gm());
  expect(state()).toEqual(before);
  srv.engine.redo(id, gm());
  expect(state()).toEqual(after);
});
it('replays an explicitly keyed AI attack without changing HP or echoing it to the inbox', async () => {
  const payload = {
    opId: 'tool-swing',
    args: {
      attackerId: raider,
      targetId: target,
      attackName: state().actors[raider]?.attacks[0]?.name,
    },
  };
  const rng = vi.spyOn(Math, 'random').mockReturnValue(0.99);
  const first = await post('/ai/tools/resolve_attack', payload);
  expect(first.json().result.ok).toBe(true);
  const after = hp();
  rng.mockReturnValue(0.01);
  expect((await post('/ai/tools/resolve_attack', payload)).json()).toEqual(first.json());
  expect(hp()).toBe(after);
  expect(srv.aiService.getPendingPlayerActions(id)).toEqual([]);
});
it('uses all assigned actors and delivers chat and movement to the GM even with a misleading prefix', async () => {
  const actorId = 'actor-dexter-nightshade';
  const headers = guest(['pc2', actorId]);
  const tok = Object.values(state().tokens).find((t) => t.actorId === actorId);
  expect(tok).toBeDefined();
  const move = await post(
    '/commands',
    { opId: 'ai-test-move', type: 'token.move', payload: { tokenId: tok?.id, x: 15, y: 20 } },
    headers,
  );
  expect(move.statusCode).toBe(200);
  const chat = await post(
    '/commands',
    {
      opId: 'chat',
      type: 'message.post',
      payload: {
        messageId: 'chat',
        channelId: 'chan-public',
        senderName: 'PC',
        senderActorId: actorId,
        body: 'Hello',
      },
    },
    headers,
  );
  expect(chat.statusCode).toBe(200);
  expect(srv.aiService.getPendingPlayerActions(id).map((a) => a.kind)).toEqual([
    'token_move',
    'chat',
  ]);
});
it('copies map bytes to fresh identifiers and keeps both campaign histories independent', () => {
  const original = state();
  const bundle = srv.engine.exportCampaignJson(id);
  const clone = srv.engine.restoreCampaignJson(bundle, gm(), 'new-copy');
  const actor = clone.actors['actor-dexter-nightshade'];
  expect(actor?.campaignId).toBe('new-copy');
  const old = original.actors['actor-dexter-nightshade']?.avatarAssetId;
  const next = actor?.avatarAssetId;
  expect(next).toBeTruthy();
  expect(next).not.toBe(old);
  expect(
    srv.engine
      .getMapAsset(next ?? '')
      ?.bytes.equals(srv.engine.getMapAsset(old ?? '')?.bytes ?? Buffer.alloc(0)),
  ).toBe(true);
  expect(srv.engine.streamHead('new-copy').seq).toBe(0);
  expect(state()).toEqual(original);
});

it('rejects stale approvals and keeps successful and failed execution distinct', async () => {
  const propose = (actorId: string) =>
    srv.aiService.executeTool({
      campaignId: id,
      toolName: 'modify_hp',
      args: { actorId, delta: -1 },
      autonomyMode: 'confirm_mechanics',
    }).pendingApprovalId;
  const stale = propose(target);
  const before = hp();
  srv.engine.undo(id, gm());
  srv.engine.redo(id, gm());
  expect((await post(`/ai/approvals/${stale}`, { decision: 'approve' })).statusCode).toBe(409);
  expect(
    (await post(`/ai/approvals/${stale}`, { decision: 'reject' })).json().approval.status,
  ).toBe('rejected');
  expect(hp()).toBe(before);
  const bad = propose('absent');
  expect(
    (await post(`/ai/approvals/${bad}`, { decision: 'approve' })).json().approval.executionOk,
  ).toBe(false);
  const current = propose(target);
  for (let i = 0; i < 2; i++) {
    expect(
      (await post(`/ai/approvals/${current}`, { decision: 'approve' })).json().approval.executionOk,
    ).toBe(true);
  }
  expect(hp()).toBe((before ?? 0) - 1);
});

it('preserves committed receipts after undo, branch change and backup reopen', async () => {
  const payload = { opId: 'branch', actorId: raider, skillName: 'Perception' };
  const first = await post('/rules/skill-check', payload);
  const head = srv.engine.streamHead(id);
  srv.engine.undo(id, gm());
  await post('/rules/skill-check', { ...payload, opId: 'new-branch' });
  expect(() => srv.engine.redo(id, gm())).toThrow();
  expect(srv.engine.streamHead(id).seq).toBe(head.seq + 2);
  const dir = mkdtempSync(resolve(tmpdir(), 'vtt-branch-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  const path = resolve(dir, 'copy.sqlite');
  await srv.engine.backupSqlite(path);
  const copy = await buildServer({ ...config, campaignDbPath: path });
  try {
    const replay = await copy.app.inject({
      method: 'POST',
      url: `${root()}/rules/skill-check`,
      payload,
    });
    expect(replay.json()).toEqual(first.json());
    expect(copy.engine.streamHead(id)).toEqual(srv.engine.streamHead(id));
  } finally {
    await copy.close();
  }
});

it('rejects malformed state imports without leaving partial work', () => {
  const archive = srv.engine.exportCampaignJson(id);
  const bad = {
    ...archive,
    assets: [
      {
        id: 'bad',
        base64: 'not base64',
        name: 'marker',
        mimeType: 'image/png',
        widthPx: null,
        heightPx: null,
      },
    ],
  };
  expect(() => srv.engine.restoreCampaignJson(bad, gm(), 'failed')).toThrow();
  expect(srv.engine.listCampaigns().map((c) => c.id)).toEqual([id]);
  const legacy = { ...archive, assets: undefined };
  const imported = srv.engine.restoreCampaignJson(legacy, gm(), 'legacy');
  expect(imported.actors['actor-dexter-nightshade']?.avatarAssetId).toBeNull();
  expect(srv.engine.streamHead('legacy').seq).toBe(0);
  expect(state()).toEqual(archive.state);
});

it('denies session reuse after expiration', async () => {
  const headers = guest(['actor-dexter-nightshade']);
  srv.campaignDb.sqlite.prepare('UPDATE sessions SET expires_at=?').run(new Date(0).toISOString());
  expect((await srv.app.inject({ url: '/api/campaigns', headers })).statusCode).toBe(401);
});

it('keeps Sense Motive private and disallows repeated hunches and Bluff retries', () => {
  const run = (args: Record<string, unknown>) =>
    srv.aiService.executeTool({
      campaignId: id,
      toolName: 'roll_check',
      args: { actorId: raider, skillName: 'Sense Motive', ...args },
    });
  const hunch = {
    method: 'hunch',
    subjectId: target,
    situationId: 'interview',
    reason: 'assess trust',
    observedMinutes: 1,
  };
  const before = state();
  expect(run({ dc: 20 }).ok).toBe(false);
  expect(run({ ...hunch, observedMinutes: 0 }).ok).toBe(false);
  expect(run({ ...hunch, dc: 20 }).ok).toBe(false);
  expect(run(hunch).data).toMatchObject({
    dc: 20,
    visibility: 'gm_only',
    details: { reason: hunch.reason },
  });
  expect(run({ ...hunch, reason: 'second question' }).summary).toContain('Original result');
  srv.engine.undo(id, gm());
  expect(run(hunch).ok).toBe(true);
  expect(run({ ...hunch, situationId: 'after escape' }).ok).toBe(true);
  const lie = {
    ...hunch,
    method: 'bluff',
    observedMinutes: 0,
    attemptId: 'claim1',
    bluffAdjustment: -5,
  };
  expect(run({ ...lie, bluffBonus: 10 }).ok).toBe(false);
  expect(run(lie).data).toMatchObject({
    visibility: 'gm_only',
    details: { rounds: [{ bluff: { label: 'Bluff check' } }] },
  });
  expect(run({ ...lie, situationId: 'elsewhere' }).ok).toBe(false);
  expect(run({ ...lie, attemptId: 'claim2' }).ok).toBe(true);
  const stranger = { ...lie, subjectId: 'stranger' };
  expect(run(stranger).ok).toBe(false);
  const result = run({ ...stranger, bluffBonus: 3 }).data as {
    dc: number;
    details: { rounds: { bluff: { roll: { total: number; modifierTotal: number } } }[] };
  };
  const bluff = result.details.rounds.at(-1)?.bluff.roll;
  expect(bluff?.modifierTotal).toBe(-2);
  expect(result.dc).toBe(bluff?.total);
  expect(state().messages).toEqual(before.messages);
});
