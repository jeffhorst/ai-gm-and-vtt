import { resolve } from 'node:path';
import { buildServer } from './app.js';

const host = process.env.HOST ?? '127.0.0.1';
const port = Number(process.env.PORT ?? '3001');
const campaignDbPath =
  process.env.CAMPAIGN_DB_PATH ?? resolve(process.cwd(), 'data/campaign.sqlite');
const pf1eDbPath = process.env.PF1E_DB_PATH ?? resolve(process.cwd(), 'data/pf1e.sqlite');

const server = await buildServer({
  campaignDbPath,
  pf1eDbPath,
  logger: true,
});

const shutdown = async () => {
  await server.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

await server.app.listen({ host, port });
