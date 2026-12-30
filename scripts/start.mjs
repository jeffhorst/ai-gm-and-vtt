import { fork } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { control, root, runDir } from './control.mjs';

async function start() {
  const active = await control('status');
  if (active) return `Stack already running. ${active}`;
  const apiOnly = process.argv.includes('--api-only') || process.env.VTT_MODE === 'shared';
  for (const file of [
    'apps/server/dist/listen.js',
    'apps/server/dist/runtime.js',
    ...(apiOnly ? [] : ['apps/web/dist/index.html']),
  ]) {
    if (!existsSync(resolve(root, file))) throw new Error('Build missing. Run pnpm build first.');
  }
  mkdirSync(runDir, { recursive: true, mode: 0o700 });
  return new Promise((resolveStart, reject) => {
    const child = fork(resolve(root, 'scripts/managed.mjs'), apiOnly ? ['--api-only'] : [], {
      cwd: root,
      detached: true,
      windowsHide: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      env: { ...process.env, VTT_RUN_DIR: runDir, NODE_ENV: process.env.NODE_ENV ?? 'production' },
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Startup timed out.'));
    }, 20000);
    child.once('error', reject);
    child.once('exit', () => {
      clearTimeout(timer);
      reject(new Error('Launcher exited before readiness.'));
    });
    child.once('message', ({ ready, error }) => {
      clearTimeout(timer);
      child.disconnect();
      child.unref();
      if (error) reject(new Error(error));
      else resolveStart(ready);
    });
  });
}
try {
  console.log(await start());
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
