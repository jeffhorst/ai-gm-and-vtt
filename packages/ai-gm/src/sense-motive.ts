import type { Actor, CampaignState } from '@aigm/domain';
import { resolveSkillCheck, rollExpression } from '@aigm/rules-pf1e';
import { z } from 'zod';

const id = z.string().trim().min(1).max(200);
const input = z.object({
  method: z.enum(['hunch', 'bluff', 'enchantment', 'domination', 'secret_message']),
  subjectId: id,
  situationId: id,
  reason: z.string().trim().min(1),
  observedMinutes: z.number().finite().nonnegative().optional(),
  attemptId: id.optional(),
  bluffBonus: z.number().int().optional(),
  bluffAdjustment: z.number().int().default(0),
  missingFacts: z.number().int().nonnegative().default(0),
  dc: z.undefined(),
});

export function senseMotive(
  actor: Actor,
  state: CampaignState,
  args: Record<string, unknown>,
  previous: (key: string) => string | undefined,
  rng = Math.random,
) {
  const parsed = input.safeParse(args);
  if (!parsed.success)
    throw new Error(
      'Private Sense Motive requires method, subjectId, situationId and reason. Omit dc. Use observedMinutes for a hunch or attemptId for a Bluff.',
    );
  const a = parsed.data;
  const opposed = a.method === 'bluff' || a.method === 'secret_message';
  if (opposed && !a.attemptId) throw new Error('Identify the distinct Bluff attempt.');
  if (a.method === 'hunch' && (a.observedMinutes ?? 0) < 1)
    throw new Error('Observe for at least one minute before a hunch.');
  if (!opposed && (a.bluffBonus !== undefined || a.bluffAdjustment || a.attemptId))
    throw new Error('Use an opposed check for a Bluff attempt.');
  if (a.missingFacts && a.method !== 'secret_message')
    throw new Error('Missing facts apply only to secret messages.');
  const subject = state.npcs[a.subjectId]?.actorId ?? a.subjectId;
  const npc = state.actors[subject];
  if (opposed && !npc && a.bluffBonus === undefined)
    throw new Error('Provide the established NPC Bluff bonus when no sheet exists.');
  if (opposed && npc && a.bluffBonus !== undefined)
    throw new Error('Omit bluffBonus for a sheet-backed NPC.');
  const key = JSON.stringify([
    actor.id,
    subject,
    opposed ? 'bluff' : a.method,
    opposed ? a.attemptId : a.situationId,
  ]).toLowerCase();
  const prior = previous(key);
  if (prior) throw new Error(`Already assessed. No retry. Original result: ${prior}`);
  const rounds = [];
  for (let i = 0; i < 100; i++) {
    const bluff = !opposed
      ? null
      : npc
        ? resolveSkillCheck({
            actor: npc,
            skillName: 'Bluff',
            rng,
            extraModifiers: [
              {
                label: 'Circumstances',
                value: a.bluffAdjustment,
                bonusType: 'untyped',
                sourceId: 'bluff:context',
                sourceLabel: a.reason,
              },
            ],
          })
        : { roll: rollExpression('1d20', rng, (a.bluffBonus ?? 0) + a.bluffAdjustment) };
    const dc =
      bluff?.roll.total ?? (a.method === 'hunch' ? 20 : a.method === 'domination' ? 15 : 25);
    const check = resolveSkillCheck({
      actor,
      skillName: 'Sense Motive',
      dc,
      rng,
      extraModifiers: a.missingFacts
        ? [
            {
              label: 'Missing information',
              value: -2 * a.missingFacts,
              bonusType: 'untyped',
              sourceId: 'message:facts',
              sourceLabel: a.reason,
            },
          ]
        : [],
    });
    const roll = check.roll;
    rounds.push({ roll, bluff });
    const tie = bluff && roll.total === dc;
    if (tie && roll.modifierTotal === bluff.roll.modifierTotal) continue;
    const success = tie ? roll.modifierTotal > bluff.roll.modifierTotal : roll.total >= dc;
    const margin = roll.total - dc;
    const outcome =
      a.method === 'secret_message'
        ? margin >= 5
          ? 'understood'
          : success
            ? 'detected'
            : margin <= -5
              ? 'possible false inference'
              : 'undetected'
        : a.method === 'hunch'
          ? success
            ? 'general impression'
            : 'inconclusive'
          : success
            ? 'detected'
            : 'undetected';
    return {
      label: check.label,
      actorId: actor.id,
      mode: 'digital',
      expression: '1d20',
      total: roll.total,
      dc,
      success,
      summary: `Sense Motive (${a.method}): ${roll.total} vs ${bluff ? 'Bluff' : 'DC'} ${dc} — ${outcome}`,
      details: { senseMotiveKey: key, ...a, terms: check.terms, rounds, outcome },
      visibility: 'gm_only',
    };
  }
  throw new Error('Unable to break opposed tie.');
}
