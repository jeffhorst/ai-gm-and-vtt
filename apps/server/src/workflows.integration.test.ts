import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { type BuiltServer, buildServer } from './app.js';

let server: BuiltServer;
let id: string;
const repo = resolve(import.meta.dirname, '../../..');
const state = () => server.aiService.getCampaignState(id);
const head = () => server.engine.streamHead(id).seq;
const post = (path: string, body: Record<string, unknown>) =>
  server.app.inject({ method: 'POST', url: `/api/campaigns/${id}/${path}`, payload: body });
const travel = { targetHexId: 'hex-oakhaven', advanceClockId: 'clock-voss-patrols', forage: true };
const monster = {
  compendiumSlug: 'bestiary/monster-listings/humanoids/goblin',
  label: 'Lookout',
  visibility: 'gm_only',
};
const portfolio = () => ({
  porBase64: readFileSync(resolve(repo, 'Dexter1.por')).toString('base64'),
  avatarBase64: Buffer.from('avatar').toString('base64'),
});
const assetCount = () =>
  server.campaignDb.sqlite.prepare('SELECT count(*) FROM maps WHERE campaign_id=?').pluck().get(id);
function failStep(type: string) {
  server.campaignDb.sqlite.exec(
    `CREATE TEMP TRIGGER fail_step BEFORE INSERT ON domain_events WHEN NEW.type='${type}' BEGIN SELECT RAISE(ABORT,'test interruption'); END`,
  );
}
beforeEach(async () => {
  server = await buildServer({
    campaignDbPath: ':memory:',
    pf1eDbPath: resolve(repo, 'fixtures/pf1e-test.sqlite'),
  });
  id = (
    await server.app.inject({ url: '/api/campaigns/seed-demo', method: 'POST', payload: {} })
  ).json().campaignId;
});
afterEach(async () => {
  vi.restoreAllMocks();
  await server.close();
});

