import { z } from 'zod';

export const EntityIdSchema = z.string().min(1).max(128);
export type EntityId = z.infer<typeof EntityIdSchema>;

export const IsoTimestampSchema = z.string().datetime();
export type IsoTimestamp = z.infer<typeof IsoTimestampSchema>;

export const ViewerRoleSchema = z.enum(['gm', 'player']);
export type ViewerRole = z.infer<typeof ViewerRoleSchema>;

/**
 * Strict visibility scope enforced server-side on every entity, secret door,
 * hidden token, lore fact, and private whisper channel (e.g., Dexter's Pale Signet).
 */
export const VisibilityScopeSchema = z.union([
  z.literal('gm_only'),
  z.literal('party'),
  z.string().regex(/^actor:[a-zA-Z0-9_-]+$/, 'Actor scope must match actor:<id>'),
]);
export type VisibilityScope = z.infer<typeof VisibilityScopeSchema>;

export const UiAttentionDomainSchema = z.enum([
  'map',
  'atlas',
  'quests',
  'npcs',
  'character',
  'party_gear',
  'chronicle',
  'combat',
]);
export type UiAttentionDomain = z.infer<typeof UiAttentionDomainSchema>;

export const UiAttentionSchema = z.object({
  domains: z.array(UiAttentionDomainSchema).min(1),
  entityId: EntityIdSchema.optional(),
  summary: z.string().min(1).max(280),
  severity: z.enum(['info', 'highlight', 'urgent']).default('info'),
});
export type UiAttention = z.infer<typeof UiAttentionSchema>;
