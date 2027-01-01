import { z } from 'zod';
import {
  ActorSchema,
  ChapterSummarySchema,
  ChatMessageSchema,
  CombatEncounterSchema,
  ContainerSchema,
  CurrencyPurseSchema,
  FactionClockSchema,
  InventoryItemSchema,
  JournalEntrySchema,
  LootDropSchema,
  MessageChannelSchema,
  NpcDossierSchema,
  QuestSchema,
  TokenSchema,
} from './entities.js';
import { EntityIdSchema, IsoTimestampSchema, type ViewerRoleSchema } from './ids.js';
import { ModuleRecordSchema } from './module.js';
import {
  AtlasHexSiteSchema,
  AtlasRouteStopSchema,
  EncounterBlueprintSchema,
  MapAssetSchema,
  Scene2DSchema,
} from './scene.js';

export const CampaignMetaSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  ruleset: z.literal('pf1e').default('pf1e'),
  activeSceneId: EntityIdSchema.nullable().default(null),
  activeCombatId: EntityIdSchema.nullable().default(null),
  revision: z.number().int().min(0).default(0),
  createdAt: IsoTimestampSchema,
  updatedAt: IsoTimestampSchema,
});
export type CampaignMeta = z.infer<typeof CampaignMetaSchema>;

export const CampaignStateSchema = z.object({
  campaign: CampaignMetaSchema,
  // GM-only opening balances, retained across saves, undo and campaign exports.
  wealthBaseline: z
    .object({
      coinsCp: z.record(EntityIdSchema, z.number().int()).default({}),
      quantities: z.record(EntityIdSchema, z.number().int()).default({}),
      treasuryCp: z.number().int().optional(),
      needsReview: z.boolean().optional(),
    })
    .optional(),
  modules: z.record(EntityIdSchema, ModuleRecordSchema).default({}),
  scenes: z.record(EntityIdSchema, Scene2DSchema).default({}),
  maps: z.record(EntityIdSchema, MapAssetSchema).default({}),
  encounterBlueprints: z.record(EntityIdSchema, EncounterBlueprintSchema).default({}),
  atlasHexes: z.record(EntityIdSchema, AtlasHexSiteSchema).default({}),
  atlasRoutes: z.array(AtlasRouteStopSchema).default([]),
  actors: z.record(EntityIdSchema, ActorSchema).default({}),
  tokens: z.record(EntityIdSchema, TokenSchema).default({}),
  containers: z.record(EntityIdSchema, ContainerSchema).default({}),
  items: z.record(EntityIdSchema, InventoryItemSchema).default({}),
  partyTreasury: CurrencyPurseSchema.default({}),
  lootDrops: z.record(EntityIdSchema, LootDropSchema).default({}),
  npcs: z.record(EntityIdSchema, NpcDossierSchema).default({}),
  quests: z.record(EntityIdSchema, QuestSchema).default({}),
  factions: z.record(EntityIdSchema, FactionClockSchema).default({}),
  combats: z.record(EntityIdSchema, CombatEncounterSchema).default({}),
  journals: z.record(EntityIdSchema, JournalEntrySchema).default({}),
  chapters: z.record(EntityIdSchema, ChapterSummarySchema).default({}),
  channels: z.record(EntityIdSchema, MessageChannelSchema).default({}),
  messages: z.record(EntityIdSchema, ChatMessageSchema).default({}),
});
export type CampaignState = z.infer<typeof CampaignStateSchema>;

export interface ViewerContext {
  readonly userId: string;
  readonly role: z.infer<typeof ViewerRoleSchema>;
  readonly actorIds: readonly string[];
}

export function createEmptyCampaignState(params: {
  id: string;
  name: string;
  nowIso: string;
}): CampaignState {
  return CampaignStateSchema.parse({
    wealthBaseline: {},
    campaign: {
      id: params.id,
      name: params.name,
      ruleset: 'pf1e',
      activeSceneId: null,
      activeCombatId: null,
      revision: 0,
      createdAt: params.nowIso,
      updatedAt: params.nowIso,
    },
    channels: {
      'chan-public': {
        id: 'chan-public',
        campaignId: params.id,
        name: 'Table Chat',
        kind: 'public',
        visibility: 'party',
      },
      'chan-gm': {
        id: 'chan-gm',
        campaignId: params.id,
        name: 'GM Notes',
        kind: 'gm',
        visibility: 'gm_only',
      },
    },
  });
}
