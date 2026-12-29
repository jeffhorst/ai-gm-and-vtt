import type { AtlasHexSite, AtlasRouteStop, Quest } from '@aigm/domain';
import { useState } from 'react';

interface AtlasHexViewProps {
  readonly hexes: readonly AtlasHexSite[];
  readonly routes: readonly AtlasRouteStop[];
  readonly quests: readonly Quest[];
  readonly selectedHexId: string | null;
  readonly updatedEntityIds: ReadonlySet<string>;
  readonly onSelectHex: (hexId: string) => void;
  readonly onOpenScene: (sceneId: string) => void;
  readonly onJumpToQuest: (questId: string) => void;
  readonly onToggleSurvey: (hex: AtlasHexSite) => void;
  readonly onTravelToHex?: (hex: AtlasHexSite, forage: boolean) => void;
}

const HEX_RADIUS = 72;

function axialToPixel(q: number, r: number): [number, number] {
  return [Math.sqrt(3) * HEX_RADIUS * (q + r / 2), 1.5 * HEX_RADIUS * r];
}

function hexPolygonPoints(cx: number, cy: number, radius: number): string {
  const pts: string[] = [];
  for (let i = 0; i < 6; i += 1) {
    const rad = ((60 * i - 30) * Math.PI) / 180;
    pts.push(
      `${(cx + radius * Math.cos(rad)).toFixed(1)},${(cy + radius * Math.sin(rad)).toFixed(1)}`,
    );
  }
  return pts.join(' ');
}

function terrainFill(terrain: string): string {
  const t = terrain.toLowerCase();
  if (t.includes('forest')) return '#1b3a2e';
  if (t.includes('hill')) return '#3b3324';
  if (t.includes('water') || t.includes('river')) return '#183747';
  if (t.includes('swamp')) return '#263429';
  return '#263529';
}

