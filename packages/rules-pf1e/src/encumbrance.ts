import type { Actor, Container, InventoryItem, Pf1eSize } from '@aigm/domain';
import { DEFAULT_PF1E_HOUSE_RULINGS, type HouseRulings } from './stacking.js';

export type EncumbranceBand = 'light' | 'medium' | 'heavy' | 'overloaded';

export interface ContainerWeightSummary {
  readonly containerId: string;
  readonly name: string;
  readonly baseWeightLb: number;
  readonly contentsWeightLb: number;
  readonly maxWeightLb: number | null;
  readonly ignoresContentWeight: boolean;
  readonly overCapacity: boolean;
  readonly effectiveCarriedLb: number;
}

export interface EncumbranceSummary {
  readonly effectiveStrength: number;
  readonly carryMultiplier: number;
  readonly hasHeavyloadBelt: boolean;
  readonly hasAntHaul: boolean;
  readonly carriedWeightLb: number;
  readonly exemptedContainerWeightLb: number;
  readonly totalGrossOwnedWeightLb: number;
  readonly lightMaxLb: number;
  readonly mediumMaxLb: number;
  readonly heavyMaxLb: number;
  readonly band: EncumbranceBand;
  readonly maxDexBonus: number | null;
  readonly armorCheckPenalty: number;
  readonly speedReduced: boolean;
  readonly containers: readonly ContainerWeightSummary[];
}

export interface UndeadControlPoolSummary {
  readonly baseCasterLevel: number;
  readonly hasUndeadMaster: boolean;
  readonly effectiveCasterLevel: number;
  readonly hdPerCasterLevel: number;
  readonly maxControlPoolHd: number;
  readonly maxSingleCastAnimateHd: number;
  readonly maxSingleCastDesecrateHd: number;
  readonly commandUndeadFeatPoolHd: number;
  readonly controlledUndead: readonly {
    readonly actorId: string;
    readonly name: string;
    readonly hd: number;
  }[];
  readonly usedHd: number;
  readonly remainingHd: number;
  readonly overLimit: boolean;
}

/**
 * Official Pathfinder 1e Carrying Capacity heavy load table for Strength 1..29 (Medium biped).
 * Light = floor(heavy / 3), Medium = floor(heavy * 2 / 3), Heavy = table[str].
 * For Strength >= 30, every +10 Strength quadruples carrying capacity.
 */
const PF1E_HEAVY_LOAD_TABLE: readonly number[] = [
  0, // 0
  10, // 1
  20, // 2
  30, // 3
  40, // 4
  50, // 5
  60, // 6
  70, // 7
  80, // 8
  90, // 9
  100, // 10
  115, // 11
  130, // 12
  150, // 13
  175, // 14
  200, // 15
  230, // 16
  260, // 17
  300, // 18
  350, // 19
  400, // 20
  460, // 21
  520, // 22
  600, // 23
  700, // 24
  800, // 25
  920, // 26
  1040, // 27
  1200, // 28
  1400, // 29
];

const BIPED_SIZE_MULTIPLIER: Readonly<Record<Pf1eSize, number>> = {
  Fine: 0.125,
  Diminutive: 0.25,
  Tiny: 0.5,
  Small: 0.75,
  Medium: 1,
  Large: 2,
  Huge: 4,
  Gargantuan: 8,
  Colossal: 16,
};

const QUADRUPED_SIZE_MULTIPLIER: Readonly<Record<Pf1eSize, number>> = {
  Fine: 0.25,
  Diminutive: 0.5,
  Tiny: 0.75,
  Small: 1,
  Medium: 1.5,
  Large: 3,
  Huge: 6,
  Gargantuan: 12,
  Colossal: 24,
};

export function baseHeavyLoadForStrength(strScore: number): number {
  const s = Math.max(0, Math.floor(strScore));
  if (s === 0) return 0;
  if (s <= 29) return PF1E_HEAVY_LOAD_TABLE[s] ?? 100;
  const tens = Math.floor((s - 20) / 10);
  const rem = 20 + ((s - 20) % 10);
  return (PF1E_HEAVY_LOAD_TABLE[rem] ?? 400) * 4 ** tens;
}

function roundLb(val: number): number {
  return Math.round(val * 100) / 100;
}

function isHeavyloadBeltEquipped(items: readonly InventoryItem[], actor: Actor): boolean {
  const equippedBelt = items.some(
    (item) =>
      item.ownerActorId === actor.id && item.equippedSlot !== null && /heavyload/i.test(item.name),
  );
  if (equippedBelt) return true;
  // Also recognize if listed directly on specialAbilities and no unequipped Heavyload belt contradicts it
  const hasUnequippedBelt = items.some(
    (item) =>
      item.ownerActorId === actor.id && item.equippedSlot === null && /heavyload/i.test(item.name),
  );
  if (hasUnequippedBelt) return false;
  return actor.specialAbilities.some((s) => /heavyload/i.test(s));
}

