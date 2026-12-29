import { ModulePackageSchema } from '@aigm/domain';
import { expect, it } from 'vitest';
import { encounterBudget, forgeModule } from './forge.js';
import { hasLineOfSight } from './spatial.js';

it('scales encounter budgets by party size and level', () => {
  expect(encounterBudget(1, 2, 0)).toEqual({ cr: '1/2', xp: 200 });
  expect(encounterBudget(5, 4, 1)).toEqual({ cr: '6', xp: 2400 });
  expect(encounterBudget(9, 6, 0)).toEqual({ cr: '10', xp: 9600 });
  expect(encounterBudget(20, 8, 1)).toEqual({ cr: '22', xp: 614400 });
});
it('makes reproducible, schema-valid drafts with unique hexes and three encounter budgets', () => {
  const a = forgeModule({ seed: 'ridge', theme: 'forest' });
  expect(a).toEqual(forgeModule({ seed: 'ridge', theme: 'forest' }));
  expect(a.assets[0]?.geometry).not.toEqual(forgeModule({ seed: 'barrow' }).assets[0]?.geometry);
  expect(a.assets.filter((x) => x.budget).map((x) => x.budget?.xp)).toEqual([600, 800, 1200]);
  expect(new Set(a.assets.flatMap((x) => (x.hex ? [`${x.hex.q},${x.hex.r}`] : []))).size).toBe(7);
  expect(() => forgeModule({ seed: ' ', rooms: 20 })).toThrow();
  expect(
    ModulePackageSchema.safeParse({ ...a, assets: [{ ...a.assets[0], geometry: undefined }] })
      .success,
  ).toBe(false);
});
it('builds distinct reviewable quests across premises while keeping the same map seed', () => {
  const drafts = (['rescue', 'mystery', 'dispute'] as const).map((premise) =>
    forgeModule({ seed: 'Ash', premise }),
  );
  expect(new Set(drafts.map((pkg) => pkg.assets.find((a) => a.kind === 'quest')?.title)).size).toBe(
    3,
  );
  for (const pkg of drafts) {
    expect(pkg.assets[0]?.geometry).toEqual(drafts[0]?.assets[0]?.geometry);
    expect(JSON.stringify(pkg)).not.toContain('undefined');
  }
});
it('connects every room through operable doors and blocks LOS until opened', () => {
  for (let i = 0; i < 16; i++) {
    const rooms = 3 + (i % 4);
    const pkg = forgeModule({ seed: String(i), mode: 'battlemap', rooms });
    expect(pkg.assets).toHaveLength(rooms + 1);
    const g = pkg.assets[0]?.geometry;
    if (!g) throw new Error('No geometry');
    const step = g.grid.cellSizePx;
    const doors = g.walls.filter((w) => w.type === 'door');
    expect(doors).toHaveLength(rooms - 1);
    const open = g.walls.map((w) => ({ ...w, open: w.type === 'door' }));
    for (const d of doors) {
      const x = (d.x1 + d.x2) / 2;
      const y = (d.y1 + d.y2) / 2;
      const dx = d.x1 === d.x2 ? step / 2 : 0;
      const dy = dx ? 0 : step / 2;
      const a = { x: x - dx, y: y - dy };
      const b = { x: x + dx, y: y + dy };
      expect(hasLineOfSight(a, b, g.walls)).toBe(false);
      expect(hasLineOfSight(a, b, open)).toBe(true);
    }
    const cells = new Map<string, { x: number; y: number }>();
    for (const f of g.floors)
      for (let x = f.x + step / 2; x < f.x + f.w; x += step)
        for (let y = f.y + step / 2; y < f.y + f.h; y += step) cells.set(`${x},${y}`, { x, y });
    const queue = [g.lights[0]].map((l) => ({ x: l?.x ?? 0, y: l?.y ?? 0 }));
    const visited = new Set<string>();
    for (const p of queue) {
      const key = `${p.x},${p.y}`;
      if (visited.has(key)) continue;
      visited.add(key);
      for (const [dx = 0, dy = 0] of [
        [0, step],
        [0, -step],
        [step, 0],
        [-step, 0],
      ]) {
        const neighbor = cells.get(`${p.x + dx},${p.y + dy}`);
        if (
          neighbor &&
          !visited.has(`${neighbor.x},${neighbor.y}`) &&
          hasLineOfSight(p, neighbor, open)
        )
          queue.push(neighbor);
      }
    }
    expect(visited.size).toBe(cells.size);
  }
});
