import type {
  AtlasHexSite,
  CampaignState,
  DomainEvent,
  InventoryItem,
  LightSource,
  NpcAttitude,
  PendingRollRequest,
  QuestStatus,
  VisibilityScope,
} from '@aigm/domain';
import {
  type AoeShape,
  CORE_PF1E_CONDITIONS,
  ForgeOptionsSchema,
  type Pf1eCompendiumRuleRow,
  computeAoeCells,
  computeEffectiveActorStats,
  computeEncumbrance,
  forgeModule,
  gridCellToCenterPixel,
  hasLineOfSight,
  measureGridDistanceFt,
  pixelToGridCell,
  provokesAooOnMove,
  resolveAttack,
  resolveGraveTouch,
  resolveOverlandHexTravel,
  resolveSavingThrow,
  resolveSkillCheck,
  resolveSpellCast,
} from '@aigm/rules-pf1e';
import { z } from 'zod';
import { type PlayerActionItem, buildLiveSceneSnapshot } from './perception.js';
import { detectPrivateLeak, extractCampaignSecretSnippets } from './playbooks.js';

export const GmAutonomyModeSchema = z.enum(['autonomous', 'confirm_mechanics', 'co_gm_copilot']);
export type GmAutonomyMode = z.infer<typeof GmAutonomyModeSchema>;

export type EphemeralVttSignal =
  | {
      readonly kind: 'camera_focus';
      readonly x: number;
      readonly y: number;
      readonly zoom?: number;
      readonly label?: string;
    }
  | {
      readonly kind: 'square_ping';
      readonly x: number;
      readonly y: number;
      readonly color?: string;
      readonly label?: string;
    }
  | {
      readonly kind: 'tts_speak';
      readonly speaker: string;
      readonly text: string;
      readonly profileId: string;
      readonly visibility: VisibilityScope;
    }
  | {
      readonly kind: 'roll_request';
      readonly request: PendingRollRequest;
    }
  | {
      readonly kind: 'aoe_preview';
      readonly shape: AoeShape;
      readonly originCol: number;
      readonly originRow: number;
      readonly radiusFt: number;
      readonly directionDeg: number;
      readonly affectedTokenLabels: readonly string[];
    };

export interface JsonSchemaObject {
  readonly type: 'object';
  readonly properties: Readonly<Record<string, Record<string, unknown>>>;
  readonly required?: readonly string[];
}

export interface AiGmToolDescriptor {
  readonly name: string;
  readonly category: 'read' | 'rules' | 'mechanics' | 'vtt' | 'narrative';
  readonly description: string;
  readonly mutatesState: boolean;
  readonly inputSchema: JsonSchemaObject;
}

export interface ToolTraceEntry {
  readonly id: string;
  readonly campaignId: string;
  readonly toolName: string;
  readonly category: AiGmToolDescriptor['category'];
  readonly mutatesState: boolean;
  readonly args: Record<string, unknown>;
  readonly ok: boolean;
  readonly summary: string;
  readonly ruleCitations: readonly string[];
  readonly warnings: readonly string[];
  readonly createdAt: string;
}

export interface PendingToolApproval {
  readonly id: string;
  readonly campaignId: string;
  readonly toolName: string;
  readonly args: Record<string, unknown>;
  readonly reason: string;
  readonly status: 'pending' | 'approved' | 'rejected';
  readonly createdAt: string;
}

export interface ToolExecutionResult {
  readonly ok: boolean;
  readonly toolName: string;
  readonly mutatesState: boolean;
  readonly summary: string;
  readonly data?: unknown;
  readonly ruleCitations?: readonly string[];
  readonly warnings?: readonly string[];
  readonly blockedByLeakGuard?: boolean;
  readonly pendingApprovalId?: string;
}

/**
 * Pure backend port implemented by `apps/server` (or an in-memory mock in tests) so
 * `packages/ai-gm` never imports Fastify or SQLite directly.
 */
export interface AiGmBackendPort {
  getCampaignState(campaignId: string): CampaignState;
  dispatchCommand(
    campaignId: string,
    type: string,
    payload: Record<string, unknown>,
    opPrefix?: string,
  ): { revision: number; event: DomainEvent; state: CampaignState };
  spawnCompendiumMonster(
    campaignId: string,
    params: {
      compendiumSlug: string;
      sceneId: string;
      x: number;
      y: number;
      label?: string;
      visibility?: 'gm_only' | 'party';
    },
  ): { actorId: string; tokenId: string; state: CampaignState };
  searchCompendium(
    query: string,
    filters?: { category?: string; limit?: number },
  ): readonly Pf1eCompendiumRuleRow[];
  getRuleExcerpt(slug: string): {
    slug: string;
    title: string;
    category: string;
    sourceBook: string;
    cleanText: string;
  } | null;
  getParsedSpell(slug: string): unknown | null;
  getParsedMonster(slug: string): unknown | null;
  getKingdomRules(query: string, limit?: number): readonly Pf1eCompendiumRuleRow[];
  getPendingPlayerActions(campaignId: string): readonly PlayerActionItem[];
  acknowledgePlayerActions(campaignId: string, actionIds: readonly string[]): void;
  getPendingRollRequests(campaignId: string): readonly PendingRollRequest[];
  addPendingRollRequest(campaignId: string, request: PendingRollRequest): void;
  broadcastSignal(campaignId: string, signal: EphemeralVttSignal): void;
  recordTrace(entry: ToolTraceEntry): void;
  queueApproval(approval: PendingToolApproval): void;
  searchCampaignMemory?(
    campaignId: string,
    params: { query: string; entityType?: string; includeGmSecrets?: boolean; limit?: number },
  ): readonly unknown[];
  compactChapter?(
    campaignId: string,
    params: { title?: string; fromSeq?: number; toSeq?: number; customSummary?: string },
  ): { chapter: unknown; eventsCompacted: number; indexedRows: number };
}

