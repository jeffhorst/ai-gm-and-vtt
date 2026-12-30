import { resolve } from 'node:path';
import { AuthService } from '../auth/auth-service.js';
import { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';
import { openCampaignDb } from '../db/sqlite.js';
import { CommandEngine } from '../engine/command-engine.js';
import { databasePaths } from '../runtime.js';
import { seedRoadsideAmbushDemo } from './seed-demo-logic.js';

const rootDir = resolve(import.meta.dirname, '../../../..');
const { campaignDbPath, pf1eDbPath } = databasePaths(rootDir);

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
