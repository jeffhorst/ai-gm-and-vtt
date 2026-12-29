import type { ActiveCondition } from '@aigm/domain';
import type { ModifierTermInput } from './stacking.js';

export type CanonicalPf1eCondition =
  | 'shaken'
  | 'frightened'
  | 'panicked'
  | 'prone'
  | 'flat-footed'
  | 'blinded'
  | 'entangled'
  | 'fatigued'
  | 'exhausted'
  | 'sickened'
  | 'staggered'
  | 'stunned'
  | 'dying'
  | 'unconscious'
  | 'invisible';

export interface ConditionModifierBundle {
  readonly ac: readonly ModifierTermInput[];
  readonly acMeleeOnly: readonly ModifierTermInput[];
  readonly acRangedOnly: readonly ModifierTermInput[];
  readonly meleeAttack: readonly ModifierTermInput[];
  readonly rangedAttack: readonly ModifierTermInput[];
  readonly saves: readonly ModifierTermInput[];
  readonly reflexSave: readonly ModifierTermInput[];
  readonly skills: readonly ModifierTermInput[];
  readonly abilityChecks: readonly ModifierTermInput[];
  readonly strScoreDelta: number;
  readonly dexScoreDelta: number;
  readonly deniesDexToAc: boolean;
  readonly speedMultiplier: number;
  readonly cannotAct: boolean;
  readonly staggeredSingleActionOnly: boolean;
  readonly notes: readonly string[];
}

export function normalizeConditionName(name: string): string {
  return name.trim().toLowerCase().replace(/\s+/g, '-');
}

const FEAR_LADDER: readonly CanonicalPf1eCondition[] = ['shaken', 'frightened', 'panicked'];

export interface ConditionEscalationResult {
  readonly conditions: ActiveCondition[];
  readonly appliedCondition: ActiveCondition;
  readonly escalatedFrom: string | null;
}

/**
 * Applies a PF1e condition with deterministic fear (`shaken` -> `frightened` -> `panicked`)
 * and fatigue (`fatigued` -> `exhausted`) escalation rules.
 */
export function applyConditionWithEscalation(
  existing: readonly ActiveCondition[],
  incoming: ActiveCondition,
  options: { readonly allowFearEscalation?: boolean } = {},
): ConditionEscalationResult {
  const allowFearEscalation = options.allowFearEscalation ?? true;
  const incomingKey = normalizeConditionName(incoming.name);
  const next = existing.map((c) => ({ ...c }));

  // Fear escalation: shaken + fear -> frightened; frightened + fear -> panicked
  const incomingFearIdx = FEAR_LADDER.indexOf(incomingKey as CanonicalPf1eCondition);
  if (allowFearEscalation && incomingFearIdx >= 0) {
    let highestExistingIdx = -1;
    let highestExisting: ActiveCondition | null = null;
    for (const c of next) {
      const idx = FEAR_LADDER.indexOf(normalizeConditionName(c.name) as CanonicalPf1eCondition);
      if (idx > highestExistingIdx) {
        highestExistingIdx = idx;
        highestExisting = c;
      }
    }

    if (highestExistingIdx >= 0 && highestExisting) {
      const escalatedIdx = Math.min(
        FEAR_LADDER.length - 1,
        Math.max(highestExistingIdx, incomingFearIdx) + 1,
      );
      const escalatedName = FEAR_LADDER[escalatedIdx] ?? 'panicked';
      const filtered = next.filter(
        (c) => !FEAR_LADDER.includes(normalizeConditionName(c.name) as CanonicalPf1eCondition),
      );
      const combinedRounds =
        highestExisting.remainingRounds !== null && incoming.remainingRounds !== null
          ? Math.max(highestExisting.remainingRounds, incoming.remainingRounds)
          : (incoming.remainingRounds ?? highestExisting.remainingRounds);
      const appliedCondition: ActiveCondition = {
        id: incoming.id,
        name: escalatedName,
        remainingRounds: combinedRounds,
        source: incoming.source || highestExisting.source,
      };
      filtered.push(appliedCondition);
      return {
        conditions: filtered,
        appliedCondition,
        escalatedFrom: normalizeConditionName(highestExisting.name),
      };
    }
  }

  // Fatigue escalation: fatigued + fatigued -> exhausted
  if (incomingKey === 'fatigued') {
    const existingFatigued = next.find((c) => normalizeConditionName(c.name) === 'fatigued');
    if (existingFatigued) {
      const filtered = next.filter((c) => normalizeConditionName(c.name) !== 'fatigued');
      const appliedCondition: ActiveCondition = {
        id: incoming.id,
        name: 'exhausted',
        remainingRounds: incoming.remainingRounds ?? existingFatigued.remainingRounds,
        source: incoming.source || existingFatigued.source,
      };
      filtered.push(appliedCondition);
      return {
        conditions: filtered,
        appliedCondition,
        escalatedFrom: 'fatigued',
      };
    }
  }

  // Replace existing same-name condition if present (keeping longer duration)
  const existingSameIdx = next.findIndex((c) => normalizeConditionName(c.name) === incomingKey);
  if (existingSameIdx >= 0) {
    const prev = next[existingSameIdx];
    const remainingRounds =
      prev && prev.remainingRounds !== null && incoming.remainingRounds !== null
        ? Math.max(prev.remainingRounds, incoming.remainingRounds)
        : incoming.remainingRounds;
    const updated: ActiveCondition = {
      ...incoming,
      remainingRounds,
    };
    next[existingSameIdx] = updated;
    return {
      conditions: next,
      appliedCondition: updated,
      escalatedFrom: null,
    };
  }

  next.push({ ...incoming });
  return {
    conditions: next,
    appliedCondition: { ...incoming },
    escalatedFrom: null,
  };
}

