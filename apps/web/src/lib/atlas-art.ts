import type { AtlasHexSite } from '@aigm/domain';

// Row-major cells in public/atlas/terrain.png.
export const tiles = [
  'ferry',
  'village',
  'orchard',
  'ruin',
  'forest',
  'hills',
  'plains',
  'river',
  'mountain',
  'marsh',
  'desert',
  'sea',
  'city',
  'fort',
  'mine',
  'coast',
] as const;
type Tile = (typeof tiles)[number];

export function terrainTile({
  terrain,
  icon,
  name,
}: Pick<AtlasHexSite, 'terrain' | 'icon' | 'name'>): Tile {
  const land = terrain.toLowerCase();
  if (icon === 'fort' || icon === 'mine' || icon === 'ruin') return icon;
  if (icon === 'town' || /town|city|settlement|urban|village/.test(land))
    return /town|city|urban/.test(land) ? 'city' : 'village';
  if (/coast|shore|beach|island|cliff/.test(land)) return 'coast';
  if (/swamp|marsh|bog|wetland|fen|mire/.test(land)) return 'marsh';
  if (/river|stream|ford|crossing|creek/.test(land))
    return icon === 'post' && /ferry|crossing/i.test(name) ? 'ferry' : 'river';
  if (/water|lake|ocean|sea\b|bay/.test(land)) return 'sea';
  if (/mountain|alpine|snow|peak|glacier/.test(land)) return 'mountain';
  if (/desert|dune|badland|arid/.test(land)) return 'desert';
  if (/orchard/i.test(name) || /orchard|road|trail/.test(land)) return 'orchard';
  if (/forest|wood|jungle|grove|taiga/.test(land) || icon === 'tree') return 'forest';
  if (/hill|rock|ridge|highland/.test(land)) return 'hills';
  return 'plains';
}

export const span = Math.sqrt(3) * 100;
export function position({ q, r }: Pick<AtlasHexSite, 'q' | 'r'>) {
  return { x: span * (q + r / 2), y: 150 * r };
}

export function mapBounds(sites: readonly Pick<AtlasHexSite, 'q' | 'r'>[]) {
  const points = sites.length ? sites.map(position) : [{ x: 0, y: 0 }];
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const left = Math.min(...xs);
  const right = Math.max(...xs);
  const top = Math.min(...ys);
  const bottom = Math.max(...ys);
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    width: right - left + span,
    height: bottom - top + 200,
  };
}

type Cell = Pick<AtlasHexSite, 'q' | 'r'>;
const corners = [
  [0, -2],
  [1, -1],
  [1, 1],
  [0, 2],
  [-1, 1],
  [-1, -1],
] as const;

// Use an integer lattice so adjoining cells share exact keys even far from the origin.
export function frontier(cells: readonly Cell[]) {
  const edges = new Map<string, string>();
  for (const { q, r } of cells) {
    const points = corners.map(([u, v]) =>
      [((2 * q + r + u) * span) / 2, (3 * r + v) * 50].join(','),
    );
    for (const [i, a] of points.entries()) {
      const b = points[(i + 1) % 6] as string;
      if (!edges.delete(`${b} ${a}`)) edges.set(`${a} ${b}`, b);
    }
  }
  const next = new Map<string, string>();
  for (const [key, end] of edges) next.set(key.slice(0, key.indexOf(' ')), end);
  let path = '';
  for (const start of next.keys()) {
    path += `M${start}`;
    let point = start;
    while (next.has(point)) {
      const end = next.get(point) as string;
      next.delete(point);
      if (end === start) break;
      path += `L${end}`;
      point = end;
    }
    path += 'Z';
  }
  return path;
}

export type LandscapeCell = Pick<AtlasHexSite, 'q' | 'r' | 'terrain' | 'icon' | 'name' | 'id'> & {
  scenery?: boolean;
  notes?: string;
  surveyed?: boolean;
};

