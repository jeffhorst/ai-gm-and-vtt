import type {
  AmbientLightLevel,
  DiagonalRuleMode,
  LightSource,
  Token,
  VisionMode,
  WallSegment,
} from '@aigm/domain';

export interface GridPoint {
  readonly x: number;
  readonly y: number;
  readonly elevationFt?: number;
}

/**
 * Deterministic PF1e distance calculation supporting `5-10-5` diagonals,
 * `1-1-1`, and `euclidean` modes, including vertical `elevationFt`.
 * Coordinates `x, y` are in grid cells (squares).
 */
export function measureDistanceFt(
  from: GridPoint,
  to: GridPoint,
  options: {
    readonly feetPerCell?: number;
    readonly diagonalRule?: DiagonalRuleMode;
  } = {},
): number {
  const feetPerCell = options.feetPerCell ?? 5;
  const rule = options.diagonalRule ?? '5-10-5';

  const dx = Math.abs(to.x - from.x);
  const dy = Math.abs(to.y - from.y);
  const dz = Math.abs((to.elevationFt ?? 0) - (from.elevationFt ?? 0)) / feetPerCell;

  if (rule === 'euclidean') {
    return Math.round(Math.hypot(dx, dy, dz) * feetPerCell * 100) / 100;
  }

  if (rule === '1-1-1') {
    return Math.max(dx, dy, dz) * feetPerCell;
  }

  // PF1e 5-10-5 alternating diagonal rule (extended cleanly to 3D with elevationFt)
  const axes = [dx, dy, dz].sort((a, b) => a - b);
  const small = axes[0] ?? 0;
  const mid = axes[1] ?? 0;
  const large = axes[2] ?? 0;

  // In 2D (small === 0): diag = mid, straight = large - mid, cells = large + floor(mid / 2).
  // In 3D: secondary + tertiary diagonal components count as alternating 5/10 steps.
  const diagSteps = mid + small;
  const totalCells = large + Math.floor(diagSteps / 2);
  return totalCells * feetPerCell;
}

/**
 * 2D segment-segment intersection test (returns true if segments (a->b) and (c->d) intersect properly).
 */
export function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): boolean {
  const eps = 1e-9;
  const cross = (ux: number, uy: number, vx: number, vy: number) => ux * vy - uy * vx;

  const rX = bx - ax;
  const rY = by - ay;
  const sX = dx - cx;
  const sY = dy - cy;

  const denom = cross(rX, rY, sX, sY);
  const qpX = cx - ax;
  const qpY = cy - ay;

  if (Math.abs(denom) < eps) {
    // Collinear or parallel
    if (Math.abs(cross(qpX, qpY, rX, rY)) > eps) return false;
    // Check overlapping 1D projection
    const dotRR = rX * rX + rY * rY;
    if (dotRR < eps) return false;
    const t0 = (qpX * rX + qpY * rY) / dotRR;
    const t1 = t0 + (sX * rX + sY * rY) / dotRR;
    const tMin = Math.min(t0, t1);
    const tMax = Math.max(t0, t1);
    return tMax > eps && tMin < 1 - eps;
  }

  const t = cross(qpX, qpY, sX, sY) / denom;
  const u = cross(qpX, qpY, rX, rY) / denom;

  return t > eps && t < 1 - eps && u >= -eps && u <= 1 + eps;
}

export function isWallBlockingLos(wall: WallSegment): boolean {
  if (wall.type === 'door' && wall.open) return false;
  return true;
}

/**
 * 2D raycast Line-of-Sight check against closed walls and closed doors (open doors allow LOS).
 * Coordinates must be in the same space as `walls` (grid cells or pixels consistently).
 */
export function hasLineOfSight(
  from: { readonly x: number; readonly y: number },
  to: { readonly x: number; readonly y: number },
  walls: readonly WallSegment[],
): boolean {
  for (const wall of walls) {
    if (!isWallBlockingLos(wall)) continue;
    if (segmentsIntersect(from.x, from.y, to.x, to.y, wall.x1, wall.y1, wall.x2, wall.y2)) {
      return false;
    }
  }
  return true;
}

export interface CoverEvaluationResult {
  readonly hasLineOfSight: boolean;
  readonly cover: 'none' | 'cover' | 'total';
  readonly acBonus: number;
  readonly reflexBonus: number;
  readonly blockedCornerRays: number;
}

