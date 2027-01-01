import { z } from 'zod';
import { EntityIdSchema, IsoTimestampSchema, VisibilityScopeSchema } from './ids.js';
import { VisionModeSchema } from './scene.js';
import { SpeechSchema, VoiceCastSchema } from './voices.js';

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

export const CurrencyPurseSchema = z.object({
  pp: z.number().int().min(0).default(0),
  gp: z.number().int().min(0).default(0),
  sp: z.number().int().min(0).default(0),
  cp: z.number().int().min(0).default(0),
});
export type CurrencyPurse = z.infer<typeof CurrencyPurseSchema>;

export const ArmorClassSummarySchema = z.object({
  normal: z.number().int().default(10),
  touch: z.number().int().default(10),
  flatFooted: z.number().int().default(10),
});
export type ArmorClassSummary = z.infer<typeof ArmorClassSummarySchema>;

const SaveComponentsSchema = z.object({
  class: z.number().int(),
  ability: z.number().int(),
  resistance: z.number().int(),
});

export const SavingThrowsSchema = z.object({
  components: z
    .object({
      fort: SaveComponentsSchema.optional(),
      ref: SaveComponentsSchema.optional(),
      will: SaveComponentsSchema.optional(),
    })
    .optional(),
  fort: z.number().int().default(0),
  ref: z.number().int().default(0),
  will: z.number().int().default(0),
  notes: z.array(z.string()).default([]),
});
export type SavingThrows = z.infer<typeof SavingThrowsSchema>;

export const SheetModifierTargetSchema = z.enum([
  'hp_max',
  'str',
  'dex',
  'con',
  'int',
  'wis',
  'cha',
  'ac',
  'fort',
  'ref',
  'will',
  'all_saves',
  'initiative',
  'bab',
  'cmb',
  'cmd',
]);
export type SheetModifierTarget = z.infer<typeof SheetModifierTargetSchema>;

export const SheetModifierSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  target: SheetModifierTargetSchema,
  value: z.number().int(),
  bonusType: z.string().default('untyped'),
  enabled: z.boolean().default(true),
});
export type SheetModifier = z.infer<typeof SheetModifierSchema>;

export const AttackModifierSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  attackBonus: z.number().int().default(0),
  damageBonus: z.number().int().default(0),
  damageDice: z.string().default(''),
  damageType: z.string().default(''),
  bonusType: z.string().default('untyped'),
  multipliesOnCrit: z.boolean().default(false),
  appliesTo: z.enum(['all', 'melee', 'ranged']).default('all'),
  enabled: z.boolean().default(true),
});
export type AttackModifier = z.infer<typeof AttackModifierSchema>;

export const AttackEntrySchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  kind: z.enum(['melee', 'ranged', 'special']).default('melee'),
  attackBonus: z.string().default('+0'),
  damage: z.string().default('1d4'),
  crit: z.string().default('20/x2'),
  damageType: z.string().default(''),
  hidden: z.boolean().optional(),
  ammunition: z
    .object({
      name: z.string().trim().min(1),
      preferredContainerId: EntityIdSchema.optional(),
    })
    .optional(),
  modifiers: z.array(AttackModifierSchema).optional(),
});
export type AttackEntry = z.infer<typeof AttackEntrySchema>;

export const AbilityFeatureSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(''),
  level: z.number().int().positive().default(1),
  source: z.string().optional(),
});
export type AbilityFeature = z.infer<typeof AbilityFeatureSchema>;

export const SkillEntrySchema = z.object({
  name: z.string().min(1),
  total: z.number().int(),
  ranks: z.number().int().min(0).default(0),
  ability: z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']).default('int'),
  classSkill: z.boolean().default(false),
  armorCheckPenalty: z.number().int().nonpositive().optional(),
  abilityBonus: z.number().int().optional(),
  situational: z.string().default(''),
});
export type SkillEntry = z.infer<typeof SkillEntrySchema>;

export const SpellEntrySchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  level: z.number().int().min(0).max(9),
  school: z.string().default(''),
  saveDc: z.number().int().nullable().default(null),
  saveText: z.string().default(''),
  spellResistance: z.string().default(''),
  castingTime: z.string().default('1 standard action'),
  range: z.string().default(''),
  duration: z.string().default(''),
  castsLeft: z.number().int().min(0).default(1),
  unlimited: z.boolean().default(false),
  compendiumSlug: z.string().nullable().default(null),
});
export type SpellEntry = z.infer<typeof SpellEntrySchema>;

