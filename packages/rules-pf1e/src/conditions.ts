import type { ActiveCondition } from '@aigm/domain';
import type { TypedModifierInput } from './types.js';

export type CoreConditionName =
  | 'shaken'
  | 'frightened'
  | 'panicked'
  | 'prone'
  | 'flat-footed'
  | 'blinded'
  | 'dazzled'
  | 'entangled'
  | 'fatigued'
  | 'exhausted'
  | 'sickened'
  | 'nauseated'
  | 'staggered'
  | 'stunned'
  | 'helpless'
  | 'unconscious'
  | 'dying'
  | 'invisible';

export interface ConditionMechanicalProfile {
  readonly name: CoreConditionName;
  readonly attackPenalty?: number;
  readonly meleeAttackPenalty?: number;
  readonly savePenalty?: number;
  readonly skillPenalty?: number;
  readonly acPenalty?: number;
  readonly meleeAcPenalty?: number;
  readonly rangedAcBonus?: number;
  readonly losesDexToAc?: boolean;
  readonly halfSpeed?: boolean;
  readonly cannotAct?: boolean;
}

export const CORE_PF1E_CONDITIONS: Readonly<Record<CoreConditionName, ConditionMechanicalProfile>> =
  {
    shaken: { name: 'shaken', attackPenalty: -2, savePenalty: -2, skillPenalty: -2 },
    frightened: { name: 'frightened', attackPenalty: -2, savePenalty: -2, skillPenalty: -2 },
    panicked: { name: 'panicked', savePenalty: -2, skillPenalty: -2 },
    prone: { name: 'prone', meleeAttackPenalty: -4, meleeAcPenalty: -4, rangedAcBonus: 4 },
    'flat-footed': { name: 'flat-footed', losesDexToAc: true },
    blinded: { name: 'blinded', acPenalty: -2, losesDexToAc: true },
    dazzled: { name: 'dazzled', attackPenalty: -1 },
    entangled: { name: 'entangled', attackPenalty: -2, halfSpeed: true },
    fatigued: { name: 'fatigued', attackPenalty: -1 },
    exhausted: { name: 'exhausted', attackPenalty: -3, halfSpeed: true },
    sickened: { name: 'sickened', attackPenalty: -2, savePenalty: -2, skillPenalty: -2 },
    nauseated: { name: 'nauseated' },
    staggered: { name: 'staggered' },
    stunned: { name: 'stunned', acPenalty: -2, losesDexToAc: true, cannotAct: true },
    helpless: { name: 'helpless', losesDexToAc: true, cannotAct: true },
    unconscious: { name: 'unconscious', losesDexToAc: true, cannotAct: true },
    dying: { name: 'dying', losesDexToAc: true, cannotAct: true },
    invisible: { name: 'invisible' },
  };

const FEAR_LADDER: readonly CoreConditionName[] = ['shaken', 'frightened', 'panicked'];

/**
 * Applies a PF1e condition with authentic fear stacking escalation:
 * - shaken + shaken -> frightened
 * - frightened + fear -> panicked
 * - fatigued + fatigued -> exhausted
 */
export function applyConditionWithEscalation(
  existing: readonly ActiveCondition[],
  incoming: ActiveCondition,
): {
  readonly conditions: ActiveCondition[];
  readonly appliedName: string;
  readonly escalated: boolean;
} {
  const next = existing.map((c) => ({ ...c }));
  const incomingLower = incoming.name.trim().toLowerCase();

  // Fear escalation ladder
  const incomingFearIdx = FEAR_LADDER.indexOf(incomingLower as CoreConditionName);
  if (incomingFearIdx >= 0) {
    const existingFearIdx = next.findIndex((c) =>
      FEAR_LADDER.includes(c.name.trim().toLowerCase() as CoreConditionName),
    );
    if (existingFearIdx >= 0) {
      const current = next[existingFearIdx];
      if (current) {
        const currentRank = FEAR_LADDER.indexOf(
          current.name.trim().toLowerCase() as CoreConditionName,
        );
        const escalatedRank = Math.min(
          FEAR_LADDER.length - 1,
          Math.max(currentRank, incomingFearIdx) + 1,
        );
        const escalatedName = FEAR_LADDER[escalatedRank] ?? 'panicked';
        const mergedDuration =
          current.remainingRounds === null || incoming.remainingRounds === null
            ? null
            : Math.max(current.remainingRounds, incoming.remainingRounds);
        next[existingFearIdx] = {
          ...current,
          name: escalatedName,
          remainingRounds: mergedDuration,
          source: incoming.source || current.source,
        };
        return { conditions: next, appliedName: escalatedName, escalated: true };
      }
    }
  }

  // Fatigue -> Exhausted escalation
  if (incomingLower === 'fatigued') {
    const existingFatiguedIdx = next.findIndex((c) => c.name.trim().toLowerCase() === 'fatigued');
    if (existingFatiguedIdx >= 0) {
      const current = next[existingFatiguedIdx];
      if (current) {
        next[existingFatiguedIdx] = {
          ...current,
          name: 'exhausted',
          source: incoming.source || current.source,
        };
        return { conditions: next, appliedName: 'exhausted', escalated: true };
      }
    }
  }

  next.push({ ...incoming, name: incomingLower });
  return { conditions: next, appliedName: incomingLower, escalated: false };
}

/**
 * Decrements round-based conditions by 1 round and returns both active and expired lists.
 */
export function tickConditionDurations(conditions: readonly ActiveCondition[]): {
  readonly remaining: ActiveCondition[];
  readonly expired: ActiveCondition[];
} {
  const remaining: ActiveCondition[] = [];
  const expired: ActiveCondition[] = [];

  for (const cond of conditions) {
    if (cond.remainingRounds === null) {
      remaining.push({ ...cond });
    } else if (cond.remainingRounds <= 1) {
      expired.push({ ...cond });
    } else {
      remaining.push({ ...cond, remainingRounds: cond.remainingRounds - 1 });
    }
  }

  return { remaining, expired };
}

export function getConditionModifiers(
  conditions: readonly ActiveCondition[],
  target: 'attack' | 'save' | 'skill' | 'ac',
): {
  readonly modifiers: TypedModifierInput[];
  readonly losesDexToAc: boolean;
} {
  const modifiers: TypedModifierInput[] = [];
  let losesDexToAc = false;

  for (const cond of conditions) {
    const profile = CORE_PF1E_CONDITIONS[cond.name.trim().toLowerCase() as CoreConditionName];
    if (!profile) continue;
    if (profile.losesDexToAc) losesDexToAc = true;

    const value =
      target === 'attack'
        ? profile.attackPenalty
        : target === 'save'
          ? profile.savePenalty
          : target === 'skill'
            ? profile.skillPenalty
            : profile.acPenalty;

    if (value !== undefined && value !== 0) {
      modifiers.push({
        label: `Condition: ${profile.name}`,
        value,
        bonusType: 'penalty',
        sourceId: `condition:${profile.name}:${target}`,
        sourceLabel: profile.name,
      });
    }
  }

  return { modifiers, losesDexToAc };
}