/**
 * PF1e corner-to-corner cover evaluation for grid-based tokens.
 * `from` and `to` are cell top-left coordinates; each occupies `sizeSquares` (default 1).
 */
export function evaluateCover(params: {
  readonly from: { readonly x: number; readonly y: number; readonly sizeSquares?: number };
  readonly to: { readonly x: number; readonly y: number; readonly sizeSquares?: number };
  readonly walls: readonly WallSegment[];
}): CoverEvaluationResult {
  const fromSize = params.from.sizeSquares ?? 1;
  const toSize = params.to.sizeSquares ?? 1;
  const inset = 0.05;

  const corners = (x: number, y: number, s: number) => [
    { x: x + inset, y: y + inset },
    { x: x + s - inset, y: y + inset },
    { x: x + inset, y: y + s - inset },
    { x: x + s - inset, y: y + s - inset },
  ];

  const fromCorners = corners(params.from.x, params.from.y, fromSize);
  const toCorners = corners(params.to.x, params.to.y, toSize);

  let bestBlocked = 4;
  for (const fc of fromCorners) {
    let blocked = 0;
    for (const tc of toCorners) {
      if (!hasLineOfSight(fc, tc, params.walls)) {
        blocked += 1;
      }
    }
    if (blocked < bestBlocked) bestBlocked = blocked;
  }

  if (bestBlocked >= 4) {
    return {
      hasLineOfSight: false,
      cover: 'total',
      acBonus: 0,
      reflexBonus: 0,
      blockedCornerRays: 4,
    };
  }
  if (bestBlocked >= 1) {
    return {
      hasLineOfSight: true,
      cover: 'cover',
      acBonus: 4,
      reflexBonus: 2,
      blockedCornerRays: bestBlocked,
    };
  }
  return {
    hasLineOfSight: true,
    cover: 'none',
    acBonus: 0,
    reflexBonus: 0,
    blockedCornerRays: 0,
  };
}

function tokenCenter(token: Pick<Token, 'x' | 'y' | 'sizeSquares'>): { x: number; y: number } {
  const s = token.sizeSquares || 1;
  return { x: token.x + s / 2, y: token.y + s / 2 };
}

/**
 * Checks whether a token threatens a target token within `reachFt` (default 5 ft) and clear LOS.
 */
export function tokenThreatensTarget(params: {
  readonly attacker: Pick<Token, 'x' | 'y' | 'sizeSquares' | 'elevationFt'>;
  readonly target: Pick<Token, 'x' | 'y' | 'sizeSquares' | 'elevationFt'>;
  readonly reachFt?: number;
  readonly feetPerCell?: number;
  readonly walls?: readonly WallSegment[];
}): boolean {
  const reachFt = params.reachFt ?? 5;
  const feetPerCell = params.feetPerCell ?? 5;
  const walls = params.walls ?? [];

  // Closest occupied square between attacker and target
  const aSize = Math.max(1, Math.round(params.attacker.sizeSquares));
  const tSize = Math.max(1, Math.round(params.target.sizeSquares));

  let minDist = Number.POSITIVE_INFINITY;
  for (let ax = 0; ax < aSize; ax += 1) {
    for (let ay = 0; ay < aSize; ay += 1) {
      for (let tx = 0; tx < tSize; tx += 1) {
        for (let ty = 0; ty < tSize; ty += 1) {
          const d = measureDistanceFt(
            {
              x: params.attacker.x + ax,
              y: params.attacker.y + ay,
              elevationFt: params.attacker.elevationFt,
            },
            {
              x: params.target.x + tx,
              y: params.target.y + ty,
              elevationFt: params.target.elevationFt,
            },
            { feetPerCell, diagonalRule: '5-10-5' },
          );
          if (d < minDist) minDist = d;
        }
      }
    }
  }

  if (minDist > reachFt) return false;
  if (
    walls.length > 0 &&
    !hasLineOfSight(tokenCenter(params.attacker), tokenCenter(params.target), walls)
  ) {
    return false;
  }
  return true;
}

/**
 * PF1e Flanking Check:
 * Returns true if attacker and at least one ally both threaten the target and the line
 * between their centers passes through opposite borders (or opposite corners) of the target's space.
 */
