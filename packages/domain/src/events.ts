import { z } from 'zod';
import {
  EntityIdSchema,
  IsoTimestampSchema,
  UiAttentionSchema,
  ViewerRoleSchema,
  VisibilityScopeSchema,
} from './ids.js';

export const CommandEnvelopeSchema = z.object({
  commandId: EntityIdSchema,
  opId: EntityIdSchema,
  campaignId: EntityIdSchema,
  type: z.string().min(1),
  payload: z.record(z.unknown()),
  issuedBy: z.object({
    userId: EntityIdSchema,
    role: ViewerRoleSchema,
    actorId: EntityIdSchema.nullable().default(null),
    actorIds: z.array(EntityIdSchema).optional(),
  }),
  issuedAt: IsoTimestampSchema,
});
export type CommandEnvelope = z.infer<typeof CommandEnvelopeSchema>;

export const DomainEventSchema = z.object({
  eventId: EntityIdSchema,
  seq: z.number().int().positive(),
  opId: EntityIdSchema,
  campaignId: EntityIdSchema,
  type: z.string().min(1),
  payload: z.record(z.unknown()),
  visibility: VisibilityScopeSchema.default('party'),
  uiAttention: UiAttentionSchema.optional(),
  occurredAt: IsoTimestampSchema,
  origin: z.enum(['ai', 'seed', 'table']).optional(),
});
export type DomainEvent = z.infer<typeof DomainEventSchema>;

export const RollModeSchema = z.enum(['digital', 'physical']);
export type RollMode = z.infer<typeof RollModeSchema>;

export const PendingRollRequestSchema = z.object({
  attackId: EntityIdSchema.optional(),
  requestId: EntityIdSchema,
  campaignId: EntityIdSchema,
  actorId: EntityIdSchema,
  label: z.string().min(1),
  diceSides: z.array(z.number().int().positive()).min(1),
  modifierTotal: z.number().int(),
  targetDc: z.number().int().nullable().default(null),
  preferredMode: RollModeSchema.default('digital'),
  visibility: VisibilityScopeSchema.default('party'),
});
export type PendingRollRequest = z.infer<typeof PendingRollRequestSchema>;