/**
 * Ticks down remainingRounds on active conditions by `rounds` (default 1),
 * expiring conditions whose remainingRounds reach 0. Permanent/indefinite conditions
 * (`remainingRounds === null`) persist unchanged.
 */
export function tickConditionDurations(
  conditions: readonly ActiveCondition[],
  rounds = 1,
): { readonly remaining: ActiveCondition[]; readonly expired: ActiveCondition[] } {
  const step = Math.max(1, Math.floor(rounds));
  const remaining: ActiveCondition[] = [];
  const expired: ActiveCondition[] = [];

  for (const cond of conditions) {
    if (cond.remainingRounds === null) {
      remaining.push({ ...cond });
      continue;
    }
    const nextRounds = cond.remainingRounds - step;
    if (nextRounds <= 0) {
      expired.push({ ...cond });
    } else {
      remaining.push({ ...cond, remainingRounds: nextRounds });
    }
  }

  return { remaining, expired };
}

/**
 * Translates active PF1e conditions into structured ModifierTermInput lists
 * for deterministic AC, attack, save, skill, ability, and speed recalculation.
 */
export function getConditionModifiers(
  conditions: readonly ActiveCondition[],
): ConditionModifierBundle {
  const ac: ModifierTermInput[] = [];
  const acMeleeOnly: ModifierTermInput[] = [];
  const acRangedOnly: ModifierTermInput[] = [];
  const meleeAttack: ModifierTermInput[] = [];
  const rangedAttack: ModifierTermInput[] = [];
  const saves: ModifierTermInput[] = [];
  const reflexSave: ModifierTermInput[] = [];
  const skills: ModifierTermInput[] = [];
  const abilityChecks: ModifierTermInput[] = [];
  const notes: string[] = [];

  let strScoreDelta = 0;
  let dexScoreDelta = 0;
  let deniesDexToAc = false;
  let speedMultiplier = 1;
  let cannotAct = false;
  let staggeredSingleActionOnly = false;

  const seen = new Set<string>();

  for (const cond of conditions) {
    const key = normalizeConditionName(cond.name);
    if (seen.has(key)) continue;
    seen.add(key);

    const srcId = `cond:${key}`;
    const srcLabel = cond.name;

    switch (key as CanonicalPf1eCondition) {
      case 'shaken':
      case 'frightened':
      case 'panicked': {
        // All fear states share the -2 fear penalty (does not stack with itself)
        const fearSrcId = 'cond:fear';
        meleeAttack.push({
          label: `${cond.name} (fear)`,
          value: -2,
          bonusType: 'penalty',
          sourceId: fearSrcId,
          sourceLabel: srcLabel,
        });
        rangedAttack.push({
          label: `${cond.name} (fear)`,
          value: -2,
          bonusType: 'penalty',
          sourceId: fearSrcId,
          sourceLabel: srcLabel,
        });
        saves.push({
          label: `${cond.name} (fear)`,
          value: -2,
          bonusType: 'penalty',
          sourceId: fearSrcId,
          sourceLabel: srcLabel,
        });
        skills.push({
          label: `${cond.name} (fear)`,
          value: -2,
          bonusType: 'penalty',
          sourceId: fearSrcId,
          sourceLabel: srcLabel,
        });
        abilityChecks.push({
          label: `${cond.name} (fear)`,
          value: -2,
          bonusType: 'penalty',
          sourceId: fearSrcId,
          sourceLabel: srcLabel,
        });
        if (key === 'frightened') {
          notes.push('Frightened: must flee from source of fear.');
        } else if (key === 'panicked') {
          notes.push('Panicked: drops held items and flees at top speed.');
        }
        break;
      }

      case 'prone': {
        meleeAttack.push({
          label: 'Prone (melee)',
          value: -4,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        acMeleeOnly.push({
          label: 'Prone (vs melee)',
          value: -4,
          bonusType: 'penalty',
          sourceId: `${srcId}-melee`,
          sourceLabel: srcLabel,
        });
        acRangedOnly.push({
          label: 'Prone (vs ranged)',
          value: 4,
          bonusType: 'circumstance',
          sourceId: `${srcId}-ranged`,
          sourceLabel: srcLabel,
        });
        notes.push('Prone: -4 melee attack, -4 AC vs melee, +4 AC vs ranged.');
        break;
      }

      case 'flat-footed': {
        deniesDexToAc = true;
        notes.push('Flat-footed: loses Dex bonus to AC and cannot make AoOs.');
        break;
      }

      case 'blinded': {
        deniesDexToAc = true;
        ac.push({
          label: 'Blinded',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        notes.push('Blinded: -2 AC, loses Dex to AC, 50% miss chance, fails sight Perception.');
        break;
      }

      case 'entangled': {
        meleeAttack.push({
          label: 'Entangled',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        rangedAttack.push({
          label: 'Entangled',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        dexScoreDelta -= 4;
        speedMultiplier = Math.min(speedMultiplier, 0.5);
        notes.push('Entangled: half speed, -2 attack, -4 Dex, concentration DC 15+spell level.');
        break;
      }

      case 'fatigued': {
        strScoreDelta -= 2;
        dexScoreDelta -= 2;
        notes.push('Fatigued: -2 Str, -2 Dex, cannot run or charge.');
        break;
      }

      case 'exhausted': {
        strScoreDelta -= 6;
        dexScoreDelta -= 6;
        speedMultiplier = Math.min(speedMultiplier, 0.5);
        notes.push('Exhausted: half speed, -6 Str, -6 Dex, cannot run or charge.');
        break;
      }

      case 'sickened': {
        meleeAttack.push({
          label: 'Sickened',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        rangedAttack.push({
          label: 'Sickened',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        saves.push({
          label: 'Sickened',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        skills.push({
          label: 'Sickened',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        abilityChecks.push({
          label: 'Sickened',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        notes.push('Sickened: -2 attacks, weapon damage, saves, skills, and ability checks.');
        break;
      }

      case 'staggered': {
        staggeredSingleActionOnly = true;
        notes.push('Staggered: may take only a single move or standard action per round.');
        break;
      }

      case 'stunned': {
        deniesDexToAc = true;
        cannotAct = true;
        ac.push({
          label: 'Stunned',
          value: -2,
          bonusType: 'penalty',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        notes.push('Stunned: drops held items, cannot act, -2 AC, loses Dex to AC.');
        break;
      }

      case 'dying': {
        deniesDexToAc = true;
        cannotAct = true;
        notes.push('Dying: unconscious and helpless; stabilize check DC 10 + negative HP.');
        break;
      }

      case 'unconscious': {
        deniesDexToAc = true;
        cannotAct = true;
        notes.push('Unconscious: helpless (effective Dex 0, -4 AC vs melee).');
        break;
      }

      case 'invisible': {
        meleeAttack.push({
          label: 'Invisible',
          value: 2,
          bonusType: 'untyped',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        rangedAttack.push({
          label: 'Invisible',
          value: 2,
          bonusType: 'untyped',
          sourceId: srcId,
          sourceLabel: srcLabel,
        });
        notes.push('Invisible: +2 attack, ignores target Dex to AC, +20/+40 Stealth.');
        break;
      }
    }
  }

  return {
    ac,
    acMeleeOnly,
    acRangedOnly,
    meleeAttack,
    rangedAttack,
    saves,
    reflexSave,
    skills,
    abilityChecks,
    strScoreDelta,
    dexScoreDelta,
    deniesDexToAc,
    speedMultiplier,
    cannotAct,
    staggeredSingleActionOnly,
    notes,
  };
}
