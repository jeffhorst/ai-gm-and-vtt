import { describe, expect, it } from 'vitest';
import {
  frontier,
  landscapeCells,
  mapBounds,
  position,
  roadLinks,
  span,
  terrainTile,
  tiles,
} from './atlas-art.js';

describe('overland artwork', () => {
  it('matches site landmarks before falling back to terrain', () => {
    expect(terrainTile({ name: 'Willow Crossing', terrain: 'River', icon: 'post' })).toBe('ferry');
    expect(terrainTile({ name: 'Oakhaven', terrain: 'Plains', icon: 'town' })).toBe('village');
    expect(terrainTile({ name: 'Old Orchard Road', terrain: 'Woodland', icon: 'tree' })).toBe(
      'orchard',
    );
    expect(terrainTile({ name: 'Nightshade Hall', terrain: 'Hills', icon: 'ruin' })).toBe('ruin');
    expect(terrainTile({ name: 'Unknown', terrain: 'Woodland', icon: 'passage' })).toBe('forest');
    expect(terrainTile({ name: 'Ford', terrain: 'River', icon: 'passage' })).toBe('river');
    expect(new Set(tiles).size).toBe(16);
  });
  it('traces shared borders once around land and keeps uncharted holes blank', () => {
    const ring = [
      [1, 0],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [0, -1],
      [1, -1],
    ].map(([q = 0, r = 0]) => ({ q, r }));
    expect(frontier([])).toBe('');
    expect(frontier(ring.slice(0, 2)).match(/[ML]/g)).toHaveLength(10);
    expect(frontier(ring).match(/Z/g)).toHaveLength(2);
    expect(frontier([...ring, { q: 0, r: 0 }]).match(/Z/g)).toHaveLength(1);
    expect(
      frontier([
        { q: 0, r: 0 },
        { q: 3, r: 5 },
      ]).match(/Z/g),
    ).toHaveLength(2);
  });
  it('keeps neighbours contiguous and gives nearby terrain content', () => {
    const a = { id: 'a', q: -1, r: 0, terrain: 'Plains', icon: 'town', name: 'Town' } as const;
    const b = { ...a, id: 'b', q: 0, terrain: 'River', icon: 'post' } as const;
    const cells = landscapeCells([a, b]);
    expect(cells).toHaveLength(10);
    expect(cells.filter((h) => !h.scenery).map((h) => h.q)).toEqual([-1, 0]);
    expect(cells.filter((h) => h.scenery).every((h) => h.name && h.notes)).toBe(true);
    const c = { ...b, id: 'c', q: 1, name: 'Hill' };
    const gap = landscapeCells([a, c]).find((h) => h.q === 0 && h.r === 0);
    expect(gap?.scenery).toBe(true);
    expect(landscapeCells([a, b, c]).find((h) => h.q === 0 && h.r === 0)?.id).toBe('b');
    expect(a.q).toBe(-1);
  });
  it('only draws described roads between visible neighbouring endpoints', () => {
    const a = {
      id: 'a',
      q: -1,
      r: 0,
      name: 'Town',
      icon: 'town',
      terrain: 'Plains',
      notes: 'Road to Ferry.',
    } as const;
    const b = {
      ...a,
      id: 'b',
      name: 'Ferry',
      q: 0,
      notes: 'A crossing. Road to Town. Road to Orchard.',
    };
    const c = { ...a, id: 'c', name: 'Orchard', q: 1, notes: '' };
    expect(roadLinks([a, b, c])).toHaveLength(2);
    expect(roadLinks([a, c])).toHaveLength(0);
    expect(roadLinks([{ ...b, notes: '' }, c])).toHaveLength(0);
  });
  it('fits all point-up hexes even far from the origin', () => {
    const a = { q: -90, r: 62 };
    const b = { q: -90, r: 63 };
    expect(mapBounds([a, b]).width).toBeCloseTo(1.5 * span);
    expect(mapBounds([a, b]).height).toBe(350);
    expect(mapBounds([a]).x).toBe(position(a).x);
    expect(mapBounds([]).x).toBe(0);
  });
});
