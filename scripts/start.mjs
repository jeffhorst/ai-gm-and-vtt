import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pidsDir = resolve(rootDir, '.pids');
const pidFile = resolve(pidsDir, 'server.pid');

mkdirSync(pidsDir, { recursive: true });

if (existsSync(pidFile)) {
  const existingPid = Number(readFileSync(pidFile, 'utf8').trim());
  if (Number.isInteger(existingPid) && existingPid > 0) {
    try {
      process.kill(existingPid, 0);
      console.log(`Server already running (PID ${existingPid}). Run "pnpm stop" first to restart.`);
      process.exit(0);
    } catch {
      // Stale PID file; continue startup.
    }
  }
}

const serverEntry = resolve(rootDir, 'apps/server/dist/index.js');
if (!existsSync(serverEntry)) {
  console.error('Server build not found. Run "pnpm build" first.');
  process.exit(1);
}

const child = spawn(process.execPath, [serverEntry], {
  cwd: rootDir,
  detached: true,
  stdio: 'ignore',
  env: {
    ...process.env,
    NODE_ENV: process.env.NODE_ENV ?? 'production',
  },
});

child.unref();
writeFileSync(pidFile, String(child.pid), 'utf8');
console.log(
  `AI GM & 2D VTT server started (PID ${child.pid}) on http://${process.env.HOST ?? '127.0.0.1'}:${process.env.PORT ?? '3001'}`,
);
