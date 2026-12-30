import {
  AI_GM_TOOL_CATALOG,
  GM_ROLE_PLAYBOOKS,
  GeminiLlmAdapter,
  GmAutonomyModeSchema,
  GmRoleIdSchema,
  MockReplayLlmAdapter,
  OpenAiLlmAdapter,
  buildLiveSceneSnapshot,
} from '@aigm/ai-gm';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { VttAiService } from '../ai/vtt-ai-service.js';
import type { AuthService } from '../auth/auth-service.js';
import { campaignAccess } from './auth-routes.js';

const ExecuteToolBodySchema = z.object({
  opId: z.string().min(1).max(128).optional(),
  args: z.record(z.unknown()).default({}),
  autonomyMode: GmAutonomyModeSchema.default('autonomous'),
});

const EnqueueInboxBodySchema = z.object({
  kind: z.enum(['chat', 'voice', 'token_move', 'roll', 'physical_roll', 'custom']).default('chat'),
  actorId: z.string().nullable().optional(),
  actorName: z.string().min(1).default('Player'),
  summary: z.string().min(1),
  payload: z.record(z.unknown()).default({}),
});

const RunTurnBodySchema = z.object({
  playerInput: z.string().default(''),
  provider: z.enum(['mock', 'gemini', 'openai']).default('mock'),
  apiKey: z.string().optional(),
  fastModel: z.string().optional(),
  primaryModel: z.string().optional(),
  role: GmRoleIdSchema.default('lead_gm'),
  autonomyMode: GmAutonomyModeSchema.default('autonomous'),
  tier: z.enum(['fast', 'primary']).default('primary'),
  mockScript: z
    .array(
      z.object({
        text: z.string().default(''),
        toolCalls: z
          .array(
            z.object({
              id: z.string().default('call-1'),
              name: z.string().min(1),
              args: z.record(z.unknown()).default({}),
            }),
          )
          .default([]),
      }),
    )
    .optional(),
});

