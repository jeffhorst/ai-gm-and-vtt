import { memo } from 'react';
import type { LandscapeCell } from '../lib/atlas-art.js';
import { frontier, position, roadLinks, span, terrainTile } from '../lib/atlas-art.js';

import { type Stamp, groundSymbol, illustrate, landmark } from '../lib/atlas-symbols.js';

function scatter(h: LandscapeCell) {
  const { x, y } = position(h);
  const tile = terrainTile(h);
  const terrain = terrainTile({ terrain: h.terrain, name: '', icon: 'passage' });
  let seed = (h.q * 17431 + h.r * 63467 + 3621) >>> 0;
  const roll = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const stamps: Stamp[] = [];
  const woods = terrain === 'forest' || tile === 'orchard';
  const wet = terrain === 'marsh' || terrain === 'river' || terrain === 'coast';
  if (terrain === 'sea') return stamps;
  if (h.scenery && terrain === 'hills') {
    stamps.push({ mark: 'hills', x: x + roll() * 42 - 21, y: y + roll() * 50 - 25, w: 95 });
  }
  const feature = landmark(h);
  for (let row = -2; row <= 2; row++) {
    for (let col = -2; col <= 2; col++) {
      const dx = col * 34 + (roll() - 0.5) * 19;
      const dy = row * 33 + (roll() - 0.5) * 20;
      if (
        Math.abs(dy) + 0.58 * Math.abs(dx) > 98 ||
        (feature && Math.abs(dx) < 47 && Math.abs(dy) < 52)
      )
        continue;
      if (terrain === 'hills' && Math.abs(dx) < 44 && Math.abs(dy) < 30) continue;
      if (terrain === 'river' && Math.abs(dx - dy * 0.55) < 19) continue;
      if (!woods && roll() > (wet ? 0.45 : terrain === 'hills' ? 0.27 : 0.36)) continue;
      const { mark, width } = groundSymbol(woods ? 'forest' : terrain, roll());
      const w = width * (0.81 + roll() * 0.38);
      stamps.push({ mark, x: x + dx, y: y + dy - 6, w });
    }
  }
  return stamps;
}

// Join waterways at edge midpoints. An isolated crossing gets a meander across the cell.
function waterways(hexes: readonly LandscapeCell[]) {
  const rivers = hexes.filter((h) => /river|stream|ford|crossing|creek/i.test(h.terrain));
  const keys = new Set(rivers.map((h) => `${h.q},${h.r}`));
  const directions = [
    [1, 0],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [0, -1],
    [1, -1],
  ] as const;
  return rivers
    .map((h) => {
      const { x, y } = position(h);
      const exits = directions.filter(([q, r]) => keys.has(`${h.q + q},${h.r + r}`));
      if (!exits.length) exits.push(directions[1]);
      if (exits.length === 1)
        exits.push(
          directions[
            (directions.indexOf(exits[0] as (typeof directions)[number]) + 3) % 6
          ] as (typeof directions)[number],
        );
      return exits
        .map(([q, r]) => {
          const { x: a, y: b } = position({ q, r });
          return `M${x} ${y} c${a * 0.18 - b * 0.22} ${b * 0.18 + a * 0.22} ${a * 0.34 + b * 0.12} ${b * 0.34 - a * 0.12} ${a * 0.5} ${b * 0.5}`;
        })
        .join('');
    })
    .join('');
}