function checkHistory(before: ReturnType<typeof state>) {
  const after = state();
  const gm = server.auth.getSoloGmUser().id;
  expect(server.engine.undo(id, gm).state).toEqual(before);
  expect(server.engine.redo(id, gm).state).toEqual(after);
}
it.each(['http', 'ai'])(
  'replays the same spawn identifiers and rolls back the entire %s spawn',
  async (mode) => {
    const before = state();
    const start = head();
    const run = () =>
      mode === 'http'
        ? post('spawn-monster', {
            ...monster,
            sceneId: before.campaign.activeSceneId,
            x: 20,
            y: 10,
            opId: 'spawn',
          })
        : post('ai/tools/spawn_compendium_actor', { opId: 'spawn', args: monster });
    const first = await run();
    expect(first.statusCode).toBe(mode === 'ai' ? 200 : 201);
    const ids = mode === 'ai' ? first.json().result.data : first.json();
    expect(state().tokens[ids.tokenId]?.actorId).toBe(ids.actorId);
    expect(state().actors[ids.actorId]?.name).toBe('Lookout');
    expect(state().actors[ids.actorId]?.visibility).toBe('gm_only');
    expect((await run()).json()).toEqual(first.json());
    expect(head()).toBe(start + 2);
    checkHistory(before);
  },
);
it.each(['http', 'ai'])('treats %s travel and the clock as a single action', async (mode) => {
  const before = state();
  const run = () =>
    mode === 'http'
      ? post('overland/travel', { ...travel, opId: 'trip' })
      : post('ai/tools/travel_to_hex', { opId: 'trip', args: travel });
  const first = await run();
  expect(first.statusCode).toBe(200);
  expect(state().factions['clock-voss-patrols']?.filledSegments).toBe(3);
  const seq = head();
  expect((await run()).json()).toEqual(first.json());
  expect(head()).toBe(seq);
  checkHistory(before);
});
it.each(['token.spawn', 'faction.advance_clock', 'inventory.upsert_item'])(
  'rolls back %s failure without leaking assets or notifications',
  async (type) => {
    const before = state();
    const count = assetCount();
    const seq = head();
    const listener = vi.fn();
    server.engine.subscribe(listener);
    failStep(type);
    const response =
      type === 'token.spawn'
        ? await post('spawn-monster', {
            ...monster,
            opId: 'bad',
            sceneId: before.campaign.activeSceneId,
            x: 10,
            y: 10,
          })
        : type === 'faction.advance_clock'
          ? await post('overland/travel', travel)
          : await post('import/por', portfolio());
    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(listener).not.toHaveBeenCalled();
    expect(assetCount()).toBe(count);
    expect(head()).toBe(seq);
    expect(state()).toEqual(before);
  },
);
it('imports a portfolio and avatar once, then undoes and redoes the group', async () => {
  const before = state();
  const count = Number(assetCount());
  const payload = portfolio();
  const first = await post('import/por', payload);
  expect(first.statusCode).toBe(201);
  expect((await post('import/por', payload)).json()).toEqual(first.json());
  expect(assetCount()).toBe(count + 1);
  expect(state().actors[first.json().primaryActorId]?.avatarAssetId).toBe(
    first.json().avatarAssetId,
  );
  checkHistory(before);
});
it('binds travel retries to their input and retains optional rest defaults', async () => {
  const request = { ...travel, opId: 't1' };
  expect((await post('overland/travel', request)).statusCode).toBe(200);
  expect((await post('overland/travel', { ...request, forage: false })).statusCode).toBe(409);
  const rest = await post('overland/rest', { opId: 'r1' });
  expect(rest.json().event.payload.hours).toBe(8);
  expect((await post('overland/rest', { opId: 'r1' })).json()).toEqual(rest.json());
});
it('resolves the same seeded attack and damage reduction over HTTP and the GM tool', async () => {
  const attackerId = 'actor-goblin-raider';
  const targetId = 'actor-bandit-marek';
  const args = {
    attackerId,
    targetId,
    attackName: state().actors[attackerId]?.attacks[0]?.name,
    damageReduction: 1,
    seed: 36,
  };
  const first = await post('rules/attack', { ...args, opId: 'http' });
  expect(first.statusCode).toBe(200);
  expect(first.json().result.finalDamage).toBeGreaterThan(0);
  const after = state().actors[targetId]?.hpCurrent;
  server.engine.undo(id, server.auth.getSoloGmUser().id);
  const second = await post('ai/tools/resolve_attack', { args, opId: 'ai' });
  expect(second.json().result.data).toEqual(first.json().result);
  expect(state().actors[targetId]?.hpCurrent).toBe(after);
});

it('produces identical travel results over HTTP and the GM tool', async () => {
  vi.spyOn(Math, 'random').mockReturnValue(0.5);
  const first = await post('overland/travel', travel);
  expect(first.statusCode).toBe(200);
  server.engine.undo(id, server.auth.getSoloGmUser().id);
  const second = await post('ai/tools/travel_to_hex', { args: travel });
  expect(second.json().result.data).toEqual(first.json().travel);
});

it('waits for approval before applying attack damage and recording the roll together', async () => {
  const before = state();
  const attackerId = 'actor-goblin-raider';
  const targetId = 'actor-bandit-marek';
  const args = {
    attackerId,
    targetId,
    attackName: before.actors[attackerId]?.attacks[0]?.name,
    seed: 36,
  };
  const proposed = await post('ai/tools/resolve_attack', {
    args,
    autonomyMode: 'confirm_mechanics',
    opId: 'pending',
  });
  const approvalId = proposed.json().result.pendingApprovalId;
  expect(approvalId).toBeTruthy();
  expect(state()).toEqual(before);
  const seq = head();
  const approved = await post(`ai/approvals/${approvalId}`, { decision: 'approve' });
  expect(approved.json().approval.executionOk).toBe(true);
  expect(head()).toBe(seq + 2);
  checkHistory(before);
});

