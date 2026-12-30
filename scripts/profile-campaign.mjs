// Usage after building: node scripts/profile-campaign.mjs [moves] [actors] [listeners]
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setImmediate as yieldLoop } from 'node:timers/promises';
import { buildServer } from '../apps/server/dist/app.js';

const [moves = 500, actors = 5, listeners = 1] = process.argv.slice(2).map(Number);
for (const n of [moves, actors, listeners]) assert(Number.isSafeInteger(n) && n > 0);
const root = mkdtempSync(resolve(tmpdir(), 'vtt-profile-'));
const open = (name) =>
  buildServer({
    campaignDbPath: resolve(root, name),
    pf1eDbPath: resolve(import.meta.dirname, '../fixtures/pf1e-test.sqlite'),
  });
const srv = await open('bench.sqlite');
const loop = monitorEventLoopDelay({ resolution: 10 });
try {
  const { engine } = srv;
  const db = srv.campaignDb.sqlite;
  const demo = (
    await srv.app.inject({ url: '/api/campaigns/seed-demo', method: 'POST', payload: {} })
  ).json().campaignId;
  const bundle = engine.exportCampaignJson(demo);
  const id = 'profile';
  const gm = srv.auth.getSoloGmUser().id;
  const viewer = { role: 'gm', userId: gm, actorIds: [] };
  const token = Object.values(bundle.state.tokens).find((t) => t.actorId === 'actor-goblin-raider');
  const template = bundle.state.actors[token.actorId];
  bundle.state.actors = Object.fromEntries(
    Array.from({ length: actors }, (_, i) => {
      const key = i ? `clone-${i}` : template.id;
      return [key, { ...template, id: key }];
    }),
  );
  bundle.state.tokens = { [token.id]: token };
  engine.restoreCampaignJson(bundle, gm, id);
  let deliveries = 0;
  for (let i = 0; i < listeners; i++)
    engine.subscribe(() => {
      deliveries++;
    });
  const times = [];
  const changes = () => db.prepare('SELECT total_changes()').pluck().get();
  const before = changes();
  loop.enable();
  for (let i = 0; i < moves; i++) {
    await yieldLoop();
    const started = performance.now();
    const receipt = engine.dispatch({
      campaignId: id,
      commandId: `move-${i}`,
      opId: `move-${i}`,
      issuedBy: { role: 'gm', userId: gm, actorId: null },
      issuedAt: new Date().toISOString(),
      type: 'token.move',
      payload: { tokenId: token.id, x: i % 500, y: 200 },
    });
    times.push(performance.now() - started);
    assert.equal(receipt.state.tokens[token.id].x, i % 500);
  }
  loop.disable();
  assert.equal(deliveries, listeners * moves);
  times.sort((a, b) => a - b);
  const rowsPerMove = (changes() - before) / moves;
  const snapshotBytes = db
    .prepare('SELECT SUM(length(CAST(state_json AS BLOB))) FROM snapshots WHERE campaign_id=?')
    .pluck()
    .get(id);
  const start = performance.now();
  let seq = 0;
  let pages = 0;
  const watermark = engine.streamHead(id).seq;
  for (const page of engine.eventPages(id, 0, viewer, watermark)) {
    pages++;
    assert(page.events.length <= 128);
    for (const event of page.events) assert.equal(event.seq, ++seq);
  }
  assert.equal(seq, moves);
  const catchUpMs = performance.now() - start;
  const state = engine.getCampaignState(id, viewer);
  engine.undo(id, gm);
  assert.deepEqual(engine.redo(id, gm).state, state);
  const backup = performance.now();
  await db.backup(resolve(root, 'backup.sqlite'));
  const reopen = performance.now();
  const copy = await open('backup.sqlite');
  try {
    assert.deepEqual(copy.engine.getCampaignState(id, viewer), state);
  } finally {
    await copy.close();
  }
  console.log({
    moves,
    actors,
    listeners,
    rowsPerMove,
    snapshotBytes,
    p50: times[Math.floor(moves * 0.5)],
    p95: times[Math.floor(moves * 0.95)],
    loopP95: loop.percentile(95) / 1e6,
    pages,
    catchUpMs,
    backupMs: reopen - backup,
    reopenMs: performance.now() - reopen,
  });
} finally {
  loop.disable();
  await srv.close();
  rmSync(root, { recursive: true, force: true });
}