export function registerAiRoutes(params: {
  app: FastifyInstance;
  auth: AuthService;
  aiService: VttAiService;
  allowSoloFallback: boolean;
}): void {
  const { app, auth, aiService, allowSoloFallback } = params;

  const access = campaignAccess(auth, allowSoloFallback);

  app.get('/api/ai/tools', async () => ({
    count: AI_GM_TOOL_CATALOG.length,
    tools: AI_GM_TOOL_CATALOG,
    playbooks: Object.values(GM_ROLE_PLAYBOOKS),
  }));

  app.get<{ Params: { campaignId: string }; Querystring: { includeGmSecrets?: string } }>(
    '/api/campaigns/:campaignId/ai/snapshot',
    async (req, reply) => {
      if (access(req, req.params.campaignId)?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const state = aiService.getCampaignState(req.params.campaignId);
      const snapshot = buildLiveSceneSnapshot({
        state,
        includeGmSecrets: req.query.includeGmSecrets !== 'false',
        pendingPlayerActions: aiService.getPendingPlayerActions(req.params.campaignId),
        pendingRollRequests: aiService.getPendingRollRequests(req.params.campaignId),
      });
      return reply.send({ snapshot });
    },
  );

  app.post<{ Params: { campaignId: string; toolName: string } }>(
    '/api/campaigns/:campaignId/ai/tools/:toolName',
    async (req, reply) => {
      const caller = access(req, req.params.campaignId);
      if (caller?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const parsed = ExecuteToolBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const result = aiService.executeTool({
        operation: parsed.data.opId ? { userId: caller.user.id, id: parsed.data.opId } : undefined,
        campaignId: req.params.campaignId,
        toolName: req.params.toolName,
        args: parsed.data.args,
        autonomyMode: parsed.data.autonomyMode,
      });
      return reply.send({ result });
    },
  );

  app.get<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/ai/inbox',
    async (req, reply) => {
      if (access(req, req.params.campaignId)?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      return reply.send({
        actions: aiService.getPendingPlayerActions(req.params.campaignId),
      });
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/ai/inbox',
    async (req, reply) => {
      const viewer = access(req, req.params.campaignId)?.viewer;
      if (!viewer) return reply.code(403).send({ error: 'Campaign membership required.' });
      const parsed = EnqueueInboxBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      if (
        viewer.role === 'player' &&
        parsed.data.actorId &&
        !viewer.actorIds.includes(parsed.data.actorId)
      ) {
        return reply.code(403).send({ error: 'Assigned actor required.' });
      }
      const item = aiService.enqueuePlayerAction(req.params.campaignId, parsed.data);
      return reply.code(201).send({ item });
    },
  );

  app.post<{ Params: { campaignId: string }; Body: { timeoutMs?: number } }>(
    '/api/campaigns/:campaignId/ai/inbox/wait',
    async (req, reply) => {
      if (access(req, req.params.campaignId)?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const timeoutMs = Number(
        (req.body as { timeoutMs?: number } | undefined)?.timeoutMs ?? 15000,
      );
      const outcome = await aiService.waitForPlayerAction(req.params.campaignId, timeoutMs);
      return reply.send(outcome);
    },
  );

  app.post<{ Params: { campaignId: string }; Body: { actionIds?: string[] } }>(
    '/api/campaigns/:campaignId/ai/inbox/ack',
    async (req, reply) => {
      if (access(req, req.params.campaignId)?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const ids = Array.isArray((req.body as { actionIds?: string[] } | undefined)?.actionIds)
        ? (req.body as { actionIds: string[] }).actionIds
        : [];
      aiService.acknowledgePlayerActions(req.params.campaignId, ids);
      return reply.send({ ok: true, acknowledgedCount: ids.length });
    },
  );

  app.get<{ Params: { campaignId: string }; Querystring: { limit?: string } }>(
    '/api/campaigns/:campaignId/ai/traces',
    async (req, reply) => {
      if (access(req, req.params.campaignId)?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const limit = Number(req.query.limit ?? '50') || 50;
      return reply.send({ traces: aiService.getTraces(req.params.campaignId, limit) });
    },
  );

  app.get<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/ai/approvals',
    async (req, reply) => {
      if (access(req, req.params.campaignId)?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      return reply.send({ approvals: aiService.getApprovals(req.params.campaignId) });
    },
  );

  app.post<{ Params: { campaignId: string; approvalId: string }; Body: { decision?: string } }>(
    '/api/campaigns/:campaignId/ai/approvals/:approvalId',
    async (req, reply) => {
      if (access(req, req.params.campaignId)?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const choice = z
        .object({ decision: z.enum(['approve', 'reject']) })
        .strict()
        .safeParse(req.body);
      if (!choice.success)
        return reply
          .code(400)
          .send({ error: 'An explicit approve or reject decision is required.' });
      const { decision } = choice.data;
      try {
        const res = aiService.resolveApproval(
          req.params.campaignId,
          req.params.approvalId,
          decision,
        );
        return reply.send(res);
      } catch (err) {
        const status = (err as { statusCode?: number }).statusCode;
        if (status !== 409 && status !== 404) throw err;
        return reply.code(status).send({ error: (err as Error).message, requestId: req.id });
      }
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/ai/run-turn',
    async (req, reply) => {
      if (access(req, req.params.campaignId)?.membership.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const parsed = RunTurnBodySchema.safeParse(req.body ?? {});
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      const {
        provider,
        apiKey,
        fastModel,
        primaryModel,
        role,
        autonomyMode,
        tier,
        playerInput,
        mockScript,
      } = parsed.data;

      let adapter: GeminiLlmAdapter | OpenAiLlmAdapter | MockReplayLlmAdapter;
      if (provider === 'gemini') {
        const key = apiKey || process.env.GEMINI_API_KEY || '';
        if (!key)
          return reply.code(400).send({ error: 'Gemini API key required for direct Gemini mode.' });
        adapter = new GeminiLlmAdapter({ apiKey: key, fastModel, primaryModel });
      } else if (provider === 'openai') {
        const key = apiKey || process.env.OPENAI_API_KEY || '';
        if (!key)
          return reply.code(400).send({ error: 'OpenAI API key required for direct OpenAI mode.' });
        adapter = new OpenAiLlmAdapter({ apiKey: key, fastModel, primaryModel });
      } else {
        const defaultScript =
          mockScript && mockScript.length > 0
            ? mockScript
            : [
                {
                  text: 'Inspecting the roadside ambush scene and narrating the current beat.',
                  toolCalls: [
                    { id: 'mock-1', name: 'get_live_scene_snapshot', args: {} },
                    {
                      id: 'mock-2',
                      name: 'narrate_public',
                      args: {
                        speakerName: 'GM Narrator',
                        text: `Rain patters against the cobblestones as the scene responds to: "${playerInput || 'Dexter surveys the tollhouse'}".`,
                      },
                    },
                  ],
                },
                {
                  text: 'The roadside ambush holds its breath, awaiting Dexter’s next move.',
                  toolCalls: [],
                },
              ];
        adapter = new MockReplayLlmAdapter(defaultScript);
      }

      const controller = new AbortController();
      const cancel = () => controller.abort();
      reply.raw.once('close', cancel);
      try {
        const result = await aiService.orchestrator.runTurn({
          signal: controller.signal,
          campaignId: req.params.campaignId,
          playerInput,
          adapter,
          role,
          autonomyMode,
          tier,
        });
        return reply.send({ turn: result });
      } catch (err) {
        const timedOut = err instanceof Error && err.name === 'TimeoutError';
        return reply.code(timedOut ? 504 : 502).send({
          requestId: req.id,
          code: timedOut ? 'TURN_TIMEOUT' : 'TURN_FAILED',
          error: timedOut
            ? 'AI GM turn timed out. Check campaign history before retrying.'
            : 'AI GM turn failed. Check campaign history before retrying.',
        });
      } finally {
        reply.raw.off('close', cancel);
      }
    },
  );
}
