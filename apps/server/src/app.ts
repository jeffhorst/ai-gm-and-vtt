import { CORE_AI_GM_TOOLS } from '@aigm/ai-gm';
import { RULESET_ID } from '@aigm/rules-pf1e';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import { VttAiService } from './ai/vtt-ai-service.js';
import { AuthService } from './auth/auth-service.js';
import { Pf1eCompendiumService } from './compendium/pf1e-compendium-service.js';
import { type CampaignDbHandle, inspectPf1eSidecar, openCampaignDb } from './db/sqlite.js';
import { CommandEngine } from './engine/command-engine.js';
import { CampaignMemoryService } from './memory/campaign-memory-service.js';
import { registerAiRoutes } from './routes/ai-routes.js';
import { registerAuthRoutes } from './routes/auth-routes.js';
import { registerCampaignRoutes } from './routes/campaign-routes.js';
import { registerCompendiumRoutes } from './routes/compendium-routes.js';
import { registerMemoryAndOverlandRoutes } from './routes/memory-overland-routes.js';
import { registerRulesRoutes } from './routes/rules-routes.js';
import { registerWsRoutes } from './routes/ws-routes.js';

export interface ServerConfig {
  readonly campaignDbPath: string;
  readonly pf1eDbPath: string;
  readonly logger?: boolean;
  readonly allowSoloFallback?: boolean;
}

export interface BuiltServer {
  readonly app: FastifyInstance;
  readonly campaignDb: CampaignDbHandle;
  readonly auth: AuthService;
  readonly engine: CommandEngine;
  readonly compendium: Pf1eCompendiumService;
  readonly memory: CampaignMemoryService;
  readonly aiService: VttAiService;
  close(): Promise<void>;
}

export async function buildServer(config: ServerConfig): Promise<BuiltServer> {
  const campaignDb = openCampaignDb(config.campaignDbPath);
  const pf1eStatus = inspectPf1eSidecar(config.pf1eDbPath);
  const auth = new AuthService(campaignDb);
  const engine = new CommandEngine(campaignDb);
  const compendium = new Pf1eCompendiumService(config.pf1eDbPath, campaignDb);
  const memory = new CampaignMemoryService(campaignDb, engine);
  const gmUser = auth.getSoloGmUser();
  const aiService = new VttAiService(engine, compendium, gmUser.id, memory);
  const allowSoloFallback = config.allowSoloFallback ?? true;

  const app = Fastify({
    logger: config.logger ?? false,
    bodyLimit: 25 * 1024 * 1024,
  });
  await app.register(cors, { origin: true });
  await app.register(websocket);

  app.get('/api/health', async () => {
    const meta = campaignDb.sqlite
      .prepare(`SELECT value FROM _schema_meta WHERE key = 'schema_version'`)
      .get() as { value: string } | undefined;

    return {
      ok: true,
      phase: 5,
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

  registerAuthRoutes(app, auth, allowSoloFallback);
  registerCampaignRoutes({ app, auth, engine, compendium, allowSoloFallback });
  registerCompendiumRoutes(app, compendium);
  registerRulesRoutes({ app, auth, engine, allowSoloFallback });
  registerMemoryAndOverlandRoutes({ app, auth, engine, memory, allowSoloFallback });
  registerAiRoutes({ app, auth, aiService, allowSoloFallback });
  registerWsRoutes({ app, auth, engine, aiService, allowSoloFallback });

  return {
    app,
    campaignDb,
    auth,
    engine,
    compendium,
    memory,
    aiService,
    async close() {
      aiService.dispose();
      await app.close();
      compendium.close();
      campaignDb.close();
    },
  };
}
