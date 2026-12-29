import { randomUUID } from 'node:crypto';
import {
  type ViewerContext,
  ViewerRoleSchema,
  projectCampaignForViewer,
  projectEventForViewer,
} from '@aigm/domain';
import { monsterBlueprintToActor } from '@aigm/rules-pf1e';
import { importHeroLabPor } from '@aigm/rules-pf1e/por';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service.js';
import { seedRoadsideAmbushDemo } from '../cli/seed-demo-logic.js';
import type { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';
import type { CampaignExportBundle, CommandEngine } from '../engine/command-engine.js';
import { resolveRequestUser } from './auth-routes.js';

const CreateCampaignSchema = z.object({
  id: z.string().min(1).max(64).optional(),
  name: z.string().min(1).max(120),
});

const AssignMemberSchema = z.object({
  userId: z.string().min(1),
  role: ViewerRoleSchema,
  actorIds: z.array(z.string().min(1)).default([]),
});

const DispatchBodySchema = z.object({
  commandId: z.string().min(1).optional(),
  opId: z.string().min(1),
  type: z.string().min(1),
  payload: z.record(z.unknown()),
});

const PorImportBodySchema = z.object({
  porBase64: z.string().min(1),
  avatarBase64: z.string().optional(),
  avatarMimeType: z.string().default('image/jpeg'),
  avatarFilename: z.string().default('avatar.jpg'),
  backgroundText: z.string().default(''),
});

const MapUploadBodySchema = z.object({
  name: z.string().min(1),
  mimeType: z.string().min(1),
  dataBase64: z.string().min(1),
  widthPx: z.number().int().positive().nullable().optional(),
  heightPx: z.number().int().positive().nullable().optional(),
});

const SpawnMonsterBodySchema = z.object({
  opId: z.string().min(1),
  compendiumSlug: z.string().min(1),
  sceneId: z.string().min(1),
  x: z.number(),
  y: z.number(),
  label: z.string().optional(),
  visibility: z.enum(['gm_only', 'party']).default('party'),
});

export function registerCampaignRoutes(params: {
  app: FastifyInstance;
  auth: AuthService;
  engine: CommandEngine;
  compendium: Pf1eCompendiumService;
  allowSoloFallback: boolean;
}): void {
  const { app, auth, engine, compendium, allowSoloFallback } = params;

  function requireViewer(
    req: Parameters<typeof resolveRequestUser>[0],
    campaignId: string,
  ): { user: NonNullable<ReturnType<typeof resolveRequestUser>>; viewer: ViewerContext } | null {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return null;
    const viewer = auth.getViewerContext(campaignId, user.id);
    if (!viewer) return null;
    return { user, viewer };
  }

  app.get('/api/campaigns', async (req, reply) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return reply.code(401).send({ error: 'Unauthorized.' });
    return reply.send({ campaigns: engine.listCampaigns() });
  });

  app.post('/api/campaigns', async (req, reply) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return reply.code(401).send({ error: 'Unauthorized.' });
    const parsed = CreateCampaignSchema.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

    const state = engine.createCampaign({
      id: parsed.data.id,
      name: parsed.data.name,
      ownerUserId: user.id,
    });
    return reply.code(201).send({ state });
  });

  app.post('/api/campaigns/seed-demo', async (req, reply) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return reply.code(401).send({ error: 'Unauthorized.' });
    const result = seedRoadsideAmbushDemo({
      engine,
      compendium,
      ownerUserId: user.id,
    });
    return reply.code(201).send(result);
  });

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/members',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const parsed = AssignMemberSchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      auth.setCampaignMember({
        campaignId: req.params.campaignId,
        userId: parsed.data.userId,
        role: parsed.data.role,
        actorIds: parsed.data.actorIds,
      });
      return reply.send({ ok: true });
    },
  );

  app.get<{
    Params: { campaignId: string };
    Querystring: { viewAs?: string; actorId?: string };
  }>('/api/campaigns/:campaignId/state', async (req, reply) => {
    const ctx = requireViewer(req, req.params.campaignId);
    if (!ctx) return reply.code(403).send({ error: 'Access denied to campaign.' });

    // GM can preview exact server-projected Player View for any PC token!
    let effectiveViewer = ctx.viewer;
    if (ctx.viewer.role === 'gm' && req.query.viewAs === 'player') {
      effectiveViewer = {
        userId: ctx.user.id,
        role: 'player',
        actorIds: req.query.actorId ? [req.query.actorId] : [],
      };
    }

    const state = engine.getCampaignState(req.params.campaignId, effectiveViewer);
    return reply.send({ state, perspective: effectiveViewer });
  });

  app.get<{ Params: { campaignId: string; id: string } }>(
    '/api/campaigns/:campaignId/modules/:id',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (ctx?.viewer.role !== 'gm') return reply.code(403).send({ error: 'GM role required.' });
      const pkg = engine.getModule(req.params.campaignId, req.params.id, ctx.viewer);
      if (!pkg) return reply.code(404).send({ error: 'Module not found.' });
      return reply.header('Cache-Control', 'no-store').send(pkg);
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/maps',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for map uploads.' });
      }
      const parsed = MapUploadBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const bytes = Buffer.from(parsed.data.dataBase64, 'base64');
      const saved = engine.saveMapAsset({
        campaignId: req.params.campaignId,
        name: parsed.data.name,
        mimeType: parsed.data.mimeType,
        bytes,
        widthPx: parsed.data.widthPx ?? null,
        heightPx: parsed.data.heightPx ?? null,
      });
      return reply.code(201).send({ assetId: saved.id, sizeBytes: saved.sizeBytes });
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/spawn-monster',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const parsed = SpawnMonsterBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const bp = compendium.getParsedMonsterBlueprint(parsed.data.compendiumSlug);
      if (!bp) {
        return reply.code(404).send({ error: `Monster not found: ${parsed.data.compendiumSlug}` });
      }

      const suffix = randomUUID().slice(0, 6);
      const actorId = `actor-m-${suffix}`;
      const tokenId = `tok-m-${suffix}`;
      const actor = {
        ...monsterBlueprintToActor(bp, {
          campaignId: req.params.campaignId,
          actorId,
          visibility: parsed.data.visibility,
        }),
        name: parsed.data.label ?? bp.name,
      };
      const issuedBy = { userId: ctx.user.id, role: 'gm' as const, actorId: null };
      const issuedAt = new Date().toISOString();

      engine.dispatch({
        commandId: `cmd-${randomUUID().slice(0, 10)}`,
        opId: `${parsed.data.opId}:actor`,
        campaignId: req.params.campaignId,
        type: 'actor.upsert',
        payload: { actor },
        issuedBy,
        issuedAt,
      });

      const tokReceipt = engine.dispatch({
        commandId: `cmd-${randomUUID().slice(0, 10)}`,
        opId: parsed.data.opId,
        campaignId: req.params.campaignId,
        type: 'token.spawn',
        payload: {
          token: {
            id: tokenId,
            sceneId: parsed.data.sceneId,
            actorId,
            label: actor.name,
            x: parsed.data.x,
            y: parsed.data.y,
            elevationFt: 0,
            sizeSquares: actor.size === 'Large' ? 2 : actor.size === 'Huge' ? 3 : 1,
            rotationDeg: 0,
            playerControl: false,
            visibility: parsed.data.visibility,
          },
        },
        issuedBy,
        issuedAt,
      });

      return reply.code(201).send({
        actorId,
        tokenId,
        event: tokReceipt.event,
        state: projectCampaignForViewer(tokReceipt.state, ctx.viewer),
      });
    },
  );

  app.get<{ Params: { campaignId: string }; Querystring: { sinceSeq?: string } }>(
    '/api/campaigns/:campaignId/events',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx) return reply.code(403).send({ error: 'Access denied to campaign.' });
      const sinceSeq = Number(req.query.sinceSeq ?? '0') || 0;
      const events = engine.getEventsSince(req.params.campaignId, sinceSeq, ctx.viewer);
      return reply.send({ events });
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/commands',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx) return reply.code(403).send({ error: 'Access denied to campaign.' });

      const parsed = DispatchBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      try {
        const receipt = engine.dispatch({
          commandId: parsed.data.commandId ?? `cmd-${randomUUID().slice(0, 10)}`,
          opId: parsed.data.opId,
          campaignId: req.params.campaignId,
          type: parsed.data.type,
          payload: parsed.data.payload,
          issuedBy: {
            userId: ctx.user.id,
            role: ctx.viewer.role,
            actorId: ctx.viewer.actorIds[0] ?? null,
          },
          issuedAt: new Date().toISOString(),
        });

        return reply.send({
          revision: receipt.revision,
          idempotentReplay: receipt.idempotentReplay,
          event: projectEventForViewer(receipt.event, ctx.viewer),
          state: projectCampaignForViewer(receipt.state, ctx.viewer),
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Command failed.';
        const status = msg.startsWith('Forbidden:') ? 403 : 400;
        return reply.code(status).send({ error: msg });
      }
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/undo',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for Undo.' });
      }
      try {
        const outcome = engine.undo(req.params.campaignId, ctx.user.id);
        return reply.send({
          event: outcome.event,
          state: projectCampaignForViewer(outcome.state, ctx.viewer),
        });
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'Undo failed.' });
      }
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/redo',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for Redo.' });
      }
      try {
        const outcome = engine.redo(req.params.campaignId, ctx.user.id);
        return reply.send({
          event: outcome.event,
          state: projectCampaignForViewer(outcome.state, ctx.viewer),
        });
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'Redo failed.' });
      }
    },
  );

  app.get<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/audit',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      return reply.send({ entries: engine.getAuditLog(req.params.campaignId) });
    },
  );

  app.get<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/export',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      return reply.send(engine.exportCampaignJson(req.params.campaignId));
    },
  );

  app.post<{ Body: { bundle: CampaignExportBundle; newCampaignId?: string } }>(
    '/api/campaigns/restore',
    async (req, reply) => {
      const user = resolveRequestUser(req, auth, allowSoloFallback);
      if (!user) return reply.code(401).send({ error: 'Unauthorized.' });
      try {
        const state = engine.restoreCampaignJson(req.body.bundle, user.id, req.body.newCampaignId);
        return reply.code(201).send({ state });
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Restore failed.' });
      }
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/import/por',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for .por import.' });
      }

      const parsed = PorImportBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      try {
        let avatarAssetId: string | null = null;
        if (parsed.data.avatarBase64) {
          const avatarBytes = Buffer.from(parsed.data.avatarBase64, 'base64');
          const saved = engine.saveMapAsset({
            campaignId: req.params.campaignId,
            name: parsed.data.avatarFilename,
            mimeType: parsed.data.avatarMimeType,
            bytes: avatarBytes,
          });
          avatarAssetId = saved.id;
        }

        const porBytes = Buffer.from(parsed.data.porBase64, 'base64');
        const bundle = importHeroLabPor({
          porBytes,
          campaignId: req.params.campaignId,
          avatarAssetId,
          backgroundText: parsed.data.backgroundText,
        });

        const summary = engine.importPorBundle({
          campaignId: req.params.campaignId,
          bundle,
          userId: ctx.user.id,
        });

        return reply.code(201).send({
          ...summary,
          avatarAssetId,
          state: engine.getCampaignState(req.params.campaignId, ctx.viewer),
        });
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Hero Lab .por import failed.' });
      }
    },
  );

  app.get<{ Params: { assetId: string } }>('/api/assets/:assetId', async (req, reply) => {
    const asset = engine.getMapAsset(req.params.assetId);
    if (!asset) return reply.code(404).send({ error: 'Asset not found.' });
    return reply.type(asset.mimeType).send(asset.bytes);
  });
}
