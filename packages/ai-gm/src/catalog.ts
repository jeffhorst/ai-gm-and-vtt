import { OPENAI_VOICES } from '@aigm/domain';
import type { AiGmToolDescriptor } from './tools.js';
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
      'Record a skill check. Sense Motive is private and requires method, subjectId, situationId and reason instead of dc. Skip ordinary dialogue. One hunch after observedMinutes >= 1 per NPC/situation. For each actual bluff supply attemptId and NPC sheet or established bluffBonus, plus applicable bluffAdjustment.',
    mutatesState: true,
    inputSchema: {
      type: 'object',
      properties: {
        actorId: { type: 'string' },
        skillName: { type: 'string' },
        dc: { type: 'number' },
        method: {
          type: 'string',
          enum: ['hunch', 'bluff', 'enchantment', 'domination', 'secret_message'],
        },
        subjectId: {
          type: 'string',
          description: 'Stable actor or dossier ID, otherwise a consistent NPC key',
        },
        situationId: { type: 'string', description: 'Reuse until circumstances materially change' },
        reason: {
          type: 'string',
          description: 'Private trigger and justification for any modifiers',
        },
        observedMinutes: { type: 'number' },
        attemptId: { type: 'string', description: 'Stable unique ID per distinct Bluff attempt' },
        bluffBonus: {
          type: 'integer',
          description: 'Established base bonus only for an NPC without an actor sheet',
        },
        bluffAdjustment: { type: 'integer', description: 'Net situational modifier to Bluff' },
        missingFacts: {
          type: 'integer',
          description: 'Missing pieces of information for secret_message',
        },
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
        damageReduction: { type: 'integer', minimum: 0 },
        seed: { type: 'integer' },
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
    name: 'manage_gear',
    category: 'mechanics',
    description:
      'Apply public Table Chat transactions atomically, one command per line. Use party-visible character names/IDs or Party. Quote multiword names. /coin OWNER +/-5gp, /pay FROM TO 2sp, /give OWNER ITEM [qty] [lb=1 gp=2 charges=3 magic], /buy or /sell OWNER ITEM UNITPRICE [qty] (buy accepts lb=), /transfer FROM TO ITEM [container] moves stack, /store OWNER ITEM [container], /equip OWNER ITEM [slot], /unequip OWNER ITEM, /consume or /remove OWNER ITEM [qty]. Use whole pp/gp/sp/cp. Check inspect_party_gear first. Never repeat completed player transactions.',
    mutatesState: true,
    inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] },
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
      'Map party-known features described in play. Preserve existing notes and add “Road to Oakhaven.” with the exact adjacent site name for each road. Move the party only on travel.',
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
        speakerNpcId: { type: 'string' },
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
        openaiVoice: {
          type: 'string',
          enum: [...OPENAI_VOICES],
          description: 'Choose a distinct voice on first meeting. Preserve existing assignments.',
        },
        actingDirection: {
          type: 'string',
          maxLength: 450,
          description:
            'Public delivery notes only. Describe tone, pace, accent and expression without secrets.',
        },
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
        actorIds: { type: 'array', items: { type: 'string' } },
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
