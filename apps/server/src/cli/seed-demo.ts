import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { AuthService } from '../auth/auth-service.js';
import { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';
import { openCampaignDb } from '../db/sqlite.js';
import { CommandEngine } from '../engine/command-engine.js';
import { seedRoadsideAmbushDemo } from './seed-demo-logic.js';

const rootDir = resolve(import.meta.dirname, '../../../..');
const campaignDbPath = process.env.CAMPAIGN_DB_PATH ?? resolve(rootDir, 'data/campaign.sqlite');
const defaultPf1e = resolve(rootDir, 'data/pf1e.sqlite');
const fallbackFixture = resolve(rootDir, 'fixtures/pf1e-test.sqlite');
const pf1eDbPath =
  process.env.PF1E_DB_PATH ?? (existsSync(defaultPf1e) ? defaultPf1e : fallbackFixture);

const campaignDb = openCampaignDb(campaignDbPath);
const auth = new AuthService(campaignDb);
const engine = new CommandEngine(campaignDb);
const compendium = new Pf1eCompendiumService(pf1eDbPath, campaignDb);

try {
  const gm = auth.getSoloGmUser();
  const result = seedRoadsideAmbushDemo({
    engine,
    compendium,
    ownerUserId: gm.id,
  });
  console.log(
    `Seeded demo campaign "${result.campaignId}" (scene: ${result.sceneId}, Dexter: ${result.dexterActorId}, Horse: ${result.horseActorId ?? 'none'}) into ${campaignDb.path}`,
  );
} finally {
  compendium.close();
  campaignDb.close();
}
