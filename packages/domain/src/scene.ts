import { z } from 'zod';
import { EntityIdSchema, IsoTimestampSchema, VisibilityScopeSchema } from './ids.js';

export const GridTypeSchema = z.enum(['square', 'hex']);
export type GridType = z.infer<typeof GridTypeSchema>;

export const DiagonalRuleModeSchema = z.enum(['5-10-5', '1-1-1', 'euclidean']);
export type DiagonalRuleMode = z.infer<typeof DiagonalRuleModeSchema>;

export const GridStateSchema = z.object({
  type: GridTypeSchema.default('square'),
  cellSizePx: z.number().positive().default(70),
  offsetX: z.number().default(0),
  offsetY: z.number().default(0),
  feetPerCell: z.number().positive().default(5),
  diagonalRule: DiagonalRuleModeSchema.default('5-10-5'),
  visible: z.boolean().default(true),
  color: z.string().default('#ffffff'),
  opacity: z.number().min(0).max(1).default(0.25),
});
export type GridState = z.infer<typeof GridStateSchema>;

export const WallSegmentSchema = z.object({
  id: EntityIdSchema,
  type: z.enum(['wall', 'door']),
  x1: z.number(),
  y1: z.number(),
  x2: z.number(),
  y2: z.number(),
  open: z.boolean().default(false),
  locked: z.boolean().default(false),
  secret: z.boolean().default(false),
  revealed: z.boolean().default(false),
});
export type WallSegment = z.infer<typeof WallSegmentSchema>;

export const AmbientLightLevelSchema = z.enum(['bright', 'normal', 'dim', 'darkness']);
export type AmbientLightLevel = z.infer<typeof AmbientLightLevelSchema>;

export const VisionModeSchema = z.enum(['normal', 'low-light', 'darkvision']);
export type VisionMode = z.infer<typeof VisionModeSchema>;

export const LightKindSchema = z.enum(['mundane', 'light-spell', 'darkness-spell']);
export type LightKind = z.infer<typeof LightKindSchema>;

export const LightSourceSchema = z.object({
  id: EntityIdSchema,
  name: z.string().min(1),
  kind: LightKindSchema,
  spellLevel: z.number().int().min(0).max(9).default(0),
  x: z.number(),
  y: z.number(),
  attachedTokenId: EntityIdSchema.nullable().default(null),
  enabled: z.boolean().default(true),
  innerRadiusFt: z.number().min(0),
  outerRadiusFt: z.number().min(0),
  color: z.string().default('#ffb347'),
});
export type LightSource = z.infer<typeof LightSourceSchema>;

export const PaintAnnotationSchema = z.object({
  id: EntityIdSchema,
  kind: z.enum(['brush', 'line', 'rect', 'ellipse', 'text']),
  points: z.array(z.object({ x: z.number(), y: z.number() })).default([]),
  x: z.number().default(0),
  y: z.number().default(0),
  w: z.number().default(0),
  h: z.number().default(0),
  text: z.string().default(''),
  color: z.string().default('#f59e0b'),
  opacity: z.number().min(0).max(1).default(0.85),
  strokeWidth: z.number().positive().default(3),
  rotationDeg: z.number().default(0),
  visibility: VisibilityScopeSchema.default('party'),
});
export type PaintAnnotation = z.infer<typeof PaintAnnotationSchema>;

export const FogOpSchema = z.object({
  id: EntityIdSchema,
  mode: z.enum(['reveal', 'hide']),
  shape: z.enum(['rect', 'circle', 'poly', 'all']),
  x: z.number().default(0),
  y: z.number().default(0),
  w: z.number().default(0),
  h: z.number().default(0),
  radius: z.number().default(0),
  points: z.array(z.object({ x: z.number(), y: z.number() })).default([]),
});
export type FogOp = z.infer<typeof FogOpSchema>;

export const MapPinSchema = z.object({
  id: EntityIdSchema,
  label: z.string().min(1),
  x: z.number(),
  y: z.number(),
  icon: z.string().default('pin'),
  notes: z.string().default(''),
  linkedQuestId: EntityIdSchema.nullable().default(null),
  linkedNpcId: EntityIdSchema.nullable().default(null),
  linkedSceneId: EntityIdSchema.nullable().default(null),
  visibility: VisibilityScopeSchema.default('party'),
});
export type MapPin = z.infer<typeof MapPinSchema>;

