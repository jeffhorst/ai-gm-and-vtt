import { randomUUID } from 'node:crypto';
import { CommandPayloadSchemas } from '@aigm/domain';
import { TravelOptionsSchema, planTravel } from '@aigm/rules-pf1e';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service.js';
import type { CommandEngine } from '../engine/command-engine.js';
import type { CampaignMemoryService, MemoryEntityType } from '../memory/campaign-memory-service.js';
import { campaignAccess } from './auth-routes.js';

const CompactBodySchema = z.object({
  title: z.string().min(1).max(160).optional(),
  fromSeq: z.number().int().positive().optional(),
  toSeq: z.number().int().positive().optional(),
  customSummary: z.string().optional(),
  visibility: z.enum(['party', 'gm_only']).default('party'),
});

const operation = { opId: z.string().min(1).max(120).optional() };
const TravelBodySchema = TravelOptionsSchema.extend(operation);
const RestBodySchema = CommandPayloadSchemas['party.rest'].extend(operation);

export function registerMemoryAndOverlandRoutes(params: {
  app: FastifyInstance;
  auth: AuthService;
  engine: CommandEngine;
  memory: CampaignMemoryService;
  allowSoloFallback: boolean;
}): void {
  const { app, auth, engine, memory, allowSoloFallback } = params;

  const resolveViewer = campaignAccess(auth, allowSoloFallback);

  app.get<{
    Params: { campaignId: string };
    Querystring: {
      q?: string;
      entityType?: MemoryEntityType;
      limit?: string;
      viewAs?: string;
      actorId?: string;
    };
  }>('/api/campaigns/:campaignId/memory/search', async (req, reply) => {
    const ctx = resolveViewer(req, req.params.campaignId, req.query);
    if (!ctx) return reply.code(403).send({ error: 'Access denied to campaign.' });

    const hits = memory.searchMemory({
      campaignId: req.params.campaignId,
      query: req.query.q ?? '',
      viewer: ctx.viewer,
      entityType: req.query.entityType,
      limit: req.query.limit ? Number(req.query.limit) : 12,
    });
    return reply.send({ count: hits.length, hits });
  });

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/memory/compact',
    async (req, reply) => {
      const ctx = resolveViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for chapter compaction.' });
      }
      const parsed = CompactBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const outcome = memory.compactChapter({
        campaignId: req.params.campaignId,
        gmUserId: ctx.user.id,
        ...parsed.data,
      });
      return reply.code(201).send(outcome);
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/overland/travel',
    async (req, reply) => {
      const ctx = resolveViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for overland hex travel.' });
      }
      const parsed = TravelBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const { opId = randomUUID(), ...input } = parsed.data;
      const { campaignId } = req.params;
      const receipt = engine.resolveOnce(
        campaignId,
        opId,
        { userId: ctx.user.id, kind: 'travel', input },
        () => {
          const plan = planTravel(engine.getCampaignState(campaignId, ctx.viewer), input);
          if (!plan)
            throw Object.assign(new Error(`Atlas hex not found: ${input.targetHexId}`), {
              statusCode: 404,
            });
          const common = {
            campaignId,
            issuedBy: { userId: ctx.user.id, role: 'gm' as const, actorId: null },
            issuedAt: new Date().toISOString(),
          };
          const { event } = engine.dispatch({
            ...common,
            opId,
            commandId: randomUUID(),
            type: 'atlas.upsert_hex',
            payload: plan.move,
          });
          if (plan.clock)
            engine.dispatch({
              ...common,
              opId: `${opId}:clock`,
              commandId: randomUUID(),
              type: 'faction.advance_clock',
              payload: plan.clock,
            });

          return { travel: plan.travel, event };
        },
      );
      return reply.send({ ...receipt, state: engine.getCampaignState(campaignId, ctx.viewer) });
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/overland/rest',
    async (req, reply) => {
      const ctx = resolveViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for party rest.' });
      }
      const parsed = RestBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const { opId = randomUUID(), ...input } = parsed.data;
      const { campaignId } = req.params;
      const event = engine.resolveOnce(
        campaignId,
        opId,
        { userId: ctx.user.id, kind: 'rest', input },
        () =>
          engine.dispatch({
            commandId: randomUUID(),
            opId,
            campaignId,
            type: 'party.rest',
            payload: input,
            issuedBy: { userId: ctx.user.id, role: 'gm', actorId: null },
            issuedAt: new Date().toISOString(),
          }).event,
      );
      return reply.send({ event, state: engine.getCampaignState(campaignId, ctx.viewer) });
    },
  );
}
