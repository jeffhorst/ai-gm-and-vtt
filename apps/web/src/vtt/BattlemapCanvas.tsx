/// <reference types="vite/client" />
import type {
  Actor,
  CombatEncounter,
  LightSource,
  MapPin,
  Scene2D,
  Token,
  WallSegment,
} from '@aigm/domain';
import {
  type AoeShape,
  PF1E_LIGHT_PRESETS,
  computeAoeCells,
  gridCellToCenterPixel,
  hasLineOfSight,
  hexMetrics,
  hexVertices,
  measureGridDistanceFt,
  pixelToGridCell,
  wallBlocksLos,
} from '@aigm/rules-pf1e';
import { Application, Assets, Container, Graphics, Sprite, Text, TextStyle } from 'pixi.js';
import { useEffect, useRef, useState } from 'react';

export type VttToolMode =
  | 'select'
  | 'pan'
  | 'ruler'
  | 'wall'
  | 'door'
  | 'secret-door'
  | 'light'
  | 'paint'
  | 'aoe'
  | 'ping';

export interface BattlemapCanvasProps {
  readonly scene: Scene2D;
  readonly tokens: readonly Token[];
  readonly actors: Readonly<Record<string, Actor>>;
  readonly activeCombat: CombatEncounter | null;
  readonly perspective: 'gm' | 'player';
  readonly perspectiveActorId: string | null;
  readonly losPeek: boolean;
  readonly tool: VttToolMode;
  readonly selectedTokenId: string | null;
  readonly selectedLightPresetName: string;
  readonly aoeShape: AoeShape;
  readonly aoeRadiusFt: number;
  readonly focusTarget: { x: number; y: number; seq: number } | null;
  readonly onSelectToken: (tokenId: string | null) => void;
  readonly onMoveToken: (tokenId: string, x: number, y: number) => void;
  readonly onToggleDoor: (wall: WallSegment) => void;
  readonly onAddWall: (wall: WallSegment) => void;
  readonly onAddLight: (light: LightSource) => void;
  readonly onAddPaintLine: (x1: number, y1: number, x2: number, y2: number) => void;
  readonly onClickPin: (pin: MapPin) => void;
}