it.each([
  { tool: 'spawn_compendium_actor', args: monster, step: 'token.spawn' },
  { tool: 'travel_to_hex', args: travel, step: 'faction.advance_clock' },
])('allows a clean retry of $tool after a failed second step', async ({ tool, args, step }) => {
  const before = state();
  const seq = head();
  const listener = vi.fn();
  server.engine.subscribe(listener);
  failStep(step);
  const run = () => post(`ai/tools/${tool}`, { opId: 'retry', args });
  expect((await run()).json().result.ok).toBe(false);
  expect(listener).not.toHaveBeenCalled();
  expect(head()).toBe(seq);
  expect(state()).toEqual(before);
  server.campaignDb.sqlite.exec('DROP TRIGGER fail_step');
  expect((await run()).json().result.ok).toBe(true);
  expect(head()).toBe(seq + 2);
  checkHistory(before);
});

it('isolates failing listeners after commit and continues ephemeral delivery', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const fail = () => {
    throw new Error('listener failed');
  };
  const delivered = vi.fn();
  server.aiService.subscribeSignals(fail);
  server.aiService.subscribeSignals(delivered);
  server.engine.subscribe(fail);
  server.engine.subscribe(delivered);
  expect((await post('overland/rest', { opId: 'listener' })).statusCode).toBe(200);
  server.aiService.broadcastSignal(id, { kind: 'camera_focus', x: 1, y: 2 });
  expect(delivered).toHaveBeenCalledTimes(2);
});
it('filters before ranking, reuses unchanged searches and invalidates on undo and redo', async () => {
  const search = () =>
    server.memory.searchMemory({
      campaignId: id,
      query: 'memneedle',
      viewer: { role: 'player', userId: 'p', actorIds: [] },
      limit: 1,
    });
  const rebuild = vi.spyOn(server.memory, 'reindexCampaign');
  const initial = state();
  const messages = Object.fromEntries(
    Array.from({ length: 10000 }, (_, i) => [
      String(i),
      {
        id: String(i),
        senderName: 'x',
        channelId: 'chan-public',
        body: i === 9999 ? 'memneedle in a longer visible message' : 'memneedle',
        createdAt: new Date().toISOString(),
        visibility: i === 9999 ? 'party' : 'gm_only',
      },
    ]),
  );
  vi.spyOn(server.engine, 'getCampaignState').mockReturnValueOnce({
    ...initial,
    messages,
  } as typeof initial);
  expect(search()[0]?.entityId).toBe('9999');
  expect(search()[0]?.entityId).toBe('9999');
  expect(rebuild).toHaveBeenCalledTimes(1);
  const response = await post('commands', {
    type: 'message.post',
    opId: 'memory',
    payload: { messageId: 'new', channelId: 'chan-public', body: 'memneedle', senderName: 'GM' },
  });
  expect(response.statusCode).toBe(200);
  expect(search()[0]?.entityId).toBe('new');
  const gm = server.auth.getSoloGmUser().id;
  server.engine.undo(id, gm);
  expect(search()).toHaveLength(0);
  server.engine.redo(id, gm);
  expect(search()[0]?.entityId).toBe('new');
});
it('pages the raw stream through hidden events against a fixed watermark', async () => {
  const viewer = { role: 'player' as const, userId: 'p', actorIds: [] };
  const watermark = head();
  const expected = server.engine.getEventsSince(id, 0, viewer);
  await post('overland/rest', { opId: 'late' });
  const actual = [];
  let cursor = 0;
  while (cursor < watermark) {
    const page = server.engine.eventPage(id, cursor, viewer, watermark, 3);
    expect(page.nextSeq).toBeGreaterThan(cursor);
    expect(page.nextSeq - cursor).toBeLessThanOrEqual(3);
    actual.push(...page.events);
    cursor = page.nextSeq;
  }
  expect(actual).toEqual(expected);
});

