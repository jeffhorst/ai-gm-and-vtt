import type { DiagonalRuleMode, GridState, Token, WallSegment } from '@aigm/domain';

export interface GridCell {
  readonly col: number;
  readonly row: number;
}

export interface Point2D {
  readonly x: number;
  readonly y: number;
}

// Retain the original board scale and odd-row offsets, including negative rows.
export function hexMetrics(grid: GridState) {
  const radius = grid.cellSizePx * 0.55;
  return { radius, width: Math.sqrt(3) * radius, stride: 1.5 * radius };
}
export function hexVertices(cell: GridCell, grid: GridState) {
  const { x, y } = gridCellToCenterPixel(cell, grid);
  const { radius } = hexMetrics(grid);
  const points: number[] = [];
  for (let k = 0; k < 6; k++) {
    const angle = ((60 * k - 30) * Math.PI) / 180;
    points.push(x + radius * Math.cos(angle), y + radius * Math.sin(angle));
  }
  return points;
}

/**
 * Converts world pixel coordinates to 0-indexed grid cell coordinates.
 */
export function pixelToGridCell(point: Point2D, grid: GridState): GridCell {
  if (grid.type === 'hex') {
    const { width, stride } = hexMetrics(grid);
    const top = Math.floor((point.y - grid.offsetY) / stride);
    // A pointy hex is the Voronoi cell of its center. Only the nearest
    // center in each of the two bracketing rows can win.
    const candidate = (row: number) => ({
      row,
      col: Math.round((point.x - grid.offsetX) / width - (row & 1) / 2) || 0,
    });
    const distance = (cell: GridCell) => {
      const center = gridCellToCenterPixel(cell, grid);
      return Math.hypot(point.x - center.x, point.y - center.y);
    };
    const a = candidate(top);
    const b = candidate(top + 1);
    return distance(a) <= distance(b) ? a : b;
  }
  return {
    col: Math.floor((point.x - grid.offsetX) / grid.cellSizePx),
    row: Math.floor((point.y - grid.offsetY) / grid.cellSizePx),
  };
}

/**
 * Converts a grid cell to its center pixel coordinate.
 */
export function gridCellToCenterPixel(cell: GridCell, grid: GridState): Point2D {
  if (grid.type === 'hex') {
    const { width, stride } = hexMetrics(grid);
    return {
      x: grid.offsetX + (cell.col + (cell.row & 1) / 2) * width,
      y: grid.offsetY + cell.row * stride,
    };
  }
  return {
    x: grid.offsetX + (cell.col + 0.5) * grid.cellSizePx,
    y: grid.offsetY + (cell.row + 0.5) * grid.cellSizePx,
  };
}

/**
 * Computes Pathfinder 1e distance in feet between two grid positions (with optional elevationFt):
 * - '5-10-5': every second diagonal step costs 10 ft (standard PF1e rule: straight + floor(diag * 1.5)).
 * - '1-1-1': Chebyshev distance.
 * - 'euclidean': exact 3D Euclidean distance rounded to 5 ft increments.
 */
export function measureGridDistanceFt(params: {
  from: GridCell;
  to: GridCell;
  fromElevationFt?: number;
  toElevationFt?: number;
  feetPerCell?: number;
  gridType?: GridState['type'];
  diagonalRule?: DiagonalRuleMode;
}): number {
  const {
    from,
    to,
    fromElevationFt = 0,
    toElevationFt = 0,
    feetPerCell = 5,
    diagonalRule = '5-10-5',
  } = params;

  if (params.gridType === 'hex') {
    const dq = to.col - Math.floor(to.row / 2) - (from.col - Math.floor(from.row / 2));
    const dr = to.row - from.row;
    const steps = Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
    return measureGridDistanceFt({
      from: { col: 0, row: 0 },
      to: { col: steps, row: 0 },
      fromElevationFt,
      toElevationFt,
      feetPerCell,
      diagonalRule,
    });
  }
  const dx = Math.abs(to.col - from.col);
  const dy = Math.abs(to.row - from.row);
  const dz = Math.round(Math.abs(toElevationFt - fromElevationFt) / feetPerCell);

  if (diagonalRule === 'euclidean') {
    const dist = Math.hypot(dx, dy, dz) * feetPerCell;
    return Math.round(dist / feetPerCell) * feetPerCell;
  }

  if (diagonalRule === '1-1-1') {
    return Math.max(dx, dy, dz) * feetPerCell;
  }

  // PF1e 5-10-5 rule generalized cleanly across 2D + vertical elevation steps:
  const axes = [dx, dy, dz].sort((a, b) => b - a);
  const primary = axes[0] ?? 0;
  const secondary = axes[1] ?? 0;
  const tertiary = axes[2] ?? 0;
  const diagonals = secondary + tertiary;
  const straight = Math.max(0, primary - diagonals);
  const diagCostCells = diagonals + Math.floor(diagonals / 2);
  return (straight + diagCostCells) * feetPerCell;
}

/**
 * Standard 2D line segment intersection check (open endpoints excluded to avoid corner grazing).
 */
export function segmentsIntersect(a: Point2D, b: Point2D, c: Point2D, d: Point2D): boolean {
  const cross = (p: Point2D, q: Point2D, r: Point2D) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);

  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);

  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return true;
  }
  return false;
}

/**
 * Checks whether a wall segment blocks Line of Sight (closed doors and walls block; open doors do not).
 */
export function wallBlocksLos(wall: WallSegment): boolean {
  if (wall.type === 'wall') return true;
  return !wall.open;
}

/**
 * 2D raycast Line of Sight check between two pixel points against scene walls/doors.
 */
