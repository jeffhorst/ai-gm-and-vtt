import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service.js';
import type { CompendiumService } from '../compendium/compendium-service.js';
import { resolveRequestUser } from './auth-routes.js';

const CustomEntryBodySchema = z.object({
  slug: z.string().min(1).max(240),
  title: z.string().min(1).max(160),
  category: z.string().min(1).max(80),
  subcategory: z.string().max(80).optional(),
  summary: z.string().max(2000).optional(),
  contentHtml: z.string().min(1),
  structuredJson: z.string().optional(),
  sourceBook: z.string().max(120).optional(),
  publisher: z.string().max(120).optional(),
});

export function registerCompendiumRoutes(params: {
  readonly app: FastifyInstance;
  readonly auth: AuthService;
  readonly compendium: CompendiumService;
  readonly allowSoloFallback: boolean;
}): void {
  const { app, auth, compendium, allowSoloFallback } = params;

  app.get<{ Querystring: { q?: string; category?: string; limit?: string } }>(
    '/api/compendium/search',
    async (req, reply) => {
      const q = req.query.q ?? '';
      const category = req.query.category;
      const limit = req.query.limit ? Number.parseInt(req.query.limit, 10) : 25;
      const started = performance.now();
      const results = compendium.search(q, {
        category,
        limit: Number.isFinite(limit) ? limit : 25,
      });
      const elapsedMs = Math.round((performance.now() - started) * 100) / 100;
      return reply.send({
        query: q,
        category: category ?? null,
        count: results.length,
        elapsedMs,
        results,
      });
    },
  );

  app.get<{ Params: { '*': string } }>('/api/compendium/rule/*', async (req, reply) => {
    const slug = req.params['*'];
    if (!slug) {
      return reply.code(400).send({ error: 'Rule slug is required.' });
    }
    const started = performance.now();
    const rule = compendium.getEnrichedBySlug(slug);
    if (!rule) {
      return reply.code(404).send({ error: `Compendium rule not found: ${slug}` });
    }
    const elapsedMs = Math.round((performance.now() - started) * 100) / 100;
    return reply.send({ elapsedMs, rule });
  });

  app.get<{ Querystring: { path?: string } }>('/api/compendium/codex', async (req, reply) => {
    const parentPath = req.query.path ?? '';
    const nodes = compendium.getCodexChildren(parentPath);
    return reply.send({
      parentPath,
      count: nodes.length,
      nodes,
    });
  });

  app.get<{ Params: { slug: string } }>(
    '/api/compendium/monsters/:slug/blueprint',
    async (req, reply) => {
      const started = performance.now();
      const result = compendium.getMonsterBlueprint(req.params.slug);
      if (!result) {
        return reply.code(404).send({ error: `Bestiary monster not found: ${req.params.slug}` });
      }
      const elapsedMs = Math.round((performance.now() - started) * 100) / 100;
      return reply.send({
        elapsedMs,
        ...result,
      });
    },
  );

  app.put('/api/compendium/custom', async (req, reply) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user || !user.isAdmin) {
      return reply.code(403).send({ error: 'GM/Admin privileges required for custom compendium.' });
    }
    const parsed = CustomEntryBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }
    const rule = compendium.upsertCustomEntry(parsed.data);
    return reply.code(200).send({ rule });
  });

  app.delete<{ Params: { '*': string } }>('/api/compendium/custom/*', async (req, reply) => {
    const user = resolveRequestUser(req, auth, allowSoloFallback);
    if (!user || !user.isAdmin) {
      return reply.code(403).send({ error: 'GM/Admin privileges required for custom compendium.' });
    }
    const slug = req.params['*'];
    const deleted = compendium.deleteCustomEntry(slug);
    return reply.send({ deleted, slug });
  });
}
