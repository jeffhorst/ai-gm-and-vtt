import type { Geometry, ModulePackage } from '@aigm/domain';
import { forgeModule } from '@aigm/rules-pf1e';
import { useState } from 'react';
import { btnPrimary, cardSurface, inputSurface, sectionHeader } from './panel-styles.js';

export function FloorPlan({ geometry: g }: { geometry: Geometry }) {
  return (
    <svg
      className="w-full max-h-[39vh] shrink-0 bg-slate-900 rounded"
      viewBox={`0 0 ${g.widthPx} ${g.heightPx}`}
      role="img"
      aria-label="Battlemap preview"
    >
      <title>Floor plan with doors and lights</title>
      <defs>
        <pattern
          id="forge-grid"
          patternUnits="userSpaceOnUse"
          width={g.grid.cellSizePx}
          height={g.grid.cellSizePx}
        >
          <path
            d={`M0 ${g.grid.cellSizePx}V0H${g.grid.cellSizePx}`}
            fill="none"
            stroke="#fff"
            strokeOpacity=".23"
            strokeWidth="2"
          />
        </pattern>
        <radialGradient id="forge-glow">
          <stop stopColor="#ffd282" stopOpacity=".48" />
          <stop offset="1" stopColor="#ffc567" stopOpacity="0" />
        </radialGradient>
      </defs>
      {g.floors.map((f) => (
        <rect key={`${f.x}-${f.y}`} x={f.x} y={f.y} width={f.w} height={f.h} fill={f.color} />
      ))}
      <rect width="100%" height="100%" fill="url(#forge-grid)" />
      {g.lights.map((l) => (
        <g key={l.id}>
          <circle cx={l.x} cy={l.y} r={g.grid.cellSizePx * 2.8} fill="url(#forge-glow)" />
          <circle cx={l.x} cy={l.y} r="9" fill="#ffe4a6" />
        </g>
      ))}
      {g.walls.map((w) => (
        <line
          key={w.id}
          x1={w.x1}
          y1={w.y1}
          x2={w.x2}
          y2={w.y2}
          stroke={w.type === 'door' ? '#f59e0b' : '#acc0d1'}
          strokeWidth={w.type === 'door' ? 12 : 5}
        />
      ))}
    </svg>
  );
}

export function Forge({ onDraft }: { onDraft: (pkg: ModulePackage) => void }) {
  const [premise, setPremise] = useState<'dispute' | 'rescue' | 'mystery'>('dispute');
  const [seed, setSeed] = useState('Lantern 17');
  const [theme, setTheme] = useState<'marsh' | 'mountain' | 'forest'>('marsh');
  const [mode, setMode] = useState<'campaign' | 'battlemap'>('campaign');
  const [rooms, setRooms] = useState(5);
  const [level, setLevel] = useState(3);
  const [partySize, setSize] = useState(4);
  return (
    <div className={`space-y-3 text-xs ${cardSurface}`}>
      <h3 className={`${sectionHeader} text-amber-200`}>World &amp; Campaign Forge</h3>
      <div className="grid grid-cols-2 gap-2">
        <select
          aria-label="Forge mode"
          value={mode}
          onChange={(e) => setMode(e.target.value as typeof mode)}
          className={`${inputSurface} px-2 py-1.5 text-xs`}
        >
          <option value="campaign">Full campaign</option>
          <option value="battlemap">Battlemap only</option>
        </select>
        <select
          aria-label="Region"
          value={theme}
          onChange={(e) => setTheme(e.target.value as typeof theme)}
          className={`${inputSurface} px-2 py-1.5 text-xs`}
        >
          <option value="marsh">Marsh · Sluice House</option>
          <option value="mountain">Mountain · Signal Vault</option>
          <option value="forest">Forest · Glass Nursery</option>
        </select>
      </div>
      {mode === 'campaign' && (
        <select
          aria-label="Premise"
          className={`w-full ${inputSurface} px-2 py-1.5 text-xs`}
          value={premise}
          onChange={(e) => setPremise(e.target.value as typeof premise)}
        >
          <option value="dispute">Faction dispute · The last reserve</option>
          <option value="rescue">Rescue · Voices underground</option>
          <option value="mystery">Mystery · The phantom shipment</option>
        </select>
      )}
      <div className="flex flex-wrap gap-2 text-[11px] text-slate-300">
        <label className="grow">
          Seed
          <input
            className={`mt-1 block w-full ${inputSurface} px-2 py-1 text-xs`}
            value={seed}
            maxLength={60}
            onChange={(e) => setSeed(e.target.value)}
          />
        </label>
        <label>
          Rooms
          <select
            className={`mt-1 block ${inputSurface} px-2 py-1 text-xs`}
            value={rooms}
            onChange={(e) => setRooms(Number(e.target.value))}
          >
            {[3, 4, 5, 6].map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
        </label>
        {mode === 'campaign' && (
          <>
            <label>
              Level
              <select
                className={`mt-1 block ${inputSurface} px-2 py-1 text-xs`}
                value={level}
                onChange={(e) => setLevel(Number(e.target.value))}
              >
                {Array.from({ length: 20 }, (_, i) => i + 1).map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
            <label>
              Party size
              <select
                className={`mt-1 block ${inputSurface} px-2 py-1 text-xs`}
                value={partySize}
                onChange={(e) => setSize(Number(e.target.value))}
              >
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </label>
          </>
        )}
      </div>
      <div className="flex items-center justify-between gap-3 pt-1">
        <p className="text-[11px] text-slate-400">Reuse settings to reproduce the same draft.</p>
        <button
          type="button"
          className={btnPrimary}
          disabled={!seed.trim()}
          onClick={() =>
            onDraft(forgeModule({ seed, theme, premise, rooms, level, partySize, mode }))
          }
        >
          Generate draft
        </button>
      </div>
    </div>
  );
}
