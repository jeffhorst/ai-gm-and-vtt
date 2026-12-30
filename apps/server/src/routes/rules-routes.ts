import { randomUUID } from 'node:crypto';
import {
  PendingRollRequestSchema,
  type ViewerContext,
  canViewerSee,
  controlsActor,
  intersectScope,
} from '@aigm/domain';
import {
  AttackOptionsSchema,
  applyConditionWithEscalation,
  computeEffectiveActorStats,
  computeEncumbrance,
  computeUndeadControlPool,
  createSeededRng,
  planAttack,
  resolveGraveTouch,
  resolvePhysicalRoll,
  resolveSkillCheck,
  resolveSpellCast,
} from '@aigm/rules-pf1e';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service.js';
import type { CommandEngine } from '../engine/command-engine.js';
import { campaignAccess } from './auth-routes.js';

const SkillCheckBodySchema = z.object({
  opId: z.string().min(1),
  actorId: z.string().min(1),
  skillName: z.string().min(1),
  dc: z.number().int().nullable().optional(),
  seed: z.number().int().optional(),
});

const CastSpellBodySchema = z.object({
  opId: z.string().min(1),
  casterId: z.string().min(1),
  spellName: z.string().min(1),
  spellLevel: z.number().int().min(0).max(9).optional(),
  school: z.string().optional(),
  targetId: z.string().min(1).optional(),
  targetSaveType: z.enum(['fort', 'ref', 'will']).optional(),
  seed: z.number().int().optional(),
});

const GraveTouchBodySchema = z.object({
  opId: z.string().min(1),
  casterId: z.string().min(1),
  targetId: z.string().min(1),
  seed: z.number().int().optional(),
});

const AttackBodySchema = AttackOptionsSchema.extend({ opId: z.string().min(1) });

const PhysicalRollBodySchema = z.object({
  opId: z.string().min(1),
  request: PendingRollRequestSchema,
  reportedFaces: z.array(z.number().int().positive()).min(1),
});

