import {
  AttackModifierSchema,
  type CampaignState,
  ammunitionForAttack,
  intersectScope,
} from '@aigm/domain';
import { z } from 'zod';
import { resolveAttack } from './actions.js';
import { createSeededRng } from './dice.js';
import { resolveOverlandHexTravel } from './overland.js';

export const AttackOptionsSchema = z.object({
  attackerId: z.string().min(1),
  targetId: z.string().min(1),
  attackName: z.string().min(1),
  acKind: z.enum(['normal', 'touch', 'flatFooted']).default('normal'),
  damageReduction: z.number().int().min(0).default(0),
  activeModifiers: z.array(AttackModifierSchema).optional(),
  seed: z.number().int().optional(),
});

// Both transports execute the same effects. Only the adapters own IDs,
// transactions, approvals and transport-specific narration.
export function planAttack(state: CampaignState, input: z.output<typeof AttackOptionsSchema>) {
  const attacker = state.actors[input.attackerId];
  const target = state.actors[input.targetId];
  if (!attacker || !target) return null;
  const weapon = attacker.attacks.find(
    (a) => a.name.toLowerCase() === input.attackName.trim().toLowerCase(),
  );
  if (weapon?.ammunition) ammunitionForAttack(state, attacker.id, weapon);
  const result = resolveAttack({
    attacker,
    target,
    attackName: input.attackName,
    acKind: input.acKind,
    damageReduction: input.damageReduction,
    activeModifiers: input.activeModifiers,
    rng: input.seed === undefined ? Math.random : createSeededRng(input.seed),
  });
  const extraSummary = result.extraDamageRolls.length
    ? ` (${result.extraDamageRolls.map((e) => `+${e.roll.total} ${e.label}`).join(', ')})`
    : '';
  const damage =
    result.hit && result.finalDamage > 0
      ? {
          actorId: target.id,
          delta: -result.finalDamage,
          reason:
            attacker.visibility === 'party' ? `${attacker.name} ${result.attackName}` : 'Attack',
        }
      : null;
  const roll = {
    ...(weapon?.ammunition ? { attackId: weapon.id } : {}),
    label: `${attacker.name} attacks ${target.name} (${result.attackName})`,
    actorId: attacker.id,
    mode: 'digital',
    expression: result.attackRoll.expression,
    total: result.attackRoll.total,
    dc: result.targetAc,
    success: result.hit,
    summary: `${attacker.name} ${result.hit ? 'hit' : 'missed'} ${target.name} (${result.attackRoll.total} vs AC ${result.targetAc})${result.hit ? ` for ${result.finalDamage} dmg${extraSummary}` : ''}.`,
    details: { result },
    visibility: intersectScope(attacker.visibility, target.visibility),
  };
  return { attacker, target, result, damage, roll };
}

export const TravelOptionsSchema = z.object({
  targetHexId: z.string().min(1),
  hexMiles: z.number().positive().default(12),
  partySpeedFt: z.number().positive().optional(),
  forage: z.boolean().default(false),
  leadActorId: z.string().optional(),
  markSurveyed: z.boolean().default(true),
  advanceClockId: z.string().optional(),
});

export function planTravel(state: CampaignState, input: z.output<typeof TravelOptionsSchema>) {
  const toHex = state.atlasHexes[input.targetHexId];
  if (!toHex) return null;
  const last = state.atlasRoutes.at(-1);
  const party = Object.values(state.actors).filter((a) =>
    ['pc', 'companion', 'minion'].includes(a.kind),
  );
  const travel = resolveOverlandHexTravel({
    fromHex: last ? (state.atlasHexes[last.siteId] ?? null) : null,
    toHex,
    hexMiles: input.hexMiles,
    forage: input.forage,
    partySpeedFt:
      input.partySpeedFt ?? (party.length ? Math.max(...party.map((a) => a.speedFt)) : 30),
    leadActor:
      (input.leadActorId ? state.actors[input.leadActorId] : null) ??
      party.find((a) => a.kind === 'pc') ??
      null,
  });
  const move = {
    movePartyHere: true,
    position: `${toHex.q},${toHex.r}`,
    hex: {
      ...toHex,
      surveyed: input.markSurveyed || toHex.surveyed,
      history: [...toHex.history, travel.summary],
    },
  };
  const clock =
    input.advanceClockId && state.factions[input.advanceClockId]
      ? { clockId: input.advanceClockId, delta: 1 }
      : null;
  return { travel, move, clock };
}