export function isFlanking(params: {
  readonly attacker: Pick<Token, 'id' | 'x' | 'y' | 'sizeSquares' | 'elevationFt'>;
  readonly target: Pick<Token, 'id' | 'x' | 'y' | 'sizeSquares' | 'elevationFt'>;
  readonly allies: readonly Pick<Token, 'id' | 'x' | 'y' | 'sizeSquares' | 'elevationFt'>[];
  readonly reachFt?: number;
  readonly walls?: readonly WallSegment[];
}): { readonly flanking: boolean; readonly flankingAllyId: string | null } {
  const reachFt = params.reachFt ?? 5;
  const walls = params.walls ?? [];

  if (
    !tokenThreatensTarget({
      attacker: params.attacker,
      target: params.target,
      reachFt,
      walls,
    })
  ) {
    return { flanking: false, flankingAllyId: null };
  }

  const aCenter = tokenCenter(params.attacker);
  const tCenter = tokenCenter(params.target);

  for (const ally of params.allies) {
    if (ally.id === params.attacker.id || ally.id === params.target.id) continue;
    if (
      !tokenThreatensTarget({
        attacker: ally,
        target: params.target,
        reachFt,
        walls,
      })
    ) {
      continue;
    }

    const bCenter = tokenCenter(ally);
    // Vector from target to attacker and target to ally
    const v1x = aCenter.x - tCenter.x;
    const v1y = aCenter.y - tCenter.y;
    const v2x = bCenter.x - tCenter.x;
    const v2y = bCenter.y - tCenter.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1e-6 || len2 < 1e-6) continue;

    // Opposite sides check: angle between vectors >= ~135° AND line segment crosses target square
    const cosAngle = (v1x * v2x + v1y * v2y) / (len1 * len2);
    if (cosAngle > -0.7) continue;

    // Verify line (aCenter -> bCenter) passes through target's bounding box
    const tMinX = params.target.x;
    const tMaxX = params.target.x + (params.target.sizeSquares || 1);
    const tMinY = params.target.y;
    const tMaxY = params.target.y + (params.target.sizeSquares || 1);

    const hitsLeft = segmentsIntersect(
      aCenter.x,
      aCenter.y,
      bCenter.x,
      bCenter.y,
      tMinX,
      tMinY,
      tMinX,
      tMaxY,
    );
    const hitsRight = segmentsIntersect(
      aCenter.x,
      aCenter.y,
      bCenter.x,
      bCenter.y,
      tMaxX,
      tMinY,
      tMaxX,
      tMaxY,
    );
    const hitsTop = segmentsIntersect(
      aCenter.x,
      aCenter.y,
      bCenter.x,
      bCenter.y,
      tMinX,
      tMinY,
      tMaxX,
      tMinY,
    );
    const hitsBottom = segmentsIntersect(
      aCenter.x,
      aCenter.y,
      bCenter.x,
      bCenter.y,
      tMinX,
      tMaxY,
      tMaxX,
      tMaxY,
    );

    const crossesOppositeBorders = (hitsLeft && hitsRight) || (hitsTop && hitsBottom);
    // Exact opposite corners (diagonal flanking e.g. (0,0) and (2,2) around (1,1)):
    const collinearThroughCenter =
      Math.abs(
        (aCenter.x - tCenter.x) * (bCenter.y - tCenter.y) -
          (aCenter.y - tCenter.y) * (bCenter.x - tCenter.x),
      ) < 1e-6;

    if (crossesOppositeBorders || (collinearThroughCenter && cosAngle < -0.99)) {
      return { flanking: true, flankingAllyId: ally.id };
    }
  }

  return { flanking: false, flankingAllyId: null };
}

/**
 * Detects which hostile tokens get an Attack of Opportunity when a mover leaves `fromPos` to `toPos`.
 * A 5-ft step (`isFiveFootStep: true`) does not provoke AoOs in PF1e.
 */