export const AtlasLandscape = memo(function AtlasLandscape({
  id,
  hexes,
  journey,
}: { id: string; hexes: readonly LandscapeCell[]; journey: string }) {
  const clearing: { x: number; y: number }[] = [];
  const roads = roadLinks(hexes)
    .map(([road, h]) => {
      const start = position(road);
      const end = position(h);
      const dx = end.x - start.x;
      const dy = end.y - start.y;

      // Use the same points for the ink line and the opening through the woods.
      return Array.from({ length: 33 }, (_, i) => {
        const t = i / 32;
        const bend = Math.sin(t * Math.PI * 2) * 0.058;
        const x = start.x + dx * t - dy * bend;
        const y = start.y + dy * t + dx * bend - 10;
        clearing.push({ x, y });
        return `${i ? 'L' : 'M'}${x} ${y}`;
      }).join('');
    })
    .join('');
  const border = frontier(hexes);
  const river = waterways(hexes);
  const stamps = hexes
    .flatMap(scatter)
    .filter(
      (stamp) =>
        !clearing.some((p) => Math.hypot(p.x - stamp.x, p.y - stamp.y) < stamp.w * 0.45 + 7),
    )
    .sort((a, b) => a.y + a.w / 2 - b.y - b.w / 2);
  for (const h of hexes) {
    if (h.scenery) continue;
    const mark = landmark(h);
    if (mark) {
      const { x, y } = position(h);
      stamps.push({
        mark,
        x,
        y: y - 12,
        w: mark === 'ferry' ? 66 : mark === 'orchard' ? 63 : 88,
      });
    }
  }
  const symbols = illustrate(stamps);
  const sheets = Array.from(new Set(symbols.map((s) => s.sheet)));
  return (
    <g pointerEvents="none">
      <defs>
        {sheets.map((sheet) => (
          <image
            key={sheet}
            id={`${id}-${sheet}`}
            href={`/atlas/${sheet}.png`}
            width="1254"
            height="1254"
            preserveAspectRatio="none"
          />
        ))}
        <clipPath id={`${id}-land`}>
          <path d={border} clipRule="evenodd" />
        </clipPath>
        <radialGradient id={`${id}-shadow`}>
          <stop stopColor="#38240f" />
          <stop offset="1" stopColor="#38240f" stopOpacity="0" />
        </radialGradient>
        <pattern id={`${id}-grain`} patternUnits="userSpaceOnUse" width="400" height="400">
          <filter
            id={`${id}-noise`}
            x="0"
            y="0"
            width="100%"
            height="100%"
            colorInterpolationFilters="sRGB"
          >
            <feTurbulence
              type="fractalNoise"
              baseFrequency=".038"
              numOctaves="6"
              result="cloud"
              stitchTiles="stitch"
            />
            <feTurbulence
              type="fractalNoise"
              baseFrequency=".65"
              numOctaves="3"
              stitchTiles="stitch"
              result="fiber"
            />
            <feComposite in="cloud" in2="fiber" operator="arithmetic" k2=".52" k3=".48" />
            <feColorMatrix values="0 0 0 0 .25 0 0 0 0 .16 0 0 0 0 .07 .75 .3 .3 0 -.36" />
          </filter>
          <rect width="400" height="400" filter={`url(#${id}-noise)`} />
        </pattern>
      </defs>
      <g strokeLinejoin="round" fill="none">
        {[40, 38, 27, 25, 14, 12, 4].map((w, i) => (
          <path
            key={w}
            d={border}
            strokeWidth={w}
            stroke={i % 2 ? '#f4dfb3' : ['#c0a57d', '#ac916d', '#826e51', '#433221'][i / 2]}
          />
        ))}
      </g>
      <path d={border} fill="#beba78" fillRule="evenodd" />
      <g clipPath={`url(#${id}-land)`}>
        {hexes.map((h) => {
          const { x, y } = position(h);
          const kind = terrainTile({ terrain: h.terrain, icon: 'passage', name: '' });
          const color =
            kind === 'forest'
              ? '#69703e'
              : kind === 'mountain'
                ? '#998c76'
                : kind === 'hills'
                  ? '#aa955e'
                  : kind === 'desert'
                    ? '#efc579'
                    : kind === 'sea' || kind === 'coast'
                      ? '#739cab'
                      : kind === 'marsh' || kind === 'river'
                        ? '#86996c'
                        : '#cbbe65';
          return (
            <g key={h.id}>
              <radialGradient id={`${id}-wash-${h.q}-${h.r}`}>
                <stop offset=".24" stopColor={color} />
                <stop offset="1" stopColor={color} stopOpacity="0" />
              </radialGradient>
              <circle
                cx={x}
                cy={y}
                r={span * 0.91}
                fill={`url(#${id}-wash-${h.q}-${h.r})`}
                opacity=".83"
              />
            </g>
          );
        })}
        <path d={river} stroke="#816e47" strokeWidth="12" strokeLinecap="round" fill="none" />
        <path d={river} stroke="#477c91" strokeWidth="9" strokeLinecap="round" fill="none" />
        <path d={river} stroke="#97c4c5" strokeWidth="2" strokeLinecap="round" fill="none" />
        <g fill="none" strokeLinecap="round" strokeLinejoin="round" strokeDasharray="12 10">
          <path d={roads} stroke="#704522" strokeWidth="8" />
          <path d={roads} stroke="#ffdb4f" strokeWidth="5.4" />
        </g>
      </g>
      {journey && (
        <g fill="none" strokeLinecap="round">
          <marker
            id={`${id}-arrow`}
            markerUnits="userSpaceOnUse"
            markerWidth="22"
            viewBox="0 0 27 24"
            markerHeight="20"
            refX="13"
            refY="12"
            orient="auto"
          >
            <path d="M1 1L25 12L1 23L7 12Z" fill="#942c1a" stroke="#ffe6ad" strokeWidth="2" />
          </marker>
          <path d={journey} stroke="#ffe6ad" strokeWidth="5" />
          <path d={journey} stroke="#942c1a" strokeWidth="2.5" markerMid={`url(#${id}-arrow)`} />
        </g>
      )}
      {symbols.map(({ mark, x, y, w, crop, sheet, choice }) => {
        const [left, top, width, height] = crop;
        const scale = w / Math.max(width, height);
        const base = y + w * 0.41;
        return (
          <g key={`${x},${y}`} data-art={`${mark}-${choice}`}>
            <ellipse
              cx={x + 2}
              cy={base - 1}
              rx={width * scale * 0.46}
              ry={w * 0.14}
              fill={`url(#${id}-shadow)`}
              opacity=".50"
            />
            <svg
              x={x - (width * scale) / 2}
              y={base - height * scale}
              width={width * scale}
              height={height * scale}
              viewBox={`${left} ${top} ${width} ${height}`}
              overflow="hidden"
            >
              <title>{mark}</title>
              <use href={`#${id}-${sheet}`} />
            </svg>
          </g>
        );
      })}
    </g>
  );
});
