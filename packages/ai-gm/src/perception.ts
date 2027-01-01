import { projectCampaignForViewer } from '@aigm/domain';
import type {
  AmbientLightLevel,
  CampaignState,
  PendingRollRequest,
  VisibilityScope,
} from '@aigm/domain';
import {
  computeEncumbrance,
  hasLineOfSight,
  isFlankingTarget,
  measureGridDistanceFt,
  pixelToGridCell,
  resolvePf1eLightAtPoint,
} from '@aigm/rules-pf1e';
import { ADVENTURE_GUIDANCE } from './playbooks.js';
import { wealthByLevel } from './wealth.js';

export interface PlayerActionItem {
  readonly id: string;
  readonly campaignId: string;
  readonly kind: 'chat' | 'voice' | 'token_move' | 'roll' | 'physical_roll' | 'custom';
  readonly actorId: string | null;
  readonly actorName: string;
  readonly summary: string;
  readonly payload: Record<string, unknown>;
  readonly createdAt: string;
  readonly acknowledged: boolean;
}

export interface SnapshotTokenRelation {
  readonly targetTokenId: string;
  readonly targetLabel: string;
  readonly distanceFt: number;
  readonly hasLos: boolean;
  readonly flankingWith: readonly string[];
}

export interface SnapshotTokenView {
  readonly tokenId: string;
  readonly actorId: string;
  readonly label: string;
  readonly kind: string;
  readonly visibility: VisibilityScope;
  readonly x: number;
  readonly y: number;
  readonly elevationFt: number;
  readonly gridCol: number;
  readonly gridRow: number;
  readonly sizeSquares: number;
  readonly hpCurrent: number;
  readonly hpMax: number;
  readonly ac: { normal: number; touch: number; flatFooted: number };
  readonly speedFt: number;
  readonly visionMode: string;
  readonly perceivedLight: AmbientLightLevel;
  readonly concealmentPercent: 0 | 20 | 50;
  readonly conditions: readonly string[];
  readonly trackedResources: ReadonlyArray<{ name: string; current: number; max: number }>;
  readonly spellsPreparedLeft: ReadonlyArray<{ name: string; level: number; castsLeft: number }>;
  readonly relations: readonly SnapshotTokenRelation[];
}

export interface LiveSceneSnapshot {
  readonly campaign: {
    readonly id: string;
    readonly name: string;
    readonly revision: number;
    readonly activeSceneId: string | null;
    readonly activeCombatId: string | null;
  };
  readonly scene: {
    readonly id: string;
    readonly name: string;
    readonly ambientLight: AmbientLightLevel;
    readonly gridCellSizePx: number;
    readonly feetPerCell: number;
    readonly diagonalRule: string;
    readonly doors: ReadonlyArray<{
      id: string;
      open: boolean;
      secret: boolean;
      revealed: boolean;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }>;
    readonly lights: ReadonlyArray<{
      id: string;
      name: string;
      kind: string;
      spellLevel: number;
      x: number;
      y: number;
      innerRadiusFt: number;
      outerRadiusFt: number;
      enabled: boolean;
    }>;
    readonly pins: ReadonlyArray<{
      id: string;
      label: string;
      x: number;
      y: number;
      linkedQuestId: string | null;
    }>;
  } | null;
  readonly tokens: readonly SnapshotTokenView[];
  readonly activeCombat: {
    readonly id: string;
    readonly round: number;
    readonly turnIndex: number;
    readonly activeCombatant: { actorId: string; tokenId: string | null; name: string } | null;
    readonly order: ReadonlyArray<{
      actorId: string;
      name: string;
      initiative: number;
      hp: string;
    }>;
  } | null;
  readonly partyGear: {
    readonly treasury: CampaignState['partyTreasury'];
    readonly partyLoads: ReadonlyArray<{
      actorId: string;
      actorName: string;
      carriedWeightLb: number;
      lightMaxLb: number;
      loadCategory: string;
      ignoredContainerWeightLb: number;
    }>;
    readonly unclaimedLootDrops: ReadonlyArray<{
      id: string;
      title: string;
      itemCount: number;
      gp: number;
    }>;
  };
  readonly npcs: ReadonlyArray<{
    readonly id: string;
    readonly name: string;
    readonly attitude: string;
    readonly voiceProfileId: string | null;
    readonly cast?: import('@aigm/domain').VoiceCast;
    readonly inScene: boolean;
    readonly publicSummary: string;
    readonly gmSecrets?: string;
  }>;
  readonly quests: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly status: string;
    readonly linkedSiteId: string | null;
    readonly remainingObjectives: readonly string[];
  }>;
  readonly atlas: {
    readonly currentHexId: string | null;
    readonly hexCount: number;
    readonly hexes: ReadonlyArray<{
      id: string;
      name: string;
      q: number;
      r: number;
      terrain: string;
      surveyed: boolean;
    }>;
  };
  readonly chapters: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly fromSeq: number;
    readonly toSeq: number;
    readonly summary: string;
  }>;
  readonly factionClocks: ReadonlyArray<{
    readonly id: string;
    readonly factionName: string;
    readonly title: string;
    readonly filledSegments: number;
    readonly totalSegments: number;
    readonly visibility: VisibilityScope;
  }>;
  readonly pendingPlayerActions: readonly PlayerActionItem[];
  readonly pendingRollRequests: readonly PendingRollRequest[];
  readonly standingInstructions?: string[];
  readonly wealthByLevel?: ReturnType<typeof wealthByLevel>;
  readonly recentMessages: ReadonlyArray<{
    readonly channelId: string;
    readonly senderName: string;
    readonly body: string;
    readonly visibility: VisibilityScope;
  }>;
}