export function checkAoOProvoked(params: {
  readonly mover: Pick<Token, 'id' | 'sizeSquares' | 'elevationFt'>;
  readonly from: GridPoint;
  readonly to: GridPoint;
  readonly hostiles: readonly (Pick<Token, 'id' | 'x' | 'y' | 'sizeSquares' | 'elevationFt'> & {
    readonly reachFt?: number;
  })[];
  readonly isFiveFootStep?: boolean;
  readonly walls?: readonly WallSegment[];
}): { readonly provoked: boolean; readonly threateningTokenIds: readonly string[] } {
  if (params.isFiveFootStep) {
    return { provoked: false, threateningTokenIds: [] };
  }
  if (params.from.x === params.to.x && params.from.y === params.to.y) {
    return { provoked: false, threateningTokenIds: [] };
  }

  const moverAtStart = {
    x: params.from.x,
    y: params.from.y,
    sizeSquares: params.mover.sizeSquares,
    elevationFt: params.from.elevationFt ?? params.mover.elevationFt,
  };

  const threateningTokenIds: string[] = [];
  for (const hostile of params.hostiles) {
    if (hostile.id === params.mover.id) continue;
    if (
      tokenThreatensTarget({
        attacker: hostile,
        target: moverAtStart,
        reachFt: hostile.reachFt ?? 5,
        walls: params.walls,
      })
    ) {
      threateningTokenIds.push(hostile.id);
    }
  }

  return {
    provoked: threateningTokenIds.length > 0,
    threateningTokenIds,
  };
}

export interface AoeTemplateSpec {
  readonly shape: 'burst' | 'emanation' | 'cone' | 'line';
  readonly origin: { readonly x: number; readonly y: number };
  readonly radiusFt?: number;
  readonly lengthFt?: number;
  readonly directionDeg?: number;
  readonly feetPerCell?: number;
}

/**
 * Computes affected 2D grid cells for PF1e Burst, Emanation, Cone (90-degree), and Line AoE templates.
 * Respects wall LOS blocking from template origin when `walls` are supplied.
 */
export function computeAoeTemplateCells(
  spec: AoeTemplateSpec,
  walls: readonly WallSegment[] = [],
): readonly { readonly x: number; readonly y: number }[] {
  const feetPerCell = spec.feetPerCell ?? 5;
  const rangeFt =
    spec.shape === 'burst' || spec.shape === 'emanation'
      ? (spec.radiusFt ?? 20)
      : (spec.lengthFt ?? 30);
  const maxCells = Math.ceil(rangeFt / feetPerCell) + 1;
  const originCenter = { x: spec.origin.x + 0.5, y: spec.origin.y + 0.5 };
  const dirRad = ((spec.directionDeg ?? 0) * Math.PI) / 180;
  const dirX = Math.cos(dirRad);
  const dirY = Math.sin(dirRad);

  const cells: { x: number; y: number }[] = [];

  for (
    let gx = Math.floor(spec.origin.x) - maxCells;
    gx <= Math.ceil(spec.origin.x) + maxCells;
    gx += 1
  ) {
    for (
      let gy = Math.floor(spec.origin.y) - maxCells;
      gy <= Math.ceil(spec.origin.y) + maxCells;
      gy += 1
    ) {
      const distFt = measureDistanceFt(
        spec.origin,
        { x: gx, y: gy },
        { feetPerCell, diagonalRule: '5-10-5' },
      );
      if (distFt > rangeFt) continue;

      const cellCenter = { x: gx + 0.5, y: gy + 0.5 };
      const vx = cellCenter.x - originCenter.x;
      const vy = cellCenter.y - originCenter.y;
      const vLen = Math.hypot(vx, vy);

      let inShape = false;
      if (spec.shape === 'burst' || spec.shape === 'emanation') {
        inShape = true;
      } else if (spec.shape === 'cone') {
        if (vLen > 1e-6) {
          const cosAng = (vx * dirX + vy * dirY) / vLen;
          // 90-degree PF1e cone => +/- 45 degrees (cos(45°) ≈ 0.7071)
          inShape = cosAng >= Math.SQRT1_2 - 1e-6;
        }
      } else if (spec.shape === 'line') {
        if (vLen > 1e-6) {
          const proj = vx * dirX + vy * dirY;
          const perp = Math.abs(vx * -dirY + vy * dirX);
          inShape = proj > 0 && proj <= rangeFt / feetPerCell + 0.5 && perp <= 0.55;
        }
      }

      if (!inShape) continue;

      if (walls.length > 0 && !hasLineOfSight(originCenter, cellCenter, walls)) {
        continue;
      }

      cells.push({ x: gx, y: gy });
    }
  }

  return cells;
}

const LIGHT_LEVEL_RANK: Readonly<Record<AmbientLightLevel, number>> = {
  darkness: 0,
  dim: 1,
  normal: 2,
  bright: 3,
};

