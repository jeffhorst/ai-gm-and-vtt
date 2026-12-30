import { CORE_AI_GM_TOOLS } from '@aigm/ai-gm';
import { RULESET_ID } from '@aigm/rules-pf1e';
import cors from '@fastify/cors';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyInstance, LogController } from 'fastify';
import { VttAiService } from './ai/vtt-ai-service.js';
import { AuthService } from './auth/auth-service.js';
import { Pf1eCompendiumService } from './compendium/pf1e-compendium-service.js';
import { type CampaignDbHandle, inspectPf1eSidecar, openCampaignDb } from './db/sqlite.js';
import { CommandEngine } from './engine/command-engine.js';
import { CampaignMemoryService } from './memory/campaign-memory-service.js';
import { registerAiRoutes } from './routes/ai-routes.js';
import { registerAuthRoutes, resolveRequestUser } from './routes/auth-routes.js';
import { registerCampaignRoutes } from './routes/campaign-routes.js';
import { registerCompendiumRoutes } from './routes/compendium-routes.js';
import { registerMemoryAndOverlandRoutes } from './routes/memory-overland-routes.js';
import { registerRulesRoutes } from './routes/rules-routes.js';
import { registerTtsRoutes } from './routes/tts-routes.js';
import { registerWsRoutes } from './routes/ws-routes.js';
import { runtimePorts } from './runtime.js';

export interface ServerConfig {
  readonly campaignDbPath: string;
  readonly pf1eDbPath: string;
  readonly logger?: boolean;
  readonly allowSoloFallback?: boolean;
  readonly gmPassword?: string;
  readonly webOrigin?: string;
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
  const solo = config.allowSoloFallback ?? true;
  if (!solo && (!config.gmPassword || config.gmPassword.trim().length < 16)) {
    throw new Error('Shared mode requires VTT_GM_PASSWORD of at least 16 characters.');
  }
  const origin = config.webOrigin ? new URL(config.webOrigin) : null;
  if (
    origin &&
    (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== config.webOrigin)
  )
    throw new Error('Use an exact HTTP(S) web origin without a path.');
  const loopback = ['localhost', '127.0.0.1', '[::1]', '::1', '::ffff:127.0.0.1'];
  if (solo && origin && !loopback.includes(origin.hostname))
    throw new Error('Solo mode requires a local web origin.');
  const { web: webPort } = runtimePorts();
  const campaignDb = openCampaignDb(config.campaignDbPath);
  const pf1eStatus = inspectPf1eSidecar(config.pf1eDbPath);
  const auth = new AuthService(campaignDb, solo ? undefined : config.gmPassword);
  const engine = new CommandEngine(campaignDb);
  const compendium = new Pf1eCompendiumService(config.pf1eDbPath, campaignDb);
  const memory = new CampaignMemoryService(campaignDb, engine);
  const gmUser = auth.getSoloGmUser();
  const aiService = new VttAiService(engine, compendium, gmUser.id, memory);
  const allowSoloFallback = solo;

  const app = Fastify({
    logger: config.logger ?? false,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 25 * 1024 * 1024,
  });
  const origins = origin
    ? [origin.origin]
    : solo
      ? ['localhost', '127.0.0.1', '[::1]'].map((host) => `http://${host}:${webPort}`)
      : [];
  const publicPaths = new Set([
    '/api/auth/register',
    '/api/auth/login',
    '/api/auth/logout',
    '/api/health',
  ]);
  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    if (solo && (!loopback.includes(req.ip) || !loopback.includes(req.hostname))) {
      return reply.code(403).send({ error: 'Solo service is local only.' });
    }
    if (req.headers.origin && !origins.includes(req.headers.origin)) {
      return reply.code(403).send({ error: 'Unexpected browser origin.' });
    }
    if (
      !solo &&
      req.method !== 'OPTIONS' &&
      !publicPaths.has(req.url.split('?')[0] ?? '') &&
      !resolveRequestUser(req, auth, false)
    ) {
      return reply.code(401).send({ error: 'Sign in required.' });
    }
    if (!solo) reply.header('Cache-Control', 'no-store');
  });
  await app.register(cors, { origin: origins, credentials: true });
  await app.register(websocket);

  app.get('/api/health', async () => {
    const meta = campaignDb.sqlite
      .prepare('SELECT CAST(MAX(version) AS TEXT) AS value FROM _schema_migrations')
      .get() as { value: string } | undefined;

    return {
      ok: true,
      phase: 7,
      ruleset: RULESET_ID,
      renderer: '2d-pixijs-v8',
      playMode: solo ? 'solo' : 'shared',
      diceModes: ['digital', 'physical'],
      campaignDb: {
        ready: true,
        path: solo ? campaignDb.path : undefined,
        schemaVersion: meta?.value ?? 'unknown',
      },
      pf1eDb: solo ? pf1eStatus : { ...pf1eStatus, path: undefined, error: undefined },
      aiToolsCatalogCount: CORE_AI_GM_TOOLS.length,
    };
  });

  registerAuthRoutes(app, auth, allowSoloFallback, origin?.protocol === 'https:');
  registerCampaignRoutes({ app, auth, engine, compendium, allowSoloFallback });
  registerCompendiumRoutes(app, compendium);
  registerRulesRoutes({ app, auth, engine, allowSoloFallback });
  registerMemoryAndOverlandRoutes({ app, auth, engine, memory, allowSoloFallback });
  registerAiRoutes({ app, auth, aiService, allowSoloFallback });
  registerTtsRoutes(app);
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
