import type { AtlasHexSite, AtlasRouteStop } from '@aigm/domain';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { type LandscapeCell, mapBounds, position, span } from '../lib/atlas-art.js';

import { AtlasLandscape } from './AtlasLandscape.js';
type Point = { x: number; y: number };
type Props = {
  hexes: readonly LandscapeCell[];
  routes: readonly AtlasRouteStop[];
  selected?: LandscapeCell;
  current?: AtlasHexSite;
  updated: ReadonlySet<string>;
  layers: Record<'Grid' | 'Names' | 'Surveys' | 'Journey', boolean>;
  select: (id: string) => void;
};
const outline = '0,-100 86.603,-50 86.603,50 0,100 -86.603,50 -86.603,-50';
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

function Compass() {
  return (
    <svg
      className="atlas-compass"
      viewBox="-50 -58 100 108"
      aria-hidden="true"
      stroke="currentColor"
      fill="none"
    >
      <title>North</title>
      <text
        x="0"
        y="-45"
        fontFamily="Georgia,serif"
        textAnchor="middle"
        fontSize="14"
        fill="currentColor"
        stroke="none"
      >
        N
      </text>
      <circle r="29" strokeWidth=".7" />
      <circle r="33" strokeWidth="2" strokeDasharray="1 3.32" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((deg) => (
        <g key={deg} transform={`rotate(${deg}) scale(${deg % 90 ? 0.57 : 1})`}>
          <path d="M0 -42 L6 0 H-6 Z" fill="#14282c" />
          <path d="M0 -42 L6 0 H0Z" fill="currentColor" />
        </g>
      ))}
      <circle r="5" fill="#14282c" />
      <circle r="2" fill="currentColor" />
    </svg>
  );
}

function labelLines(name: string, compact: boolean) {
  if (name.length <= (compact ? 11 : 18)) return [name];
  const words = name.split(/\s+/);
  const split = words.slice(1).reduce((best, _, i) => {
    const difference = (index: number) =>
      Math.abs(words.slice(0, index).join(' ').length - name.length / 2);
    return difference(i + 1) < difference(best) ? i + 1 : best;
  }, 1);
  return [words.slice(0, split).join(' '), words.slice(split).join(' ')]
    .filter(Boolean)
    .map((line) => (line.length > 21 ? `${line.slice(0, 20)}…` : line));
}

function Ribbon({ lines, compact }: { lines: string[]; compact: boolean }) {
  const half = lines.length > 1 ? 23 : 13;
  return (
    <g transform={`translate(0 43) scale(${compact ? 0.86 : 0.74})`} pointerEvents="none">
      <g stroke="#533b26" strokeWidth="1" strokeLinejoin="round">
        {[-1, 1].map((side) => (
          <g key={side} transform={`scale(${side} 1) translate(0 ${half - 13})`}>
            <path d="M58 -6 Q70 3 83 -4 L77 6 L84 15 Q70 14 62 19 L55 12Z" fill="#d4bc96" />
            <path d="M55 11 Q69 19 62 19 L68 6Z" fill="#887156" />
          </g>
        ))}
        <path
          d={`M-68 ${-half + 4} Q-68 ${-half - 2} -56 ${-half} H56 Q68 ${-half - 2} 68 ${-half + 4} L66 ${half + 2} Q63 ${half - 1} 56 ${half} H-56 Q-63 ${half - 1} -66 ${half + 2}Z`}
          fill="#faecd0"
        />
      </g>
      {lines.map((line, i) => (
        <text
          key={i === 0 ? 'top' : 'bottom'}
          fontFamily="Georgia,serif"
          fontWeight="bold"
          style={{ fontVariant: 'small-caps' }}
          textAnchor="middle"
          fill="#291b13"
          y={lines.length > 1 ? -4 + i * 19 : 5.5}
          textLength={line.length >= (compact ? 10 : 13) ? 119 : undefined}
          lengthAdjust="spacingAndGlyphs"
          fontSize={Math.min(compact ? 21 : 18, 203 / line.length)}
        >
          {line}
        </text>
      ))}
    </g>
  );
}