const terrainNotes: Record<string, string> = {
  Plains:
    'Long grasses ripple across open fields. Scattered trees offer little cover from the wind.',
  Woodland:
    'Oak and pine crowd the slopes. The canopy breaks into small clearings between the trunks.',
  Hills:
    'Low ridges fold into grassy hollows. The crests afford a longer view than the sheltered ground below.',
  River:
    'Reeds line the banks of the winding channel. Look for a crossing before taking a wagon down to the water.',
  mountain:
    'Steep rock faces rise above the lower slopes. The easiest walking follows the saddles between peaks.',
  marsh: 'Reeds and pools break up the soft ground. Dry footing is scarce.',
  coast: 'A narrow strand marks the meeting of land and water.',
  desert: 'Wind combs the exposed dunes into shifting ridges.',
  sea: 'Open water stretches beyond the shore.',
};

// Only explicit, visible links define roads. Travel history is a separate layer.
export function roadLinks(cells: readonly LandscapeCell[]) {
  const links: [LandscapeCell, LandscapeCell][] = [];
  const seen = new Set<string>();
  const names = new Map(cells.filter((h) => !h.scenery).map((h) => [h.name.toLowerCase(), h]));
  for (const h of cells) {
    if (h.scenery) continue;
    for (const line of h.notes?.split(/(?:^|[.!?]\s+|\n)road to /i).slice(1) ?? []) {
      const other = names.get(
        line
          .split(/[.!?\n]/)[0]
          ?.trim()
          .toLowerCase() ?? '',
      );
      if (
        !other ||
        other === h ||
        Math.abs(
          Math.hypot(position(h).x - position(other).x, position(h).y - position(other).y) - span,
        ) > 0.01
      )
        continue;
      const key = JSON.stringify([h.id, other.id].sort());
      if (!seen.has(key)) links.push([h, other]);
      seen.add(key);
    }
  }
  return links;
}

export function landscapeCells(sites: readonly LandscapeCell[]) {
  const cells = new Map<string, LandscapeCell>();
  for (const h of sites) {
    cells.set(`${h.q},${h.r}`, h);
  }
  for (const h of [...sites].sort((a, b) => a.q - b.q || a.r - b.r)) {
    for (const [a, b] of [
      [1, 0],
      [0, 1],
      [-1, 1],
      [-1, 0],
      [0, -1],
      [1, -1],
    ] as const) {
      const q = h.q + a;
      const r = h.r + b;
      const key = `${q},${r}`;
      const existing = cells.get(key);
      if (existing && (!existing.scenery || !(/river|stream|creek/i.test(h.terrain) && a === 0)))
        continue;
      const kind = terrainTile({ name: '', terrain: h.terrain, icon: 'passage' });
      const terrain =
        kind === 'river'
          ? a === 0
            ? 'River'
            : 'Plains'
          : kind === 'forest'
            ? b > 0
              ? 'Plains'
              : 'Woodland'
            : kind === 'hills'
              ? a < 0
                ? 'Woodland'
                : 'Hills'
              : kind === 'plains'
                ? b === 1 && a === -1
                  ? 'Woodland'
                  : 'Plains'
                : ['sea', 'marsh', 'desert', 'mountain', 'coast'].includes(kind)
                  ? h.terrain
                  : 'Plains';
      const bearing =
        b === 0
          ? a > 0
            ? 'east'
            : 'west'
          : b > 0
            ? a < 0
              ? 'southwest'
              : 'southeast'
            : a > 0
              ? 'northeast'
              : 'northwest';
      cells.set(key, {
        q,
        r,
        terrain,
        icon: 'passage',
        name:
          terrain === 'River'
            ? 'Riverbanks'
            : terrain === 'Plains'
              ? 'Open country'
              : terrain === 'Woodland'
                ? 'Woodland fringe'
                : terrain === 'Hills'
                  ? 'Rolling hills'
                  : terrain,
        notes: `One hex ${bearing} of ${h.name}. ${terrainNotes[terrain] ?? terrainNotes[kind] ?? ''}`,
        id: `scenery-${key}`,
        scenery: true,
      });
    }
  }
  return Array.from(cells.values());
}
