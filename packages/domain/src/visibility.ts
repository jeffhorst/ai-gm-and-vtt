import type { DomainEvent } from './events.js';
import type { VisibilityScope } from './ids.js';
import type { Scene2D, WallSegment } from './scene.js';
import type { CampaignState, ViewerContext } from './state.js';

/**
 * Pure server-side visibility check enforcing gm_only, party, and actor:<id> scopes.
 */
export function canViewerSee(scope: VisibilityScope, viewer: ViewerContext): boolean {
  if (viewer.role === 'gm') return true;
  if (scope === 'party') return true;
  if (scope === 'gm_only') return false;
  if (scope.startsWith('actor:')) {
    const targetActorId = scope.slice('actor:'.length);
    return viewer.actorIds.includes(targetActorId);
  }
  return false;
}

function projectWallsForViewer(
  walls: readonly WallSegment[],
  viewer: ViewerContext,
): WallSegment[] {
  if (viewer.role === 'gm') return walls.map((w) => ({ ...w }));
  return walls.map((wall) => {
    if (wall.secret && !wall.revealed) {
      // Unrevealed secret doors still block LOS as normal walls, without leaking secret=true!
      return {
        ...wall,
        type: 'wall',
        open: false,
        locked: false,
        secret: false,
        revealed: false,
      };
    }
    return { ...wall };
  });
}

function projectSceneForViewer(scene: Scene2D, viewer: ViewerContext): Scene2D {
  return {
    ...scene,
    walls: projectWallsForViewer(scene.walls, viewer),
    paintAnnotations: scene.paintAnnotations.filter((a) => canViewerSee(a.visibility, viewer)),
    pins: scene.pins.filter((p) => canViewerSee(p.visibility, viewer)),
  };
}

function filterRecordByVisibility<T extends { visibility: VisibilityScope }>(
  record: Record<string, T>,
  viewer: ViewerContext,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [id, item] of Object.entries(record)) {
    if (canViewerSee(item.visibility, viewer)) {
      out[id] = item;
    }
  }
  return out;
}

/**
 * Projects a complete CampaignState for a specific viewer, strictly stripping:
 * - gm_only entities, secret doors (disguised as walls), hidden tokens, hidden combat entries,
 *   unrevealed journals, GM secrets on NPC dossiers, and unauthorized actor:<id> whispers.
 */
export function projectCampaignForViewer(
  state: CampaignState,
  viewer: ViewerContext,
): CampaignState {
  if (viewer.role === 'gm') {
    return structuredClone(state);
  }

  const scenes: Record<string, Scene2D> = {};
  for (const [id, scene] of Object.entries(state.scenes)) {
    scenes[id] = projectSceneForViewer(scene, viewer);
  }

  const npcs: CampaignState['npcs'] = {};
  for (const [id, npc] of Object.entries(state.npcs)) {
    if (!canViewerSee(npc.visibility, viewer)) continue;
    npcs[id] = {
      ...npc,
      gmSecrets: '',
      history: npc.history.filter((entry) => canViewerSee(entry.visibility, viewer)),
    };
  }

  const combats: CampaignState['combats'] = {};
  for (const [id, combat] of Object.entries(state.combats)) {
    const visibleCombatants = combat.combatants.filter((c) => canViewerSee(c.visibility, viewer));
    combats[id] = {
      ...combat,
      combatants: visibleCombatants,
      turnIndex:
        visibleCombatants.length === 0
          ? 0
          : Math.min(combat.turnIndex, visibleCombatants.length - 1),
    };
  }

  const journals: CampaignState['journals'] = {};
  for (const [id, journal] of Object.entries(state.journals)) {
    if (journal.revealed && canViewerSee(journal.visibility, viewer)) {
      journals[id] = journal;
    }
  }

  const visibleChannels = filterRecordByVisibility(state.channels, viewer);
  const messages: CampaignState['messages'] = {};
  for (const [id, msg] of Object.entries(state.messages)) {
    if (visibleChannels[msg.channelId] && canViewerSee(msg.visibility, viewer)) {
      messages[id] = msg;
    }
  }

  return {
    campaign: { ...state.campaign },
    modules: {},
    scenes,
    maps: structuredClone(state.maps),
    encounterBlueprints: filterRecordByVisibility(state.encounterBlueprints, viewer),
    atlasHexes: filterRecordByVisibility(state.atlasHexes, viewer),
    atlasRoutes: state.atlasRoutes.filter((r) => {
      const hex = state.atlasHexes[r.siteId];
      return Boolean(hex && canViewerSee(hex.visibility, viewer));
    }),
    actors: filterRecordByVisibility(state.actors, viewer),
    tokens: filterRecordByVisibility(state.tokens, viewer),
    containers: structuredClone(state.containers),
    items: structuredClone(state.items),
    partyTreasury: { ...state.partyTreasury },
    lootDrops: filterRecordByVisibility(state.lootDrops, viewer),
    npcs,
    quests: filterRecordByVisibility(state.quests, viewer),
    factions: filterRecordByVisibility(state.factions, viewer),
    combats,
    journals,
    chapters: filterRecordByVisibility(state.chapters, viewer),
    channels: visibleChannels,
    messages,
  };
}

/**
 * Projects a single DomainEvent for a viewer. Returns null if the viewer is not allowed to see it.
 */
export function projectEventForViewer(
  event: DomainEvent,
  viewer: ViewerContext,
): DomainEvent | null {
  if (!canViewerSee(event.visibility, viewer)) {
    return null;
  }
  if (viewer.role === 'gm') {
    return structuredClone(event);
  }

  const payload = structuredClone(event.payload);
  if ('gmSecrets' in payload) {
    payload.gmSecrets = '';
  }
  if (
    event.type === 'scene.upsert_wall' &&
    payload.wall &&
    typeof payload.wall === 'object' &&
    (payload.wall as Record<string, unknown>).secret === true &&
    (payload.wall as Record<string, unknown>).revealed !== true
  ) {
    payload.wall = {
      ...(payload.wall as Record<string, unknown>),
      type: 'wall',
      open: false,
      locked: false,
      secret: false,
      revealed: false,
    };
  }

  return {
    ...event,
    payload,
  };
}
