import { createHash, randomUUID } from 'node:crypto';
import { ViewerRoleSchema, projectCampaignForViewer, projectEventForViewer } from '@aigm/domain';
import { PortfolioLimitError, importHeroLabPor } from '@aigm/rules-pf1e/por';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service.js';
import { seedRoadsideAmbushDemo } from '../cli/seed-demo-logic.js';
import type { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';
import type { CampaignExportBundle, CommandEngine } from '../engine/command-engine.js';
import { spawnMonster } from '../operations/spawn.js';
import { campaignAccess, resolveRequestUser } from './auth-routes.js';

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
  opId: z.string().min(1).max(128).optional(),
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

  const requireViewer = campaignAccess(auth, allowSoloFallback);

  app.get('/api/campaigns', async (req, reply) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return reply.code(401).send({ error: 'Unauthorized.' });
    return reply.send({
      campaigns: engine.listCampaigns().filter((c) => auth.getViewerContext(c.id, user.id)),
    });
  });

  app.post('/api/campaigns', async (req, reply) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user) return reply.code(401).send({ error: 'Unauthorized.' });
    if (!user.isAdmin)
      return reply.code(403).send({ error: 'Administrator required to create campaigns.' });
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
    if (!user.isAdmin)
      return reply.code(403).send({ error: 'Administrator required to seed a demo.' });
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
    const ctx = requireViewer(req, req.params.campaignId, req.query);
    if (!ctx) return reply.code(403).send({ error: 'Access denied to campaign.' });

    const effectiveViewer = ctx.viewer;
    const state = engine.getCampaignState(req.params.campaignId, effectiveViewer);
    return reply.send({
      state,
      perspective: effectiveViewer,
      stream: engine.streamHead(req.params.campaignId),
    });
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

      const { campaignId } = req.params;
      const { opId, ...input } = parsed.data;
      const receipt = engine.resolveOnce(
        campaignId,
        opId,
        { userId: ctx.user.id, kind: 'spawn', input },
        () => spawnMonster(engine, compendium, campaignId, ctx.user.id, input, opId, 'table'),
      );
      return reply
        .code(201)
        .send({ ...receipt, state: engine.getCampaignState(campaignId, ctx.viewer) });
    },
  );

  app.get<{
    Params: { campaignId: string };
    Querystring: { sinceSeq?: string; limit?: string; through?: string };
  }>('/api/campaigns/:campaignId/events', async (req, reply) => {
    const ctx = requireViewer(req, req.params.campaignId);
    if (!ctx) return reply.code(403).send({ error: 'Access denied to campaign.' });
    const sinceSeq = Number(req.query.sinceSeq ?? '0') || 0;
    if (req.query.limit !== undefined) {
      const limit = Number(req.query.limit);
      const head = engine.streamHead(req.params.campaignId);
      const through = Number(req.query.through ?? head.seq);
      if (
        ![sinceSeq, through, limit].every(Number.isSafeInteger) ||
        limit < 1 ||
        limit > 256 ||
        sinceSeq < 0 ||
        through < sinceSeq ||
        through > head.seq
      )
        return reply.code(400).send({ error: 'Invalid event cursor or page size.' });
      return reply.send(
        engine.eventPage(req.params.campaignId, sinceSeq, ctx.viewer, through, limit),
      );
    }
    const events = engine.getEventsSince(req.params.campaignId, sinceSeq, ctx.viewer);
    return reply.send({ events });
  });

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
            actorIds: [...ctx.viewer.actorIds],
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
        if (!user.isAdmin)
          return reply.code(403).send({ error: 'Administrator required to import a state copy.' });
        const state = engine.restoreCampaignJson(req.body.bundle, user.id, req.body.newCampaignId);
        return reply.code(201).send({
          state,
          mode: 'state-copy',
          historyRestored: false,
          assetsIncluded: Boolean(req.body.bundle.assets),
        });
      } catch (err) {
        if (err instanceof PortfolioLimitError)
          return reply.code(413).send({ error: err.message, requestId: req.id });
        return reply
          .code((err as { statusCode?: number }).statusCode === 409 ? 409 : 400)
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
        const { campaignId } = req.params;
        const { opId, porBase64, avatarBase64, avatarFilename, avatarMimeType, backgroundText } =
          parsed.data;
        const avatar = avatarBase64 ? Buffer.from(avatarBase64, 'base64') : null;
        // Parse before acquiring the SQLite write lock. Persist only a compact
        // fingerprint of the request, never the archive or background text.
        const bundle = importHeroLabPor({
          porBytes: Buffer.from(porBase64, 'base64'),
          campaignId,
          backgroundText,
        });
        const fingerprint = createHash('sha256')
          .update(JSON.stringify([bundle.sha256, avatarFilename, avatarMimeType, backgroundText]))
          .update(avatar ?? '')
          .digest('hex');
        const key = opId ?? `por-${bundle.sha256}`;
        const receipt = engine.resolveOnce(
          campaignId,
          key,
          { kind: 'portfolio', userId: ctx.user.id, fingerprint },
          () => {
            const avatarAssetId = avatar
              ? engine.saveMapAsset({
                  campaignId,
                  name: avatarFilename,
                  mimeType: avatarMimeType,
                  bytes: avatar,
                }).id
              : null;
            const summary = engine.importPorBundle({
              campaignId,
              userId: ctx.user.id,
              bundle: { ...bundle, primaryActor: { ...bundle.primaryActor, avatarAssetId } },
            });
            return { ...summary, avatarAssetId };
          },
        );
        return reply
          .code(201)
          .send({ ...receipt, state: engine.getCampaignState(campaignId, ctx.viewer) });
      } catch (err) {
        if (err instanceof PortfolioLimitError)
          return reply.code(413).send({ error: err.message, requestId: req.id });
        return reply
          .code((err as { statusCode?: number }).statusCode === 409 ? 409 : 400)
          .send({ error: err instanceof Error ? err.message : 'Hero Lab .por import failed.' });
      }
    },
  );

  app.get<{ Params: { assetId: string } }>('/api/assets/:assetId', async (req, reply) => {
    const campaignId = engine.assetCampaign(req.params.assetId);
    const ctx = campaignId && requireViewer(req, campaignId);
    if (!ctx || !campaignId) return reply.code(404).send({ error: 'Asset not found.' });
    if (ctx.viewer.role !== 'gm') {
      const projected = engine.getCampaignState(campaignId, ctx.viewer);
      if (
        !Object.values(projected.scenes).some((s) => s.mapAssetId === req.params.assetId) &&
        !Object.values(projected.actors).some((a) => a.avatarAssetId === req.params.assetId)
      ) {
        return reply.code(404).send({ error: 'Asset not found.' });
      }
    }
    const asset = engine.getMapAsset(req.params.assetId);
    if (!asset) return reply.code(404).send({ error: 'Asset not found.' });
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Cache-Control', 'private, no-store')
      .header('Content-Security-Policy', "default-src 'none'; sandbox");
    return reply.type(asset.mimeType).send(asset.bytes);
  });
}