function isPartyFaction(kind: string): boolean {
  return kind === 'pc' || kind === 'companion' || kind === 'minion' || kind === 'undead';
}

/**
 * Builds a compact, information-dense 2D tactical + campaign perception snapshot
 * so Antigravity, Codex, or Direct Gemini/OpenAI has complete spatial, lighting, LOS,
 * flanking, combat, gear, quest, NPC, and Atlas ground truth in a single read call.
 */
export function buildLiveSceneSnapshot(params: {
  state: CampaignState;
  includeGmSecrets?: boolean;
  pendingPlayerActions?: readonly PlayerActionItem[];
  pendingRollRequests?: readonly PendingRollRequest[];
}): LiveSceneSnapshot {
  const { includeGmSecrets = true, pendingPlayerActions = [], pendingRollRequests = [] } = params;

  const state = includeGmSecrets
    ? params.state
    : projectCampaignForViewer(params.state, { role: 'player', userId: 'public', actorIds: [] });
  const activeScene =
    (state.campaign.activeSceneId ? state.scenes[state.campaign.activeSceneId] : null) ??
    Object.values(state.scenes)[0] ??
    null;

  const sceneTokens = activeScene
    ? Object.values(state.tokens).filter((t) => t.sceneId === activeScene.id)
    : [];

  const tokensView: SnapshotTokenView[] = sceneTokens.map((tok) => {
    const actor = state.actors[tok.actorId];
    const grid = activeScene?.grid ?? {
      type: 'square' as const,
      cellSizePx: 70,
      feetPerCell: 5,
      offsetX: 0,
      offsetY: 0,
      visible: true,
      color: '#94a3b8',
      opacity: 0.25,
      diagonalRule: '5-10-5' as const,
    };
    const cell = pixelToGridCell({ x: tok.x, y: tok.y }, grid);

    const lightResult = activeScene
      ? resolvePf1eLightAtPoint({
          point: { x: tok.x, y: tok.y },
          ambient: activeScene.ambientLight,
          lights: activeScene.lights,
          walls: activeScene.walls,
          grid,
          visionMode: actor?.visionMode ?? 'normal',
          darkvisionFt: actor?.darkvisionFt ?? 0,
        })
      : {
          perceivedLightLevel: 'normal' as AmbientLightLevel,
          concealmentPercent: 0 as const,
        };

    const myParty = isPartyFaction(actor?.kind ?? 'monster');

    const relations: SnapshotTokenRelation[] = sceneTokens
      .filter((other) => other.id !== tok.id)
      .map((other) => {
        const otherCell = pixelToGridCell({ x: other.x, y: other.y }, grid);
        const distanceFt = measureGridDistanceFt({
          from: cell,
          to: otherCell,
          fromElevationFt: tok.elevationFt,
          toElevationFt: other.elevationFt,
          feetPerCell: grid.feetPerCell,
          gridType: grid.type,
          diagonalRule: grid.diagonalRule,
        });
        const los = activeScene
          ? hasLineOfSight({ x: tok.x, y: tok.y }, { x: other.x, y: other.y }, activeScene.walls)
          : true;

        // Check flanking if `other` is hostile to `tok`
        const otherParty = isPartyFaction(state.actors[other.actorId]?.kind ?? 'monster');
        const flankingWith: string[] = [];
        if (myParty !== otherParty && distanceFt <= 5) {
          for (const ally of sceneTokens) {
            if (ally.id === tok.id || ally.id === other.id) continue;
            const allyParty = isPartyFaction(state.actors[ally.actorId]?.kind ?? 'monster');
            if (allyParty !== myParty) continue;
            if (
              isFlankingTarget({
                attacker: { x: tok.x, y: tok.y },
                ally: { x: ally.x, y: ally.y },
                target: { x: other.x, y: other.y },
                grid,
              })
            ) {
              flankingWith.push(ally.label);
            }
          }
        }

        return {
          targetTokenId: other.id,
          targetLabel: other.label,
          distanceFt,
          hasLos: los,
          flankingWith,
        };
      });

    return {
      tokenId: tok.id,
      actorId: tok.actorId,
      label: tok.label,
      kind: actor?.kind ?? 'monster',
      visibility: tok.visibility,
      x: tok.x,
      y: tok.y,
      elevationFt: tok.elevationFt,
      gridCol: cell.col,
      gridRow: cell.row,
      sizeSquares: tok.sizeSquares,
      hpCurrent: actor?.hpCurrent ?? 0,
      hpMax: actor?.hpMax ?? 0,
      ac: actor?.ac ?? { normal: 10, touch: 10, flatFooted: 10 },
      speedFt: actor?.speedFt ?? 30,
      visionMode: actor?.visionMode ?? 'normal',
      perceivedLight: lightResult.perceivedLightLevel,
      concealmentPercent: lightResult.concealmentPercent,
      conditions: (actor?.conditions ?? []).map((c) =>
        c.remainingRounds !== null ? `${c.name} (${c.remainingRounds}r)` : c.name,
      ),
      trackedResources: (actor?.trackedResources ?? []).map((r) => ({
        name: r.name,
        current: r.current,
        max: r.max,
      })),
      spellsPreparedLeft: (actor?.spellsPrepared ?? [])
        .filter((s) => s.unlimited || s.castsLeft > 0)
        .map((s) => ({
          name: s.name,
          level: s.level,
          castsLeft: s.unlimited ? 99 : s.castsLeft,
        })),
      relations,
    };
  });

  const activeCombat = Object.values(state.combats).find((c) => c.active) ?? null;

  const containersList = Object.values(state.containers);
  const itemsList = Object.values(state.items);
  const partyActors = Object.values(state.actors).filter((a) => isPartyFaction(a.kind));

  const partyLoads = partyActors.map((actor) => {
    const enc = computeEncumbrance({ actor, containers: containersList, items: itemsList });
    return {
      actorId: actor.id,
      actorName: actor.name,
      carriedWeightLb: enc.carriedWeightLb,
      lightMaxLb: enc.lightMaxLb,
      loadCategory: enc.loadCategory,
      ignoredContainerWeightLb: enc.ignoredContainerWeightLb,
    };
  });

  const sceneActorIds = new Set(sceneTokens.map((t) => t.actorId));
  const currentHexId =
    state.atlasRoutes.length > 0
      ? (state.atlasRoutes[state.atlasRoutes.length - 1]?.siteId ?? null)
      : null;

  const recentMessages = Object.values(state.messages)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(-12)
    .map((m) => ({
      channelId: m.channelId,
      senderName: m.senderName,
      body: m.body,
      visibility: m.visibility,
    }));

  return {
    campaign: {
      id: state.campaign.id,
      name: state.campaign.name,
      revision: state.campaign.revision,
      activeSceneId: state.campaign.activeSceneId,
      activeCombatId: state.campaign.activeCombatId,
    },
    scene: activeScene
      ? {
          id: activeScene.id,
          name: activeScene.name,
          ambientLight: activeScene.ambientLight,
          gridCellSizePx: activeScene.grid.cellSizePx,
          feetPerCell: activeScene.grid.feetPerCell,
          diagonalRule: activeScene.grid.diagonalRule,
          doors: activeScene.walls
            .filter((w) => w.type === 'door')
            .map((w) => ({
              id: w.id,
              open: w.open,
              secret: w.secret,
              revealed: w.revealed,
              x1: w.x1,
              y1: w.y1,
              x2: w.x2,
              y2: w.y2,
            })),
          lights: activeScene.lights.map((l) => ({
            id: l.id,
            name: l.name,
            kind: l.kind,
            spellLevel: l.spellLevel,
            x: l.x,
            y: l.y,
            innerRadiusFt: l.innerRadiusFt,
            outerRadiusFt: l.outerRadiusFt,
            enabled: l.enabled,
          })),
          pins: activeScene.pins.map((p) => ({
            id: p.id,
            label: p.label,
            x: p.x,
            y: p.y,
            linkedQuestId: p.linkedQuestId,
          })),
        }
      : null,
    tokens: tokensView,
    activeCombat: activeCombat
      ? {
          id: activeCombat.id,
          round: activeCombat.round,
          turnIndex: activeCombat.turnIndex,
          activeCombatant: activeCombat.combatants[activeCombat.turnIndex]
            ? {
                actorId: activeCombat.combatants[activeCombat.turnIndex]?.actorId ?? '',
                tokenId: activeCombat.combatants[activeCombat.turnIndex]?.tokenId ?? null,
                name: activeCombat.combatants[activeCombat.turnIndex]?.name ?? '',
              }
            : null,
          order: activeCombat.combatants.map((c) => {
            const a = state.actors[c.actorId];
            return {
              actorId: c.actorId,
              name: c.name,
              initiative: c.initiative,
              hp: a ? `${a.hpCurrent}/${a.hpMax}` : '?',
            };
          }),
        }
      : null,
    partyGear: {
      treasury: state.partyTreasury,
      partyLoads,
      unclaimedLootDrops: Object.values(state.lootDrops)
        .filter((d) => !d.claimed)
        .map((d) => ({
          id: d.id,
          title: d.title,
          itemCount: d.items.length,
          gp: d.currency.gp,
        })),
    },
    npcs: Object.values(state.npcs).map((n) => ({
      id: n.id,
      name: n.name,
      attitude: n.attitude,
      voiceProfileId: n.voiceProfileId,
      cast: n.cast,
      inScene: Boolean(n.actorId && sceneActorIds.has(n.actorId)),
      publicSummary: n.publicSummary,
      ...(includeGmSecrets && n.gmSecrets ? { gmSecrets: n.gmSecrets } : {}),
    })),
    quests: Object.values(state.quests).map((q) => ({
      id: q.id,
      title: q.title,
      status: q.status,
      linkedSiteId: q.linkedSiteId,
      remainingObjectives: q.objectives.filter((o) => !o.completed).map((o) => o.text),
    })),
    atlas: {
      currentHexId,
      hexCount: Object.keys(state.atlasHexes).length,
      hexes: Object.values(state.atlasHexes).map((h) => ({
        id: h.id,
        name: h.name,
        q: h.q,
        r: h.r,
        terrain: h.terrain,
        surveyed: h.surveyed,
      })),
    },
    chapters: Object.values(state.chapters)
      .sort((a, b) => a.toSeq - b.toSeq)
      .slice(-8)
      .map((ch) => ({
        id: ch.id,
        title: ch.title,
        fromSeq: ch.fromSeq,
        toSeq: ch.toSeq,
        summary: ch.summary,
      })),
    factionClocks: Object.values(state.factions)
      .filter((c) => includeGmSecrets || c.visibility !== 'gm_only')
      .map((c) => ({
        id: c.id,
        factionName: c.factionName,
        title: c.title,
        filledSegments: c.filledSegments,
        totalSegments: c.totalSegments,
        visibility: c.visibility,
      })),
    pendingPlayerActions: pendingPlayerActions.filter((a) => !a.acknowledged),
    pendingRollRequests,
    ...(includeGmSecrets
      ? {
          wealthByLevel: wealthByLevel(state),
          standingInstructions: [
            ...ADVENTURE_GUIDANCE,
            ...Object.values(state.journals)
              .filter(
                (entry) =>
                  entry.visibility === 'gm_only' &&
                  (entry.title.startsWith('Standing GM instructions:') ||
                    entry.title.startsWith('Standing GM Reminder — ')),
              )
              .map((entry) => entry.content),
          ],
        }
      : {}),
    recentMessages,
  };
}