export function AtlasHexView(props: AtlasHexViewProps) {
  const {
    hexes,
    routes,
    quests,
    selectedHexId,
    updatedEntityIds,
    onSelectHex,
    onOpenScene,
    onJumpToQuest,
    onToggleSurvey,
    onTravelToHex,
  } = props;

  const [forageOnTravel, setForageOnTravel] = useState(false);
  const [layers, setLayers] = useState({
    Grid: true,
    Names: true,
    Surveys: true,
    Journey: true,
  });

  const currentHexId = routes.length > 0 ? (routes[routes.length - 1]?.siteId ?? null) : null;
  const selectedHex = hexes.find((h) => h.id === selectedHexId) ?? hexes[0] ?? null;

  const points = hexes.map((h) => axialToPixel(h.q, h.r));
  const left = Math.min(-260, ...points.map(([x]) => x - 100));
  const top = Math.min(-220, ...points.map(([, y]) => y - 85));
  const width = Math.max(420, ...points.map(([x]) => x + 100)) - left;
  const height = Math.max(240, ...points.map(([, y]) => y + 85)) - top;
  const routePoints = routes
    .map((stop) => {
      const site = hexes.find((h) => h.id === stop.siteId);
      if (!site) return null;
      const [x, y] = axialToPixel(site.q, site.r);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .filter((p): p is string => p !== null);

  return (
    <div className="relative flex h-full w-full flex-col bg-slate-950">
      {/* Layer Toggle Bar */}
      <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/80 px-3 py-1.5 text-xs">
        <span className="font-semibold text-amber-300">Provincial Overland Hex Atlas</span>
        <div className="flex items-center gap-1.5">
          {(['Grid', 'Names', 'Surveys', 'Journey'] as const).map((layer) => (
            <button
              key={layer}
              type="button"
              onClick={() => setLayers((prev) => ({ ...prev, [layer]: !prev[layer] }))}
              className={`rounded px-2 py-0.5 text-[11px] font-medium transition ${
                layers[layer]
                  ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/50'
                  : 'bg-slate-800 text-slate-400 hover:text-slate-200'
              }`}
            >
              {layer}
            </button>
          ))}
        </div>
      </div>

      {/* Cartographic SVG Viewport */}
      <div className="relative flex-1 overflow-hidden">
        <svg
          viewBox={`${left} ${top} ${width} ${height}`}
          className="h-full w-full"
          role="img"
          aria-label="Overland Hex Atlas"
        >
          <title>Provincial Overland Hex Atlas</title>
          <defs>
            <radialGradient id="atlasBg" cx="50%" cy="50%" r="70%">
              <stop offset="0%" stopColor="#141e2e" />
              <stop offset="100%" stopColor="#090d16" />
            </radialGradient>
          </defs>
          <rect x={left} y={top} width={width} height={height} fill="url(#atlasBg)" />

          {hexes.map((hex) => {
            const [cx, cy] = axialToPixel(hex.q, hex.r);
            const isSelected = selectedHex?.id === hex.id;
            const isHere = currentHexId === hex.id;
            const isUpdated = updatedEntityIds.has(hex.id);
            const symbol = hex.surveyed ? '✓' : hex.icon === 'passage' ? '◇' : '○';

            return (
              <g
                key={hex.id}
                tabIndex={0}
                className="cursor-pointer"
                onClick={() => onSelectHex(hex.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectHex(hex.id);
                  }
                }}
              >
                <polygon
                  points={hexPolygonPoints(cx, cy, HEX_RADIUS - 2)}
                  fill={terrainFill(hex.terrain)}
                  stroke={
                    isSelected
                      ? '#fbbf24'
                      : isUpdated
                        ? '#38bdf8'
                        : layers.Grid
                          ? '#94a3b8'
                          : 'none'
                  }
                  strokeWidth={isSelected ? 3.5 : isUpdated ? 2.5 : 1.2}
                  strokeOpacity={isSelected ? 1 : 0.65}
                />

                {/* Party Current Location Marker */}
                {isHere && (
                  <polygon
                    points={`${cx},${cy - 44} ${cx + 10},${cy - 28} ${cx},${cy - 12} ${cx - 10},${cy - 28}`}
                    fill="#fbbf24"
                    stroke="#0f172a"
                    strokeWidth="2"
                  />
                )}

                {/* Survey Status Badge */}
                {layers.Surveys && (
                  <g transform={`translate(${cx - 34}, ${cy - 24})`}>
                    <circle
                      r="11"
                      fill={hex.surveyed ? '#14532d' : '#0f172a'}
                      stroke="#fde68a"
                      strokeWidth="1.5"
                    />
                    <text
                      x="0"
                      y="4"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="12"
                      fontWeight="700"
                    >
                      {symbol}
                    </text>
                  </g>
                )}

                {/* Site Label */}
                {layers.Names && (
                  <text
                    x={cx}
                    y={cy + 20}
                    textAnchor="middle"
                    fill="#f8fafc"
                    fontSize="11"
                    fontWeight="600"
                  >
                    {hex.name}
                  </text>
                )}
                <text x={cx} y={cy + 35} textAnchor="middle" fill="#94a3b8" fontSize="9.5">
                  ({hex.q}, {hex.r}) · {hex.terrain}
                </text>
              </g>
            );
          })}

          {/* Travel Journey Route */}
          {layers.Journey && routePoints.length >= 2 && (
            <polyline
              points={routePoints.join(' ')}
              fill="none"
              stroke="#fbbf24"
              strokeWidth="2.5"
              strokeDasharray="6 4"
              strokeLinecap="round"
            />
          )}
        </svg>

        {/* Floating Selected Site Detail Card */}
        {selectedHex && (
          <div className="absolute bottom-3 left-3 w-80 rounded-lg border border-slate-700 bg-slate-900/95 p-3 text-xs shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="font-semibold text-amber-300">{selectedHex.name}</h3>
                <p className="text-[11px] text-slate-400">
                  Hex ({selectedHex.q}, {selectedHex.r}) · {selectedHex.terrain} ·{' '}
                  {selectedHex.surveyed ? 'Surveyed ✓' : 'Unsurveyed ○'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onToggleSurvey(selectedHex)}
                className="rounded bg-slate-800 px-2 py-0.5 text-[11px] text-slate-200 hover:bg-slate-700"
              >
                {selectedHex.surveyed ? 'Mark Unsurveyed' : 'Mark Surveyed'}
              </button>
            </div>
            {selectedHex.notes && <p className="mt-2 text-slate-300">{selectedHex.notes}</p>}

            <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
              {onTravelToHex && selectedHex.id !== currentHexId && (
                <>
                  <button
                    type="button"
                    onClick={() => onTravelToHex(selectedHex, forageOnTravel)}
                    className="rounded bg-emerald-600/80 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                  >
                    Travel Here (PF1e)
                  </button>
                  <label className="flex items-center gap-1 text-[10px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={forageOnTravel}
                      onChange={(e) => setForageOnTravel(e.target.checked)}
                    />
                    Forage
                  </label>
                </>
              )}
              {selectedHex.linkedSceneId && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedHex.linkedSceneId) onOpenScene(selectedHex.linkedSceneId);
                  }}
                  className="rounded bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 ring-1 ring-amber-500/50 hover:bg-amber-500/30"
                >
                  Open Tactical Battlemap →
                </button>
              )}
              {quests
                .filter((q) => q.linkedSiteId === selectedHex.id)
                .map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => onJumpToQuest(q.id)}
                    className="rounded bg-sky-900/50 px-2 py-1 text-[11px] text-sky-200 ring-1 ring-sky-600/40 hover:bg-sky-800/60"
                  >
                    Quest: {q.title}
                  </button>
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
