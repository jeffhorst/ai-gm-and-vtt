import type { ModifierTerm, Pf1eBonusType, TypedModifierInput } from './types.js';

/**
 * Pathfinder 1e ability modifier: floor((score - 10) / 2).
 */
export function abilityModifier(score: number): number {
  return Math.floor((score - 10) / 2);
}

const STACKING_BONUS_TYPES = new Set<Pf1eBonusType>([
  'class',
  'untyped',
  'dodge',
  'circumstance',
  'penalty',
  'bab',
  'ability',
]);

/**
 * Deterministic PF1e typed bonus stacking resolver (carried forward from Daystar):
 * - Filters inactive, wrong-target, and expired inputs (preserving them as suppressed terms).
 * - Blocks duplicate identical sourceId stacking.
 * - Stacks penalties and stacking bonus types (untyped, dodge, circumstance, bab, ability).
 * - Keeps only the highest positive bonus for each non-stacking bonus type
 *   (armor, shield, enhancement, deflection, natural-armor, morale, competence, resistance,
 *    sacred, profane, luck, insight, alchemical, size, trait).
 */
export function stackTypedTerms(inputs: readonly TypedModifierInput[]): {
  readonly total: number;
  readonly terms: readonly ModifierTerm[];
} {
  const results: ModifierTerm[] = [];
  const bestByType = new Map<Pf1eBonusType, { index: number; value: number }>();
  const seenSourceIds = new Set<string>();

  for (const item of inputs) {
    if (item.active === false || item.targetMatches === false || item.expired === true) {
      results.push({
        label: item.label,
        value: item.value,
        bonusType: item.bonusType,
        sourceId: item.sourceId,
        sourceLabel: item.sourceLabel,
        applied: false,
        reason: 'inactive/expired',
      });
      continue;
    }

    if (seenSourceIds.has(item.sourceId)) {
      results.push({
        label: item.label,
        value: item.value,
        bonusType: item.bonusType,
        sourceId: item.sourceId,
        sourceLabel: item.sourceLabel,
        applied: false,
        reason: 'duplicate source',
      });
      continue;
    }
    seenSourceIds.add(item.sourceId);

    if (item.value < 0 || STACKING_BONUS_TYPES.has(item.bonusType)) {
      results.push({
        label: item.label,
        value: item.value,
        bonusType: item.bonusType,
        sourceId: item.sourceId,
        sourceLabel: item.sourceLabel,
        applied: true,
      });
      continue;
    }

    const existing = bestByType.get(item.bonusType);
    if (!existing) {
      const idx = results.length;
      results.push({
        label: item.label,
        value: item.value,
        bonusType: item.bonusType,
        sourceId: item.sourceId,
        sourceLabel: item.sourceLabel,
        applied: true,
      });
      bestByType.set(item.bonusType, { index: idx, value: item.value });
    } else if (item.value > existing.value) {
      const prev = results[existing.index];
      if (prev) {
        results[existing.index] = {
          ...prev,
          applied: false,
          reason: `superseded by higher ${item.bonusType} bonus`,
        };
      }
      const idx = results.length;
      results.push({
        label: item.label,
        value: item.value,
        bonusType: item.bonusType,
        sourceId: item.sourceId,
        sourceLabel: item.sourceLabel,
        applied: true,
      });
      bestByType.set(item.bonusType, { index: idx, value: item.value });
    } else {
      results.push({
        label: item.label,
        value: item.value,
        bonusType: item.bonusType,
        sourceId: item.sourceId,
        sourceLabel: item.sourceLabel,
        applied: false,
        reason: `superseded by ${item.bonusType} bonus`,
      });
    }
  }

  const total = results.reduce((sum, t) => (t.applied ? sum + t.value : sum), 0);
  return { total, terms: results };
}

export interface RulePackDefinition {
  readonly id: string;
  readonly title: string;
  readonly edition: 'PF1e';
  readonly version: string;
}

export interface HouseRuling {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly active: boolean;
}

export class RulePackRegistry {
  private readonly packs = new Map<string, RulePackDefinition>();
  private readonly rulings: HouseRuling[] = [];

  constructor(initialPacks?: readonly RulePackDefinition[]) {
    const defaults: readonly RulePackDefinition[] = initialPacks ?? [
      { id: 'pf1e-core', title: 'Pathfinder 1e Core Rulebook', edition: 'PF1e', version: '1.0.0' },
      {
        id: 'pf1e-ultimate-campaign',
        title: 'Ultimate Campaign & Kingmaker Reference',
        edition: 'PF1e',
        version: '1.0.0',
      },
      {
        id: 'pf1e-bestiary',
        title: 'Pathfinder 1e Bestiary (pf1e.sqlite)',
        edition: 'PF1e',
        version: '1.0.0',
      },
    ];
    for (const p of defaults) this.packs.set(p.id, p);
  }

  registerPack(pack: RulePackDefinition): void {
    this.packs.set(pack.id, pack);
  }

  listPacks(): RulePackDefinition[] {
    return [...this.packs.values()];
  }

  addHouseRuling(ruling: HouseRuling): void {
    this.rulings.push(ruling);
  }

  listActiveHouseRulings(): HouseRuling[] {
    return this.rulings.filter((r) => r.active);
  }
}
