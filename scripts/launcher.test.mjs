import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const scripts = import.meta.dirname;
async function reserve() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: String(server.address().port),
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
test('launcher checks readiness, rejects occupied ports and only stops the managed instance', async () => {
  const root = mkdtempSync(resolve(tmpdir(), 'vtt-launch-'));
  const api = await reserve();
  const web = await reserve();
  const env = {
    ...process.env,
    VTT_RUN_DIR: root,
    VTT_MODE: 'solo',
    HOST: '127.0.0.1',
    WEB_HOST: '127.0.0.1',
    PORT: api.port,
    WEB_PORT: web.port,
    CAMPAIGN_DB_PATH: resolve(root, 'test.sqlite'),
    PF1E_DB_PATH: resolve(root, 'missing.sqlite'),
  };
  env.VTT_WEB_ORIGIN = undefined;
  const run = (name, ...args) =>
    exec(process.execPath, [resolve(scripts, name), ...args], {
      env,
      windowsHide: true,
      timeout: 20000,
    });
  const url = `http://127.0.0.1:${web.port}`;
  try {
    writeFileSync(resolve(root, 'server.pid'), String(process.pid));
    await run('stop.mjs');
    assert.equal(readFileSync(resolve(root, 'server.pid'), 'utf8'), String(process.pid));
    await assert.rejects(run('start.mjs'), /EADDRINUSE|in use/);
    await api.close();
    await assert.rejects(run('start.mjs'), /EADDRINUSE|in use/);
    assert.throws(() => readFileSync(env.CAMPAIGN_DB_PATH), { code: 'ENOENT' });
    await web.close();
    assert.match((await run('start.mjs')).stdout, /ready/);
    assert.match(await (await fetch(url)).text(), /id="root"/);
    const health = await (await fetch(`${url}/api/health`)).json();
    assert.equal(health.campaignDb.path, env.CAMPAIGN_DB_PATH);
    assert.equal(health.pf1eDb.mounted, false);
    assert.match((await run('start.mjs')).stdout, /already/);
    const record = resolve(root, 'instance.json');
    const valid = readFileSync(record, 'utf8');
    try {
      writeFileSync(record, JSON.stringify({ ...JSON.parse(valid), secret: 'wrong' }));
      await assert.rejects(run('stop.mjs'), /identity/);
      assert.equal((await fetch(url)).status, 200);
    } finally {
      writeFileSync(record, valid);
    }
    const live = new WebSocket(`${url.replace('http:', 'ws:')}/ws`);
    const closed = new Promise((done) => live.addEventListener('close', done, { once: true }));
    await new Promise((done, fail) => {
      live.onerror = fail;
      live.onmessage = ({ data }) => {
        if (JSON.parse(data).type === 'server.hello') done();
      };
    });
    await run('stop.mjs');
    await closed;
    await assert.rejects(fetch(url));
    // Simulate a record surviving a crash, with its old port now closed.
    writeFileSync(record, valid);

    await run('start.mjs', '--api-only');
    assert.equal((await fetch(`http://127.0.0.1:${api.port}/api/health`)).status, 200);
    await assert.rejects(fetch(url));
  } finally {
    await api.close();
    await web.close();
    await run('stop.mjs');
    rmSync(root, { recursive: true, force: true });
  }
});
test('a clean checkout reports a missing build', async () => {
  const dir = mkdtempSync(resolve(tmpdir(), 'vtt-no-build-'));
  try {
    cpSync(scripts, resolve(dir, 'scripts'), { recursive: true });
    await assert.rejects(
      exec(process.execPath, [resolve(dir, 'scripts/start.mjs')], {
        env: { ...process.env, VTT_RUN_DIR: dir },
      }),
      /pnpm build/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
