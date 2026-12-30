import { resolve } from 'node:path';
import { buildServer } from './app.js';
import { databasePaths, runtimePorts } from './runtime.js';

export async function listen(logger = true) {
  const rootDir = resolve(import.meta.dirname, '../../..');
  const host = process.env.HOST ?? '127.0.0.1';
  const { api: port } = runtimePorts();
  const { campaignDbPath, pf1eDbPath } = databasePaths(rootDir);

  const shared = process.env.VTT_MODE === 'shared';
  if (!shared && !['127.0.0.1', 'localhost', '::1'].includes(host))
    throw new Error('Non-local binding requires VTT_MODE=shared.');
  if (shared && !process.env.VTT_WEB_ORIGIN) throw new Error('Set VTT_WEB_ORIGIN for shared play.');
  const server = await buildServer({
    allowSoloFallback: !shared,
    gmPassword: process.env.VTT_GM_PASSWORD,
    webOrigin: process.env.VTT_WEB_ORIGIN,
    campaignDbPath,
    pf1eDbPath,
    logger,
  });

  try {
    const address = await server.app.listen({ host, port });
    return { server, address };
  } catch (error) {
    await server.close();
    throw error;
  }
}
