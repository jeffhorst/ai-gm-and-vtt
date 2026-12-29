import { randomUUID } from 'node:crypto';
import type { ViewerContext } from '@aigm/domain';
import { resolveOverlandHexTravel } from '@aigm/rules-pf1e';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service.js';
import type { CommandEngine } from '../engine/command-engine.js';
import type { CampaignMemoryService, MemoryEntityType } from '../memory/campaign-memory-service.js';
import { resolveRequestUser } from './auth-routes.js';

const CompactBodySchema = z.object({
  title: z.string().min(1).max(160).optional(),
  fromSeq: z.number().int().positive().optional(),
  toSeq: z.number().int().positive().optional(),
  customSummary: z.string().optional(),
  visibility: z.enum(['party', 'gm_only']).default('party'),
});

const TravelBodySchema = z.object({
  targetHexId: z.string().min(1),
  hexMiles: z.number().positive().default(12),
  partySpeedFt: z.number().positive().optional(),
  forage: z.boolean().default(false),
  leadActorId: z.string().optional(),
  markSurveyed: z.boolean().default(true),
  advanceClockId: z.string().optional(),
});

const RestBodySchema = z.object({
  hours: z.number().int().min(1).max(72).default(8),
  restoreSpells: z.boolean().default(true),
  restoreResources: z.boolean().default(true),
  actorIds: z.array(z.string().min(1)).optional(),
  note: z.string().default(''),
});

export function registerMemoryAndOverlandRoutes(params: {
  app: FastifyInstance;
  auth: AuthService;
  engine: CommandEngine;
  memory: CampaignMemoryService;
  allowSoloFallback: boolean;
}): void {
  const { app, auth, engine, memory, allowSoloFallback } = params;

  function resolveViewer(
    req: Parameters<typeof resolveRequestUser>[0],
    campaignId: string,
    viewAs?: string,
    actorId?: string,
  ): { userId: string; viewer: ViewerContext } | null {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return null;
    const base = auth.getViewerContext(campaignId, user.id);
    if (!base) return null;
    if (base.role === 'gm' && viewAs === 'player') {
      return {
        userId: user.id,
        viewer: { userId: user.id, role: 'player', actorIds: actorId ? [actorId] : [] },
      };
    }
    return { userId: user.id, viewer: base };
  }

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
    const ctx = resolveViewer(req, req.params.campaignId, req.query.viewAs, req.query.actorId);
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
        gmUserId: ctx.userId,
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

      const state = engine.getCampaignState(req.params.campaignId, ctx.viewer);
      const toHex = state.atlasHexes[parsed.data.targetHexId];
      if (!toHex) {
        return reply.code(404).send({ error: `Atlas hex not found: ${parsed.data.targetHexId}` });
      }
      const lastStop =
        state.atlasRoutes.length > 0 ? state.atlasRoutes[state.atlasRoutes.length - 1] : undefined;
      const fromHex = lastStop ? (state.atlasHexes[lastStop.siteId] ?? null) : null;

      const partyActors = Object.values(state.actors).filter((a) =>
        ['pc', 'companion', 'minion'].includes(a.kind),
      );
      const leadActor =
        (parsed.data.leadActorId ? state.actors[parsed.data.leadActorId] : null) ??
        partyActors.find((a) => a.kind === 'pc') ??
        null;
      const inferredSpeed =
        parsed.data.partySpeedFt ??
        (partyActors.length > 0 ? Math.max(...partyActors.map((a) => a.speedFt)) : 30);

      const travel = resolveOverlandHexTravel({
        fromHex,
        toHex,
        hexMiles: parsed.data.hexMiles,
        partySpeedFt: inferredSpeed,
        forage: parsed.data.forage,
        leadActor,
      });

      const nowIso = new Date().toISOString();
      const issuedBy = { userId: ctx.userId, role: 'gm' as const, actorId: null };

      const hexReceipt = engine.dispatch({
        commandId: `cmd-${randomUUID().slice(0, 10)}`,
        opId: `travel-${Date.now()}-${randomUUID().slice(0, 5)}`,
        campaignId: req.params.campaignId,
        type: 'atlas.upsert_hex',
        payload: {
          movePartyHere: true,
          position: `${toHex.q},${toHex.r}`,
          hex: {
            ...toHex,
            surveyed: parsed.data.markSurveyed ? true : toHex.surveyed,
            history: [...toHex.history, travel.summary],
          },
        },
        issuedBy,
        issuedAt: nowIso,
      });

      if (parsed.data.advanceClockId && state.factions[parsed.data.advanceClockId]) {
        engine.dispatch({
          commandId: `cmd-${randomUUID().slice(0, 10)}`,
          opId: `travel-clk-${Date.now()}-${randomUUID().slice(0, 5)}`,
          campaignId: req.params.campaignId,
          type: 'faction.advance_clock',
          payload: { clockId: parsed.data.advanceClockId, delta: 1 },
          issuedBy,
          issuedAt: nowIso,
        });
      }

      const finalState = engine.getCampaignState(req.params.campaignId, ctx.viewer);
      memory.reindexCampaign(req.params.campaignId, finalState);

      return reply.send({
        travel,
        event: hexReceipt.event,
        state: finalState,
      });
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

      const receipt = engine.dispatch({
        commandId: `cmd-${randomUUID().slice(0, 10)}`,
        opId: `rest-${Date.now()}-${randomUUID().slice(0, 5)}`,
        campaignId: req.params.campaignId,
        type: 'party.rest',
        payload: parsed.data,
        issuedBy: { userId: ctx.userId, role: 'gm', actorId: null },
        issuedAt: new Date().toISOString(),
      });

      return reply.send({
        event: receipt.event,
        state: receipt.state,
      });
    },
  );
}