function isInsideExemptContainer(
  containerId: string | null,
  containerById: ReadonlyMap<string, Container>,
): Container | null {
  let cursor = containerId;
  const visited = new Set<string>();
  while (cursor) {
    if (visited.has(cursor)) break;
    visited.add(cursor);
    const cont = containerById.get(cursor);
    if (!cont) break;
    if (cont.ignoresContentWeight) return cont;
    cursor = cont.parentContainerId;
  }
  return null;
}

/**
 * Computes PF1e carrying capacity and encumbrance, handling:
 * - Strength table & size/quadruped multipliers
 * - Heavyload Belt / Ant Haul 3x capacity multiplier
 * - Bag of Holding (ignoresContentWeight: true) content-weight exemption + capacity tracking
 * - Avoiding double-counting when a container also appears as an inventory item row (Hero Lab .por)
 */
export function computeEncumbrance(params: {
  readonly actor: Actor;
  readonly items: readonly InventoryItem[];
  readonly containers: readonly Container[];
  readonly effectiveStrength?: number;
  readonly hasAntHaul?: boolean;
  readonly isQuadruped?: boolean;
}): EncumbranceSummary {
  const { actor, items, containers } = params;
  const effectiveStrength = params.effectiveStrength ?? actor.abilities.str;
  const isQuadruped =
    params.isQuadruped ??
    /\b(horse|pony|wolf|dog|mount|riding)\b/i.test(`${actor.name} ${actor.race}`);

  const actorItems = items.filter((i) => i.ownerActorId === actor.id);
  const actorContainers = containers.filter((c) => c.ownerActorId === actor.id);
  const containerById = new Map(actorContainers.map((c) => [c.id, c]));

  const hasHeavyloadBelt = isHeavyloadBeltEquipped(actorItems, actor);
  const hasAntHaul = params.hasAntHaul ?? false;
  // Heavyload belt acts as permanent Ant Haul (same effect, does not stack with Ant Haul spell)
  const spellMultiplier = hasHeavyloadBelt || hasAntHaul ? 3 : 1;
  const sizeMult = isQuadruped
    ? QUADRUPED_SIZE_MULTIPLIER[actor.size]
    : BIPED_SIZE_MULTIPLIER[actor.size];
  const carryMultiplier = sizeMult * spellMultiplier;

  const baseHeavy = baseHeavyLoadForStrength(effectiveStrength);
  const heavyMaxLb = roundLb(baseHeavy * carryMultiplier);
  const lightMaxLb = roundLb(Math.floor(baseHeavy / 3) * carryMultiplier);
  const mediumMaxLb = roundLb(Math.floor((baseHeavy * 2) / 3) * carryMultiplier);

  // Track contents per container
  const contentsWeightByContainer = new Map<string, number>();
  for (const c of actorContainers) {
    contentsWeightByContainer.set(c.id, 0);
  }

  // Names of containers owned by actor (to prevent double-counting Hero Lab container items)
  const matchedContainerNames = new Set<string>();

  let looseCarriedLb = 0;
  let exemptedContainerWeightLb = 0;
  let totalGrossOwnedWeightLb = 0;

  for (const item of actorItems) {
    const itemTotalWeight = item.weightEachLb * item.quantity;
    totalGrossOwnedWeightLb += itemTotalWeight;

    // If this item represents one of the actor's containers (same normalized name, not inside another container),
    // track that its base weight is already accounted for via the container object.
    const matchingContainer =
      item.containerId === null
        ? actorContainers.find(
            (c) =>
              c.name.trim().toLowerCase() === item.name.trim().toLowerCase() &&
              !matchedContainerNames.has(c.id),
          )
        : undefined;

    if (matchingContainer) {
      matchedContainerNames.add(matchingContainer.id);
      continue;
    }

    if (item.containerId && containerById.has(item.containerId)) {
      const prev = contentsWeightByContainer.get(item.containerId) ?? 0;
      contentsWeightByContainer.set(item.containerId, prev + itemTotalWeight);
    }

    const exemptAncestor = isInsideExemptContainer(item.containerId, containerById);
    if (exemptAncestor) {
      exemptedContainerWeightLb += itemTotalWeight;
    } else {
      looseCarriedLb += itemTotalWeight;
    }
  }

  // Add container base weights (respecting parent exempt containers too)
  let containerBaseCarriedLb = 0;
  const containerSummaries: ContainerWeightSummary[] = [];

  for (const cont of actorContainers) {
    const contentsWeightLb = roundLb(contentsWeightByContainer.get(cont.id) ?? 0);
    const parentExempt = isInsideExemptContainer(cont.parentContainerId, containerById);

    // If container base weight wasn't already added to totalGrossOwnedWeightLb via matching item, add it
    if (!matchedContainerNames.has(cont.id)) {
      totalGrossOwnedWeightLb += cont.baseWeightLb;
    }

    const effectiveCarriedLb = parentExempt
      ? 0
      : cont.ignoresContentWeight
        ? cont.baseWeightLb
        : roundLb(cont.baseWeightLb + contentsWeightLb);

    if (parentExempt) {
      exemptedContainerWeightLb += cont.baseWeightLb;
    } else {
      containerBaseCarriedLb += cont.baseWeightLb;
    }

    containerSummaries.push({
      containerId: cont.id,
      name: cont.name,
      baseWeightLb: cont.baseWeightLb,
      contentsWeightLb,
      maxWeightLb: cont.maxWeightLb,
      ignoresContentWeight: cont.ignoresContentWeight,
      overCapacity: cont.maxWeightLb !== null && contentsWeightLb > cont.maxWeightLb,
      effectiveCarriedLb,
    });
  }

  // Include coin weight if any (PF1e: 50 coins = 1 lb; only count if > 0, optional/standard)
  const carriedWeightLb = roundLb(looseCarriedLb + containerBaseCarriedLb);

  let band: EncumbranceBand = 'light';
  let maxDexBonus: number | null = null;
  let armorCheckPenalty = 0;
  let speedReduced = false;

  if (carriedWeightLb > heavyMaxLb) {
    band = 'overloaded';
    maxDexBonus = 0;
    armorCheckPenalty = -6;
    speedReduced = true;
  } else if (carriedWeightLb > mediumMaxLb) {
    band = 'heavy';
    maxDexBonus = 1;
    armorCheckPenalty = -6;
    speedReduced = true;
  } else if (carriedWeightLb > lightMaxLb) {
    band = 'medium';
    maxDexBonus = 3;
    armorCheckPenalty = -3;
    speedReduced = true;
  }

  return {
    effectiveStrength,
    carryMultiplier,
    hasHeavyloadBelt,
    hasAntHaul,
    carriedWeightLb,
    exemptedContainerWeightLb: roundLb(exemptedContainerWeightLb),
    totalGrossOwnedWeightLb: roundLb(totalGrossOwnedWeightLb),
    lightMaxLb,
    mediumMaxLb,
    heavyMaxLb,
    band,
    maxDexBonus,
    armorCheckPenalty,
    speedReduced,
    containers: containerSummaries,
  };
}