function hexColorToInt(hex: string, fallback = 0xf59e0b): number {
  const cleaned = hex.replace('#', '');
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function computeVisibilityPolygon(
  origin: { x: number; y: number },
  walls: readonly WallSegment[],
  maxRadiusPx: number,
  rayCount = 96,
): number[] {
  const pts: number[] = [];
  const blocking = walls.filter(wallBlocksLos);

  for (let i = 0; i < rayCount; i += 1) {
    const angle = (i / rayCount) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dy = Math.sin(angle);
    let bestT = maxRadiusPx;

    for (const w of blocking) {
      const rx = dx;
      const ry = dy;
      const sx = w.x2 - w.x1;
      const sy = w.y2 - w.y1;
      const denom = rx * sy - ry * sx;
      if (Math.abs(denom) < 1e-6) continue;
      const qpx = w.x1 - origin.x;
      const qpy = w.y1 - origin.y;
      const t = (qpx * sy - qpy * sx) / denom;
      const u = (qpx * ry - qpy * rx) / denom;
      if (t >= 0 && t < bestT && u >= 0 && u <= 1) {
        bestT = t;
      }
    }

    pts.push(origin.x + dx * bestT, origin.y + dy * bestT);
  }
  return pts;
}

export function BattlemapCanvas(props: BattlemapCanvasProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const appRef = useRef<Application | null>(null);
  const worldRef = useRef<Container | null>(null);
  const cameraRef = useRef({ x: 40, y: 24, zoom: 0.9 });
  const [hudMeasure, setHudMeasure] = useState<string | null>(null);
  const [pingState, setPingState] = useState<{ x: number; y: number; until: number } | null>(null);
  const [aoeOrigin, setAoeOrigin] = useState<{ col: number; row: number } | null>(null);
  const [rendererReady, setRendererReady] = useState(false);

  const propsRef = useRef(props);
  propsRef.current = props;

  // Initialize PixiJS v8 Application once
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let destroyed = false;

    const app = new Application();
    void app
      .init({
        background: 0x090d16,
        antialias: true,
        resizeTo: host,
        resolution: Math.min(window.devicePixelRatio || 1, 2),
        autoDensity: true,
      })
      .then(() => {
        if (destroyed) {
          app.destroy(true);
          return;
        }
        host.innerHTML = '';
        host.appendChild(app.canvas);
        const world = new Container();
        app.stage.addChild(world);
        appRef.current = app;
        worldRef.current = world;
        setRendererReady(true);
      });

    return () => {
      destroyed = true;
      setRendererReady(false);
      worldRef.current = null;
      if (appRef.current) {
        appRef.current.destroy(true);
        appRef.current = null;
      }
    };
  }, []);

  // Refit on scene changes without resetting the camera on token moves.
  useEffect(() => {
    const host = hostRef.current;
    const world = worldRef.current;
    if (!rendererReady || !host || !world || !props.scene.id) return;
    const widthPx = props.scene.widthPx;
    const heightPx = props.scene.heightPx;
    const zoom = Math.max(
      0.05,
      Math.min(0.9, (host.clientWidth - 24) / widthPx, (host.clientHeight - 24) / heightPx),
    );
    const x = (host.clientWidth - widthPx * zoom) / 2;
    const y = (host.clientHeight - heightPx * zoom) / 2;
    cameraRef.current = { x, y, zoom };
    world.position.set(x, y);
    world.scale.set(zoom);
  }, [rendererReady, props.scene.id, props.scene.widthPx, props.scene.heightPx]);

  // Camera focus animation when clicking a toast, quest pin, or NPC locate button
  useEffect(() => {
    if (!props.focusTarget || !hostRef.current || !worldRef.current) return;
    const w = hostRef.current.clientWidth;
    const h = hostRef.current.clientHeight;
    const zoom = Math.max(0.85, cameraRef.current.zoom);
    cameraRef.current = {
      zoom,
      x: w / 2 - props.focusTarget.x * zoom,
      y: h / 2 - props.focusTarget.y * zoom,
    };
    worldRef.current.x = cameraRef.current.x;
    worldRef.current.y = cameraRef.current.y;
    worldRef.current.scale.set(zoom);
    setPingState({ x: props.focusTarget.x, y: props.focusTarget.y, until: Date.now() + 2400 });
  }, [props.focusTarget]);

  // Clear ping after brief highlight
  useEffect(() => {
    if (!pingState) return;
    const remaining = Math.max(0, pingState.until - Date.now());
    const timer = window.setTimeout(() => setPingState(null), remaining);
    return () => window.clearTimeout(timer);
  }, [pingState]);

  const {
    scene,
    tokens,
    actors,
    activeCombat,
    perspective,
    perspectiveActorId,
    losPeek,
    selectedTokenId,
    aoeShape,
    aoeRadiusFt,
  } = props;

  const previousDraw = useRef<{ world: Container; key: string } | null>(null);
  // Snapshot refreshes replace every object even on chat-only updates.
  // Include all scene inputs and only actors represented on this board.
  useEffect(() => {
    const world = worldRef.current;
    if (!rendererReady || !world) return;

    const key = JSON.stringify([
      scene,
      tokens,
      tokens.map((t) => actors[t.actorId]),
      activeCombat,
      perspective,
      perspectiveActorId,
      losPeek,
      selectedTokenId,
      aoeShape,
      aoeRadiusFt,
      aoeOrigin,
      pingState,
    ]);
    if (previousDraw.current?.world === world && previousDraw.current.key === key) return;
    const drawStart = performance.now();
    for (const child of world.removeChildren()) {
      child.destroy({ children: true });
    }

    // Layer 1: Map background
    const bgLayer = new Container();
    const boardBg = new Graphics();
    boardBg.rect(0, 0, scene.widthPx, scene.heightPx).fill({ color: 0x131a26 });
    if (scene.floors?.length) {
      for (const f of scene.floors) {
        boardBg.rect(f.x, f.y, f.w, f.h).fill({ color: hexColorToInt(f.color, 0x375957) });
        boardBg
          .rect(f.x + 4, f.y + 4, f.w - 8, f.h - 8)
          .stroke({ width: 2, color: 0xe2e8f0, alpha: 0.13 });
      }
    } else {
      // Subtle terrain variation bands for un-imaged tactical scenes
      boardBg.rect(0, 440, scene.widthPx, 170).fill({ color: 0x1c212c, alpha: 0.9 }); // River road strip
      boardBg.rect(420, 140, 420, 280).fill({ color: 0x1f2533, alpha: 0.95 }); // Ruined tollhouse floor
    }
    bgLayer.addChild(boardBg);

    if (scene.mapAssetId) {
      // The authenticated asset route has no image file extension for Pixi to detect.
      void Assets.load({ src: `/api/assets/${scene.mapAssetId}`, loadParser: 'loadTextures' })
        .then((texture) => {
          if (!bgLayer.destroyed) {
            const sprite = new Sprite(texture);
            sprite.width = scene.widthPx;
            sprite.height = scene.heightPx;
            bgLayer.addChild(sprite);
          }
        })
        .catch(() => {
          // Graceful fallback to vector background
        });
    }
    world.addChild(bgLayer);

    // Layer 2: Grid (square or hex)
    const gridG = new Graphics();
    if (scene.grid.visible) {
      const cell = scene.grid.cellSizePx;
      const gColor = hexColorToInt(scene.grid.color, 0x94a3b8);
      if (scene.grid.type === 'square') {
        for (let x = scene.grid.offsetX; x <= scene.widthPx; x += cell) {
          gridG.moveTo(x, 0).lineTo(x, scene.heightPx);
        }
        for (let y = scene.grid.offsetY; y <= scene.heightPx; y += cell) {
          gridG.moveTo(0, y).lineTo(scene.widthPx, y);
        }
        gridG.stroke({ width: 1, color: gColor, alpha: scene.grid.opacity });
      } else {
        const { width, stride, radius } = hexMetrics(scene.grid);
        const { offsetX, offsetY } = scene.grid;
        for (
          let row = Math.floor(-offsetY / stride);
          row * stride + offsetY <= scene.heightPx + radius;
          row++
        ) {
          for (
            let col = Math.floor(-offsetX / width) - 1;
            col * width + offsetX <= scene.widthPx + width;
            col++
          ) {
            gridG
              .poly(hexVertices({ row, col }, scene.grid))
              .stroke({ width: 1, color: gColor, alpha: scene.grid.opacity });
          }
        }
      }
    }
    world.addChild(gridG);

    // Layer 3: Paint Annotations
    const paintG = new Graphics();
    for (const ann of scene.paintAnnotations) {
      const col = hexColorToInt(ann.color, 0xf59e0b);
      if (ann.kind === 'line' && ann.points.length >= 2) {
        const p0 = ann.points[0];
        const p1 = ann.points[1];
        if (p0 && p1) {
          paintG
            .moveTo(p0.x, p0.y)
            .lineTo(p1.x, p1.y)
            .stroke({ width: ann.strokeWidth, color: col, alpha: ann.opacity });
        }
      } else if (ann.kind === 'brush' && ann.points.length >= 2) {
        const first = ann.points[0];
        if (first) {
          paintG.moveTo(first.x, first.y);
          for (let i = 1; i < ann.points.length; i += 1) {
            const pt = ann.points[i];
            if (pt) paintG.lineTo(pt.x, pt.y);
          }
          paintG.stroke({ width: ann.strokeWidth, color: col, alpha: ann.opacity });
        }
      } else if (ann.kind === 'rect') {
        paintG
          .rect(ann.x, ann.y, ann.w, ann.h)
          .stroke({ width: ann.strokeWidth, color: col, alpha: ann.opacity });
      }
    }
    world.addChild(paintG);

    // Layer 4: 2D AoE Spell Template
    if (aoeOrigin) {
      const aoeG = new Graphics();
      const cells = computeAoeCells({
        shape: aoeShape,
        origin: aoeOrigin,
        radiusFt: aoeRadiusFt,
        feetPerCell: scene.grid.feetPerCell,
        gridType: scene.grid.type,
        diagonalRule: scene.grid.diagonalRule,
      });
      for (const c of cells) {
        if (scene.grid.type === 'hex') aoeG.poly(hexVertices(c, scene.grid));
        else
          aoeG.rect(
            scene.grid.offsetX + c.col * scene.grid.cellSizePx,
            scene.grid.offsetY + c.row * scene.grid.cellSizePx,
            scene.grid.cellSizePx,
            scene.grid.cellSizePx,
          );
        aoeG
          .fill({ color: 0xa855f7, alpha: 0.24 })
          .stroke({ width: 1, color: 0xc084fc, alpha: 0.65 });
      }
      world.addChild(aoeG);
    }

    // Layer 5: PF1e Dynamic Lights
    const pxPerFt =
      (scene.grid.type === 'hex' ? hexMetrics(scene.grid).width : scene.grid.cellSizePx) /
      scene.grid.feetPerCell;
    const lightLayer = new Graphics();
    if (scene.lightingEnabled) {
      const ambientAlpha =
        scene.ambientLight === 'darkness'
          ? 0.72
          : scene.ambientLight === 'dim'
            ? 0.36
            : scene.ambientLight === 'normal'
              ? 0.1
              : 0;
      if (ambientAlpha > 0) {
        lightLayer
          .rect(0, 0, scene.widthPx, scene.heightPx)
          .fill({ color: 0x020617, alpha: ambientAlpha });
      }
      for (const light of scene.lights) {
        if (!light.enabled) continue;
        const lCol = hexColorToInt(light.color, 0xffb347);
        const outerPx = light.outerRadiusFt * pxPerFt;
        const innerPx = light.innerRadiusFt * pxPerFt;
        if (light.kind === 'darkness-spell') {
          lightLayer.circle(light.x, light.y, outerPx).fill({ color: 0x1e1b4b, alpha: 0.55 });
        } else {
          lightLayer.circle(light.x, light.y, outerPx).fill({ color: lCol, alpha: 0.12 });
          if (innerPx > 0) {
            lightLayer.circle(light.x, light.y, innerPx).fill({ color: lCol, alpha: 0.2 });
          }
          lightLayer.circle(light.x, light.y, 6).fill({ color: lCol, alpha: 0.95 });
        }
      }
    }
    world.addChild(lightLayer);

    // Layer 6: Interactive Map Pins (linked to Quests & NPCs)
    const pinLayer = new Container();
    for (const pin of scene.pins) {
      const pinG = new Graphics();
      pinG.circle(pin.x, pin.y, 13).fill({ color: 0x0f172a, alpha: 0.92 }).stroke({
        width: 2,
        color: 0xf59e0b,
      });
      pinG.eventMode = 'static';
      pinG.cursor = 'pointer';
      pinG.on('pointertap', () => propsRef.current.onClickPin(pin));
      const pinLabel = new Text({
        text: `★ ${pin.label}`,
        style: new TextStyle({
          fill: 0xfde68a,
          fontSize: 11,
          fontWeight: '600',
          dropShadow: { color: 0x000000, distance: 1, blur: 2, alpha: 0.9 },
        }),
      });
      pinLabel.x = pin.x + 16;
      pinLabel.y = pin.y - 7;
      pinLayer.addChild(pinG, pinLabel);
    }
    world.addChild(pinLayer);

    // Layer 7: Walls, Interactive Doors & Secret Doors
    const wallLayer = new Container();
    for (const wall of scene.walls) {
      const wG = new Graphics();
      const isDoor = wall.type === 'door';
      const isSecret = wall.secret && !wall.revealed;
      const color = isSecret ? 0xc084fc : isDoor ? (wall.open ? 0x34d399 : 0xf59e0b) : 0x64748b;
      const width = isDoor ? 6 : 5;
      wG.moveTo(wall.x1, wall.y1)
        .lineTo(wall.x2, wall.y2)
        .stroke({ width, color, alpha: isDoor && wall.open ? 0.35 : 0.95 });

      if (isDoor) {
        const mx = (wall.x1 + wall.x2) / 2;
        const my = (wall.y1 + wall.y2) / 2;
        wG.circle(mx, my, 9).fill({ color: 0x0f172a }).stroke({ width: 2, color });
        wG.eventMode = 'static';
        wG.cursor = 'pointer';
        wG.on('pointertap', () => propsRef.current.onToggleDoor(wall));
      }
      wallLayer.addChild(wG);
    }
    world.addChild(wallLayer);

    // Layer 8: Tokens (with active combat halo, HP bars, condition pills, elevation badge)
    const activeTurnActorId = activeCombat?.active
      ? (activeCombat.combatants[activeCombat.turnIndex]?.actorId ?? null)
      : null;

    const viewerToken =
      perspective === 'player' || losPeek
        ? (tokens.find((t) => t.actorId === perspectiveActorId) ??
          tokens.find((t) => t.playerControl) ??
          null)
        : null;

    const tokenLayer = new Container();
    for (const tok of tokens) {
      if (tok.sceneId !== scene.id) continue;
      // In Player perspective, also hide tokens blocked by walls/closed doors!
      if (
        perspective === 'player' &&
        viewerToken &&
        tok.id !== viewerToken.id &&
        !hasLineOfSight({ x: viewerToken.x, y: viewerToken.y }, { x: tok.x, y: tok.y }, scene.walls)
      ) {
        continue;
      }

      const actor = actors[tok.actorId];
      const radius = (tok.sizeSquares * scene.grid.cellSizePx) / 2 - 4;
      const isSelected = tok.id === selectedTokenId;
      const isActiveTurn = Boolean(activeTurnActorId && tok.actorId === activeTurnActorId);
      const isHiddenGm = tok.visibility === 'gm_only';

      const tokContainer = new Container();
      tokContainer.x = tok.x;
      tokContainer.y = tok.y;
      tokContainer.alpha = isHiddenGm ? 0.52 : 1;

      const ringColor =
        actor?.kind === 'pc'
          ? 0x38bdf8
          : actor?.kind === 'minion' || actor?.kind === 'companion'
            ? 0x22c55e
            : isHiddenGm
              ? 0xc084fc
              : 0xf43f5e;

      const g = new Graphics();
      if (isActiveTurn) {
        g.circle(0, 0, radius + 6).stroke({ width: 3, color: 0xfacc15, alpha: 0.95 });
      }
      g.circle(0, 0, radius)
        .fill({ color: 0x0f172a })
        .stroke({
          width: isSelected ? 4 : 2.5,
          color: isSelected ? 0xfbbf24 : ringColor,
        });

      // HP Bar under token
      if (actor) {
        const ratio = Math.max(0, Math.min(1, actor.hpCurrent / Math.max(1, actor.hpMax)));
        const barW = Math.max(36, radius * 1.6);
        g.rect(-barW / 2, radius + 4, barW, 5).fill({ color: 0x1e293b });
        g.rect(-barW / 2, radius + 4, barW * ratio, 5).fill({
          color: ratio > 0.5 ? 0x22c55e : ratio > 0.25 ? 0xf59e0b : 0xef4444,
        });
      }
      tokContainer.addChild(g);

      // Token portrait or monogram
      if (actor?.avatarAssetId) {
        // Campaign assets have opaque IDs without a file extension.
        void Assets.load({
          src: `/api/assets/${encodeURIComponent(actor.avatarAssetId)}`,
          parser: 'texture',
        })
          .then((tex) => {
            if (tokContainer.destroyed) return;
            const spr = new Sprite(tex);
            spr.anchor.set(0.5);
            spr.scale.set((2 * (radius - 2)) / Math.min(tex.width, tex.height));
            const mask = new Graphics().circle(0, 0, radius - 2).fill({ color: 0xffffff });
            spr.mask = mask;
            tokContainer.addChild(mask, spr);
          })
          .catch(showMonogram);
      } else {
        showMonogram();
      }
      function showMonogram() {
        if (tokContainer.destroyed) return;
        const initials = tok.label
          .split(/\s+/)
          .slice(0, 2)
          .map((w) => w[0]?.toUpperCase() ?? '')
          .join('');
        const mono = new Text({
          text: initials || '?',
          style: new TextStyle({ fill: 0xf8fafc, fontSize: 13, fontWeight: '700' }),
        });
        mono.anchor.set(0.5);
        tokContainer.addChild(mono);
      }

      const nameLabel = new Text({
        text: `${tok.label}${tok.elevationFt ? ` (${tok.elevationFt}ft)` : ''}${
          actor && actor.conditions.length > 0
            ? ` [${actor.conditions.map((c) => c.name).join(',')}]`
            : ''
        }`,
        style: new TextStyle({
          fill: isHiddenGm ? 0xe9d5ff : 0xf1f5f9,
          fontSize: 10.5,
          fontWeight: '600',
          dropShadow: { color: 0x000000, distance: 1, blur: 2, alpha: 0.95 },
        }),
      });
      nameLabel.anchor.set(0.5, 0);
      nameLabel.y = radius + 11;
      tokContainer.addChild(nameLabel);

      tokenLayer.addChild(tokContainer);
    }
    world.addChild(tokenLayer);

    // Layer 9: Vision / LOS Fog Overlay (Player Perspective or GM LOS Peek)
    if (viewerToken && scene.fogEnabled) {
      const visionPoly = computeVisibilityPolygon(
        { x: viewerToken.x, y: viewerToken.y },
        scene.walls,
        scene.widthPx,
      );
      const fogG = new Graphics();
      fogG
        .rect(0, 0, scene.widthPx, scene.heightPx)
        .fill({ color: 0x020617, alpha: perspective === 'player' ? 0.86 : 0.45 })
        .poly(visionPoly)
        .cut();
      world.addChild(fogG);
    }

    // Layer 10: Active Square Ping highlight
    if (pingState) {
      const pingG = new Graphics();
      pingG
        .circle(pingState.x, pingState.y, 28)
        .stroke({ width: 3, color: 0xfacc15, alpha: 0.95 })
        .circle(pingState.x, pingState.y, 14)
        .stroke({ width: 2, color: 0xfef08a, alpha: 0.9 });
      world.addChild(pingG);
    }
    previousDraw.current = { world, key };
    if (import.meta.env.DEV && hostRef.current) {
      const stats = hostRef.current.dataset;
      stats.boardDraws = String(Number(stats.boardDraws ?? 0) + 1);
      stats.boardDrawMs = String(performance.now() - drawStart);
    }
  }, [
    rendererReady,
    scene,
    tokens,
    actors,
    activeCombat,
    perspective,
    perspectiveActorId,
    losPeek,
    selectedTokenId,
    aoeShape,
    aoeRadiusFt,
    aoeOrigin,
    pingState,
  ]);

  // Pointer interaction layer (pan, zoom-to-cursor, token drag + 5-10-5 ruler, wall/door/light/paint/aoe/ping)
  const dragRef = useRef<{
    kind: 'none' | 'pan' | 'token' | 'ruler' | 'wall' | 'paint';
    startScreenX: number;
    startScreenY: number;
    startCamX: number;
    startCamY: number;
    startWorldX: number;
    startWorldY: number;
    tokenId: string | null;
  }>({
    kind: 'none',
    startScreenX: 0,
    startScreenY: 0,
    startCamX: 0,
    startCamY: 0,
    startWorldX: 0,
    startWorldY: 0,
    tokenId: null,
  });

  const screenToWorld = (clientX: number, clientY: number) => {
    const rect = hostRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const cam = cameraRef.current;
    return {
      x: (sx - cam.x) / cam.zoom,
      y: (sy - cam.y) / cam.zoom,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const { scene, tokens, tool } = props;
    const worldPt = screenToWorld(e.clientX, e.clientY);

    if (e.button === 1 || e.button === 2 || tool === 'pan') {
      dragRef.current = {
        kind: 'pan',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startCamX: cameraRef.current.x,
        startCamY: cameraRef.current.y,
        startWorldX: worldPt.x,
        startWorldY: worldPt.y,
        tokenId: null,
      };
      return;
    }

    if (tool === 'ping') {
      setPingState({ x: worldPt.x, y: worldPt.y, until: Date.now() + 2400 });
      return;
    }

    if (tool === 'aoe') {
      const cell = pixelToGridCell(worldPt, scene.grid);
      setAoeOrigin(cell);
      return;
    }

    if (tool === 'light') {
      const preset =
        PF1E_LIGHT_PRESETS.find((p) => p.name === props.selectedLightPresetName) ??
        PF1E_LIGHT_PRESETS[1];
      if (!preset) return;
      props.onAddLight({
        id: `light-${Date.now()}`,
        name: preset.name,
        kind: preset.kind,
        spellLevel: preset.spellLevel,
        x: Math.round(worldPt.x),
        y: Math.round(worldPt.y),
        attachedTokenId: null,
        enabled: true,
        innerRadiusFt: preset.innerRadiusFt,
        outerRadiusFt: preset.outerRadiusFt,
        color: preset.color,
      });
      return;
    }

    if (tool === 'wall' || tool === 'door' || tool === 'secret-door') {
      dragRef.current = {
        kind: 'wall',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startCamX: 0,
        startCamY: 0,
        startWorldX: worldPt.x,
        startWorldY: worldPt.y,
        tokenId: null,
      };
      return;
    }

    if (tool === 'paint') {
      dragRef.current = {
        kind: 'paint',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startCamX: 0,
        startCamY: 0,
        startWorldX: worldPt.x,
        startWorldY: worldPt.y,
        tokenId: null,
      };
      return;
    }

    if (tool === 'ruler') {
      dragRef.current = {
        kind: 'ruler',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startCamX: 0,
        startCamY: 0,
        startWorldX: worldPt.x,
        startWorldY: worldPt.y,
        tokenId: null,
      };
      return;
    }

    // Select / drag token
    const hitToken = tokens.find((t) => {
      if (t.sceneId !== scene.id) return false;
      const r = (t.sizeSquares * scene.grid.cellSizePx) / 2;
      return Math.hypot(worldPt.x - t.x, worldPt.y - t.y) <= r;
    });

    if (hitToken) {
      props.onSelectToken(hitToken.id);
      dragRef.current = {
        kind: 'token',
        startScreenX: e.clientX,
        startScreenY: e.clientY,
        startCamX: 0,
        startCamY: 0,
        startWorldX: hitToken.x,
        startWorldY: hitToken.y,
        tokenId: hitToken.id,
      };
    } else {
      props.onSelectToken(null);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (d.kind === 'none') return;

    if (d.kind === 'pan' && worldRef.current) {
      cameraRef.current.x = d.startCamX + (e.clientX - d.startScreenX);
      cameraRef.current.y = d.startCamY + (e.clientY - d.startScreenY);
      worldRef.current.x = cameraRef.current.x;
      worldRef.current.y = cameraRef.current.y;
      return;
    }

    const worldPt = screenToWorld(e.clientX, e.clientY);
    if (d.kind === 'token' || d.kind === 'ruler') {
      const fromCell = pixelToGridCell({ x: d.startWorldX, y: d.startWorldY }, props.scene.grid);
      const toCell = pixelToGridCell(worldPt, props.scene.grid);
      const distFt = measureGridDistanceFt({
        from: fromCell,
        to: toCell,
        feetPerCell: props.scene.grid.feetPerCell,
        gridType: props.scene.grid.type,
        diagonalRule: props.scene.grid.diagonalRule,
      });
      const blocked = !hasLineOfSight(
        { x: d.startWorldX, y: d.startWorldY },
        gridCellToCenterPixel(toCell, props.scene.grid),
        props.scene.walls,
      );
      setHudMeasure(
        `${distFt} ft (${props.scene.grid.type === 'hex' ? 'hex' : props.scene.grid.diagonalRule})${blocked ? ' · Wall/Door Blocked' : distFt <= 30 ? ' · Single Move' : distFt <= 60 ? ' · Double Move' : ' · Run'}`,
      );
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    dragRef.current.kind = 'none';
    if (d.kind === 'none') return;

    const worldPt = screenToWorld(e.clientX, e.clientY);

    if (d.kind === 'token' && d.tokenId) {
      setHudMeasure(null);
      const targetCell = pixelToGridCell(worldPt, props.scene.grid);
      const snapped = gridCellToCenterPixel(targetCell, props.scene.grid);
      if (Math.hypot(snapped.x - d.startWorldX, snapped.y - d.startWorldY) > 4) {
        props.onMoveToken(d.tokenId, snapped.x, snapped.y);
      }
      return;
    }

    if (d.kind === 'ruler') {
      setHudMeasure(null);
      return;
    }

    if (d.kind === 'wall') {
      if (Math.hypot(worldPt.x - d.startWorldX, worldPt.y - d.startWorldY) > 12) {
        const snapCoord = (v: number) => Math.round(v / 35) * 35;
        props.onAddWall({
          id: `wall-${Date.now()}`,
          type: props.tool === 'wall' ? 'wall' : 'door',
          x1: snapCoord(d.startWorldX),
          y1: snapCoord(d.startWorldY),
          x2: snapCoord(worldPt.x),
          y2: snapCoord(worldPt.y),
          open: false,
          locked: false,
          secret: props.tool === 'secret-door',
          revealed: props.tool !== 'secret-door',
        });
      }
      return;
    }

    if (d.kind === 'paint') {
      if (Math.hypot(worldPt.x - d.startWorldX, worldPt.y - d.startWorldY) > 8) {
        props.onAddPaintLine(d.startWorldX, d.startWorldY, worldPt.x, worldPt.y);
      }
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!worldRef.current || !hostRef.current) return;
    const rect = hostRef.current.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const oldZoom = cameraRef.current.zoom;
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    const newZoom = Math.max(0.05, Math.min(2.4, oldZoom * factor));
    cameraRef.current.x = sx - ((sx - cameraRef.current.x) / oldZoom) * newZoom;
    cameraRef.current.y = sy - ((sy - cameraRef.current.y) / oldZoom) * newZoom;
    cameraRef.current.zoom = newZoom;
    worldRef.current.x = cameraRef.current.x;
    worldRef.current.y = cameraRef.current.y;
    worldRef.current.scale.set(newZoom);
  };

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-slate-950 select-none"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
    >
      <div ref={hostRef} className="h-full w-full" data-testid="pixi-battlemap-host" />

      {hudMeasure && (
        <div className="pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 rounded-full border border-amber-500/50 bg-slate-950/90 px-3 py-1 text-xs font-medium text-amber-200 shadow-lg">
          {hudMeasure}
        </div>
      )}

      {aoeOrigin && (
        <button
          type="button"
          onClick={() => setAoeOrigin(null)}
          className="absolute bottom-3 right-3 rounded bg-purple-900/80 px-2.5 py-1 text-xs text-purple-100 ring-1 ring-purple-500/60 hover:bg-purple-800"
        >
          Clear AoE Template
        </button>
      )}
    </div>
  );
}
