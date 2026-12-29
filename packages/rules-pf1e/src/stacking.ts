import type { DiagonalRuleMode } from '@aigm/domain';
import type { ModifierTerm, Pf1eBonusType } from './index.js';

export type SuppressionReason = 'inactive' | 'expired' | 'duplicate-source' | 'same-bonus-type';

export interface ModifierTermInput {
  readonly label: string;
  readonly value: number;
  readonly bonusType: Pf1eBonusType;
  readonly sourceId: string;
  readonly sourceLabel: string;
  readonly active?: boolean;
  readonly expired?: boolean;
}

export interface EvaluatedModifierTerm extends ModifierTerm {
  readonly suppressionReason?: SuppressionReason;
}

export interface StackedModifiersResult {
  readonly total: number;
  readonly applied: readonly EvaluatedModifierTerm[];
  readonly suppressed: readonly EvaluatedModifierTerm[];
  readonly all: readonly EvaluatedModifierTerm[];
}

/**
 * All 21 PF1e bonus types.
 */
export const PF1E_BONUS_TYPES: readonly Pf1eBonusType[] = [
  'untyped',
  'dodge',
  'circumstance',
  'penalty',
  'enhancement',
  'morale',
  'deflection',
  'armor',
  'shield',
  'natural-armor',
  'resistance',
  'luck',
  'insight',
  'sacred',
  'profane',
  'competence',
  'alchemical',
  'size',
  'trait',
  'bab',
  'ability',
] as const;

/**
 * PF1e bonus types that stack with other distinct sources of the same type.
 * Note: 'circumstance' stacks when from different sources (same sourceId is still blocked).
 */
const STACKING_BONUS_TYPES = new Set<Pf1eBonusType>([
  'untyped',
  'dodge',
  'circumstance',
  'penalty',
  'bab',
  'ability',
]);

/**
 * Deterministic Pathfinder 1e typed bonus stacking engine.
 * - Filters out inactive (`active === false`) and expired (`expired === true`) terms.
 * - Blocks duplicate `sourceId` terms (highest magnitude wins; ties keep first).
 * - Applies all penalties (negative values) and stacking bonus types from distinct sources.
 * - For non-stacking bonus types with positive values, only the single highest bonus applies.
 * - Returns applied and suppressed `EvaluatedModifierTerm` lists for full math tooltips & receipts.
 */
export function stackTypedTerms(terms: readonly ModifierTermInput[]): StackedModifiersResult {
  const all: EvaluatedModifierTerm[] = new Array(terms.length);
  const activeIndices: number[] = [];

  // Pass 1: Filter inactive / expired terms
  for (let i = 0; i < terms.length; i += 1) {
    const t = terms[i];
    if (!t) continue;
    if (t.expired === true) {
      all[i] = {
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
        applied: false,
        suppressionReason: 'expired',
      };
      continue;
    }
    if (t.active === false) {
      all[i] = {
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
        applied: false,
        suppressionReason: 'inactive',
      };
      continue;
    }
    activeIndices.push(i);
  }

  // Pass 2: Duplicate sourceId blocking (same source never stacks with itself on the same stat).
  // Keep the strongest magnitude per sourceId (first wins ties).
  const bestBySource = new Map<string, number>();
  for (const idx of activeIndices) {
    const t = terms[idx];
    if (!t) continue;
    const prevIdx = bestBySource.get(t.sourceId);
    if (prevIdx === undefined) {
      bestBySource.set(t.sourceId, idx);
    } else {
      const prev = terms[prevIdx];
      if (prev && Math.abs(t.value) > Math.abs(prev.value)) {
        bestBySource.set(t.sourceId, idx);
      }
    }
  }

  const dedupedIndices: number[] = [];
  for (const idx of activeIndices) {
    const t = terms[idx];
    if (!t) continue;
    if (bestBySource.get(t.sourceId) !== idx) {
      all[idx] = {
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
        applied: false,
        suppressionReason: 'duplicate-source',
      };
    } else {
      dedupedIndices.push(idx);
    }
  }

  // Pass 3: Non-stacking positive typed bonuses — highest positive bonus per bonusType wins
  const bestPositiveByType = new Map<Pf1eBonusType, number>();
  for (const idx of dedupedIndices) {
    const t = terms[idx];
    if (!t) continue;
    if (t.value <= 0 || STACKING_BONUS_TYPES.has(t.bonusType)) continue;
    const prevIdx = bestPositiveByType.get(t.bonusType);
    if (prevIdx === undefined) {
      bestPositiveByType.set(t.bonusType, idx);
    } else {
      const prev = terms[prevIdx];
      if (prev && t.value > prev.value) {
        bestPositiveByType.set(t.bonusType, idx);
      }
    }
  }

  let total = 0;
  const applied: EvaluatedModifierTerm[] = [];
  const suppressed: EvaluatedModifierTerm[] = [];

  for (let i = 0; i < terms.length; i += 1) {
    const existing = all[i];
    if (existing) {
      suppressed.push(existing);
      continue;
    }
    const t = terms[i];
    if (!t) continue;

    const isSuppressedByType =
      t.value > 0 &&
      !STACKING_BONUS_TYPES.has(t.bonusType) &&
      bestPositiveByType.get(t.bonusType) !== i;

    if (isSuppressedByType) {
      const term: EvaluatedModifierTerm = {
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
        applied: false,
        suppressionReason: 'same-bonus-type',
      };
      all[i] = term;
      suppressed.push(term);
    } else {
      const term: EvaluatedModifierTerm = {
        label: t.label,
        value: t.value,
        bonusType: t.bonusType,
        sourceId: t.sourceId,
        sourceLabel: t.sourceLabel,
        applied: true,
      };
      all[i] = term;
      applied.push(term);
      total += t.value;
    }
  }

  return { total, applied, suppressed, all };
}