export const AI_GM_TOOL_CATALOG: readonly AiGmToolDescriptor[] = [
  // === READ & PF1E RULES ===
  {
    name: 'get_live_scene_snapshot',
    category: 'read',
    description:
      'Read compact 2D tactical scene state, tokens, distances, LOS, flanking, PF1e lighting, doors, combat, party gear, NPCs, quests, Atlas, and pending player inbox.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        includeGmSecrets: {
          type: 'boolean',
          description: 'Include gm_only secrets (default true).',
        },
      },
    },
  },
  {
    name: 'get_pending_player_actions',
    category: 'read',
    description:
      'Read queued player voice/chat/map/roll turns from the browser VTT inbox; optionally acknowledge consumed items.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        acknowledgeIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional action IDs to mark acknowledged.',
        },
      },
    },
  },
  {
    name: 'lookup_pf1e_rule',
    category: 'rules',
    description: 'Full-text search the read-only pf1e.sqlite compendium (27,390 PF1e rules).',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Search query (e.g., "grapple", "cause fear", "shaken").',
        },
        category: {
          type: 'string',
          description: 'Optional category filter (bestiary, magic, feats, gamemastering).',
        },
        limit: { type: 'number', description: 'Max results (default 8).' },
      },
      required: ['query'],
    },
  },
  {
    name: 'get_spell',
    category: 'rules',
    description: 'Retrieve structured PF1e spell metadata and clean text by slug or name.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        queryOrSlug: { type: 'string', description: 'Spell slug or name (e.g., "cause fear").' },
      },
      required: ['queryOrSlug'],
    },
  },
  {
    name: 'get_monster',
    category: 'rules',
    description: 'Retrieve parsed PF1e Bestiary monster statblock blueprint by slug or name.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        queryOrSlug: {
          type: 'string',
          description: 'Monster slug or name (e.g., "goblin", "skeleton").',
        },
      },
      required: ['queryOrSlug'],
    },
  },
  {
    name: 'get_condition',
    category: 'rules',
    description:
      'Inspect deterministic PF1e condition penalties, escalation rules, and SRD excerpt.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Condition name (e.g., "shaken", "frightened", "prone").',
        },
      },
      required: ['name'],
    },
  },
  {
    name: 'get_kingmaker_rule',
    category: 'rules',
    description:
      'Search PF1e Ultimate Campaign Kingdom Building & Settlement rules in pf1e.sqlite.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Topic (e.g., "edicts", "unrest", "settlements").' },
        limit: { type: 'number', description: 'Max rules (default 5).' },
      },
    },
  },
  {
    name: 'inspect_actor',
    category: 'read',
    description:
      'Inspect a character/minion/monster full sheet with live PF1e computed AC, saves, spell DCs, encumbrance, and resources.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string', description: 'Actor ID (e.g., "actor-dexter-nightshade").' },
      },
      required: ['actorId'],
    },
  },
  {
    name: 'inspect_party_gear',
    category: 'read',
    description:
      'Inspect party treasury, containers (Bag of Holding, Bandolier), items, encumbrance, and unclaimed loot.',
    mutatesState: false,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_npcs',
    category: 'read',
    description: 'List campaign NPC dossiers with attitude, voice profile, and scene presence.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        inSceneOnly: { type: 'boolean' },
      },
    },
  },
  {
    name: 'get_npc_dossier',
    category: 'read',
    description: 'Read full dossier for one NPC including interaction history and GM secrets.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        npcId: { type: 'string' },
      },
      required: ['npcId'],
    },
  },
  {
    name: 'list_quests',
    category: 'read',
    description: 'List campaign quests, statuses, objectives, and linked Atlas hexes/NPCs.',
    mutatesState: false,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'get_atlas_state',
    category: 'read',
    description: 'Read the Overland Hex Atlas sites, survey states, and party journey route.',
    mutatesState: false,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'check_los_and_path',
    category: 'read',
    description:
      'Validate 2D Line of Sight, PF1e 5-10-5 distance, wall/door collision, and Attack of Opportunity threats for a proposed move.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        tokenId: { type: 'string' },
        targetCol: { type: 'number' },
        targetRow: { type: 'number' },
        isFiveFootStep: { type: 'boolean' },
      },
      required: ['tokenId', 'targetCol', 'targetRow'],
    },
  },

  // === DETERMINISTIC PF1E MECHANICS ===
  {
    name: 'roll_check',
    category: 'mechanics',
    description:
      'Execute a deterministic PF1e skill check for an actor and record an auditable roll event.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string' },
        skillName: { type: 'string' },
        dc: { type: 'number' },
      },
      required: ['actorId', 'skillName'],
    },
  },
  {
    name: 'request_player_roll',
    category: 'mechanics',
    description:
      'Prompt the player in the browser VTT to roll (supporting BOTH 1-click digital dice and physical die-face entry).',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string' },
        label: { type: 'string' },
        diceSides: { type: 'array', items: { type: 'number' } },
        modifierTotal: { type: 'number' },
        targetDc: { type: 'number' },
        preferredMode: { type: 'string', enum: ['digital', 'physical'] },
      },
      required: ['actorId', 'label', 'modifierTotal'],
    },
  },
  {
    name: 'resolve_attack',
    category: 'mechanics',
    description:
      'Resolve a PF1e weapon/natural attack against a target actor (hit, crit confirm, damage, HP delta).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        attackerId: { type: 'string' },
        targetId: { type: 'string' },
        attackName: { type: 'string' },
        acKind: { type: 'string', enum: ['normal', 'touch', 'flatFooted'] },
      },
      required: ['attackerId', 'targetId', 'attackName'],
    },
  },
  {
    name: 'resolve_saving_throw',
    category: 'mechanics',
    description:
      'Resolve a PF1e Fortitude, Reflex, or Will saving throw against a DC and log the roll.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string' },
        save: { type: 'string', enum: ['fort', 'ref', 'will'] },
        dc: { type: 'number' },
        source: { type: 'string' },
      },
      required: ['actorId', 'save', 'dc'],
    },
  },
  {
    name: 'resolve_spell_cast',
    category: 'mechanics',
    description:
      'Cast a prepared PF1e spell (e.g. Cause Fear) or Grave Touch: enforces slots, opposition schools, Arcane Bond concentration, save DC, and effects.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        casterId: { type: 'string' },
        spellName: { type: 'string' },
        targetId: { type: 'string' },
        isGraveTouch: { type: 'boolean' },
      },
      required: ['casterId', 'spellName'],
    },
  },
  {
    name: 'apply_condition',
    category: 'mechanics',
    description:
      'Apply or remove a PF1e condition (e.g. shaken, frightened, prone) with optional round duration.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string' },
        conditionName: { type: 'string' },
        remainingRounds: { type: 'number' },
        source: { type: 'string' },
        remove: { type: 'boolean' },
      },
      required: ['actorId', 'conditionName'],
    },
  },
  {
    name: 'modify_hp',
    category: 'mechanics',
    description: 'Apply damage (negative delta) or healing (positive delta) to an actor.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string' },
        delta: { type: 'number' },
        reason: { type: 'string' },
      },
      required: ['actorId', 'delta'],
    },
  },
  {
    name: 'spend_resource',
    category: 'mechanics',
    description:
      'Spend or restore a tracked daily/encounter resource (e.g. Grave Touch, Turn Undead, Wand charges).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string' },
        resourceNameOrId: { type: 'string' },
        delta: { type: 'number' },
      },
      required: ['actorId', 'resourceNameOrId', 'delta'],
    },
  },
  {
    name: 'grant_loot',
    category: 'mechanics',
    description:
      'Create a claimable Encounter Loot Drop in the Party Gear workbench (with unread badge & toast).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        gp: { type: 'number' },
        sp: { type: 'number' },
        items: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              name: { type: 'string' },
              quantity: { type: 'number' },
              weightEachLb: { type: 'number' },
              valueGp: { type: 'number' },
              identified: { type: 'boolean' },
              isMagic: { type: 'boolean' },
              notes: { type: 'string' },
            },
          },
        },
      },
      required: ['title'],
    },
  },

  // === LIVE 2D VTT & ATLAS CONTROL ===
  {
    name: 'move_token',
    category: 'vtt',
    description:
      'Move a token to a grid cell (targetCol, targetRow) or pixels (x, y); blocks illegal wall/closed-door clipping and reports AoO threats.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        tokenId: { type: 'string' },
        targetCol: { type: 'number' },
        targetRow: { type: 'number' },
        x: { type: 'number' },
        y: { type: 'number' },
        elevationFt: { type: 'number' },
        isFiveFootStep: { type: 'boolean' },
        ignoreWalls: { type: 'boolean' },
      },
      required: ['tokenId'],
    },
  },
  {
    name: 'spawn_compendium_actor',
    category: 'vtt',
    description:
      'Spawn a real PF1e Bestiary monster from pf1e.sqlite directly onto the active 2D battlemap.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        compendiumSlug: { type: 'string' },
        col: { type: 'number' },
        row: { type: 'number' },
        label: { type: 'string' },
        visibility: { type: 'string', enum: ['party', 'gm_only'] },
      },
      required: ['compendiumSlug', 'col', 'row'],
    },
  },
  {
    name: 'toggle_door',
    category: 'vtt',
    description: 'Open, close, or reveal a door or secret door on the active 2D battlemap.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        wallId: { type: 'string' },
        open: { type: 'boolean' },
        revealed: { type: 'boolean' },
      },
      required: ['wallId'],
    },
  },
  {
    name: 'update_lighting',
    category: 'vtt',
    description:
      'Add or update a PF1e light/darkness source (Torch, Lantern, Daylight, Darkness) on the active scene.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        col: { type: 'number' },
        row: { type: 'number' },
        kind: { type: 'string', enum: ['mundane', 'light-spell', 'darkness-spell'] },
        spellLevel: { type: 'number' },
        innerRadiusFt: { type: 'number' },
        outerRadiusFt: { type: 'number' },
        color: { type: 'string' },
        enabled: { type: 'boolean' },
      },
      required: ['name', 'col', 'row'],
    },
  },
  {
    name: 'reveal_fog',
    category: 'vtt',
    description: 'Reveal or hide a circular Fog of War area on the active 2D battlemap.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        col: { type: 'number' },
        row: { type: 'number' },
        radiusFt: { type: 'number' },
        mode: { type: 'string', enum: ['reveal', 'hide'] },
      },
      required: ['col', 'row', 'radiusFt'],
    },
  },
  {
    name: 'place_aoe_template',
    category: 'vtt',
    description:
      'Compute affected PF1e grid cells & tokens for a 2D burst/cone/line/emanation and broadcast preview.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        shape: { type: 'string', enum: ['burst', 'emanation', 'cone', 'line'] },
        originCol: { type: 'number' },
        originRow: { type: 'number' },
        radiusFt: { type: 'number' },
        directionDeg: { type: 'number' },
      },
      required: ['shape', 'originCol', 'originRow', 'radiusFt'],
    },
  },
  {
    name: 'focus_camera',
    category: 'vtt',
    description: 'Smoothly pan the browser VTT camera onto a token or grid cell.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        tokenId: { type: 'string' },
        col: { type: 'number' },
        row: { type: 'number' },
        label: { type: 'string' },
      },
    },
  },
  {
    name: 'ping_square',
    category: 'vtt',
    description: 'Flash a golden ping beacon on a grid square or token in the browser VTT.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        tokenId: { type: 'string' },
        col: { type: 'number' },
        row: { type: 'number' },
        label: { type: 'string' },
      },
    },
  },
  {
    name: 'add_map_annotation',
    category: 'vtt',
    description:
      'Place a persistent tactical map pin or painted line annotation on the active 2D scene.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        label: { type: 'string' },
        col: { type: 'number' },
        row: { type: 'number' },
        notes: { type: 'string' },
        linkedQuestId: { type: 'string' },
      },
      required: ['label', 'col', 'row'],
    },
  },
  {
    name: 'apply_encounter_blueprint',
    category: 'vtt',
    description: 'Instantiate a saved Encounter Blueprint as a live 2D scene.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        blueprintId: { type: 'string' },
        sceneId: { type: 'string' },
        sceneName: { type: 'string' },
      },
      required: ['blueprintId', 'sceneId', 'sceneName'],
    },
  },
  {
    name: 'start_combat',
    category: 'vtt',
    description: 'Roll PF1e initiative for scene tokens and begin structured turn-based combat.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        includeHidden: { type: 'boolean' },
      },
    },
  },
  {
    name: 'advance_turn',
    category: 'vtt',
    description:
      'Advance combat to the next turn (automatically ticking timed PF1e conditions on round wrap).',
    mutatesState: true,
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'switch_scene',
    category: 'vtt',
    description: 'Switch the campaign active 2D tactical scene by sceneId.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        sceneId: { type: 'string' },
      },
      required: ['sceneId'],
    },
  },
  {
    name: 'upsert_atlas_hex',
    category: 'vtt',
    description:
      'Create or update an Overland Hex Atlas site and optionally move the party route marker there.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        q: { type: 'number' },
        r: { type: 'number' },
        terrain: { type: 'string' },
        surveyed: { type: 'boolean' },
        notes: { type: 'string' },
        movePartyHere: { type: 'boolean' },
      },
      required: ['id', 'name', 'q', 'r', 'terrain'],
    },
  },

  // === STORY, NPCS, QUESTS & VOICE ===
  {
    name: 'narrate_public',
    category: 'narrative',
    description:
      'Post public GM or NPC narration to Table Chat and trigger live per-NPC browser TTS playback (automatically checked by detectPrivateLeak).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        text: { type: 'string' },
        speakerName: { type: 'string' },
        speakerNpcId: { type: 'string' },
        voiceProfileId: { type: 'string' },
        speakAloud: { type: 'boolean' },
      },
      required: ['text'],
    },
  },
  {
    name: 'whisper_to_actor',
    category: 'narrative',
    description:
      'Send a strictly actor-scoped private whisper (e.g., Lord Valerius speaking via The Pale Signet of Nightshade) and trigger private TTS.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string' },
        senderName: { type: 'string' },
        text: { type: 'string' },
        channelName: { type: 'string' },
        voiceProfileId: { type: 'string' },
        speakAloud: { type: 'boolean' },
      },
      required: ['actorId', 'senderName', 'text'],
    },
  },
  {
    name: 'upsert_npc',
    category: 'narrative',
    description: 'Create or update an NPC dossier (triggers NPC tab badge and UPDATED pill).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        name: { type: 'string' },
        attitude: {
          type: 'string',
          enum: ['hostile', 'unfriendly', 'indifferent', 'friendly', 'helpful'],
        },
        voiceProfileId: { type: 'string' },
        publicSummary: { type: 'string' },
        gmSecrets: { type: 'string' },
      },
      required: ['id', 'name'],
    },
  },
  {
    name: 'update_npc_attitude',
    category: 'narrative',
    description: 'Update an NPC PF1e attitude and append a timestamped interaction note.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        npcId: { type: 'string' },
        attitude: {
          type: 'string',
          enum: ['hostile', 'unfriendly', 'indifferent', 'friendly', 'helpful'],
        },
        note: { type: 'string' },
      },
      required: ['npcId', 'attitude'],
    },
  },
  {
    name: 'upsert_quest',
    category: 'narrative',
    description:
      'Create or update a Quest entry and objectives (triggers Quests tab badge & toast).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        status: {
          type: 'string',
          enum: [
            'known',
            'started',
            'unresolved',
            'recurring',
            'on_hold',
            'completed',
            'failed',
            'abandoned',
          ],
        },
        summary: { type: 'string' },
        objectives: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              text: { type: 'string' },
              completed: { type: 'boolean' },
            },
          },
        },
        linkedSiteId: { type: 'string' },
      },
      required: ['id', 'title'],
    },
  },
  {
    name: 'reveal_handout',
    category: 'narrative',
    description: 'Create or reveal a party-visible lore handout / chronicle entry.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        title: { type: 'string' },
        content: { type: 'string' },
        kind: { type: 'string', enum: ['handout', 'note', 'lore', 'chronicle'] },
      },
      required: ['id', 'title', 'content'],
    },
  },
  {
    name: 'write_gm_note',
    category: 'narrative',
    description:
      'Record a strictly gm_only note or secret to the GM Notes channel/journal (never visible to players).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
      },
      required: ['title', 'content'],
    },
  },
  // === PHASE 5: LONG-HORIZON MEMORY & OVERLAND HEX PLAY ===
  {
    name: 'forge_module',
    category: 'read',
    mutatesState: false,
    description:
      'Draft a seeded PF1e campaign or battlemap. Preview only. Reproduce with the same settings in Modules for GM review.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string' },
        theme: { type: 'string', enum: ['marsh', 'forest', 'mountain'] },
        premise: { type: 'string', enum: ['dispute', 'rescue', 'mystery'] },
        mode: { type: 'string', enum: ['campaign', 'battlemap'] },
        rooms: { type: 'integer', minimum: 3, maximum: 6 },
        level: { type: 'integer', minimum: 1, maximum: 20 },
        partySize: { type: 'integer', minimum: 1, maximum: 8 },
      },
      required: ['seed'],
    },
  },
  {
    name: 'search_campaign_memory',
    category: 'read',
    description:
      'Search episodic campaign memory (chapters, quests, NPCs, journals, Atlas hexes, faction clocks, chat history) via visibility-scoped SQLite FTS5.',
    mutatesState: false,
    inputSchema: {
      type: 'object',
      properties: {
        query: {
          type: 'string',
          description: 'Keywords to recall (e.g. "Voss", "Oakhaven", "bounty writ").',
        },
        entityType: {
          type: 'string',
          enum: [
            'chapter',
            'journal',
            'quest',
            'npc',
            'npc_secret',
            'atlas_hex',
            'faction_clock',
            'message',
          ],
        },
        includeGmSecrets: {
          type: 'boolean',
          description: 'Default true for GM; false for player-safe recall.',
        },
        limit: { type: 'number' },
      },
      required: ['query'],
    },
  },
  {
    name: 'compact_chapter',
    category: 'narrative',
    description:
      'Compact a range of domain events into a durable ChapterSummary and re-index campaign FTS5 memory to keep long campaigns crisp.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        fromSeq: { type: 'number' },
        toSeq: { type: 'number' },
        customSummary: { type: 'string' },
      },
    },
  },
  {
    name: 'travel_to_hex',
    category: 'vtt',
    description:
      'Resolve PF1e overland hex travel (speed, terrain multiplier, Survival foraging, weather, encounter check), move the party on the Overland Hex Atlas, and optionally tick a Faction Clock.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        targetHexId: { type: 'string' },
        hexMiles: { type: 'number' },
        partySpeedFt: { type: 'number' },
        forage: { type: 'boolean' },
        leadActorId: { type: 'string' },
        markSurveyed: { type: 'boolean' },
        advanceClockId: { type: 'string' },
      },
      required: ['targetHexId'],
    },
  },
  {
    name: 'rest_party',
    category: 'mechanics',
    description:
      'Execute PF1e 8h or 24h party rest recovery (natural HP healing, daily tracked resources, prepared spell slots, clearing short-term conditions).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        hours: {
          type: 'number',
          description: '8 for overnight rest, 24 for full bed rest (default 8).',
        },
        restoreSpells: { type: 'boolean' },
        restoreResources: { type: 'boolean' },
        note: { type: 'string' },
      },
    },
  },
  {
    name: 'advance_faction_clock',
    category: 'narrative',
    description: 'Create or advance a Faction Clock (e.g., Governor Voss Patrol Dragnet).',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        clockId: { type: 'string' },
        delta: { type: 'number', description: 'Segments to add/subtract (default 1).' },
        factionName: { type: 'string', description: 'Required only when creating a new clock.' },
        title: { type: 'string', description: 'Required only when creating a new clock.' },
        totalSegments: { type: 'number' },
        visibility: { type: 'string', enum: ['gm_only', 'party'] },
      },
      required: ['clockId'],
    },
  },
];

