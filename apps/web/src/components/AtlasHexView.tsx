import type { AtlasHexSite, AtlasRouteStop, Quest } from '@aigm/domain';
import { useMemo, useState } from 'react';
import { landscapeCells, position, span } from '../lib/atlas-art.js';

import { AtlasMap } from './AtlasMap.js';
import './atlas.css';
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
  const [layers, setLayers] = useState({ Grid: true, Names: true, Surveys: true, Journey: true });
  const currentHexId = routes.at(-1)?.siteId;
  const previous = hexes.find((h) => h.id === routes.at(-2)?.siteId);
  const current = hexes.find((h) => h.id === currentHexId);
  const land = useMemo(() => landscapeCells(hexes), [hexes]);
  const terrain = land.find((h) => h.id === selectedHexId && h.scenery);
  const selectedHex = hexes.find((h) => h.id === selectedHexId) ?? current ?? hexes[0];
  return (
    <div className="atlas-shell">
      <div className="atlas-toolbar">
        <h2>Overland Atlas</h2>
        <div className="flex flex-wrap gap-1">
          {(['Grid', 'Names', 'Surveys', 'Journey'] as const).map((layer) => (
            <button
              type="button"
              key={layer}
              aria-pressed={layers[layer]}
              onClick={() => setLayers((prev) => ({ ...prev, [layer]: !prev[layer] }))}
            >
              {layer}
            </button>
          ))}
        </div>
      </div>
      <AtlasMap
        hexes={land}
        routes={routes}
        selected={terrain ?? selectedHex}
        current={current}
        layers={layers}
        updated={updatedEntityIds}
        select={onSelectHex}
      />
      {terrain ? (
        <section className="atlas-info" aria-label="Selected terrain">
          <h3>{terrain.name}</h3>
          <div>
            Hex ({terrain.q}, {terrain.r}) · {terrain.terrain} · Unsurveyed
          </div>
          <p className="mt-2 text-slate-300">{terrain.notes}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            Adjacent sites
            {hexes
              .filter(
                (h) =>
                  Math.hypot(
                    position(h).x - position(terrain).x,
                    position(h).y - position(terrain).y,
                  ) <
                  span + 1,
              )
              .map((h) => (
                <button type="button" key={h.id} onClick={() => onSelectHex(h.id)}>
                  {h.name}
                </button>
              ))}
          </div>
        </section>
      ) : (
        selectedHex && (
          <section className="atlas-info" aria-label="Selected site">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3>{selectedHex.name}</h3>
                <div className="text-xs text-slate-300">
                  {selectedHex.id === currentHexId && (
                    <strong className="text-amber-200">Party here · </strong>
                  )}
                  Hex ({selectedHex.q}, {selectedHex.r}) · {selectedHex.terrain} ·{' '}
                  {selectedHex.surveyed ? 'Surveyed' : 'Unsurveyed'}
                </div>
              </div>
              <button type="button" onClick={() => onToggleSurvey(selectedHex)}>
                {selectedHex.surveyed ? 'Mark Unsurveyed' : 'Mark Surveyed'}
              </button>
            </div>
            {layers.Journey && previous && current && (
              <p className="mt-2 text-amber-200">
                Last journey · {previous.name} → {current.name}
              </p>
            )}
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
          </section>
        )
      )}
    </div>
  );
}
