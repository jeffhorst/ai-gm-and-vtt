import type { Actor, AtlasHexSite } from '@aigm/domain';
import { resolveSkillCheck } from './actions.js';
import type { RngFn } from './dice.js';

export interface TerrainTravelRule {
  readonly multiplier: number;
  readonly survivalForageDc: number;
  readonly encounterChance: number;
  readonly label: string;
}

/**
 * Pathfinder 1e Core Rulebook Overland Movement terrain multipliers & foraging DCs.
 */
export const PF1E_TERRAIN_TRAVEL_RULES: Readonly<Record<string, TerrainTravelRule>> = {
  road: { multiplier: 1.0, survivalForageDc: 10, encounterChance: 0.15, label: 'Road / Highway' },
  plains: { multiplier: 0.75, survivalForageDc: 10, encounterChance: 0.2, label: 'Plains' },
  forest: { multiplier: 0.5, survivalForageDc: 10, encounterChance: 0.25, label: 'Forest' },
  hills: { multiplier: 0.5, survivalForageDc: 12, encounterChance: 0.25, label: 'Hills' },
  swamp: { multiplier: 0.5, survivalForageDc: 12, encounterChance: 0.3, label: 'Swamp / Marsh' },
  mountain: { multiplier: 0.5, survivalForageDc: 15, encounterChance: 0.3, label: 'Mountains' },
  desert: { multiplier: 0.5, survivalForageDc: 15, encounterChance: 0.2, label: 'Desert' },
};

export function getTerrainTravelRule(terrain: string): TerrainTravelRule {
  const lower = terrain.toLowerCase();
  if (lower.includes('road') || lower.includes('highway') || lower.includes('trade')) {
    return PF1E_TERRAIN_TRAVEL_RULES.road as TerrainTravelRule;
  }
  if (lower.includes('forest') || lower.includes('wood')) {
    return PF1E_TERRAIN_TRAVEL_RULES.forest as TerrainTravelRule;
  }
  if (lower.includes('hill')) return PF1E_TERRAIN_TRAVEL_RULES.hills as TerrainTravelRule;
  if (lower.includes('swamp') || lower.includes('marsh')) {
    return PF1E_TERRAIN_TRAVEL_RULES.swamp as TerrainTravelRule;
  }
  if (lower.includes('mountain')) return PF1E_TERRAIN_TRAVEL_RULES.mountain as TerrainTravelRule;
  if (lower.includes('desert')) return PF1E_TERRAIN_TRAVEL_RULES.desert as TerrainTravelRule;
  return PF1E_TERRAIN_TRAVEL_RULES.plains as TerrainTravelRule;
}

/**
 * Exact pointy/flat axial hex grid distance: (|dq| + |dq + dr| + |dr|) / 2.
 */
export function computeAxialHexDistance(
  from: { readonly q: number; readonly r: number },
  to: { readonly q: number; readonly r: number },
): number {
  const dq = to.q - from.q;
  const dr = to.r - from.r;
  return (Math.abs(dq) + Math.abs(dq + dr) + Math.abs(dr)) / 2;
}

/**
 * PF1e overland base miles per hour (1/10 of speed in feet: 30 ft = 3 mph = 24 miles/8h day;
 * mounted light horse 50 ft = 5 mph = 40 miles/8h day).
 */
export function getPf1eOverlandMph(partySpeedFt: number): number {
  return Math.max(1, partySpeedFt / 10);
}

const WEATHER_TABLE = [
  'Clear skies and brisk breeze',
  'Overcast low clouds',
  'Cold drizzle over the road',
  'Misty twilight fog',
  'Gusting crosswind',
  'Heavy rain squall',
] as const;

