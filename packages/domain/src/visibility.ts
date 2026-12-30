import { type NpcDossier, NpcDossierSchema } from './entities.js';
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

export function intersectScope(parent: VisibilityScope, child: VisibilityScope): VisibilityScope {
  if (parent === 'party') return child;
  if (child === 'party' || child === parent) return parent;
  return 'gm_only';
}

export function controlsActor(state: CampaignState, viewer: ViewerContext, id: string) {
  const actor = state.actors[id];
  return Boolean(
    actor &&
      canViewerSee(actor.visibility, viewer) &&
      (viewer.role === 'gm' ||
        viewer.actorIds.includes(id) ||
        (actor.ownerActorId && viewer.actorIds.includes(actor.ownerActorId))),
  );
}

function projectNpc(npc: NpcDossier, viewer: ViewerContext) {
  return {
    ...npc,
    gmSecrets: '',
    history: npc.history.filter((h) => canViewerSee(h.visibility, viewer)),
  };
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
    npcs[id] = projectNpc(npc, viewer);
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

  const actors = filterRecordByVisibility(state.actors, viewer);
  const visibleOwner = (owner: string | null) => owner === null || Boolean(actors[owner]);
  const visibleMaps = new Set(Object.values(scenes).map((s) => s.mapAssetId));
  return {
    campaign: { ...state.campaign },
    modules: {},
    scenes,
    maps: Object.fromEntries(Object.entries(state.maps).filter(([id]) => visibleMaps.has(id))),
    encounterBlueprints: filterRecordByVisibility(state.encounterBlueprints, viewer),
    atlasHexes: filterRecordByVisibility(state.atlasHexes, viewer),
    atlasRoutes: state.atlasRoutes.filter((r) => {
      const hex = state.atlasHexes[r.siteId];
      return Boolean(hex && canViewerSee(hex.visibility, viewer));
    }),
    actors,
    tokens: filterRecordByVisibility(state.tokens, viewer),
    containers: Object.fromEntries(
      Object.entries(state.containers).filter(([, c]) => visibleOwner(c.ownerActorId)),
    ),
    items: Object.fromEntries(
      Object.entries(state.items).filter(([, i]) => visibleOwner(i.ownerActorId)),
    ),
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

  // Prefer invalidation for nested or unrecognized payloads. The next state
  // projection supplies the complete visible record.
  let payload: Record<string, unknown> = {};
  if (event.type === 'npc.upsert') {
    const npc = NpcDossierSchema.safeParse(event.payload.npc);
    if (!npc.success || !canViewerSee(npc.data.visibility, viewer)) return null;
    payload = { npc: projectNpc(npc.data, viewer) };
  } else if (event.type === 'message.post') {
    const { messageId, channelId, senderName, senderActorId, body } = event.payload;
    payload = { messageId, channelId, senderName, senderActorId, body };
  } else if (event.type === 'token.move' || event.type === 'rules.record_roll') {
    payload = structuredClone(event.payload);
  }
  if (
    event.type.startsWith('inventory.') ||
    event.type.startsWith('loot.claim') ||
    event.type === 'npc.update_attitude'
  ) {
    return {
      ...event,
      payload,
      uiAttention: event.uiAttention
        ? {
            domains: event.uiAttention.domains,
            severity: event.uiAttention.severity,
            summary: 'Campaign updated.',
          }
        : undefined,
    };
  }
  return {
    ...event,
    payload,
  };
}
