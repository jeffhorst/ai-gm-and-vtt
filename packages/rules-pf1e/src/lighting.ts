import type {
  AmbientLightLevel,
  GridState,
  LightSource,
  VisionMode,
  WallSegment,
} from '@aigm/domain';
import { type Point2D, hasLineOfSight } from './spatial.js';

const LIGHT_RANK: Readonly<Record<AmbientLightLevel, number>> = {
  darkness: 0,
  dim: 1,
  normal: 2,
  bright: 3,
};

const RANK_TO_LIGHT: readonly AmbientLightLevel[] = ['darkness', 'dim', 'normal', 'bright'];

function clampLightRank(rank: number): AmbientLightLevel {
  return RANK_TO_LIGHT[Math.max(0, Math.min(3, rank))] ?? 'normal';
}

export interface EffectiveLightResult {
  readonly baseLightLevel: AmbientLightLevel;
  readonly perceivedLightLevel: AmbientLightLevel;
  readonly concealmentPercent: 0 | 20 | 50;
  readonly activeSources: readonly string[];
  readonly winningMagicSource: string | null;
}

/**
 * Resolves Pathfinder 1e effective light level at a 2D point `(point.x, point.y)` combining:
 * - Scene ambient light (`bright`, `normal`, `dim`, `darkness`)
 * - Mundane lights, `light-spell` sources, and `darkness-spell` sources with PF1e `spellLevel`
 *   precedence (`Daylight` lvl 3 counters/overrides `Darkness` lvl 2; equal spell levels cancel!)
 * - 2D wall/door Line of Sight occlusion
 * - Viewer `VisionMode`:
 *   - `low-light`: doubles effective inner & outer radii of mundane and light-spell sources.
 *   - `darkvision`: perceives `darkness` and `dim` within `darkvisionFt` as `normal`
 *     (unless suppressed by supernatural/Deeper Darkness spell level >= 3).
 */
export function resolvePf1eLightAtPoint(params: {
  point: Point2D;
  ambient: AmbientLightLevel;
  lights: readonly LightSource[];
  walls: readonly WallSegment[];
  grid: GridState;
  viewerPoint?: Point2D;
  visionMode?: VisionMode;
  darkvisionFt?: number;
}): EffectiveLightResult {
  const {
    point,
    ambient,
    lights,
    walls,
    grid,
    viewerPoint = point,
    visionMode = 'normal',
    darkvisionFt = 60,
  } = params;

  const pxPerFt = grid.cellSizePx / grid.feetPerCell;
  const ambientRank = LIGHT_RANK[ambient];
  const radiusMult = visionMode === 'low-light' ? 2 : 1;

  let highestMundaneRank = ambientRank;
  let bestLightSpell: { level: number; rank: number; name: string } | null = null;
  let bestDarknessSpell: { level: number; stepDrop: number; name: string } | null = null;
  const activeSources: string[] = [];

  for (const src of lights) {
    if (!src.enabled) continue;
    const distFt = Math.hypot(point.x - src.x, point.y - src.y) / pxPerFt;
    const mult = src.kind === 'darkness-spell' ? 1 : radiusMult;
    const effectiveOuterFt = src.outerRadiusFt * mult;
    const effectiveInnerFt = src.innerRadiusFt * mult;

    if (distFt > effectiveOuterFt) continue;
    if (distFt > 0.1 && !hasLineOfSight({ x: src.x, y: src.y }, point, walls)) continue;

    activeSources.push(src.name);

    if (src.kind === 'mundane') {
      const targetRank = distFt <= effectiveInnerFt ? 2 : 1;
      highestMundaneRank = Math.max(highestMundaneRank, targetRank);
    } else if (src.kind === 'light-spell') {
      // Daylight (lvl 3+) raises inner radius to bright (3); lower light spells raise to normal (2) / dim (1)
      const spellRank =
        src.spellLevel >= 3
          ? distFt <= effectiveInnerFt
            ? 3
            : 2
          : distFt <= effectiveInnerFt
            ? 2
            : 1;
      if (
        !bestLightSpell ||
        src.spellLevel > bestLightSpell.level ||
        (src.spellLevel === bestLightSpell.level && spellRank > bestLightSpell.rank)
      ) {
        bestLightSpell = { level: src.spellLevel, rank: spellRank, name: src.name };
      }
    } else if (src.kind === 'darkness-spell') {
      const stepDrop = src.spellLevel >= 3 ? 2 : 1;
      if (!bestDarknessSpell || src.spellLevel > bestDarknessSpell.level) {
        bestDarknessSpell = { level: src.spellLevel, stepDrop, name: src.name };
      }
    }
  }

  let effectiveRank = highestMundaneRank;
  let winningMagicSource: string | null = null;
  let supernaturalDarkness = false;

  if (bestLightSpell && bestDarknessSpell) {
    if (bestLightSpell.level > bestDarknessSpell.level) {
      effectiveRank = Math.max(effectiveRank, bestLightSpell.rank);
      winningMagicSource = bestLightSpell.name;
    } else if (bestDarknessSpell.level > bestLightSpell.level) {
      effectiveRank = Math.max(0, ambientRank - bestDarknessSpell.stepDrop);
      winningMagicSource = bestDarknessSpell.name;
      supernaturalDarkness = bestDarknessSpell.level >= 3;
    } else {
      // Equal spell levels counter/cancel each other -> ambient lighting prevails!
      effectiveRank = ambientRank;
      winningMagicSource = `${bestLightSpell.name} countered ${bestDarknessSpell.name}`;
    }
  } else if (bestLightSpell) {
    effectiveRank = Math.max(effectiveRank, bestLightSpell.rank);
    winningMagicSource = bestLightSpell.name;
  } else if (bestDarknessSpell) {
    effectiveRank = Math.max(0, ambientRank - bestDarknessSpell.stepDrop);
    winningMagicSource = bestDarknessSpell.name;
    supernaturalDarkness = bestDarknessSpell.level >= 3;
  }

  const baseLightLevel = clampLightRank(effectiveRank);
  let perceivedRank = effectiveRank;

  if (visionMode === 'darkvision' && !supernaturalDarkness) {
    const viewerDistFt = Math.hypot(point.x - viewerPoint.x, point.y - viewerPoint.y) / pxPerFt;
    if (viewerDistFt <= darkvisionFt && perceivedRank < 2) {
      perceivedRank = 2;
    }
  }

  const perceivedLightLevel = clampLightRank(perceivedRank);
  const concealmentPercent: 0 | 20 | 50 =
    perceivedLightLevel === 'darkness' ? 50 : perceivedLightLevel === 'dim' ? 20 : 0;

  return {
    baseLightLevel,
    perceivedLightLevel,
    concealmentPercent,
    activeSources,
    winningMagicSource,
  };
}