const RANK_TO_LIGHT_LEVEL: readonly AmbientLightLevel[] = ['darkness', 'dim', 'normal', 'bright'];

export interface Pf1eLightingResolution {
  readonly baseAmbientLight: AmbientLightLevel;
  readonly effectiveLightLevel: AmbientLightLevel;
  readonly visible: boolean;
  readonly concealed: boolean;
  readonly missChancePercent: 0 | 20 | 50;
  readonly visionMode: VisionMode;
  readonly winningLightSpellLevel: number | null;
  readonly winningDarknessSpellLevel: number | null;
  readonly activeSourceIds: readonly string[];
  readonly reason: string;
}

/**
 * Deterministic Pathfinder 1e Lighting & Vision resolver.
 * Implements:
 * - Mundane lights (Torch, Lantern, Sunrod, Candle)
 * - `light-spell` vs `darkness-spell` `spellLevel` dominance (e.g., Daylight lvl 3 > Darkness lvl 2)
 * - Equal `spellLevel` countering/cancellation back to ambient/mundane light
 * - `Low-Light Vision` doubling effective illumination radii of mundane & light-spell sources
 * - `Darkvision` seeing clearly in darkness up to `darkvisionFt` (except deeper darkness lvl >= 3 supernatural darkness)
 * - Wall/door LOS blocking for light sources
 */
