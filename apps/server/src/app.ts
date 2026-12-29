import { CORE_AI_GM_TOOLS } from '@aigm/ai-gm';
import { RULESET_ID } from '@aigm/rules-pf1e';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { type CampaignDbHandle, inspectPf1eSidecar, openCampaignDb } from './db/sqlite.js';

export interface ServerConfig {
  readonly campaignDbPath: string;
  readonly pf1eDbPath: string;
  readonly logger?: boolean;
}

export interface BuiltServer {
  readonly app: FastifyInstance;
  readonly campaignDb: CampaignDbHandle;
  close(): Promise<void>;
}

export async function buildServer(config: ServerConfig): Promise<BuiltServer> {
  const campaignDb = openCampaignDb(config.campaignDbPath);
  const pf1eStatus = inspectPf1eSidecar(config.pf1eDbPath);

  const app = Fastify({ logger: config.logger ?? false });
  await app.register(cors, { origin: true });
  await app.register(websocket);

  app.get('/api/health', async () => {
    const meta = campaignDb.sqlite
      .prepare(`SELECT value FROM _schema_meta WHERE key = 'schema_version'`)
      .get() as { value: string } | undefined;

    return {
      ok: true,
      phase: 0,
      ruleset: RULESET_ID,
      renderer: '2d-pixijs-v8',
      playMode: 'solo-plus-lan',
      diceModes: ['digital', 'physical'],
      campaignDb: {
        ready: true,
        path: campaignDb.path,
        schemaVersion: meta?.value ?? 'unknown',
      },
      pf1eDb: pf1eStatus,
      aiToolsCatalogCount: CORE_AI_GM_TOOLS.length,
    };
  });

  app.get('/ws', { websocket: true }, (socket) => {
    socket.send(
      JSON.stringify({
        type: 'server.hello',
        ruleset: RULESET_ID,
        timestamp: new Date().toISOString(),
      }),
    );

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      const text = raw.toString();
      if (text === 'ping') {
        socket.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
      }
    });
  });

  return {
    app,
    campaignDb,
    async close() {
      await app.close();
      campaignDb.close();
    },
  };
}