/**
 * Computes PF1e Necromancy Undead HD Control Pool (`4 * CL`, scaled by Undead Master feat).
 */
export function computeUndeadControlPool(params: {
  readonly caster: Actor;
  readonly controlledUndead?: readonly Actor[];
  readonly houseRulings?: HouseRulings;
}): UndeadControlPoolSummary {
  const rulings = params.houseRulings ?? DEFAULT_PF1E_HOUSE_RULINGS;
  const baseCasterLevel = Math.max(0, params.caster.casterLevel);
  const hasUndeadMaster = params.caster.feats.some((f) => /undead master/i.test(f));

  const effectiveCasterLevel = hasUndeadMaster ? baseCasterLevel + 4 : baseCasterLevel;
  const poolCl = rulings.undeadMasterScalesControlPool ? effectiveCasterLevel : baseCasterLevel;
  const maxControlPoolHd = poolCl * rulings.undeadHdPerCasterLevel;
  const maxSingleCastAnimateHd = effectiveCasterLevel * 2;
  const maxSingleCastDesecrateHd = effectiveCasterLevel * 4;
  const commandUndeadFeatPoolHd = effectiveCasterLevel;

  const undeadList = (params.controlledUndead ?? [])
    .filter((a) => a.kind === 'undead' || a.ownerActorId === params.caster.id)
    .filter((a) => a.kind === 'undead')
    .map((u) => ({
      actorId: u.id,
      name: u.name,
      hd: Math.max(1, u.level),
    }));

  const usedHd = undeadList.reduce((acc, u) => acc + u.hd, 0);
  const remainingHd = Math.max(0, maxControlPoolHd - usedHd);

  return {
    baseCasterLevel,
    hasUndeadMaster,
    effectiveCasterLevel,
    hdPerCasterLevel: rulings.undeadHdPerCasterLevel,
    maxControlPoolHd,
    maxSingleCastAnimateHd,
    maxSingleCastDesecrateHd,
    commandUndeadFeatPoolHd,
    controlledUndead: undeadList,
    usedHd,
    remainingHd,
    overLimit: usedHd > maxControlPoolHd,
  };
}