export function resolveLightingAtPoint(params: {
  readonly point: GridPoint;
  readonly ambientLight: AmbientLightLevel;
  readonly lights: readonly LightSource[];
  readonly walls?: readonly WallSegment[];
  readonly feetPerCell?: number;
  readonly viewer: {
    readonly visionMode: VisionMode;
    readonly darkvisionFt?: number;
    readonly position?: GridPoint;
  };
}): Pf1eLightingResolution {
  const feetPerCell = params.feetPerCell ?? 5;
  const walls = params.walls ?? [];
  const lowLightMult = params.viewer.visionMode === 'low-light' ? 2 : 1;

  const activeSourceIds: string[] = [];

  let bestMundaneRank = -1;
  let highestLightSpellLevel = -1;
  let highestLightSpellRank = -1;
  let highestDarknessSpellLevel = -1;

  for (const light of params.lights) {
    if (!light.enabled) continue;

    // Check LOS from light to target point
    if (walls.length > 0 && !hasLineOfSight({ x: light.x, y: light.y }, params.point, walls)) {
      continue;
    }

    const distFt = measureDistanceFt({ x: light.x, y: light.y }, params.point, {
      feetPerCell,
      diagonalRule: '5-10-5',
    });

    if (light.kind === 'darkness-spell') {
      const effectiveRadius = Math.max(light.innerRadiusFt, light.outerRadiusFt);
      if (distFt <= effectiveRadius) {
        activeSourceIds.push(light.id);
        if (light.spellLevel > highestDarknessSpellLevel) {
          highestDarknessSpellLevel = light.spellLevel;
        }
      }
      continue;
    }

    // Mundane or light-spell: Low-Light Vision doubles both inner and outer radii
    const innerR = light.innerRadiusFt * lowLightMult;
    const outerR = light.outerRadiusFt * lowLightMult;
    if (distFt > outerR) continue;

    activeSourceIds.push(light.id);

    // Determine illumination rank contributed by this source at this distance
    let contributedRank: number;
    if (light.kind === 'light-spell' && light.spellLevel >= 3) {
      // Daylight (lvl 3+): inner = bright, outer = normal (increases ambient by at least 1 step)
      contributedRank = distFt <= innerR ? 3 : 2;
    } else {
      // Standard Torch/Light/Continual Flame: inner = normal (2), outer = dim (1)
      contributedRank = distFt <= innerR ? 2 : 1;
    }

    if (light.kind === 'mundane') {
      bestMundaneRank = Math.max(bestMundaneRank, contributedRank);
    } else if (light.kind === 'light-spell') {
      if (
        light.spellLevel > highestLightSpellLevel ||
        (light.spellLevel === highestLightSpellLevel && contributedRank > highestLightSpellRank)
      ) {
        highestLightSpellLevel = light.spellLevel;
        highestLightSpellRank = contributedRank;
      }
    }
  }

  let effectiveRank = LIGHT_LEVEL_RANK[params.ambientLight];
  let reason = `Ambient ${params.ambientLight} light.`;

  const hasDarknessSpell = highestDarknessSpellLevel >= 0;
  const hasLightSpell = highestLightSpellLevel >= 0;

  if (hasDarknessSpell && hasLightSpell) {
    if (highestLightSpellLevel > highestDarknessSpellLevel) {
      effectiveRank = Math.max(effectiveRank, bestMundaneRank, highestLightSpellRank);
      reason = `Light spell (level ${highestLightSpellLevel}) overcomes Darkness spell (level ${highestDarknessSpellLevel}).`;
    } else if (highestDarknessSpellLevel > highestLightSpellLevel) {
      // Darkness spell suppresses lower-level light spell and lowers light level
      const stepsDown = highestDarknessSpellLevel >= 3 ? 2 : 1;
      effectiveRank = Math.max(0, effectiveRank - stepsDown);
      reason = `Darkness spell (level ${highestDarknessSpellLevel}) suppresses Light spell (level ${highestLightSpellLevel}).`;
    } else {
      // Equal spell levels counter each other, falling back to ambient/mundane illumination
      effectiveRank = Math.max(effectiveRank, bestMundaneRank);
      reason = `Light spell and Darkness spell (both level ${highestLightSpellLevel}) counter each other.`;
    }
  } else if (hasDarknessSpell) {
    // Darkness spell suppresses non-magical (mundane) light sources and lowers ambient light
    const stepsDown = highestDarknessSpellLevel >= 3 ? 2 : 1;
    effectiveRank = Math.max(0, effectiveRank - stepsDown);
    reason = `Darkness spell (level ${highestDarknessSpellLevel}) lowers illumination.`;
  } else {
    const bestLight = Math.max(bestMundaneRank, highestLightSpellRank);
    if (bestLight > effectiveRank) {
      effectiveRank = bestLight;
      reason =
        params.viewer.visionMode === 'low-light'
          ? 'Illuminated with Low-Light Vision doubled radius.'
          : 'Illuminated by active light source.';
    }
  }

  const effectiveLightLevel = RANK_TO_LIGHT_LEVEL[effectiveRank] ?? 'normal';

  // Evaluate viewer visibility & concealment
  const isSupernaturalDarkness =
    hasDarknessSpell &&
    highestDarknessSpellLevel >= 3 &&
    (!hasLightSpell || highestDarknessSpellLevel > highestLightSpellLevel) &&
    effectiveLightLevel === 'darkness';

  let visible = true;
  let concealed = false;
  let missChancePercent: 0 | 20 | 50 = 0;

  if (effectiveLightLevel === 'dim') {
    if (params.viewer.visionMode === 'normal') {
      concealed = true;
      missChancePercent = 20;
    } else if (params.viewer.visionMode === 'darkvision') {
      const viewerDist = params.viewer.position
        ? measureDistanceFt(params.viewer.position, params.point, { feetPerCell })
        : 0;
      const dvRange = params.viewer.darkvisionFt ?? 60;
      if (viewerDist > dvRange) {
        concealed = true;
        missChancePercent = 20;
      }
    }
    // Low-light vision sees dim light clearly as normal light if illuminated; ambient starlight/moonlight also clear
  } else if (effectiveLightLevel === 'darkness') {
    if (params.viewer.visionMode === 'darkvision' && !isSupernaturalDarkness) {
      const viewerDist = params.viewer.position
        ? measureDistanceFt(params.viewer.position, params.point, { feetPerCell })
        : 0;
      const dvRange = params.viewer.darkvisionFt ?? 60;
      if (viewerDist <= dvRange) {
        visible = true;
        concealed = false;
        missChancePercent = 0;
      } else {
        visible = false;
        concealed = true;
        missChancePercent = 50;
      }
    } else {
      visible = false;
      concealed = true;
      missChancePercent = 50;
    }
  }

  return {
    baseAmbientLight: params.ambientLight,
    effectiveLightLevel,
    visible,
    concealed,
    missChancePercent,
    visionMode: params.viewer.visionMode,
    winningLightSpellLevel: hasLightSpell ? highestLightSpellLevel : null,
    winningDarknessSpellLevel: hasDarknessSpell ? highestDarknessSpellLevel : null,
    activeSourceIds,
    reason,
  };
}