// Keep backwards-compatible alias exported from Phase 0
export const CORE_AI_GM_TOOLS = AI_GM_TOOL_CATALOG;

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function getActiveScene(state: CampaignState) {
  return (
    (state.campaign.activeSceneId ? state.scenes[state.campaign.activeSceneId] : null) ??
    Object.values(state.scenes)[0] ??
    null
  );
}

/**
 * Unified, deterministic AI GM Tool Executor shared identically by:
 * 1. Native TypeScript MCP Server (`apps/mcp-server` for Antigravity & Codex)
 * 2. Optional Direct Gemini / OpenAI API Orchestrator (`packages/ai-gm`)
 * 3. In-VTT Co-GM Copilot / Approval Runner (`apps/web`)
 */
export class AiGmToolExecutor {
  constructor(private readonly port: AiGmBackendPort) {}

  execute(params: {
    campaignId: string;
    toolName: string;
    args: Record<string, unknown>;
    autonomyMode?: GmAutonomyMode;
    bypassApproval?: boolean;
  }): ToolExecutionResult {
    const {
      campaignId,
      toolName,
      args,
      autonomyMode = 'autonomous',
      bypassApproval = false,
    } = params;

    const descriptor = AI_GM_TOOL_CATALOG.find((t) => t.name === toolName);
    if (!descriptor) {
      return {
        ok: false,
        toolName,
        mutatesState: false,
        summary: `Unknown AI GM tool: ${toolName}`,
      };
    }

    // Confirm Mechanics / Co-GM Copilot pause gate for mutating mechanical/VTT tools
    if (
      descriptor.mutatesState &&
      !bypassApproval &&
      (autonomyMode === 'confirm_mechanics' || autonomyMode === 'co_gm_copilot') &&
      (descriptor.category === 'mechanics' || descriptor.category === 'vtt')
    ) {
      const approval: PendingToolApproval = {
        id: makeId('appr'),
        campaignId,
        toolName,
        args,
        reason: `Autonomy mode "${autonomyMode}" requires confirmation before running ${toolName}.`,
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      this.port.queueApproval(approval);
      const paused: ToolExecutionResult = {
        ok: true,
        toolName,
        mutatesState: true,
        summary: `Paused for confirmation (${approval.id}): ${toolName}`,
        pendingApprovalId: approval.id,
        data: approval,
      };
      this.record(campaignId, descriptor, args, paused);
      return paused;
    }

    let result: ToolExecutionResult;
    try {
      result = this.runTool(campaignId, descriptor, args);
    } catch (err) {
      result = {
        ok: false,
        toolName,
        mutatesState: descriptor.mutatesState,
        summary: err instanceof Error ? err.message : `Tool ${toolName} failed.`,
      };
    }

    this.record(campaignId, descriptor, args, result);
    return result;
  }

  private record(
    campaignId: string,
    descriptor: AiGmToolDescriptor,
    args: Record<string, unknown>,
    result: ToolExecutionResult,
  ): void {
    this.port.recordTrace({
      id: makeId('trace'),
      campaignId,
      toolName: descriptor.name,
      category: descriptor.category,
      mutatesState: descriptor.mutatesState,
      args,
      ok: result.ok,
      summary: result.summary,
      ruleCitations: result.ruleCitations ?? [],
      warnings: result.warnings ?? [],
      createdAt: new Date().toISOString(),
    });
  }

  private runTool(
    campaignId: string,
    descriptor: AiGmToolDescriptor,
    args: Record<string, unknown>,
  ): ToolExecutionResult {
    const state = this.port.getCampaignState(campaignId);
    const activeScene = getActiveScene(state);

    switch (descriptor.name) {
      case 'get_live_scene_snapshot': {
        const includeGmSecrets = args.includeGmSecrets !== false;
        const snapshot = buildLiveSceneSnapshot({
          state,
          includeGmSecrets,
          pendingPlayerActions: this.port.getPendingPlayerActions(campaignId),
          pendingRollRequests: this.port.getPendingRollRequests(campaignId),
        });
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Snapshot for "${snapshot.scene?.name ?? 'no scene'}" (${snapshot.tokens.length} tokens, rev ${snapshot.campaign.revision}).`,
          data: snapshot,
        };
      }

      case 'get_pending_player_actions': {
        const ackIds = Array.isArray(args.acknowledgeIds) ? args.acknowledgeIds.map(String) : [];
        if (ackIds.length > 0) {
          this.port.acknowledgePlayerActions(campaignId, ackIds);
        }
        const pending = this.port
          .getPendingPlayerActions(campaignId)
          .filter((a) => !a.acknowledged);
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `${pending.length} pending player action(s) in inbox.`,
          data: { actions: pending, acknowledgedCount: ackIds.length },
        };
      }

      case 'lookup_pf1e_rule': {
        const query = String(args.query ?? '');
        const category = typeof args.category === 'string' ? args.category : undefined;
        const limit = typeof args.limit === 'number' ? args.limit : 8;
        const rows = this.port.searchCompendium(query, { category, limit });
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Found ${rows.length} PF1e rule(s) matching "${query}".`,
          ruleCitations: rows.slice(0, 3).map((r) => `${r.title} [${r.slug}]`),
          data: rows.map((r) => ({
            slug: r.slug,
            title: r.title,
            category: r.category,
            sourceBook: r.sourceBook,
            summary: r.summary.slice(0, 300),
          })),
        };
      }

      case 'get_spell': {
        const q = String(args.queryOrSlug ?? '');
        let slug = q;
        if (!q.includes('/')) {
          const hit = this.port.searchCompendium(q, { category: 'magic', limit: 3 })[0];
          if (hit) slug = hit.slug;
        }
        const parsed = this.port.getParsedSpell(slug);
        const excerpt = this.port.getRuleExcerpt(slug);
        if (!parsed && !excerpt) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: `Spell not found: ${q}`,
          };
        }
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Retrieved PF1e spell "${excerpt?.title ?? slug}".`,
          ruleCitations: [`${excerpt?.title ?? slug} [${slug}]`],
          data: { parsed, excerpt },
        };
      }

      case 'get_monster': {
        const q = String(args.queryOrSlug ?? '');
        let slug = q;
        if (!q.includes('/')) {
          const hit = this.port.searchCompendium(q, { category: 'bestiary', limit: 3 })[0];
          if (hit) slug = hit.slug;
        }
        const blueprint = this.port.getParsedMonster(slug);
        if (!blueprint) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: `Monster not found: ${q}`,
          };
        }
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Retrieved Bestiary statblock for "${slug}".`,
          ruleCitations: [slug],
          data: { slug, blueprint },
        };
      }

      case 'get_condition': {
        const rawName = String(args.name ?? '')
          .toLowerCase()
          .trim();
        const def = CORE_PF1E_CONDITIONS[rawName as keyof typeof CORE_PF1E_CONDITIONS] ?? null;
        const rows = this.port.searchCompendium(rawName, { category: 'gamemastering', limit: 2 });
        return {
          ok: Boolean(def || rows.length > 0),
          toolName: descriptor.name,
          mutatesState: false,
          summary: def
            ? `PF1e condition "${rawName}" retrieved.`
            : `Condition lookup for "${rawName}".`,
          ruleCitations: rows.map((r) => `${r.title} [${r.slug}]`),
          data: {
            engineDefinition: def,
            compendiumMatches: rows.map((r) => ({
              slug: r.slug,
              title: r.title,
              summary: r.summary.slice(0, 260),
            })),
          },
        };
      }

      case 'get_kingmaker_rule': {
        const q = typeof args.query === 'string' ? args.query : '';
        const limit = typeof args.limit === 'number' ? args.limit : 5;
        const rows = this.port.getKingdomRules(q, limit);
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Retrieved ${rows.length} PF1e Kingdom Building rule(s).`,
          ruleCitations: rows.map((r) => `${r.title} [${r.slug}]`),
          data: rows.map((r) => ({
            slug: r.slug,
            title: r.title,
            summary: r.summary.slice(0, 320),
          })),
        };
      }

      case 'inspect_actor': {
        const actorId = String(args.actorId ?? '');
        const actor = state.actors[actorId];
        if (!actor)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: `Actor not found: ${actorId}`,
          };
        const effective = computeEffectiveActorStats(actor);
        const encumbrance = computeEncumbrance({
          actor,
          containers: Object.values(state.containers),
          items: Object.values(state.items),
        });
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Inspected ${actor.name} (HP ${actor.hpCurrent}/${actor.hpMax}, AC ${effective.ac.normal.total}).`,
          data: { actor, effective, encumbrance },
        };
      }

      case 'inspect_party_gear': {
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Party treasury: ${state.partyTreasury.gp} gp; ${Object.keys(state.items).length} items; ${Object.values(state.lootDrops).filter((d) => !d.claimed).length} unclaimed loot drops.`,
          data: {
            partyTreasury: state.partyTreasury,
            containers: Object.values(state.containers),
            items: Object.values(state.items),
            lootDrops: Object.values(state.lootDrops),
          },
        };
      }

      case 'list_npcs': {
        const inSceneOnly = args.inSceneOnly === true;
        const sceneActorIds = new Set(
          activeScene
            ? Object.values(state.tokens)
                .filter((t) => t.sceneId === activeScene.id)
                .map((t) => t.actorId)
            : [],
        );
        const npcs = Object.values(state.npcs).filter(
          (n) => !inSceneOnly || (n.actorId !== null && sceneActorIds.has(n.actorId)),
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Listed ${npcs.length} NPC(s).`,
          data: npcs,
        };
      }

      case 'get_npc_dossier': {
        const npcId = String(args.npcId ?? '');
        const npc = state.npcs[npcId];
        if (!npc)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: `NPC not found: ${npcId}`,
          };
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Loaded dossier for ${npc.name} (${npc.attitude}).`,
          data: npc,
        };
      }

      case 'list_quests': {
        const quests = Object.values(state.quests);
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Listed ${quests.length} quest(s).`,
          data: quests,
        };
      }

      case 'get_atlas_state': {
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Atlas has ${Object.keys(state.atlasHexes).length} hexes and ${state.atlasRoutes.length} route stops.`,
          data: { hexes: Object.values(state.atlasHexes), routes: state.atlasRoutes },
        };
      }

      case 'check_los_and_path': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: 'No active 2D scene.',
          };
        }
        const tokenId = String(args.tokenId ?? '');
        const tok = state.tokens[tokenId];
        if (!tok)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: `Token not found: ${tokenId}`,
          };
        const actor = state.actors[tok.actorId];
        const fromCell = pixelToGridCell({ x: tok.x, y: tok.y }, activeScene.grid);
        const toCell = { col: Number(args.targetCol), row: Number(args.targetRow) };
        const destPx = gridCellToCenterPixel(toCell, activeScene.grid);
        const clearPath = hasLineOfSight({ x: tok.x, y: tok.y }, destPx, activeScene.walls);
        const distanceFt = measureGridDistanceFt({
          from: fromCell,
          to: toCell,
          feetPerCell: activeScene.grid.feetPerCell,
          diagonalRule: activeScene.grid.diagonalRule,
        });
        const isFiveFootStep = args.isFiveFootStep === true;
        const myParty = ['pc', 'companion', 'minion', 'undead'].includes(actor?.kind ?? 'monster');
        const aooProvokers = Object.values(state.tokens)
          .filter((other) => other.sceneId === activeScene.id && other.id !== tok.id)
          .filter((other) => {
            const otherParty = ['pc', 'companion', 'minion', 'undead'].includes(
              state.actors[other.actorId]?.kind ?? 'monster',
            );
            return otherParty !== myParty;
          })
          .filter((enemy) =>
            provokesAooOnMove({
              fromCell,
              toCell,
              threatenerToken: enemy,
              grid: activeScene.grid,
              isFiveFootStep,
            }),
          )
          .map((e) => e.label);

        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `${tok.label} -> (${toCell.col},${toCell.row}): ${distanceFt} ft, pathClear=${clearPath}, AoOs=${aooProvokers.length}.`,
          data: {
            tokenId,
            fromCell,
            toCell,
            distanceFt,
            speedFt: actor?.speedFt ?? 30,
            withinSingleMove: distanceFt <= (actor?.speedFt ?? 30),
            clearPath,
            aooProvokers,
          },
        };
      }

      case 'roll_check': {
        const actorId = String(args.actorId ?? '');
        const skillName = String(args.skillName ?? '');
        const dc = typeof args.dc === 'number' ? args.dc : null;
        const actor = state.actors[actorId];
        if (!actor)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `Actor not found: ${actorId}`,
          };
        const res = resolveSkillCheck({ actor, skillName, dc });
        this.port.dispatchCommand(
          campaignId,
          'rules.record_roll',
          {
            label: res.label,
            actorId: actor.id,
            mode: 'digital',
            expression: res.roll.expression,
            total: res.roll.total,
            dc,
            success: res.success,
            summary: `${res.label}: ${res.roll.total}${dc !== null ? ` vs DC ${dc} (${res.success ? 'SUCCESS' : 'FAIL'})` : ''}`,
            details: { terms: res.terms },
            visibility: actor.visibility,
          },
          'ai-skill',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `${res.label}: ${res.roll.total}${dc !== null ? ` vs DC ${dc}` : ''}`,
          data: res,
        };
      }

      case 'request_player_roll': {
        const actorId = String(args.actorId ?? '');
        const label = String(args.label ?? 'Roll');
        const diceSides =
          Array.isArray(args.diceSides) && args.diceSides.length > 0
            ? args.diceSides.map((n) => Math.max(2, Math.floor(Number(n) || 20)))
            : [20];
        const modifierTotal = Number(args.modifierTotal ?? 0);
        const targetDc = typeof args.targetDc === 'number' ? args.targetDc : null;
        const preferredMode = args.preferredMode === 'physical' ? 'physical' : 'digital';
        const request: PendingRollRequest = {
          requestId: makeId('rollreq'),
          campaignId,
          actorId,
          label,
          diceSides,
          modifierTotal,
          targetDc,
          preferredMode,
          visibility: 'party',
        };
        this.port.addPendingRollRequest(campaignId, request);
        this.port.broadcastSignal(campaignId, { kind: 'roll_request', request });
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Requested player roll "${label}" (${preferredMode} mode).`,
          data: request,
        };
      }

      case 'resolve_attack': {
        const attacker = state.actors[String(args.attackerId ?? '')];
        const target = state.actors[String(args.targetId ?? '')];
        if (!attacker || !target) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'Attacker or target actor not found.',
          };
        }
        const attackName = String(args.attackName ?? attacker.attacks[0]?.name ?? 'Unarmed');
        const acKind =
          args.acKind === 'touch' || args.acKind === 'flatFooted' ? args.acKind : 'normal';
        const res = resolveAttack({ attacker, target, attackName, acKind });
        this.port.dispatchCommand(
          campaignId,
          'rules.record_roll',
          {
            label: `${attacker.name} attacks ${target.name} (${attackName})`,
            actorId: attacker.id,
            mode: 'digital',
            expression: res.attackRoll.expression,
            total: res.attackRoll.total,
            dc: res.targetAc,
            success: res.hit,
            summary: `${attacker.name} ${attackName} vs ${target.name} AC ${res.targetAc}: ${res.attackRoll.total} (${res.hit ? `HIT for ${res.finalDamage}` : 'MISS'})`,
            details: { result: res },
            visibility: 'party',
          },
          'ai-atk',
        );
        if (res.hit && res.finalDamage > 0) {
          this.port.dispatchCommand(
            campaignId,
            'actor.modify_hp',
            {
              actorId: target.id,
              delta: -res.finalDamage,
              reason: `${attacker.name}'s ${attackName}`,
            },
            'ai-dmg',
          );
        }
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `${attacker.name} ${attackName} vs ${target.name}: ${res.hit ? `HIT (${res.finalDamage} dmg)` : 'MISS'}.`,
          data: res,
        };
      }

      case 'resolve_saving_throw': {
        const actor = state.actors[String(args.actorId ?? '')];
        if (!actor)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'Actor not found.',
          };
        const save = args.save === 'fort' || args.save === 'ref' ? args.save : 'will';
        const dc = Number(args.dc ?? 10);
        const res = resolveSavingThrow({ actor, save, dc });
        this.port.dispatchCommand(
          campaignId,
          'rules.record_roll',
          {
            label: `${actor.name}: ${save.toUpperCase()} Save${args.source ? ` (${String(args.source)})` : ''}`,
            actorId: actor.id,
            mode: 'digital',
            expression: res.roll.expression,
            total: res.roll.total,
            dc,
            success: res.success,
            summary: `${actor.name} ${save.toUpperCase()} save: ${res.roll.total} vs DC ${dc} (${res.success ? 'SAVED' : 'FAILED'})`,
            details: { terms: res.terms },
            visibility: actor.visibility,
          },
          'ai-save',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `${actor.name} ${save.toUpperCase()} save: ${res.roll.total} vs DC ${dc} (${res.success ? 'SAVED' : 'FAILED'}).`,
          data: res,
        };
      }

      case 'resolve_spell_cast': {
        const caster = state.actors[String(args.casterId ?? '')];
        if (!caster)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'Caster not found.',
          };
        const target = typeof args.targetId === 'string' ? state.actors[args.targetId] : undefined;
        const spellName = String(args.spellName ?? '');

        if (args.isGraveTouch === true || spellName.toLowerCase().includes('grave touch')) {
          if (!target) {
            return {
              ok: false,
              toolName: descriptor.name,
              mutatesState: true,
              summary: 'Grave Touch requires a targetId.',
            };
          }
          const gt = resolveGraveTouch({ caster, target });
          const gtRes = caster.trackedResources.find((r) =>
            r.name.toLowerCase().includes('grave touch'),
          );
          if (gtRes && gtRes.current > 0) {
            this.port.dispatchCommand(
              campaignId,
              'actor.spend_resource',
              { actorId: caster.id, resourceId: gtRes.id, delta: -1 },
              'ai-gt-res',
            );
          }
          if (gt.appliedCondition) {
            this.port.dispatchCommand(
              campaignId,
              'actor.set_conditions',
              {
                actorId: target.id,
                conditions: gt.nextTargetConditions,
              },
              'ai-gt-cond',
            );
          }
          return {
            ok: true,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `${caster.name} uses Grave Touch on ${target.name} -> ${gt.appliedCondition ?? 'missed'} (${gt.remainingUses}/${gt.maxUses} left).`,
            ruleCitations: ['Necromancy School — Grave Touch (Sp)'],
            data: gt,
          };
        }

        const spellRes = resolveSpellCast({ caster, spellName, target });
        if (spellRes.castSucceeded && spellRes.slotCost > 0) {
          this.port.dispatchCommand(
            campaignId,
            'actor.consume_spell_slot',
            { actorId: caster.id, spellName, slotCost: spellRes.slotCost },
            'ai-slot',
          );
        }
        this.port.dispatchCommand(
          campaignId,
          'rules.record_roll',
          {
            label: `${caster.name} casts ${spellName}`,
            actorId: caster.id,
            mode: 'digital',
            expression: 'spell',
            total: spellRes.saveDc,
            dc: spellRes.saveDc,
            success: spellRes.castSucceeded,
            summary: `${caster.name} casts ${spellName} (DC ${spellRes.saveDc}): ${spellRes.notes}`,
            details: { result: spellRes },
            visibility: 'party',
          },
          'ai-spell',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `${caster.name} casts ${spellName} (DC ${spellRes.saveDc}).`,
          ruleCitations: [`Spell: ${spellName} (DC ${spellRes.saveDc})`],
          data: spellRes,
        };
      }

      case 'apply_condition': {
        const actorId = String(args.actorId ?? '');
        const conditionName = String(args.conditionName ?? '').toLowerCase();
        const actor = state.actors[actorId];
        if (!actor)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'Actor not found.',
          };
        if (args.remove === true) {
          const existing = actor.conditions.find((c) => c.name.toLowerCase() === conditionName);
          if (!existing) {
            return {
              ok: true,
              toolName: descriptor.name,
              mutatesState: false,
              summary: `${actor.name} does not have "${conditionName}".`,
            };
          }
          this.port.dispatchCommand(
            campaignId,
            'actor.remove_condition',
            { actorId, conditionId: existing.id },
            'ai-cond-rm',
          );
          return {
            ok: true,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `Removed condition "${conditionName}" from ${actor.name}.`,
          };
        }
        const remainingRounds =
          typeof args.remainingRounds === 'number' && args.remainingRounds > 0
            ? Math.floor(args.remainingRounds)
            : null;
        this.port.dispatchCommand(
          campaignId,
          'actor.add_condition',
          {
            actorId,
            condition: {
              id: makeId('cond'),
              name: conditionName,
              remainingRounds,
              source: typeof args.source === 'string' ? args.source : 'AI GM',
            },
          },
          'ai-cond-add',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Applied "${conditionName}" to ${actor.name}${remainingRounds ? ` (${remainingRounds} rounds)` : ''}.`,
        };
      }

      case 'modify_hp': {
        const actorId = String(args.actorId ?? '');
        const delta = Math.round(Number(args.delta ?? 0));
        const reason = typeof args.reason === 'string' ? args.reason : 'AI GM';
        const res = this.port.dispatchCommand(
          campaignId,
          'actor.modify_hp',
          { actorId, delta, reason },
          'ai-hp',
        );
        const updated = res.state.actors[actorId];
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `${updated?.name ?? actorId} HP ${delta >= 0 ? `+${delta}` : delta} -> ${updated?.hpCurrent}/${updated?.hpMax}.`,
          data: { hpCurrent: updated?.hpCurrent, hpMax: updated?.hpMax },
        };
      }

      case 'spend_resource': {
        const actor = state.actors[String(args.actorId ?? '')];
        if (!actor)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'Actor not found.',
          };
        const needle = String(args.resourceNameOrId ?? '').toLowerCase();
        const found = actor.trackedResources.find(
          (r) => r.id === args.resourceNameOrId || r.name.toLowerCase().includes(needle),
        );
        if (!found) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `Resource not found: ${needle}`,
          };
        }
        const delta = Math.round(Number(args.delta ?? -1));
        this.port.dispatchCommand(
          campaignId,
          'actor.spend_resource',
          { actorId: actor.id, resourceId: found.id, delta },
          'ai-res',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `${actor.name}: ${found.name} adjusted by ${delta}.`,
        };
      }

      case 'grant_loot': {
        const title = String(args.title ?? 'Encounter Loot');
        const rawItems = Array.isArray(args.items)
          ? (args.items as Array<Record<string, unknown>>)
          : [];
        const items: InventoryItem[] = rawItems.map((it, idx) => ({
          id: makeId(`loot-item-${idx}`),
          name: String(it.name ?? 'Treasure Item'),
          ownerActorId: null,
          containerId: null,
          equippedSlot: null,
          quantity: Math.max(1, Math.round(Number(it.quantity ?? 1))),
          charges: null,
          maxCharges: null,
          weightEachLb: Math.max(0, Number(it.weightEachLb ?? 0)),
          valueGp: Math.max(0, Number(it.valueGp ?? 0)),
          identified: it.identified !== false,
          isMagic: it.isMagic === true,
          compendiumSlug: null,
          notes: typeof it.notes === 'string' ? it.notes : '',
        }));
        const dropId = makeId('loot');
        this.port.dispatchCommand(
          campaignId,
          'loot.create_drop',
          {
            drop: {
              id: dropId,
              campaignId,
              sceneId: activeScene?.id ?? null,
              title,
              currency: {
                pp: 0,
                gp: Math.max(0, Math.round(Number(args.gp ?? 0))),
                sp: Math.max(0, Math.round(Number(args.sp ?? 0))),
                cp: 0,
              },
              items,
              claimed: false,
              visibility: 'party',
              createdAt: new Date().toISOString(),
            },
          },
          'ai-loot',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Created claimable loot drop "${title}" (${items.length} items).`,
          data: { dropId, title, itemCount: items.length },
        };
      }

      case 'move_token': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No active 2D scene.',
          };
        }
        const tokenId = String(args.tokenId ?? '');
        const tok = state.tokens[tokenId];
        if (!tok)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `Token not found: ${tokenId}`,
          };
        const actor = state.actors[tok.actorId];
        const fromCell = pixelToGridCell({ x: tok.x, y: tok.y }, activeScene.grid);
        const destPx =
          typeof args.targetCol === 'number' && typeof args.targetRow === 'number'
            ? gridCellToCenterPixel({ col: args.targetCol, row: args.targetRow }, activeScene.grid)
            : { x: Number(args.x ?? tok.x), y: Number(args.y ?? tok.y) };
        const toCell = pixelToGridCell(destPx, activeScene.grid);

        const clearPath = hasLineOfSight({ x: tok.x, y: tok.y }, destPx, activeScene.walls);
        if (!clearPath && args.ignoreWalls !== true) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `Blocked: ${tok.label} cannot move through a solid wall or closed door to (${toCell.col}, ${toCell.row}).`,
            warnings: [
              'Movement blocked by wall or closed door. Open the door or route around it.',
            ],
          };
        }

        const distanceFt = measureGridDistanceFt({
          from: fromCell,
          to: toCell,
          feetPerCell: activeScene.grid.feetPerCell,
          diagonalRule: activeScene.grid.diagonalRule,
        });
        const myParty = ['pc', 'companion', 'minion', 'undead'].includes(actor?.kind ?? 'monster');
        const aooProvokers = Object.values(state.tokens)
          .filter((other) => other.sceneId === activeScene.id && other.id !== tok.id)
          .filter((other) => {
            const otherParty = ['pc', 'companion', 'minion', 'undead'].includes(
              state.actors[other.actorId]?.kind ?? 'monster',
            );
            return otherParty !== myParty;
          })
          .filter((enemy) =>
            provokesAooOnMove({
              fromCell,
              toCell,
              threatenerToken: enemy,
              grid: activeScene.grid,
              isFiveFootStep: args.isFiveFootStep === true,
            }),
          )
          .map((e) => e.label);

        this.port.dispatchCommand(
          campaignId,
          'token.move',
          {
            tokenId,
            x: destPx.x,
            y: destPx.y,
            ...(typeof args.elevationFt === 'number' ? { elevationFt: args.elevationFt } : {}),
          },
          'ai-move',
        );

        const warnings: string[] = [];
        if (actor && distanceFt > actor.speedFt) {
          warnings.push(
            `Moved ${distanceFt} ft (exceeds single move speed ${actor.speedFt} ft — double move/charge).`,
          );
        }
        if (aooProvokers.length > 0) {
          warnings.push(`Provoked Attack(s) of Opportunity from: ${aooProvokers.join(', ')}.`);
        }

        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Moved ${tok.label} to (${toCell.col}, ${toCell.row}) (${distanceFt} ft).`,
          warnings,
          data: { tokenId, fromCell, toCell, distanceFt, aooProvokers },
        };
      }

      case 'spawn_compendium_actor': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No active 2D scene.',
          };
        }
        const px = gridCellToCenterPixel(
          { col: Number(args.col ?? 6), row: Number(args.row ?? 6) },
          activeScene.grid,
        );
        const res = this.port.spawnCompendiumMonster(campaignId, {
          compendiumSlug: String(args.compendiumSlug ?? ''),
          sceneId: activeScene.id,
          x: px.x,
          y: px.y,
          label: typeof args.label === 'string' ? args.label : undefined,
          visibility: args.visibility === 'gm_only' ? 'gm_only' : 'party',
        });
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Spawned ${args.label ?? args.compendiumSlug} at (${args.col}, ${args.row}).`,
          data: { actorId: res.actorId, tokenId: res.tokenId },
        };
      }

      case 'toggle_door': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No active 2D scene.',
          };
        }
        const wallId = String(args.wallId ?? '');
        this.port.dispatchCommand(
          campaignId,
          'scene.toggle_door',
          {
            sceneId: activeScene.id,
            wallId,
            ...(typeof args.open === 'boolean' ? { open: args.open } : {}),
            ...(typeof args.revealed === 'boolean' ? { revealed: args.revealed } : {}),
          },
          'ai-door',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Updated door "${wallId}" on "${activeScene.name}".`,
        };
      }

      case 'update_lighting': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No active 2D scene.',
          };
        }
        const px = gridCellToCenterPixel(
          { col: Number(args.col ?? 4), row: Number(args.row ?? 4) },
          activeScene.grid,
        );
        const light: LightSource = {
          id: typeof args.id === 'string' ? args.id : makeId('light'),
          name: String(args.name ?? 'Torch'),
          x: px.x,
          y: px.y,
          kind:
            args.kind === 'light-spell' || args.kind === 'darkness-spell' ? args.kind : 'mundane',
          spellLevel: Number(args.spellLevel ?? 0),
          innerRadiusFt: Number(args.innerRadiusFt ?? 20),
          outerRadiusFt: Number(args.outerRadiusFt ?? 40),
          color: typeof args.color === 'string' ? args.color : '#ffb347',
          attachedTokenId: null,
          enabled: args.enabled !== false,
        };
        this.port.dispatchCommand(
          campaignId,
          'scene.upsert_light',
          { sceneId: activeScene.id, light },
          'ai-light',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Updated light "${light.name}" (${light.innerRadiusFt}/${light.outerRadiusFt} ft).`,
          data: light,
        };
      }

      case 'reveal_fog': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No active 2D scene.',
          };
        }
        const px = gridCellToCenterPixel(
          { col: Number(args.col ?? 0), row: Number(args.row ?? 0) },
          activeScene.grid,
        );
        const radiusPx =
          (Number(args.radiusFt ?? 30) / activeScene.grid.feetPerCell) *
          activeScene.grid.cellSizePx;
        const mode = args.mode === 'hide' ? 'hide' : 'reveal';
        this.port.dispatchCommand(
          campaignId,
          'scene.add_fog_op',
          {
            sceneId: activeScene.id,
            op: {
              id: makeId('fog'),
              mode,
              shape: 'circle',
              x: px.x,
              y: px.y,
              radiusPx,
              points: [],
            },
          },
          'ai-fog',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `${mode === 'reveal' ? 'Revealed' : 'Hid'} ${args.radiusFt} ft fog around (${args.col}, ${args.row}).`,
        };
      }

      case 'place_aoe_template': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: 'No active 2D scene.',
          };
        }
        const shape: AoeShape =
          args.shape === 'cone' || args.shape === 'line' || args.shape === 'emanation'
            ? args.shape
            : 'burst';
        const originCol = Number(args.originCol ?? 0);
        const originRow = Number(args.originRow ?? 0);
        const radiusFt = Number(args.radiusFt ?? 20);
        const directionDeg = Number(args.directionDeg ?? 0);
        const cells = computeAoeCells({
          shape,
          origin: { col: originCol, row: originRow },
          radiusFt,
          directionDeg,
          feetPerCell: activeScene.grid.feetPerCell,
          diagonalRule: activeScene.grid.diagonalRule,
        });
        const cellKeys = new Set(cells.map((c) => `${c.col},${c.row}`));
        const affectedTokens = Object.values(state.tokens)
          .filter((t) => t.sceneId === activeScene.id)
          .filter((t) => {
            const c = pixelToGridCell({ x: t.x, y: t.y }, activeScene.grid);
            return cellKeys.has(`${c.col},${c.row}`);
          })
          .map((t) => ({ tokenId: t.id, actorId: t.actorId, label: t.label }));

        this.port.broadcastSignal(campaignId, {
          kind: 'aoe_preview',
          shape,
          originCol,
          originRow,
          radiusFt,
          directionDeg,
          affectedTokenLabels: affectedTokens.map((t) => t.label),
        });

        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `${radiusFt} ft ${shape} at (${originCol},${originRow}) covers ${cells.length} squares (${affectedTokens.length} tokens).`,
          data: { cellsCount: cells.length, affectedTokens },
        };
      }

      case 'focus_camera':
      case 'ping_square': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: 'No active 2D scene.',
          };
        }
        const tok = typeof args.tokenId === 'string' ? state.tokens[args.tokenId] : undefined;
        const px = tok
          ? { x: tok.x, y: tok.y }
          : gridCellToCenterPixel(
              { col: Number(args.col ?? 4), row: Number(args.row ?? 4) },
              activeScene.grid,
            );
        const label = typeof args.label === 'string' ? args.label : tok?.label;
        this.port.broadcastSignal(campaignId, {
          kind: descriptor.name === 'focus_camera' ? 'camera_focus' : 'square_ping',
          x: px.x,
          y: px.y,
          label,
        });
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary:
            descriptor.name === 'focus_camera'
              ? `Focused VTT camera on ${label ?? `(${px.x}, ${px.y})`}.`
              : `Pinged ${label ?? `(${px.x}, ${px.y})`} on VTT map.`,
          data: { x: px.x, y: px.y, label },
        };
      }

      case 'add_map_annotation': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No active 2D scene.',
          };
        }
        const px = gridCellToCenterPixel(
          { col: Number(args.col ?? 4), row: Number(args.row ?? 4) },
          activeScene.grid,
        );
        const pinId = makeId('pin');
        this.port.dispatchCommand(
          campaignId,
          'scene.upsert_pin',
          {
            sceneId: activeScene.id,
            pin: {
              id: pinId,
              label: String(args.label ?? 'Marker'),
              x: px.x,
              y: px.y,
              icon: 'pin',
              notes: typeof args.notes === 'string' ? args.notes : '',
              linkedQuestId: typeof args.linkedQuestId === 'string' ? args.linkedQuestId : null,
              linkedNpcId: null,
              linkedSceneId: null,
              visibility: 'party',
            },
          },
          'ai-pin',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Added map pin "${String(args.label)}" at (${args.col}, ${args.row}).`,
          data: { pinId },
        };
      }

      case 'apply_encounter_blueprint': {
        this.port.dispatchCommand(
          campaignId,
          'blueprint.apply',
          {
            blueprintId: String(args.blueprintId ?? ''),
            sceneId: String(args.sceneId ?? makeId('scene')),
            sceneName: String(args.sceneName ?? 'Encounter Scene'),
            activate: true,
          },
          'ai-bp',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Applied encounter blueprint "${String(args.blueprintId)}".`,
        };
      }

      case 'start_combat': {
        if (!activeScene) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No active 2D scene.',
          };
        }
        const includeHidden = args.includeHidden !== false;
        const toks = Object.values(state.tokens).filter(
          (t) => t.sceneId === activeScene.id && (includeHidden || t.visibility !== 'gm_only'),
        );
        if (toks.length === 0) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No tokens in active scene.',
          };
        }
        const combatants = toks.map((t) => {
          const mod = state.actors[t.actorId]?.initiativeMod ?? 0;
          const init = Math.floor(Math.random() * 20) + 1 + mod;
          return {
            id: `cmb-${t.id}`,
            actorId: t.actorId,
            tokenId: t.id,
            name: t.label,
            initiative: init,
            tieBreaker: mod,
            visibility: t.visibility,
          };
        });
        const combatId = makeId('combat');
        this.port.dispatchCommand(
          campaignId,
          'combat.start',
          { combatId, sceneId: activeScene.id, combatants },
          'ai-cmb',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Started combat with ${combatants.length} combatants.`,
          data: { combatId, combatants },
        };
      }

      case 'advance_turn': {
        const combat = Object.values(state.combats).find((c) => c.active);
        if (!combat) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'No active combat encounter.',
          };
        }
        const res = this.port.dispatchCommand(
          campaignId,
          'combat.advance_turn',
          { combatId: combat.id },
          'ai-turn',
        );
        const nextCmb = res.state.combats[combat.id];
        const active = nextCmb?.combatants[nextCmb.turnIndex];
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Advanced combat to Round ${nextCmb?.round ?? combat.round}: ${active?.name ?? 'next turn'}.`,
          data: { round: nextCmb?.round, activeCombatant: active },
        };
      }

      case 'switch_scene': {
        const sceneId = String(args.sceneId ?? '');
        const target = state.scenes[sceneId];
        if (!target)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `Scene not found: ${sceneId}`,
          };
        this.port.dispatchCommand(
          campaignId,
          'scene.upsert',
          { scene: target, activate: true },
          'ai-scene',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Switched active scene to "${target.name}".`,
        };
      }

      case 'upsert_atlas_hex': {
        const id = String(args.id ?? makeId('hex'));
        const existing = state.atlasHexes[id];
        const hex: AtlasHexSite = {
          id,
          campaignId,
          name: String(args.name ?? existing?.name ?? 'Unnamed Hex'),
          q: Math.round(Number(args.q ?? existing?.q ?? 0)),
          r: Math.round(Number(args.r ?? existing?.r ?? 0)),
          terrain: String(args.terrain ?? existing?.terrain ?? 'Plains'),
          icon: existing?.icon ?? 'passage',
          surveyed:
            typeof args.surveyed === 'boolean' ? args.surveyed : (existing?.surveyed ?? false),
          linkedSceneId: existing?.linkedSceneId ?? null,
          notes: typeof args.notes === 'string' ? args.notes : (existing?.notes ?? ''),
          history: existing?.history ?? [],
          visibility: 'party',
        };
        this.port.dispatchCommand(
          campaignId,
          'atlas.upsert_hex',
          { hex, movePartyHere: args.movePartyHere === true },
          'ai-atlas',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Updated Atlas hex "${hex.name}" (${hex.q}, ${hex.r}).`,
          data: hex,
        };
      }

      case 'narrate_public': {
        const text = String(args.text ?? '').trim();
        if (!text)
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'Narration text is required.',
          };

        // Enforce automatic detectPrivateLeak guard!
        const secretSnippets = extractCampaignSecretSnippets(state);
        const leaks = detectPrivateLeak(text, secretSnippets);
        if (leaks.length > 0) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            blockedByLeakGuard: true,
            summary: `Blocked by Private Leak Guard: public narration contains gm_only secret(s): ${leaks.join('; ')}`,
            warnings: leaks,
          };
        }

        const npc =
          typeof args.speakerNpcId === 'string' ? state.npcs[args.speakerNpcId] : undefined;
        const speakerName =
          (typeof args.speakerName === 'string' && args.speakerName.trim()) ||
          npc?.name ||
          'GM Narrator';
        const voiceProfileId =
          (typeof args.voiceProfileId === 'string' && args.voiceProfileId.trim()) ||
          npc?.voiceProfileId ||
          'gm-narrator';
        const publicChannel =
          Object.values(state.channels).find((c) => c.kind === 'public') ??
          Object.values(state.channels)[0];
        const channelId = publicChannel?.id ?? 'chan-public';

        this.port.dispatchCommand(
          campaignId,
          'message.post',
          {
            messageId: makeId('msg'),
            channelId,
            senderName: speakerName,
            senderActorId: npc?.actorId ?? null,
            body: text,
            visibility: 'party',
          },
          'ai-narrate',
        );

        if (args.speakAloud !== false) {
          this.port.broadcastSignal(campaignId, {
            kind: 'tts_speak',
            speaker: speakerName,
            text,
            profileId: voiceProfileId,
            visibility: 'party',
          });
        }

        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `${speakerName} narrated publicly (${voiceProfileId}).`,
          data: { channelId, speakerName, voiceProfileId },
        };
      }

      case 'whisper_to_actor': {
        const actorId = String(args.actorId ?? '');
        const senderName = String(args.senderName ?? 'Whisper');
        const text = String(args.text ?? '').trim();
        if (!actorId || !text) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'actorId and text are required.',
          };
        }
        const visibility: VisibilityScope = `actor:${actorId}`;
        let channel = Object.values(state.channels).find((c) => c.visibility === visibility);
        if (!channel) {
          const channelId = `chan-private-${actorId}`;
          const channelName =
            typeof args.channelName === 'string' && args.channelName.trim()
              ? args.channelName.trim()
              : `Whisper — ${senderName}`;
          this.port.dispatchCommand(
            campaignId,
            'channel.create',
            {
              channel: {
                id: channelId,
                campaignId,
                name: channelName,
                kind: 'relic',
                visibility,
              },
            },
            'ai-chan',
          );
          channel = { id: channelId, campaignId, name: channelName, kind: 'relic', visibility };
        }

        const voiceProfileId =
          typeof args.voiceProfileId === 'string' && args.voiceProfileId.trim()
            ? args.voiceProfileId.trim()
            : 'valerius-whisper';

        this.port.dispatchCommand(
          campaignId,
          'message.post',
          {
            messageId: makeId('msg-w'),
            channelId: channel.id,
            senderName,
            senderActorId: null,
            body: text,
            visibility,
          },
          'ai-whisper',
        );

        if (args.speakAloud !== false) {
          this.port.broadcastSignal(campaignId, {
            kind: 'tts_speak',
            speaker: senderName,
            text,
            profileId: voiceProfileId,
            visibility,
          });
        }

        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Private whisper sent to ${actorId} via "${channel.name}".`,
          data: { channelId: channel.id, visibility, voiceProfileId },
        };
      }

      case 'upsert_npc': {
        const id = String(args.id ?? makeId('npc'));
        const existing = state.npcs[id];
        const attitude =
          (args.attitude as NpcAttitude | undefined) ?? existing?.attitude ?? 'indifferent';
        this.port.dispatchCommand(
          campaignId,
          'npc.upsert',
          {
            npc: {
              id,
              campaignId,
              name: String(args.name ?? existing?.name ?? 'Unnamed NPC'),
              actorId: existing?.actorId ?? null,
              factionId: existing?.factionId ?? null,
              locationSiteId: existing?.locationSiteId ?? null,
              attitude,
              voiceProfileId:
                typeof args.voiceProfileId === 'string'
                  ? args.voiceProfileId
                  : (existing?.voiceProfileId ?? 'neutral-npc'),
              publicSummary:
                typeof args.publicSummary === 'string'
                  ? args.publicSummary
                  : (existing?.publicSummary ?? ''),
              gmSecrets:
                typeof args.gmSecrets === 'string' ? args.gmSecrets : (existing?.gmSecrets ?? ''),
              history: existing?.history ?? [],
              visibility: 'party',
            },
          },
          'ai-npc',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Upserted NPC "${String(args.name ?? id)}" (${attitude}).`,
          data: { id },
        };
      }

      case 'update_npc_attitude': {
        const npcId = String(args.npcId ?? '');
        const attitude = String(args.attitude ?? 'indifferent') as NpcAttitude;
        const note = typeof args.note === 'string' ? args.note : '';
        this.port.dispatchCommand(
          campaignId,
          'npc.update_attitude',
          { npcId, attitude, note, visibility: 'party' },
          'ai-npc-att',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Updated NPC "${npcId}" attitude to ${attitude}.`,
        };
      }

      case 'upsert_quest': {
        const id = String(args.id ?? makeId('quest'));
        const existing = state.quests[id];
        const status = (args.status as QuestStatus | undefined) ?? existing?.status ?? 'started';
        const rawObjectives = Array.isArray(args.objectives)
          ? (args.objectives as Array<Record<string, unknown>>).map((o, idx) => ({
              id: typeof o.id === 'string' ? o.id : `obj-${idx + 1}`,
              text: String(o.text ?? ''),
              completed: o.completed === true,
            }))
          : (existing?.objectives ?? []);
        this.port.dispatchCommand(
          campaignId,
          'quest.upsert',
          {
            quest: {
              id,
              campaignId,
              title: String(args.title ?? existing?.title ?? 'Quest'),
              status,
              summary: typeof args.summary === 'string' ? args.summary : (existing?.summary ?? ''),
              objectives: rawObjectives,
              linkedSiteId:
                typeof args.linkedSiteId === 'string'
                  ? args.linkedSiteId
                  : (existing?.linkedSiteId ?? null),
              linkedNpcIds: existing?.linkedNpcIds ?? [],
              visibility: 'party',
            },
          },
          'ai-quest',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Upserted quest "${String(args.title ?? id)}" (${status}).`,
          data: { id, status },
        };
      }

      case 'reveal_handout': {
        const id = String(args.id ?? makeId('handout'));
        this.port.dispatchCommand(
          campaignId,
          'journal.upsert',
          {
            entry: {
              id,
              campaignId,
              title: String(args.title ?? 'Handout'),
              kind:
                args.kind === 'note' || args.kind === 'lore' || args.kind === 'chronicle'
                  ? args.kind
                  : 'handout',
              content: String(args.content ?? ''),
              revealed: true,
              visibility: 'party',
              updatedAt: new Date().toISOString(),
            },
          },
          'ai-handout',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Revealed handout "${String(args.title)}".`,
          data: { id },
        };
      }

      case 'write_gm_note': {
        const id = makeId('gmnote');
        const title = String(args.title ?? 'GM Note');
        const content = String(args.content ?? '');
        this.port.dispatchCommand(
          campaignId,
          'journal.upsert',
          {
            entry: {
              id,
              campaignId,
              title,
              kind: 'note',
              content,
              revealed: false,
              visibility: 'gm_only',
              updatedAt: new Date().toISOString(),
            },
          },
          'ai-gmnote',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Recorded private GM note "${title}".`,
          data: { id },
        };
      }

      case 'forge_module': {
        const pkg = forgeModule(ForgeOptionsSchema.parse(args));
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Drafted ${pkg.title} · ${pkg.assets.length} entries for GM review.`,
          data: pkg,
        };
      }
      case 'search_campaign_memory': {
        const query = String(args.query ?? '').trim();
        if (!query) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: false,
            summary: 'Query is required for search_campaign_memory.',
          };
        }
        const hits = this.port.searchCampaignMemory
          ? this.port.searchCampaignMemory(campaignId, {
              query,
              entityType: typeof args.entityType === 'string' ? args.entityType : undefined,
              includeGmSecrets: args.includeGmSecrets !== false,
              limit: typeof args.limit === 'number' ? args.limit : 12,
            })
          : [];
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: false,
          summary: `Recalled ${hits.length} episodic memory match(es) for "${query}".`,
          data: hits,
        };
      }

      case 'compact_chapter': {
        if (!this.port.compactChapter) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: 'Chapter compaction service is unavailable.',
          };
        }
        const outcome = this.port.compactChapter(campaignId, {
          title: typeof args.title === 'string' ? args.title : undefined,
          fromSeq: typeof args.fromSeq === 'number' ? args.fromSeq : undefined,
          toSeq: typeof args.toSeq === 'number' ? args.toSeq : undefined,
          customSummary: typeof args.customSummary === 'string' ? args.customSummary : undefined,
        });
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Compacted ${outcome.eventsCompacted} event(s) into chapter archive (${outcome.indexedRows} memory entries indexed).`,
          data: outcome,
        };
      }

      case 'travel_to_hex': {
        const targetHexId = String(args.targetHexId ?? '');
        const toHex = state.atlasHexes[targetHexId];
        if (!toHex) {
          return {
            ok: false,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `Atlas hex not found: ${targetHexId}`,
          };
        }
        const lastStop =
          state.atlasRoutes.length > 0
            ? state.atlasRoutes[state.atlasRoutes.length - 1]
            : undefined;
        const fromHex = lastStop ? (state.atlasHexes[lastStop.siteId] ?? null) : null;
        const partyActors = Object.values(state.actors).filter((a) =>
          ['pc', 'companion', 'minion'].includes(a.kind),
        );
        const leadActor =
          (typeof args.leadActorId === 'string' ? state.actors[args.leadActorId] : null) ??
          partyActors.find((a) => a.kind === 'pc') ??
          null;
        const partySpeedFt =
          typeof args.partySpeedFt === 'number'
            ? args.partySpeedFt
            : partyActors.length > 0
              ? Math.max(...partyActors.map((a) => a.speedFt))
              : 30;

        const travel = resolveOverlandHexTravel({
          fromHex,
          toHex,
          hexMiles: typeof args.hexMiles === 'number' ? args.hexMiles : 12,
          partySpeedFt,
          forage: args.forage === true,
          leadActor,
        });

        this.port.dispatchCommand(
          campaignId,
          'atlas.upsert_hex',
          {
            movePartyHere: true,
            position: `${toHex.q},${toHex.r}`,
            hex: {
              ...toHex,
              surveyed: args.markSurveyed !== false ? true : toHex.surveyed,
              history: [...toHex.history, travel.summary],
            },
          },
          'ai-travel',
        );

        if (typeof args.advanceClockId === 'string' && state.factions[args.advanceClockId]) {
          this.port.dispatchCommand(
            campaignId,
            'faction.advance_clock',
            { clockId: args.advanceClockId, delta: 1 },
            'ai-travel-clk',
          );
        }

        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: travel.summary,
          ruleCitations: ['PF1e Core Rulebook — Overland Movement & Survival Foraging'],
          data: travel,
        };
      }

      case 'rest_party': {
        const hours = typeof args.hours === 'number' ? Math.max(1, Math.round(args.hours)) : 8;
        const restoreSpells = args.restoreSpells !== false;
        const restoreResources = args.restoreResources !== false;
        const note = typeof args.note === 'string' ? args.note : '';
        const res = this.port.dispatchCommand(
          campaignId,
          'party.rest',
          { hours, restoreSpells, restoreResources, note },
          'ai-rest',
        );
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: res.event.uiAttention?.summary ?? `Party rested for ${hours} hours.`,
          ruleCitations: ['PF1e Core Rulebook — Natural Healing & Rest'],
          data: { hours, restoreSpells, restoreResources },
        };
      }

      case 'advance_faction_clock': {
        const clockId = String(args.clockId ?? '');
        const existing = state.factions[clockId];
        const delta = typeof args.delta === 'number' ? Math.round(args.delta) : 1;
        if (!existing) {
          const factionName = String(args.factionName ?? 'Unknown Faction');
          const title = String(args.title ?? 'Faction Clock');
          const totalSegments =
            typeof args.totalSegments === 'number'
              ? Math.max(2, Math.round(args.totalSegments))
              : 6;
          const visibility = args.visibility === 'party' ? 'party' : 'gm_only';
          this.port.dispatchCommand(
            campaignId,
            'faction.upsert_clock',
            {
              clock: {
                id: clockId,
                campaignId,
                factionName,
                title,
                filledSegments: Math.max(0, Math.min(totalSegments, delta)),
                totalSegments,
                visibility,
              },
            },
            'ai-clock-new',
          );
          return {
            ok: true,
            toolName: descriptor.name,
            mutatesState: true,
            summary: `Created faction clock "${factionName}: ${title}" (${Math.max(0, delta)}/${totalSegments}).`,
          };
        }

        const res = this.port.dispatchCommand(
          campaignId,
          'faction.advance_clock',
          { clockId, delta },
          'ai-clock',
        );
        const updated = res.state.factions[clockId];
        return {
          ok: true,
          toolName: descriptor.name,
          mutatesState: true,
          summary: `Faction clock "${updated?.title ?? clockId}" is now ${updated?.filledSegments ?? 0}/${updated?.totalSegments ?? existing.totalSegments}.`,
          data: updated,
        };
      }

      default:
        return {
          ok: false,
          toolName: descriptor.name,
          mutatesState: descriptor.mutatesState,
          summary: `Tool "${descriptor.name}" is not implemented.`,
        };
    }
  }
}
