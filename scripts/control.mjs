import { readFileSync, unlinkSync } from 'node:fs';
import { connect } from 'node:net';
import { resolve } from 'node:path';
export const root = resolve(import.meta.dirname, '..');
export const runDir = resolve(process.env.VTT_RUN_DIR || resolve(root, '.pids'));
export const record = resolve(runDir, 'instance.json');

export function readInstance() {
  try {
    return JSON.parse(readFileSync(record, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
export function forget(instance) {
  if (readInstance()?.secret === instance.secret) unlinkSync(record);
}
// Only the process holding the local capability accepts a stop request.
// Legacy numeric PID files are never used to signal a process.
export async function control(action) {
  const instance = readInstance();
  if (!instance) return null;
  if (
    !Number.isInteger(instance.port) ||
    typeof instance.identity !== 'string' ||
    typeof instance.secret !== 'string'
  )
    throw new Error('Cannot verify launcher identity.');
  return new Promise((resolve, reject) => {
    const socket = connect(instance.port, '127.0.0.1');
    socket.setTimeout(10000, () => socket.destroy(new Error('Launcher control timed out.')));
    let identified = false;
    let reply = '';
    socket.on('data', (part) => {
      reply += part;
      if (!identified) {
        const expected = `${instance.identity}\n`;
        if (!expected.startsWith(reply))
          return socket.destroy(new Error('Unexpected launcher identity.'));
        if (expected !== reply) return;
        identified = true;
        reply = '';
        socket.write(`${instance.secret} ${action}\n`);
      }
      if (reply.length > 4096) socket.destroy(new Error('Unknown launcher identity.'));
    });
    socket.on('end', () => {
      if (!reply.startsWith(`${instance.secret} `))
        reject(new Error('Cannot verify launcher identity.'));
      else resolve(reply.slice(instance.secret.length + 1));
    });
    socket.on('error', (error) => {
      if (error.code === 'ECONNREFUSED') {
        forget(instance);
        resolve(null);
      } else reject(error);
    });
  });
}