export const SpellbookSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  pagesMax: z.number().int().positive().default(100),
  notes: z.string().default(''),
  spells: z.array(SpellEntrySchema).default([]),
});
export type Spellbook = z.infer<typeof SpellbookSchema>;

export const ActiveConditionSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  remainingRounds: z.number().int().positive().nullable().default(null),
  source: z.string().default(''),
});
export type ActiveCondition = z.infer<typeof ActiveConditionSchema>;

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
  parentContainerId: EntityIdSchema.nullable().default(null),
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
  isMagic: z.boolean().default(false),
  compendiumSlug: z.string().nullable().default(null),
  notes: z.string().default(''),
});
export type InventoryItem = z.infer<typeof InventoryItemSchema>;

export const LootDropSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  sceneId: EntityIdSchema.nullable().default(null),
  title: z.string().min(1),
  currency: CurrencyPurseSchema.default({}),
  items: z.array(InventoryItemSchema).default([]),
  claimed: z.boolean().default(false),
  visibility: VisibilityScopeSchema.default('party'),
  createdAt: IsoTimestampSchema,
});
export type LootDrop = z.infer<typeof LootDropSchema>;

export const ActorSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  kind: ActorKindSchema,
  ownerActorId: EntityIdSchema.nullable().default(null),
  race: z.string().default(''),
  personal: z
    .object({
      gender: z.string().optional(),
      age: z.string().optional(),
      height: z.string().optional(),
      weight: z.string().optional(),
      hair: z.string().optional(),
      skin: z.string().optional(),
      eyes: z.string().optional(),
    })
    .optional(),
  alignment: z.string().default('N'),
  deity: z.string().optional(),
  classSummary: z.string().default(''),
  level: z.number().int().min(0).default(1),
  size: Pf1eSizeSchema.default('Medium'),
  visionMode: VisionModeSchema.default('normal'),
  darkvisionFt: z.number().int().min(0).default(0),
  speedFt: z.number().int().min(0).default(30),
  hpCurrent: z.number().int(),
  hpMax: z.number().int().positive(),
  hpTemp: z.number().int().nonnegative().optional(),
  hpRolls: z
    .array(
      z.object({
        level: z.number().int().positive(),
        roll: z.number().int().positive(),
        favoredHp: z.number().int().nonnegative().optional(),
      }),
    )
    .optional(),
  ac: ArmorClassSummarySchema.default({}),
  saves: SavingThrowsSchema.default({}),
  bab: z.number().int().default(0),
  cmb: z.number().int().default(0),
  cmd: z.number().int().default(10),
  initiativeMod: z.number().int().default(0),
  casterLevel: z.number().int().min(0).default(0),
  concentrationMod: z.number().int().default(0),
  abilities: AbilityScoresSchema,
  baseAbilities: AbilityScoresSchema.partial().optional(),
  racialAbilityChoice: AbilityScoresSchema.keyof().optional(),
  attacks: z.array(AttackEntrySchema).default([]),
  combatModifiers: z.array(AttackModifierSchema).optional(),
  sheetModifiers: z.array(SheetModifierSchema).optional(),
  skills: z.array(SkillEntrySchema).default([]),
  feats: z.array(z.string()).default([]),
  featDescriptions: z.record(z.string()).optional(),
  featLevels: z.record(z.number().int().positive()).optional(),
  traits: z.array(z.string()).default([]),
  traitDescriptions: z.record(z.string()).optional(),
  traitLevels: z.record(z.number().int().positive()).optional(),
  languages: z.array(z.string()).default([]),
  classAbilities: z.array(AbilityFeatureSchema).optional(),
  racialAbilities: z.array(AbilityFeatureSchema).optional(),
  excludedRacialAbilities: z.array(z.string()).optional(),
  specialAbilities: z.array(z.string()).default([]),
  specialAbilityDetails: z.array(AbilityFeatureSchema).optional(),
  oppositionSchools: z.array(z.string()).default([]),
  spellsPrepared: z.array(SpellEntrySchema).default([]),
  spellsKnown: z.array(SpellEntrySchema).default([]),
  spellbooks: z.array(SpellbookSchema).optional(),
  trackedResources: z.array(TrackedResourceSchema).default([]),
  conditions: z.array(ActiveConditionSchema).default([]),
  currency: CurrencyPurseSchema.default({}),
  bio: z.string().default(''),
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

