import { htmlToCleanText } from '@aigm/rules-pf1e';
import type { FastifyInstance } from 'fastify';
import type { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';

export function registerCompendiumRoutes(
  app: FastifyInstance,
  compendium: Pf1eCompendiumService,
): void {
  app.get<{
    Querystring: {
      q?: string;
      category?: string;
      subcategory?: string;
      sourceBook?: string;
      crMin?: string;
      crMax?: string;
      limit?: string;
    };
  }>('/api/compendium/search', async (req) => {
    const results = compendium.searchFts(req.query.q ?? '', {
      category: req.query.category,
      subcategory: req.query.subcategory,
      sourceBook: req.query.sourceBook,
      crMin: req.query.crMin !== undefined ? Number(req.query.crMin) : undefined,
      crMax: req.query.crMax !== undefined ? Number(req.query.crMax) : undefined,
      limit: req.query.limit !== undefined ? Number(req.query.limit) : 20,
    });

    return {
      mounted: compendium.isMounted(),
      count: results.length,
      results: results.map((r) => ({
        slug: r.slug,
        title: r.title,
        category: r.category,
        subcategory: r.subcategory,
        sourceBook: r.sourceBook,
        summary: r.summary.slice(0, 240),
      })),
    };
  });

  app.get<{ Querystring: { parentPath?: string } }>('/api/compendium/codex', async (req) => {
    const nodes = compendium.getCodexChildren(req.query.parentPath ?? '');
    return { mounted: compendium.isMounted(), nodes };
  });

  app.get<{ Params: { '*': string } }>('/api/compendium/rule/*', async (req, reply) => {
    const slug = req.params['*'];
    const excerpt = compendium.getCleanRuleExcerpt(slug);
    if (!excerpt) return reply.code(404).send({ error: `Compendium rule not found: ${slug}` });
    return reply.send({ rule: excerpt });
  });

  app.get<{ Params: { '*': string } }>('/api/compendium/spells/*', async (req, reply) => {
    const slug = req.params['*'];
    const spell = compendium.getParsedSpell(slug);
    if (!spell) return reply.code(404).send({ error: `Spell not found: ${slug}` });
    return reply.send({ spell });
  });

  app.get<{ Params: { '*': string } }>('/api/compendium/monsters/*', async (req, reply) => {
    const slug = req.params['*'];
    const blueprint = compendium.getParsedMonsterBlueprint(slug);
    if (!blueprint) return reply.code(404).send({ error: `Monster not found: ${slug}` });
    return reply.send({ blueprint });
  });

  app.get<{ Querystring: { q?: string; limit?: string } }>(
    '/api/compendium/kingdom',
    async (req) => {
      const limit = req.query.limit ? Number(req.query.limit) : 10;
      const rows = compendium.getKingdomBuildingRules(req.query.q ?? '', limit);
      return {
        mounted: compendium.isMounted(),
        count: rows.length,
        rules: rows.map((r) => ({
          slug: r.slug,
          title: r.title,
          excerpt: htmlToCleanText(r.contentHtml || r.summary).slice(0, 600),
        })),
      };
    },
  );
}