it('reports provider deadlines and redacts provider failures', async () => {
  const fetch = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementationOnce(async (_, init) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException('private', 'TimeoutError');
    })
    .mockResolvedValueOnce(new Response('private provider details', { status: 500 }));
  for (const status of [504, 502]) {
    const res = await post('ai/run-turn', {
      provider: 'openai',
      apiKey: 'private',
      playerInput: 'read',
    });
    expect(res.statusCode).toBe(status);
    expect(res.body).not.toContain('private');
    expect(res.json().requestId).toBe(res.headers['x-request-id']);
  }
  expect(fetch).toHaveBeenCalledTimes(2);
});
it('rejects oversized portfolios before creating assets, history or events', async () => {
  const start = head();
  const count = assetCount();
  const bytes = readFileSync(resolve(repo, 'Dexter1.por'));
  const cd = bytes.readUInt32LE(bytes.lastIndexOf(Buffer.from('504b0506', 'hex')) + 16);
  bytes.writeUInt32LE(64 * 1024 * 1024, cd + 24);
  const res = await post('import/por', { ...portfolio(), porBase64: bytes.toString('base64') });
  expect(res.statusCode).toBe(413);
  expect(assetCount()).toBe(count);
  expect(head()).toBe(start);
});

it('keeps move projections identical to a full redo rebuild without rewriting actors or FTS', async () => {
  const before = state();
  const token = Object.values(before.tokens)[0];
  if (!token) throw new Error('Missing demo token');
  const db = server.campaignDb.sqlite;
  const search = () =>
    server.memory.searchMemory({
      campaignId: id,
      query: 'Dexter',
      viewer: { userId: 'gm', role: 'gm', actorIds: [] },
    });
  const hits = search();
  const rebuild = vi.spyOn(server.memory, 'reindexCampaign');
  db.exec(
    "CREATE TEMP TRIGGER untouched BEFORE DELETE ON actors BEGIN SELECT RAISE(ABORT,'actor rewrite'); END",
  );
  const result = await post('commands', {
    type: 'token.move',
    opId: 'projection',
    payload: { tokenId: token.id, x: 17, y: 23, elevationFt: 10 },
  });
  expect(result.statusCode).toBe(200);
  expect(search()).toEqual(hits);
  expect(rebuild).not.toHaveBeenCalled();
  db.exec('DROP TRIGGER untouched');
  const projection = () =>
    db.prepare('SELECT * FROM tokens WHERE campaign_id=? ORDER BY id').all(id);
  const moved = projection();
  checkHistory(before);
  expect(projection()).toEqual(moved);
});

it('streams 10k mixed-scope events in order and hands off to live updates', async () => {
  const db = server.campaignDb.sqlite;
  const from = head();
  const insert = db.prepare(
    `INSERT INTO domain_events(event_id,campaign_id,seq,op_id,type,visibility,payload_json,occurred_at) VALUES(?,?,?,?,'token.move',?,'{}',?)`,
  );
  const now = new Date().toISOString();
  db.transaction(() => {
    for (let i = 1; i <= 10000; i++) {
      const key = `stream-${i}`;
      insert.run(key, id, from + i, key, i % 2 ? 'party' : 'gm_only', now);
    }
  })();
  const address = await server.app.listen({ host: '127.0.0.1', port: 0 });
  const socket = new WebSocket(
    `${address.replace('http:', 'ws:')}/ws/campaigns/${id}?sinceSeq=${from}&viewAs=player`,
  );
  const received: number[] = [];
  try {
    await new Promise<void>((resolve, reject) => {
      socket.onclose = () => reject(new Error('Unexpected disconnect'));
      socket.onmessage = ({ data }) => {
        try {
          const frame = JSON.parse(data);
          if (frame.type === 'ws.connected') {
            expect(frame.catchUpCount).toBe(5000);
            void post('overland/rest', { opId: 'live' }).catch(reject);
          } else if (frame.type === 'domain.event') {
            received.push(frame.event.seq);
            if (frame.event.opId === 'live') resolve();
          }
        } catch (error) {
          reject(error);
        }
      };
    });
    expect(received).toEqual([
      ...Array.from({ length: 5000 }, (_, i) => from + 2 * i + 1),
      from + 10001,
    ]);
  } finally {
    socket.close();
  }
}, 15000);