export const MapAssetSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  mimeType: z.string().min(1),
  widthPx: z.number().int().positive().nullable().default(null),
  heightPx: z.number().int().positive().nullable().default(null),
  sizeBytes: z.number().int().nonnegative(),
  createdAt: IsoTimestampSchema,
});
export type MapAsset = z.infer<typeof MapAssetSchema>;

export const FloorSchema = z.object({
  x: z.number().int().nonnegative(),
  y: z.number().int().nonnegative(),
  w: z.number().int().positive(),
  h: z.number().int().positive(),
  color: z.string().regex(/^#[\da-f]{6}$/i),
});
export const Scene2DSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  floors: z.array(FloorSchema).max(500).optional(),
  mapAssetId: EntityIdSchema.nullable().default(null),
  widthPx: z.number().positive().default(1400),
  heightPx: z.number().positive().default(1000),
  grid: GridStateSchema,
  ambientLight: AmbientLightLevelSchema.default('normal'),
  lightingEnabled: z.boolean().default(true),
  fogEnabled: z.boolean().default(true),
  fogOps: z.array(FogOpSchema).default([]),
  walls: z.array(WallSegmentSchema).default([]),
  lights: z.array(LightSourceSchema).default([]),
  paintAnnotations: z.array(PaintAnnotationSchema).default([]),
  pins: z.array(MapPinSchema).default([]),
});
export type Scene2D = z.infer<typeof Scene2DSchema>;

export const AtlasSiteIconSchema = z.enum([
  'post',
  'camp',
  'fort',
  'tree',
  'mine',
  'leaf',
  'passage',
  'ruin',
  'town',
]);
export type AtlasSiteIcon = z.infer<typeof AtlasSiteIconSchema>;

export const AtlasHexSiteSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  q: z.number().int(),
  r: z.number().int(),
  terrain: z.string().min(1),
  icon: AtlasSiteIconSchema.default('passage'),
  surveyed: z.boolean().default(false),
  linkedSceneId: EntityIdSchema.nullable().default(null),
  notes: z.string().default(''),
  history: z.array(z.string()).default([]),
  visibility: VisibilityScopeSchema.default('party'),
});
export type AtlasHexSite = z.infer<typeof AtlasHexSiteSchema>;

export const AtlasRouteStopSchema = z.object({
  id: EntityIdSchema,
  siteId: EntityIdSchema,
  position: z.string().default(''),
  arrivedAt: IsoTimestampSchema,
});
export type AtlasRouteStop = z.infer<typeof AtlasRouteStopSchema>;

export const BlueprintTokenSeedSchema = z.object({
  label: z.string().min(1),
  actorId: EntityIdSchema.nullable().default(null),
  compendiumSlug: z.string().nullable().default(null),
  x: z.number(),
  y: z.number(),
  elevationFt: z.number().default(0),
  sizeSquares: z.number().positive().default(1),
  visibility: VisibilityScopeSchema.default('gm_only'),
});
export type BlueprintTokenSeed = z.infer<typeof BlueprintTokenSeedSchema>;

export const EncounterBlueprintSchema = z.object({
  id: EntityIdSchema,
  campaignId: EntityIdSchema,
  name: z.string().min(1),
  mapAssetId: EntityIdSchema.nullable().default(null),
  grid: GridStateSchema,
  ambientLight: AmbientLightLevelSchema.default('normal'),
  fogEnabled: z.boolean().default(true),
  fogOps: z.array(FogOpSchema).default([]),
  walls: z.array(WallSegmentSchema).default([]),
  lights: z.array(LightSourceSchema).default([]),
  tokenSeeds: z.array(BlueprintTokenSeedSchema).default([]),
  notes: z.string().default(''),
  visibility: VisibilityScopeSchema.default('gm_only'),
});
export type EncounterBlueprint = z.infer<typeof EncounterBlueprintSchema>;
