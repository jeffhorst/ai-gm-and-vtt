import { GridStateSchema } from '@aigm/domain';
import { expect, it } from 'vitest';
import {
  computeAoeCells,
  gridCellToCenterPixel,
  measureGridDistanceFt,
  pixelToGridCell,
} from './spatial.js';
const grid = GridStateSchema.parse({ type: 'hex', offsetX: 17, offsetY: -23, cellSizePx: 80 });
it('matches drawn pointy hex centers and resolves edge hits on negative and odd rows', () => {
  expect(gridCellToCenterPixel({ col: 0, row: 0 }, grid)).toEqual({ x: 17, y: -23 });
  for (let row = -5; row <= 5; row++)
    for (let col = -5; col <= 5; col++) {
      const x = 17 + (col + (row & 1) / 2) * Math.sqrt(3) * 44;
      const y = -23 + 66 * row;
      expect(pixelToGridCell({ x, y }, grid)).toEqual({ col, row });
      expect(pixelToGridCell({ x: x + 37, y }, grid)).toEqual({ col, row });
      expect(pixelToGridCell({ x: x + 39, y }, grid)).toEqual({ col: col + 1, row });
    }
});
it('uses six equal neighbors for hex reach and keeps square diagonal costs', () => {
  const origin = { col: 0, row: 0 };
  const ring = computeAoeCells({ shape: 'burst', radiusFt: 5, origin, gridType: 'hex' });
  expect(ring).toHaveLength(7);
  expect(ring).toContainEqual({ col: -1, row: -1 });
  expect(measureGridDistanceFt({ from: origin, to: { col: 1, row: 1 }, gridType: 'hex' })).toBe(10);
  expect(measureGridDistanceFt({ from: origin, to: { col: 2, row: 2 } })).toBe(15);
});