export interface HouseRulings {
  readonly diagonalRule: DiagonalRuleMode;
  readonly flankingAttackBonus: number;
  readonly allowPhysicalDice: boolean;
  readonly oppositionSchoolSlotCost: number;
  readonly undeadHdPerCasterLevel: number;
  readonly undeadMasterScalesControlPool: boolean;
  readonly arcaneBondMissingBaseDc: number;
  readonly criticalConfirmationRequired: boolean;
  readonly customFlags: Readonly<Record<string, boolean | number | string>>;
}

export const DEFAULT_PF1E_HOUSE_RULINGS: HouseRulings = {
  diagonalRule: '5-10-5',
  flankingAttackBonus: 2,
  allowPhysicalDice: true,
  oppositionSchoolSlotCost: 2,
  undeadHdPerCasterLevel: 4,
  undeadMasterScalesControlPool: true,
  arcaneBondMissingBaseDc: 20,
  criticalConfirmationRequired: true,
  customFlags: {},
};

export interface RulePack {
  readonly id: string;
  readonly name: string;
  readonly version: string;
  readonly description: string;
  readonly houseRulings?: Partial<HouseRulings>;
  readonly globalModifiers?: Readonly<Record<string, readonly ModifierTermInput[]>>;
}

export class RulePackRegistry {
  private readonly packs = new Map<string, RulePack>();

  constructor(initialPacks: readonly RulePack[] = []) {
    for (const pack of initialPacks) {
      this.register(pack);
    }
  }

  register(pack: RulePack): void {
    this.packs.set(pack.id, pack);
  }

  get(id: string): RulePack | undefined {
    return this.packs.get(id);
  }

  list(): readonly RulePack[] {
    return [...this.packs.values()];
  }

  resolveHouseRulings(
    enabledPackIds: readonly string[],
    overrides: Partial<HouseRulings> = {},
  ): HouseRulings {
    let customFlags: Record<string, boolean | number | string> = {
      ...DEFAULT_PF1E_HOUSE_RULINGS.customFlags,
    };
    let merged: HouseRulings = { ...DEFAULT_PF1E_HOUSE_RULINGS };

    for (const packId of enabledPackIds) {
      const pack = this.packs.get(packId);
      if (!pack?.houseRulings) continue;
      if (pack.houseRulings.customFlags) {
        customFlags = { ...customFlags, ...pack.houseRulings.customFlags };
      }
      merged = {
        ...merged,
        ...pack.houseRulings,
        customFlags,
      };
    }

    if (overrides.customFlags) {
      customFlags = { ...customFlags, ...overrides.customFlags };
    }

    return {
      ...merged,
      ...overrides,
      customFlags,
    };
  }

  collectGlobalModifiers(
    enabledPackIds: readonly string[],
    targetStat: string,
  ): readonly ModifierTermInput[] {
    const out: ModifierTermInput[] = [];
    for (const packId of enabledPackIds) {
      const pack = this.packs.get(packId);
      const terms = pack?.globalModifiers?.[targetStat];
      if (terms) out.push(...terms);
    }
    return out;
  }
}

export const CORE_PF1E_RULE_PACK: RulePack = {
  id: 'pf1e-core',
  name: 'Pathfinder 1e Core Rules',
  version: '1.0.0',
  description:
    'Standard PF1e 5-10-5 diagonals, typed stacking, flanking +2, and Arcane Bond rules.',
  houseRulings: DEFAULT_PF1E_HOUSE_RULINGS,
};

export function createDefaultRulePackRegistry(): RulePackRegistry {
  return new RulePackRegistry([CORE_PF1E_RULE_PACK]);
}
