import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pidFile = resolve(rootDir, '.pids', 'server.pid');

if (!existsSync(pidFile)) {
  console.log('No running server PID file found.');
  process.exit(0);
}

const pid = Number(readFileSync(pidFile, 'utf8').trim());
if (Number.isInteger(pid) && pid > 0) {
  try {
    process.kill(pid, 'SIGTERM');
    console.log(`Stopped AI GM & 2D VTT server (PID ${pid}).`);
  } catch {
    console.log(`Server process ${pid} was not running.`);
  }
}

unlinkSync(pidFile);
