import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { listen } from '../apps/server/dist/listen.js';
import { runtimePorts } from '../apps/server/dist/runtime.js';
import { forget, record, root } from './control.mjs';

let web;
let api;
let instance;
let stopping;
const identity = randomUUID();
const secret = randomUUID();
const manager = createServer((socket) => {
  socket.write(`${identity}\n`);
  socket.setTimeout(10000, () => socket.destroy());
  socket.on('error', () => socket.destroy());
  let line = '';
  socket.on('data', (part) => {
    line += part;
    if (line.length > 128) return socket.destroy();
    if (!line.endsWith('\n')) return;
    socket.removeAllListeners('data');
    if (line === `${secret} status\n`) socket.end(`${secret} ${instance.ready}`);
    else if (line === `${secret} stop\n`) {
      shutdown().then(
        () => socket.end(`${secret} Stopped managed VTT.`),
        () => socket.destroy(),
      );
    } else socket.end();
  });
});

function shutdown() {
  stopping ??= (async () => {
    if (manager.listening) manager.close();
    if (api) for (const client of api.server.app.websocketServer.clients) client.terminate();
    if (web) await web.close();
    if (api) await api.server.close();
    if (instance) forget(instance);
  })();
  return stopping;
}
async function launch() {
  const ports = runtimePorts();
  const only = process.argv.includes('--api-only');
  if (!only && ports.api === ports.web) throw new Error('PORT and WEB_PORT must differ.');
  const host = process.env.HOST ?? '127.0.0.1';
  // Check for conflicting listeners before opening or migrating any database.
  for (const [port, address] of [[ports.api, host], ...(only ? [] : [[ports.web, '127.0.0.1']])]) {
    const probe = createServer();
    await new Promise((done, fail) => {
      probe.once('error', fail);
      probe.listen(port, address, () => probe.close(done));
    });
  }
  // A long-running desktop app can predate the user's Windows key setting.
  // Never import that key for shared servers or a custom provider endpoint.
  if (
    process.platform === 'win32' &&
    (process.env.VTT_MODE ?? 'solo') === 'solo' &&
    ['127.0.0.1', '::1', 'localhost'].includes(host) &&
    process.env.OPENAI_API_KEY === undefined &&
    process.env.OPENAI_BASE_URL === undefined &&
    process.env.SystemRoot
  ) {
    const result = spawnSync(
      resolve(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe'),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "[Environment]::GetEnvironmentVariable('OPENAI_API_KEY','User')",
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 3000 },
    );
    if (result.status === 0 && result.stdout.trim())
      process.env.OPENAI_API_KEY = result.stdout.trim();
  }
  api = await listen(false);
  const target = `http://${host === '::1' ? '[::1]' : ['0.0.0.0', '::'].includes(host) ? '127.0.0.1' : host}:${ports.api}`;
  async function verify(base) {
    const response = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(5000) });
    const health = await response.json();
    if (!response.ok || !health.campaignDb?.ready || health.renderer !== '2d-pixijs-v8')
      throw new Error('API health check failed.');
  }
  await verify(target);
  let ready = `API ready at ${api.address}`;
  if (!only) {
    const { preview } = await import('../apps/web/node_modules/vite/dist/node/index.js');
    web = await preview({
      configFile: false,
      root: resolve(root, 'apps/web'),
      logLevel: 'silent',
      preview: {
        host: '127.0.0.1',
        port: ports.web,
        strictPort: true,
        proxy: { '/api': target, '/ws': { target: target.replace('http:', 'ws:'), ws: true } },
      },
    });
    const url = `http://127.0.0.1:${ports.web}`;
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok || !(await response.text()).includes('id="root"'))
      throw new Error('Web build is not ready.');
    await verify(url);
    ready += ` · Browser ready at ${url}`;
  }
  await new Promise((resolve, reject) => {
    manager.once('error', reject);
    manager.listen(0, '127.0.0.1', resolve);
  });
  instance = { port: manager.address().port, identity, secret, ready };
  writeFileSync(record, JSON.stringify(instance), { flag: 'wx', mode: 0o600 });
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  process.send({ ready });
}
try {
  await launch();
} catch (error) {
  await shutdown();
  process.send({ error: error.message }, () => process.exit(1));
}