export function registerRulesRoutes(params: {
  app: FastifyInstance;
  auth: AuthService;
  engine: CommandEngine;
  allowSoloFallback: boolean;
}): void {
  const { app, auth, engine, allowSoloFallback } = params;

  function resolveAction<T>(
    reply: FastifyReply,
    campaignId: string,
    viewer: ViewerContext,
    kind: string,
    input: { opId: string },
    run: () => T,
  ) {
    try {
      const response = engine.resolveOnce(campaignId, input.opId, { kind, viewer, input }, run);
      return reply.send(response);
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      const message = err instanceof Error ? err.message : 'Action failed.';
      return reply
        .code(status ?? (message.startsWith('Forbidden:') ? 403 : 400))
        .send({ error: message });
    }
  }

  const requireViewer = campaignAccess(auth, allowSoloFallback);

  app.get<{ Params: { campaignId: string; actorId: string } }>(
    '/api/campaigns/:campaignId/actors/:actorId/effective',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx) return reply.code(403).send({ error: 'Access denied.' });
      const state = engine.getCampaignState(req.params.campaignId, ctx.viewer);
      const actor = state.actors[req.params.actorId];
      if (!actor) return reply.code(404).send({ error: 'Actor not found.' });

      const effective = computeEffectiveActorStats(actor);
      const encumbrance = computeEncumbrance({
        actor,
        containers: Object.values(state.containers),
        items: Object.values(state.items),
      });
      const undeadControl = computeUndeadControlPool({ actor });

      return reply.send({
        actorId: actor.id,
        ac: effective.ac,
        saves: effective.saves,
        attackModifier: effective.attackModifier,
        skillModifier: effective.skillModifier,
        encumbrance,
        undeadControl,
      });
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/rules/skill-check',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx) return reply.code(403).send({ error: 'Access denied.' });
      const parsed = SkillCheckBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      return resolveAction(
        reply,
        req.params.campaignId,
        ctx.viewer,
        'skill-check',
        parsed.data,
        () => {
          const visibleState = engine.getCampaignState(req.params.campaignId, ctx.viewer);
          if (
            ctx.viewer.role !== 'gm' &&
            !controlsActor(visibleState, ctx.viewer, parsed.data.actorId)
          )
            throw new Error('Forbidden: assigned actor required.');
          const actor = visibleState.actors[parsed.data.actorId];
          if (!actor) throw Object.assign(new Error('Actor not found.'), { statusCode: 404 });

          const rng =
            parsed.data.seed !== undefined ? createSeededRng(parsed.data.seed) : Math.random;
          const result = resolveSkillCheck({
            actor,
            skillName: parsed.data.skillName,
            dc: parsed.data.dc ?? null,
            rng,
          });

          const receipt = engine.dispatch({
            commandId: `cmd-${randomUUID().slice(0, 10)}`,
            opId: parsed.data.opId,
            campaignId: req.params.campaignId,
            type: 'rules.record_roll',
            payload: {
              label: result.label,
              actorId: actor.id,
              mode: result.roll.mode,
              expression: result.roll.expression,
              total: result.roll.total,
              dc: result.dc,
              success: result.success,
              summary: `${actor.name} rolled ${result.label}: ${result.roll.total}${result.dc !== null ? ` vs DC ${result.dc} (${result.success ? 'Success' : 'Fail'})` : ''}`,
              details: { roll: result.roll, terms: result.terms },
              visibility: actor.visibility,
            },
            issuedBy: {
              userId: ctx.user.id,
              role: ctx.viewer.role,
              actorId: ctx.viewer.actorIds[0] ?? null,
              actorIds: [...ctx.viewer.actorIds],
            },
            issuedAt: new Date().toISOString(),
          });

          return { result, event: receipt.event };
        },
      );
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/rules/attack',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for attack resolution.' });
      }
      const parsed = AttackBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      return resolveAction(reply, req.params.campaignId, ctx.viewer, 'attack', parsed.data, () => {
        const state = engine.getCampaignState(req.params.campaignId, ctx.viewer);
        const plan = planAttack(state, parsed.data);
        if (!plan) throw Object.assign(new Error('Actor not found.'), { statusCode: 404 });
        const { result, damage, roll } = plan;
        const common = {
          campaignId: req.params.campaignId,
          issuedBy: { userId: ctx.user.id, role: 'gm' as const, actorId: null },
          issuedAt: new Date().toISOString(),
        };
        if (damage)
          engine.dispatch({
            ...common,
            commandId: `cmd-${randomUUID()}`,
            opId: `${parsed.data.opId}:hp`,
            type: 'actor.modify_hp',
            payload: damage,
          });
        const receipt = engine.dispatch({
          ...common,
          commandId: `cmd-${randomUUID()}`,
          opId: parsed.data.opId,
          type: 'rules.record_roll',
          payload: roll,
        });
        return { result, event: receipt.event };
      });
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/rules/cast-spell',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required for spell resolution.' });
      }
      const parsed = CastSpellBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      return resolveAction(
        reply,
        req.params.campaignId,
        ctx.viewer,
        'cast-spell',
        parsed.data,
        () => {
          const state = engine.getCampaignState(req.params.campaignId, ctx.viewer);
          const caster = state.actors[parsed.data.casterId];
          if (!caster) throw Object.assign(new Error('Caster not found.'), { statusCode: 404 });
          const target = parsed.data.targetId ? state.actors[parsed.data.targetId] : undefined;

          const rng =
            parsed.data.seed !== undefined ? createSeededRng(parsed.data.seed) : Math.random;
          const result = resolveSpellCast({
            caster,
            spellName: parsed.data.spellName,
            spellLevel: parsed.data.spellLevel,
            school: parsed.data.school,
            casterItems: Object.values(state.items),
            target,
            targetSaveType: parsed.data.targetSaveType,
            rng,
          });

          const issuedAt = new Date().toISOString();
          const issuedBy = { userId: ctx.user.id, role: 'gm' as const, actorId: null };

          // Spend prepared slot if the spell is on the actor's prepared list
          const hasPrepared = caster.spellsPrepared.some(
            (s) => s.name.toLowerCase() === parsed.data.spellName.toLowerCase(),
          );
          if (hasPrepared) {
            engine.dispatch({
              commandId: `cmd-${randomUUID().slice(0, 10)}`,
              opId: `${parsed.data.opId}:slot`,
              campaignId: req.params.campaignId,
              type: 'actor.consume_spell_slot',
              payload: {
                actorId: caster.id,
                spellName: parsed.data.spellName,
                slotCost: result.slotCost,
              },
              issuedBy,
              issuedAt,
            });
          }

          if (target && result.appliedCondition) {
            const escalated = applyConditionWithEscalation(
              target.conditions,
              result.appliedCondition,
            );
            engine.dispatch({
              commandId: `cmd-${randomUUID().slice(0, 10)}`,
              opId: `${parsed.data.opId}:cond`,
              campaignId: req.params.campaignId,
              type: 'actor.set_conditions',
              payload: {
                actorId: target.id,
                conditions: escalated.conditions,
              },
              issuedBy,
              issuedAt,
            });
          }

          const receipt = engine.dispatch({
            commandId: `cmd-${randomUUID().slice(0, 10)}`,
            opId: parsed.data.opId,
            campaignId: req.params.campaignId,
            type: 'rules.record_roll',
            payload: {
              label: `${caster.name} casts ${result.spellName}`,
              actorId: caster.id,
              mode: 'digital',
              expression: result.targetSave?.roll.expression ?? '1d20',
              total: result.targetSave?.roll.total ?? result.saveDc,
              dc: result.saveDc,
              success: result.castSucceeded,
              summary: result.notes,
              details: { result },
              visibility: intersectScope(caster.visibility, target?.visibility ?? 'party'),
            },
            issuedBy,
            issuedAt,
          });

          return { result, event: receipt.event };
        },
      );
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/rules/grave-touch',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx || ctx.viewer.role !== 'gm') {
        return reply.code(403).send({ error: 'GM role required.' });
      }
      const parsed = GraveTouchBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      return resolveAction(
        reply,
        req.params.campaignId,
        ctx.viewer,
        'grave-touch',
        parsed.data,
        () => {
          const state = engine.getCampaignState(req.params.campaignId, ctx.viewer);
          const caster = state.actors[parsed.data.casterId];
          const target = state.actors[parsed.data.targetId];
          if (!caster || !target)
            throw Object.assign(new Error('Actor not found.'), { statusCode: 404 });

          const rng =
            parsed.data.seed !== undefined ? createSeededRng(parsed.data.seed) : Math.random;
          const result = resolveGraveTouch({ caster, target, rng });
          const issuedAt = new Date().toISOString();
          const issuedBy = { userId: ctx.user.id, role: 'gm' as const, actorId: null };

          engine.dispatch({
            commandId: `cmd-${randomUUID().slice(0, 10)}`,
            opId: `${parsed.data.opId}:res`,
            campaignId: req.params.campaignId,
            type: 'actor.spend_resource',
            payload: { actorId: caster.id, resourceId: result.resourceId, delta: -1 },
            issuedBy,
            issuedAt,
          });

          if (result.touchAttack.hit) {
            engine.dispatch({
              commandId: `cmd-${randomUUID().slice(0, 10)}`,
              opId: `${parsed.data.opId}:cond`,
              campaignId: req.params.campaignId,
              type: 'actor.set_conditions',
              payload: { actorId: target.id, conditions: result.nextTargetConditions },
              issuedBy,
              issuedAt,
            });
          }

          const receipt = engine.dispatch({
            commandId: `cmd-${randomUUID().slice(0, 10)}`,
            opId: parsed.data.opId,
            campaignId: req.params.campaignId,
            type: 'rules.record_roll',
            payload: {
              label: `${caster.name} uses Grave Touch on ${target.name}`,
              actorId: caster.id,
              mode: 'digital',
              expression: result.touchAttack.attackRoll.expression,
              total: result.touchAttack.attackRoll.total,
              dc: result.touchAttack.targetAc,
              success: result.touchAttack.hit,
              summary: `${caster.name} Grave Touch (${result.remainingUses}/${result.maxUses} left): ${result.touchAttack.hit ? `hit -> ${result.appliedCondition}` : 'missed'}.`,
              details: { result },
              visibility: intersectScope(caster.visibility, target.visibility),
            },
            issuedBy,
            issuedAt,
          });

          return { result, event: receipt.event };
        },
      );
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/rules/physical-roll',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx) return reply.code(403).send({ error: 'Access denied.' });
      const parsed = PhysicalRollBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });
      return resolveAction(
        reply,
        req.params.campaignId,
        ctx.viewer,
        'physical-roll',
        parsed.data,
        () => {
          const request = parsed.data.request;
          if (
            request.campaignId !== req.params.campaignId ||
            !canViewerSee(request.visibility, ctx.viewer)
          )
            throw new Error('Forbidden: invalid roll context.');
          const roll = resolvePhysicalRoll(parsed.data.request, parsed.data.reportedFaces);
          const dc = parsed.data.request.targetDc;
          const success = dc === null ? null : roll.total >= dc;
          const receipt = engine.dispatch({
            commandId: `cmd-${randomUUID().slice(0, 10)}`,
            opId: parsed.data.opId,
            campaignId: req.params.campaignId,
            type: 'rules.record_roll',
            payload: {
              label: parsed.data.request.label,
              actorId: parsed.data.request.actorId,
              attackId: request.attackId,
              mode: 'physical',
              expression: roll.expression,
              total: roll.total,
              dc,
              success,
              summary: `Physical roll (${parsed.data.request.label}): faces [${parsed.data.reportedFaces.join(', ')}] -> total ${roll.total}${dc !== null ? ` vs DC ${dc}` : ''}`,
              details: { roll, requestId: parsed.data.request.requestId },
              visibility: parsed.data.request.visibility,
            },
            issuedBy: {
              userId: ctx.user.id,
              role: ctx.viewer.role,
              actorId: ctx.viewer.actorIds[0] ?? null,
              actorIds: [...ctx.viewer.actorIds],
            },
            issuedAt: new Date().toISOString(),
          });
          return { roll, success, event: receipt.event };
        },
      );
    },
  );
}
