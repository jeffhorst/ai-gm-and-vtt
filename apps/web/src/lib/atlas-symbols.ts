import { type LandscapeCell, terrainTile } from './atlas-art.js';
import { illustrations } from './atlas-crops.js';

export type Mark = keyof typeof illustrations;
export type Stamp = { mark: Mark; x: number; y: number; w: number };

export function landmark(cell: LandscapeCell): Mark | undefined {
  if (cell.scenery) return;
  const site = `${cell.name} ${cell.terrain}`;
  if (/\b(watchtower|tower)\b/i.test(site)) return 'watchtower';
  if (/\bwindmill\b/i.test(site)) return 'windmill';
  if (/\bshrine\b/i.test(site)) return 'shrine';
  if (/\bbridge\b/i.test(site)) return 'bridge';
  const tile = terrainTile(cell);
  if (tile in illustrations) return tile as Mark;
}

const forest: Mark[] = [
  'oak',
  'oak',
  'pine',
  'pine',
  'birch',
  'gold',
  'gold',
  'cedar',
  'poplar',
  'snag',
  'stump',
  'fern',
  'oak',
  'birch',
  'pine',
];
const banks: Mark[] = ['reeds', 'willow', 'reeds', 'grass', 'fern', 'boulders', 'willow', 'reeds'];
const fields: Mark[] = [
  'grass',
  'flowers',
  'grass',
  'bramble',
  'grass',
  'poplar',
  'flowers',
  'boulders',
  'grass',
  'oak',
  'fern',
  'grass',
];
const slopes: Mark[] = [
  'boulders',
  'grass',
  'crag',
  'cedar',
  'bramble',
  'grass',
  'stump',
  'boulders',
  'flowers',
];
const size: Partial<Record<Mark, number>> = {
  grass: 20,
  reeds: 27,
  fern: 23,
  flowers: 22,
  bramble: 27,
  boulders: 34,
  stump: 29,
  hills: 86,
  crag: 54,
  mountain: 83,
  desert: 68,
};
export function groundSymbol(kind: ReturnType<typeof terrainTile>, pick: number) {
  let pool = fields;
  if (kind === 'forest' || kind === 'orchard') pool = forest;
  if (kind === 'river' || kind === 'marsh' || kind === 'coast') pool = banks;
  if (kind === 'hills') pool = slopes;
  if (kind === 'mountain') pool = ['mountain', 'crag', 'mountain', 'boulders'];
  if (kind === 'desert') pool = ['desert', 'boulders', 'desert'];
  const mark = pool[Math.floor(pick * pool.length)] ?? 'grass';
  return { mark, width: size[mark] ?? 49 };
}

// Compare silhouettes across cell edges too. Keep each species in local buckets
// so large maps do not require comparing every tree with every earlier tree.
export function illustrate(stamps: readonly Stamp[]) {
  const radius = 200;
  const buckets = new Map<string, { x: number; y: number; choice: number }[]>();
  return stamps.map((stamp) => {
    const { x, y, mark } = stamp;
    const { sheet, crops } = illustrations[mark];
    const bx = Math.floor(x / radius);
    const by = Math.floor(y / radius);
    const distances = Array<number>(crops.length).fill(radius);
    for (let col = bx - 1; col <= bx + 1; col++) {
      for (let row = by - 1; row <= by + 1; row++) {
        for (const prev of buckets.get(`${mark}:${col}:${row}`) ?? []) {
          distances[prev.choice] = Math.min(
            distances[prev.choice] ?? radius,
            Math.hypot(x - prev.x, y - prev.y),
          );
        }
      }
    }
    const seed =
      Math.imul(Math.round(x * 10), 2654435761) ^ Math.imul(Math.round(y * 10), 1597334677);
    let choice = (seed >>> 0) % crops.length;
    for (let i = 0; i < crops.length; i++) {
      if ((distances[i] ?? 0) > (distances[choice] ?? 0)) choice = i;
    }
    const key = `${mark}:${bx}:${by}`;
    const local = buckets.get(key) ?? [];
    local.push({ x, y, choice });
    buckets.set(key, local);
    const crop = crops[choice] ?? crops[0];
    return { ...stamp, sheet, choice, crop };
  });
}
