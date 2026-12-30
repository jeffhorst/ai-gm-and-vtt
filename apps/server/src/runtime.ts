import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

export function databasePaths(root: string, env: NodeJS.ProcessEnv = process.env) {
  const sidecar = resolve(root, 'data/pf1e.sqlite');
  return {
    campaignDbPath: env.CAMPAIGN_DB_PATH ?? resolve(root, 'data/campaign.sqlite'),
    pf1eDbPath:
      env.PF1E_DB_PATH ??
      (existsSync(sidecar) ? sidecar : resolve(root, 'fixtures/pf1e-test.sqlite')),
  };
}

export function runtimePorts(env: NodeJS.ProcessEnv = process.env) {
  function port(name: 'PORT' | 'WEB_PORT', fallback: number) {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < 1 || value > 65535)
      throw new Error(`Invalid ${name}. Use an integer from 1 through 65535.`);
    return value;
  }
  return { api: port('PORT', 3001), web: port('WEB_PORT', 5173) };
}