export interface OverlandHexTravelResult {
  readonly hexDistance: number;
  readonly milesTraveled: number;
  readonly terrainLabel: string;
  readonly terrainMultiplier: number;
  readonly effectiveMph: number;
  readonly travelHours: number;
  readonly weather: string;
  readonly encounterTriggered: boolean;
  readonly encounterRoll: number;
  readonly foraging: {
    readonly attempted: boolean;
    readonly actorName: string | null;
    readonly rollTotal: number | null;
    readonly dc: number;
    readonly rationsFound: number;
  };
  readonly summary: string;
}

/**
 * Deterministic Pathfinder 1e overland hex travel resolver supporting:
 * - Axial hex distance & terrain movement multiplier (Kingmaker 12-mile hexes by default)
 * - Optional PF1e Survival foraging (moves at half speed; DC 10 feeds 1 + 1 per 2 pts above DC)
 * - Weather & random encounter check driven by injectable RNG seed
 */
export function resolveOverlandHexTravel(params: {
  fromHex: Pick<AtlasHexSite, 'name' | 'q' | 'r' | 'terrain'> | null;
  toHex: Pick<AtlasHexSite, 'name' | 'q' | 'r' | 'terrain'>;
  hexMiles?: number;
  partySpeedFt?: number;
  forage?: boolean;
  leadActor?: Actor | null;
  rng?: RngFn;
}): OverlandHexTravelResult {
  const {
    fromHex,
    toHex,
    hexMiles = 12,
    partySpeedFt = 30,
    forage = false,
    leadActor = null,
    rng = Math.random,
  } = params;

  const hexDistance = fromHex ? Math.max(1, computeAxialHexDistance(fromHex, toHex)) : 1;
  const milesTraveled = hexDistance * hexMiles;
  const rule = getTerrainTravelRule(toHex.terrain);

  // PF1e Survival foraging slows overland travel to half speed
  const foragePenalty = forage ? 0.5 : 1.0;
  const effectiveMph = Number(
    (getPf1eOverlandMph(partySpeedFt) * rule.multiplier * foragePenalty).toFixed(2),
  );
  const travelHours = Number((milesTraveled / Math.max(0.5, effectiveMph)).toFixed(1));

  const weatherIdx = Math.floor(rng() * WEATHER_TABLE.length);
  const weather = WEATHER_TABLE[weatherIdx] ?? WEATHER_TABLE[0];

  const encounterRoll = Number(rng().toFixed(3));
  const encounterTriggered = encounterRoll < rule.encounterChance;

  let foraging: OverlandHexTravelResult['foraging'] = {
    attempted: false,
    actorName: null,
    rollTotal: null,
    dc: rule.survivalForageDc,
    rationsFound: 0,
  };

  if (forage && leadActor) {
    const check = resolveSkillCheck({
      actor: leadActor,
      skillName: 'Survival',
      dc: rule.survivalForageDc,
      rng,
    });
    const margin = check.roll.total - rule.survivalForageDc;
    const rationsFound = margin >= 0 ? 1 + Math.floor(margin / 2) : 0;
    foraging = {
      attempted: true,
      actorName: leadActor.name,
      rollTotal: check.roll.total,
      dc: rule.survivalForageDc,
      rationsFound,
    };
  }

  const summary = [
    `Traveled ${hexDistance} hex (${milesTraveled} mi) to ${toHex.name} [${rule.label}] in ${travelHours}h (${effectiveMph} mph).`,
    `Weather: ${weather}.`,
    foraging.attempted
      ? `Foraging (${foraging.actorName}): rolled ${foraging.rollTotal} vs DC ${foraging.dc} -> ${foraging.rationsFound} ration(s).`
      : null,
    encounterTriggered
      ? 'Wandering encounter triggered on the road!'
      : 'Travel passed without ambush.',
  ]
    .filter(Boolean)
    .join(' ');

  return {
    hexDistance,
    milesTraveled,
    terrainLabel: rule.label,
    terrainMultiplier: rule.multiplier,
    effectiveMph,
    travelHours,
    weather,
    encounterTriggered,
    encounterRoll,
    foraging,
    summary,
  };
}
