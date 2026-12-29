import { randomUUID } from 'node:crypto';
import { PendingRollRequestSchema, type ViewerContext } from '@aigm/domain';
import {
  applyConditionWithEscalation,
  computeEffectiveActorStats,
  computeEncumbrance,
  computeUndeadControlPool,
  createSeededRng,
  resolveAttack,
  resolveGraveTouch,
  resolvePhysicalRoll,
  resolveSkillCheck,
  resolveSpellCast,
} from '@aigm/rules-pf1e';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { AuthService } from '../auth/auth-service.js';
import type { CommandEngine } from '../engine/command-engine.js';
import { resolveRequestUser } from './auth-routes.js';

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

const AttackBodySchema = z.object({
  opId: z.string().min(1),
  attackerId: z.string().min(1),
  targetId: z.string().min(1),
  attackName: z.string().min(1),
  acKind: z.enum(['normal', 'touch', 'flatFooted']).default('normal'),
  damageReduction: z.number().int().min(0).default(0),
  seed: z.number().int().optional(),
});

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

      const gmState = engine.getCampaignState(req.params.campaignId, {
        userId: ctx.user.id,
        role: 'gm',
        actorIds: [],
      });
      const actor = gmState.actors[parsed.data.actorId];
      if (!actor) return reply.code(404).send({ error: 'Actor not found.' });

      const rng = parsed.data.seed !== undefined ? createSeededRng(parsed.data.seed) : Math.random;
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
        },
        issuedAt: new Date().toISOString(),
      });

      return reply.send({ result, event: receipt.event });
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

      const state = engine.getCampaignState(req.params.campaignId, ctx.viewer);
      const attacker = state.actors[parsed.data.attackerId];
      const target = state.actors[parsed.data.targetId];
      if (!attacker || !target) return reply.code(404).send({ error: 'Actor not found.' });

      const rng = parsed.data.seed !== undefined ? createSeededRng(parsed.data.seed) : Math.random;
      const result = resolveAttack({
        attacker,
        target,
        attackName: parsed.data.attackName,
        acKind: parsed.data.acKind,
        damageReduction: parsed.data.damageReduction,
        rng,
      });

      const issuedAt = new Date().toISOString();
      const issuedBy = { userId: ctx.user.id, role: 'gm' as const, actorId: null };

      if (result.hit && result.finalDamage > 0) {
        engine.dispatch({
          commandId: `cmd-${randomUUID().slice(0, 10)}`,
          opId: `${parsed.data.opId}:hp`,
          campaignId: req.params.campaignId,
          type: 'actor.modify_hp',
          payload: {
            actorId: target.id,
            delta: -result.finalDamage,
            reason: `${attacker.name} ${result.attackName}`,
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
          label: `${attacker.name} attacks ${target.name} (${result.attackName})`,
          actorId: attacker.id,
          mode: 'digital',
          expression: result.attackRoll.expression,
          total: result.attackRoll.total,
          dc: result.targetAc,
          success: result.hit,
          summary: `${attacker.name} ${result.hit ? 'hit' : 'missed'} ${target.name} (${result.attackRoll.total} vs AC ${result.targetAc})${result.hit ? ` for ${result.finalDamage} dmg` : ''}.`,
          details: { result },
          visibility: target.visibility,
        },
        issuedBy,
        issuedAt,
      });

      return reply.send({ result, event: receipt.event });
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

      const state = engine.getCampaignState(req.params.campaignId, ctx.viewer);
      const caster = state.actors[parsed.data.casterId];
      if (!caster) return reply.code(404).send({ error: 'Caster not found.' });
      const target = parsed.data.targetId ? state.actors[parsed.data.targetId] : undefined;

      const rng = parsed.data.seed !== undefined ? createSeededRng(parsed.data.seed) : Math.random;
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
        const escalated = applyConditionWithEscalation(target.conditions, result.appliedCondition);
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
          visibility: caster.visibility,
        },
        issuedBy,
        issuedAt,
      });

      return reply.send({ result, event: receipt.event });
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

      const state = engine.getCampaignState(req.params.campaignId, ctx.viewer);
      const caster = state.actors[parsed.data.casterId];
      const target = state.actors[parsed.data.targetId];
      if (!caster || !target) return reply.code(404).send({ error: 'Actor not found.' });

      const rng = parsed.data.seed !== undefined ? createSeededRng(parsed.data.seed) : Math.random;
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
          visibility: target.visibility,
        },
        issuedBy,
        issuedAt,
      });

      return reply.send({ result, event: receipt.event });
    },
  );

  app.post<{ Params: { campaignId: string } }>(
    '/api/campaigns/:campaignId/rules/physical-roll',
    async (req, reply) => {
      const ctx = requireViewer(req, req.params.campaignId);
      if (!ctx) return reply.code(403).send({ error: 'Access denied.' });
      const parsed = PhysicalRollBodySchema.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: parsed.error.flatten() });

      try {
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
            mode: 'physical',
            expression: roll.expression,
            total: roll.total,
            dc,
            success,
            summary: `Physical roll (${parsed.data.request.label}): faces [${parsed.data.reportedFaces.join(', ')}] -> total ${roll.total}${dc !== null ? ` vs DC ${dc}` : ''}`,
            details: { roll },
            visibility: parsed.data.request.visibility,
          },
          issuedBy: {
            userId: ctx.user.id,
            role: ctx.viewer.role,
            actorId: ctx.viewer.actorIds[0] ?? null,
          },
          issuedAt: new Date().toISOString(),
        });
        return reply.send({ roll, success, event: receipt.event });
      } catch (err) {
        return reply
          .code(400)
          .send({ error: err instanceof Error ? err.message : 'Invalid physical die face.' });
      }
    },
  );
}