export const NpcHistoryEntrySchema = z.object({
  id: EntityIdSchema,
  text: z.string().min(1),
  visibility: VisibilityScopeSchema.default('party'),
  occurredAt: IsoTimestampSchema,
});
export type NpcHistoryEntry = z.infer<typeof NpcHistoryEntrySchema>;

export const NpcDossierSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  actorId: EntityIdSchema.nullable().default(null),
  factionId: EntityIdSchema.nullable().default(null),
  locationSiteId: EntityIdSchema.nullable().default(null),
  attitude: NpcAttitudeSchema.default('indifferent'),
  cast: VoiceCastSchema.optional(),
  voiceProfileId: z.string().nullable().default(null),
  publicSummary: z.string().default(''),
  gmSecrets: z.string().default(''),
  history: z.array(NpcHistoryEntrySchema).default([]),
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

export const QuestObjectiveSchema = z.object({
  id: EntityIdSchema,
  text: z.string().min(1),
  completed: z.boolean().default(false),
});
export type QuestObjective = z.infer<typeof QuestObjectiveSchema>;

export const QuestSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  title: z.string().min(1),
  status: QuestStatusSchema.default('known'),
  summary: z.string().default(''),
  objectives: z.array(QuestObjectiveSchema).default([]),
  linkedSiteId: EntityIdSchema.nullable().default(null),
  linkedNpcIds: z.array(EntityIdSchema).default([]),
  visibility: VisibilityScopeSchema.default('party'),
  updatedAt: IsoTimestampSchema.optional(),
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

export const CombatantSchema = z.object({
  id: EntityIdSchema,
  actorId: EntityIdSchema,
  tokenId: EntityIdSchema.nullable().default(null),
  name: z.string().min(1),
  initiative: z.number(),
  tieBreaker: z.number().default(0),
  visibility: VisibilityScopeSchema.default('party'),
});
export type Combatant = z.infer<typeof CombatantSchema>;

export const CombatEncounterSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  sceneId: EntityIdSchema,
  active: z.boolean().default(true),
  round: z.number().int().min(1).default(1),
  turnIndex: z.number().int().min(0).default(0),
  combatants: z.array(CombatantSchema).default([]),
});
export type CombatEncounter = z.infer<typeof CombatEncounterSchema>;

export const JournalEntrySchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  title: z.string().min(1),
  kind: z.enum(['handout', 'note', 'lore', 'chronicle']).default('note'),
  content: z.string().default(''),
  folder: z.string().default(''),
  tags: z.array(z.string()).default([]),
  contextEnabled: z.boolean().default(true),
  revealed: z.boolean().default(true),
  visibility: VisibilityScopeSchema.default('party'),
  updatedAt: IsoTimestampSchema,
});
export type JournalEntry = z.infer<typeof JournalEntrySchema>;

export const ChapterSummarySchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  title: z.string().min(1),
  fromSeq: z.number().int().positive(),
  toSeq: z.number().int().positive(),
  summary: z.string().min(1),
  visibility: VisibilityScopeSchema.default('party'),
  createdAt: IsoTimestampSchema,
});
export type ChapterSummary = z.infer<typeof ChapterSummarySchema>;

export const MessageChannelSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  kind: z.enum(['public', 'gm', 'whisper', 'relic']).default('public'),
  visibility: VisibilityScopeSchema.default('party'),
});
export type MessageChannel = z.infer<typeof MessageChannelSchema>;

export const ChatMessageSchema = z.object({
  speech: SpeechSchema.optional(),
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  channelId: EntityIdSchema,
  senderName: z.string().min(1),
  senderActorId: EntityIdSchema.nullable().default(null),
  body: z.string().min(1),
  visibility: VisibilityScopeSchema.default('party'),
  createdAt: IsoTimestampSchema,
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;
