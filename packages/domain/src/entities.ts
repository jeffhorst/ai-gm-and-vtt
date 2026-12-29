import { z } from 'zod';
import { EntityIdSchema, VisibilityScopeSchema } from './ids.js';
import { VisionModeSchema } from './scene.js';

export const ActorKindSchema = z.enum(['pc', 'companion', 'minion', 'undead', 'npc', 'monster']);
export type ActorKind = z.infer<typeof ActorKindSchema>;

export const Pf1eSizeSchema = z.enum([
  'Fine',
  'Diminutive',
  'Tiny',
  'Small',
  'Medium',
  'Large',
  'Huge',
  'Gargantuan',
  'Colossal',
]);
export type Pf1eSize = z.infer<typeof Pf1eSizeSchema>;

export const AbilityScoresSchema = z.object({
  str: z.number().int().min(0),
  dex: z.number().int().min(0),
  con: z.number().int().min(0),
  int: z.number().int().min(0),
  wis: z.number().int().min(0),
  cha: z.number().int().min(0),
});
export type AbilityScores = z.infer<typeof AbilityScoresSchema>;

export const TrackedResourceSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  current: z.number().int().min(0),
  max: z.number().int().min(0),
  resetOn: z.enum(['daily', 'encounter', 'consumable', 'manual']).default('daily'),
});
export type TrackedResource = z.infer<typeof TrackedResourceSchema>;

export const ContainerSchema = z.object({
  id: EntityIdSchema,
  ownerActorId: EntityIdSchema.nullable(),
  name: z.string().min(1),
  ignoresContentWeight: z.boolean().default(false),
  maxWeightLb: z.number().positive().nullable().default(null),
  baseWeightLb: z.number().min(0).default(0),
});
export type Container = z.infer<typeof ContainerSchema>;

export const InventoryItemSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  ownerActorId: EntityIdSchema.nullable(),
  containerId: EntityIdSchema.nullable().default(null),
  equippedSlot: z.string().nullable().default(null),
  quantity: z.number().int().min(0).default(1),
  charges: z.number().int().min(0).nullable().default(null),
  maxCharges: z.number().int().min(0).nullable().default(null),
  weightEachLb: z.number().min(0).default(0),
  valueGp: z.number().min(0).default(0),
  identified: z.boolean().default(true),
  compendiumSlug: z.string().nullable().default(null),
});
export type InventoryItem = z.infer<typeof InventoryItemSchema>;

export const ActorSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  kind: ActorKindSchema,
  ownerActorId: EntityIdSchema.nullable().default(null),
  size: Pf1eSizeSchema.default('Medium'),
  visionMode: VisionModeSchema.default('normal'),
  darkvisionFt: z.number().int().min(0).default(0),
  hpCurrent: z.number().int(),
  hpMax: z.number().int().positive(),
  abilities: AbilityScoresSchema,
  oppositionSchools: z.array(z.string()).default([]),
  trackedResources: z.array(TrackedResourceSchema).default([]),
  avatarAssetId: EntityIdSchema.nullable().default(null),
  visibility: VisibilityScopeSchema.default('party'),
});
export type Actor = z.infer<typeof ActorSchema>;

export const TokenSchema = z.object({
  id: EntityIdSchema,
  sceneId: EntityIdSchema,
  actorId: EntityIdSchema,
  label: z.string().min(1),
  x: z.number(),
  y: z.number(),
  elevationFt: z.number().default(0),
  sizeSquares: z.number().positive().default(1),
  rotationDeg: z.number().default(0),
  playerControl: z.boolean().default(false),
  visibility: VisibilityScopeSchema.default('party'),
});
export type Token = z.infer<typeof TokenSchema>;

export const NpcAttitudeSchema = z.enum([
  'hostile',
  'unfriendly',
  'indifferent',
  'friendly',
  'helpful',
]);
export type NpcAttitude = z.infer<typeof NpcAttitudeSchema>;

export const NpcDossierSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  actorId: EntityIdSchema.nullable().default(null),
  factionId: EntityIdSchema.nullable().default(null),
  attitude: NpcAttitudeSchema.default('indifferent'),
  voiceProfileId: z.string().nullable().default(null),
  publicSummary: z.string().default(''),
  gmSecrets: z.string().default(''),
  visibility: VisibilityScopeSchema.default('party'),
});
export type NpcDossier = z.infer<typeof NpcDossierSchema>;

export const QuestStatusSchema = z.enum([
  'known',
  'started',
  'unresolved',
  'recurring',
  'on_hold',
  'completed',
  'failed',
  'abandoned',
]);
export type QuestStatus = z.infer<typeof QuestStatusSchema>;

export const QuestSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  title: z.string().min(1),
  status: QuestStatusSchema.default('known'),
  summary: z.string().default(''),
  linkedSiteId: EntityIdSchema.nullable().default(null),
  linkedNpcIds: z.array(EntityIdSchema).default([]),
  visibility: VisibilityScopeSchema.default('party'),
});
export type Quest = z.infer<typeof QuestSchema>;

export const FactionClockSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  factionName: z.string().min(1),
  title: z.string().min(1),
  filledSegments: z.number().int().min(0).default(0),
  totalSegments: z.number().int().positive().default(6),
  visibility: VisibilityScopeSchema.default('gm_only'),
});
export type FactionClock = z.infer<typeof FactionClockSchema>;