export function AtlasMap({ hexes, routes, selected, current, updated, layers, select }: Props) {
  const id = useId().replace(/:/g, '');
  const url = (name: string) => `url(#${id}-${name})`;
  const panel = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 500 });
  const [camera, setCamera] = useState<{ center: Point; zoom: number } | null>(null);
  const drag = useRef<{ pointer: number; start: Point; center: Point; moved: boolean } | null>(
    null,
  );
  useLayoutEffect(() => {
    const el = panel.current;
    if (!el) return;
    const resize = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width && entry.contentRect.height)
        setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    resize.observe(el);
    return () => resize.disconnect();
  }, []);
  const land = hexes;
  const bounds = mapBounds(land);
  const fit = Math.min(1.85, size.width / (bounds.width + 70), size.height / (bounds.height + 82));
  const zoom = camera?.zoom ?? 1;
  const center = camera?.center ?? bounds;
  const scale = fit * zoom;
  const width = size.width / scale;
  const height = size.height / scale;
  const left = center.x - width / 2;
  const top = center.y - height / 2;
  const maxZoom = Math.max(3, 2.6 / fit);
  function zoomBy(factor: number, anchor: Point = center) {
    const next = clamp(zoom * factor, 0.6, maxZoom);
    setCamera({
      center: {
        x: anchor.x + ((center.x - anchor.x) * zoom) / next,
        y: anchor.y + ((center.y - anchor.y) * zoom) / next,
      },
      zoom: next,
    });
  }
  const sites = new Map(hexes.map((h) => [h.id, h]));
  // Break the line at hidden or deleted stops instead of implying a direct journey.
  const path = routes
    .map((stop, i) => {
      const a = sites.get(routes[i - 1]?.siteId ?? '');
      const b = sites.get(stop.siteId);
      if (!a || !b || a.id === b.id) return '';
      const from = position(a);
      const to = position(b);
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const inset = 50 / Math.hypot(dx, dy);
      return `M${from.x + dx * inset} ${from.y - 31 + dy * inset} L${from.x + dx / 2} ${from.y - 35 + dy / 2} L${to.x - dx * inset} ${to.y - 31 - dy * inset}`;
    })
    .join('');
  const compact = scale < 0.76;
  return (
    <div ref={panel} className="atlas-viewport">
      <svg
        className="atlas-map"
        viewBox={`${left} ${top} ${width} ${height}`}
        aria-label="Overland Hex Atlas"
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) return;
          const box = e.currentTarget.getBoundingClientRect();
          zoomBy(Math.exp(clamp(-e.deltaY * 0.002, -0.35, 0.35)), {
            x: left + (e.clientX - box.left) / scale,
            y: top + (e.clientY - box.top) / scale,
          });
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return;
          drag.current = {
            pointer: e.pointerId,
            start: { x: e.clientX, y: e.clientY },
            center,
            moved: false,
          };
        }}
        onPointerMove={(e) => {
          const d = drag.current;
          if (!d || d.pointer !== e.pointerId || !(e.buttons & 1)) return;
          const dx = e.clientX - d.start.x;
          const dy = e.clientY - d.start.y;
          if (!d.moved && Math.hypot(dx, dy) < 5) return;
          d.moved = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          setCamera({ center: { x: d.center.x - dx / scale, y: d.center.y - dy / scale }, zoom });
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
        onClickCapture={(e) => {
          if (e.detail && drag.current?.moved) e.stopPropagation();
          drag.current = null;
        }}
      >
        <title>Overland atlas. Drag to pan and scroll to zoom.</title>
        <defs>
          <pattern
            id={`${id}-grid`}
            x={-span / 2}
            y="-100"
            width={span}
            height="300"
            patternUnits="userSpaceOnUse"
          >
            <path
              d={`M0 50 L${span / 2} 0 L${span} 50 V150 L${span / 2} 200 L0 150 V50 M${span / 2} 200 V300`}
              stroke="#392919"
              strokeWidth="1.7"
              opacity=".45"
              fill="none"
            />
          </pattern>
        </defs>
        <AtlasLandscape id={id} hexes={land} journey={layers.Journey ? path : ''} />
        <rect
          x={left}
          y={top}
          width={width}
          height={height}
          fill={url('grain')}
          opacity=".52"
          pointerEvents="none"
        />
        {layers.Grid && <rect x={left} y={top} width={width} height={height} fill={url('grid')} />}
        {hexes.map((h) => {
          const { x, y } = position(h);
          const here = h.id === current?.id;
          const active = h.id === selected?.id;
          const title = `${h.name} · ${h.terrain} (${h.q}, ${h.r}) · ${h.surveyed ? 'Surveyed' : 'Unsurveyed'}${here ? ' · Party location' : ''}`;
          const lines = labelLines(h.name, compact);
          return (
            <g
              key={h.id}
              className="atlas-cell"
              data-terrain-only={h.scenery}
              transform={`translate(${x} ${y})`}
              // biome-ignore lint/a11y/useSemanticElements: The interactive shape is an SVG polygon, not an HTML rectangle.
              role="button"
              tabIndex={0}
              aria-label={title}
              aria-pressed={active}
              onFocus={(e) => {
                if (
                  e.currentTarget.matches(':focus-visible') &&
                  (Math.abs(x - center.x) > width / 2 - 85 ||
                    Math.abs(y - center.y) > height / 2 - 95)
                )
                  setCamera({ center: { x, y }, zoom });
              }}
              onClick={() => select(h.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  select(h.id);
                }
              }}
            >
              <title>{title}</title>
              <polygon
                points={outline}
                fill="transparent"
                stroke={active ? '#953d21' : updated.has(h.id) ? '#136473' : 'none'}
                strokeWidth={active ? 2.6 : 2}
              />
              {layers.Names && !h.scenery && <Ribbon lines={lines} compact={compact} />}
              {layers.Surveys && !h.scenery && (
                <g transform="translate(-57 -41)" pointerEvents="none">
                  <circle
                    r="10"
                    fill={h.surveyed ? '#154d40' : '#705739'}
                    stroke="#ffe2a4"
                    strokeWidth="1.2"
                  />
                  {h.surveyed ? (
                    <path d="M-5 0l3 3 7-7" stroke="#ffeab0" strokeWidth="2" fill="none" />
                  ) : (
                    <circle r="3" stroke="#ffeab0" fill="none" />
                  )}
                </g>
              )}
              {here && (
                <g transform="translate(0 -20)" pointerEvents="none">
                  <path d="M-29 -2V-51" stroke="#392819" strokeWidth="2.4" />
                  <path
                    d="M-29 -49Q-18 -54 -3 -47L-10 -42L-4 -35Q-15 -40 -29 -34Z"
                    fill="#ab3021"
                    stroke="#481f15"
                    strokeWidth="1.5"
                  />
                  <circle cx="-29" cy="-51" r="2.6" fill="#f2c462" stroke="#392819" />
                </g>
              )}
            </g>
          );
        })}
      </svg>
      <Compass />
      {!hexes.length && (
        <p className="absolute inset-0 grid place-items-center text-sm text-amber-950">
          No known sites yet.
        </p>
      )}
      <div className="atlas-nav">
        {current && (
          <button
            type="button"
            title="Center on party"
            aria-label="Center on party"
            onClick={() => {
              setCamera({ center: position(current), zoom: Math.max(1, zoom) });
              select(current.id);
            }}
          >
            Party
          </button>
        )}
        <button
          type="button"
          aria-label="Zoom out"
          disabled={zoom <= 0.6}
          onClick={() => zoomBy(0.8)}
        >
          −
        </button>
        <button type="button" title="Fit all known sites" onClick={() => setCamera(null)}>
          Fit
        </button>
        <button
          type="button"
          aria-label="Zoom in"
          disabled={zoom >= maxZoom}
          onClick={() => zoomBy(1.25)}
        >
          +
        </button>
      </div>
    </div>
  );
}