export function hasLineOfSight(from: Point2D, to: Point2D, walls: readonly WallSegment[]): boolean {
  for (const wall of walls) {
    if (!wallBlocksLos(wall)) continue;
    if (segmentsIntersect(from, to, { x: wall.x1, y: wall.y1 }, { x: wall.x2, y: wall.y2 })) {
      return false;
    }
  }
  return true;
}

/**
 * Checks PF1e flanking geometry: attacker and an ally are on opposite sides of target,
 * both within melee reach, and the line between their centers passes through the target's square.
 */
export function isFlankingTarget(params: {
  attacker: Point2D;
  ally: Point2D;
  target: Point2D;
  grid: GridState;
  attackerReachFt?: number;
  allyReachFt?: number;
}): boolean {
  const { attacker, ally, target, grid, attackerReachFt = 5, allyReachFt = 5 } = params;
  const atkCell = pixelToGridCell(attacker, grid);
  const allyCell = pixelToGridCell(ally, grid);
  const tgtCell = pixelToGridCell(target, grid);

  const atkDist = measureGridDistanceFt({
    from: atkCell,
    to: tgtCell,
    feetPerCell: grid.feetPerCell,
    gridType: grid.type,
    diagonalRule: grid.diagonalRule,
  });
  const allyDist = measureGridDistanceFt({
    from: allyCell,
    to: tgtCell,
    feetPerCell: grid.feetPerCell,
    gridType: grid.type,
    diagonalRule: grid.diagonalRule,
  });

  if (atkDist > attackerReachFt || allyDist > allyReachFt) return false;

  // Vectors from target to attacker and ally must point in opposite directions (dot product < 0)
  // and be collinear through the target cell.
  const vx1 = attacker.x - target.x;
  const vy1 = attacker.y - target.y;
  const vx2 = ally.x - target.x;
  const vy2 = ally.y - target.y;
  const mag1 = Math.hypot(vx1, vy1);
  const mag2 = Math.hypot(vx2, vy2);
  if (mag1 === 0 || mag2 === 0) return false;

  const cosAngle = (vx1 * vx2 + vy1 * vy2) / (mag1 * mag2);
  return cosAngle <= -0.85;
}

/**
 * Checks whether moving from `fromCell` to `toCell` leaves a square threatened by `threatener`
 * (triggering a PF1e Attack of Opportunity unless using a 5-foot step or Acrobatics).
 */
export function provokesAooOnMove(params: {
  fromCell: GridCell;
  toCell: GridCell;
  threatenerToken: Token;
  grid: GridState;
  reachFt?: number;
  isFiveFootStep?: boolean;
}): boolean {
  const { fromCell, toCell, threatenerToken, grid, reachFt = 5, isFiveFootStep = false } = params;
  if (isFiveFootStep) return false;
  if (fromCell.col === toCell.col && fromCell.row === toCell.row) return false;

  const threatCell = pixelToGridCell({ x: threatenerToken.x, y: threatenerToken.y }, grid);
  const distFrom = measureGridDistanceFt({
    from: fromCell,
    to: threatCell,
    feetPerCell: grid.feetPerCell,
    gridType: grid.type,
    diagonalRule: grid.diagonalRule,
  });

  return distFrom > 0 && distFrom <= reachFt;
}

export type AoeShape = 'burst' | 'emanation' | 'cone' | 'line';

/**
 * Computes affected 2D grid cells for standard PF1e Area of Effect templates.
 */
export function computeAoeCells(params: {
  shape: AoeShape;
  origin: GridCell;
  radiusFt: number;
  directionDeg?: number;
  feetPerCell?: number;
  gridType?: GridState['type'];
  diagonalRule?: DiagonalRuleMode;
}): GridCell[] {
  const {
    shape,
    origin,
    radiusFt,
    directionDeg = 0,
    feetPerCell = 5,
    diagonalRule = '5-10-5',
  } = params;
  const maxCells = Math.ceil(radiusFt / feetPerCell);
  const cells: GridCell[] = [];
  const dirRad = (directionDeg * Math.PI) / 180;
  const dirX = Math.cos(dirRad);
  const dirY = Math.sin(dirRad);

  for (let dc = -maxCells; dc <= maxCells; dc += 1) {
    for (let dr = -maxCells; dr <= maxCells; dr += 1) {
      const candidate: GridCell = { col: origin.col + dc, row: origin.row + dr };
      const distFt = measureGridDistanceFt({
        from: origin,
        to: candidate,
        gridType: params.gridType,
        feetPerCell,
        diagonalRule,
      });

      if (distFt > radiusFt) continue;
      const x = params.gridType === 'hex' ? dc + ((candidate.row & 1) - (origin.row & 1)) / 2 : dc;
      const y = params.gridType === 'hex' ? (dr * Math.sqrt(3)) / 2 : dr;

      if (shape === 'burst' || shape === 'emanation') {
        cells.push(candidate);
      } else if (shape === 'cone') {
        if (dc === 0 && dr === 0) continue;
        const mag = Math.hypot(x, y);
        const dot = (x * dirX + y * dirY) / mag;
        // 90-degree PF1e quarter-circle cone -> cos(45 deg) ~= 0.707
        if (dot >= Math.SQRT1_2 - 0.01) {
          cells.push(candidate);
        }
      } else if (shape === 'line') {
        if (dc === 0 && dr === 0) continue;
        const proj = x * dirX + y * dirY;
        if (proj <= 0) continue;
        const perpDist = Math.abs(x * -dirY + y * dirX);
        if (perpDist <= 0.55) {
          cells.push(candidate);
        }
      }
    }
  }

  return cells;
}
