import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Actor, CampaignState } from '@aigm/domain';
import { monsterBlueprintToActor } from '@aigm/rules-pf1e';
import { importHeroLabPor } from '@aigm/rules-pf1e/por';
import type { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';
import type { CommandEngine } from '../engine/command-engine.js';

export interface SeedDemoResult {
  readonly campaignId: string;
  readonly sceneId: string;
  readonly dexterActorId: string;
  readonly horseActorId: string | null;
  readonly state: CampaignState;
}

function findRepoRoot(): string {
  const candidates = [
    process.cwd(),
    resolve(process.cwd(), '../..'),
    resolve(import.meta.dirname, '../../../..'),
  ];
  for (const dir of candidates) {
    if (existsSync(resolve(dir, 'Dexter1.por'))) return dir;
  }
  return process.cwd();
}

function buildFallbackBandit(campaignId: string, id: string, name: string, hidden = false): Actor {
  return {
    id,
    campaignId,
    name,
    kind: 'monster',
    ownerActorId: null,
    race: 'human',
    alignment: 'NE',
    classSummary: 'Warrior 1 (CR 1/2)',
    level: 1,
    size: 'Medium',
    visionMode: 'normal',
    darkvisionFt: 0,
    speedFt: 30,
    hpCurrent: 9,
    hpMax: 9,
    ac: { normal: 14, touch: 11, flatFooted: 13 },
    saves: { fort: 3, ref: 1, will: 0, notes: [] },
    bab: 1,
    cmb: 2,
    cmd: 13,
    initiativeMod: 1,
    casterLevel: 0,
    concentrationMod: 0,
    abilities: { str: 13, dex: 12, con: 12, int: 10, wis: 10, cha: 8 },
    attacks: [
      {
        id: `${id}-atk-sword`,
        name: 'Shortsword',
        kind: 'melee',
        attackBonus: '+2',
        damage: '1d6+1',
        crit: '19-20/x2',
        damageType: 'P',
      },
      {
        id: `${id}-atk-bow`,
        name: 'Shortbow',
        kind: 'ranged',
        attackBonus: '+2',
        damage: '1d6',
        crit: '20/x3',
        damageType: 'P',
      },
    ],
    skills: [],
    feats: ['Power Attack'],
    traits: [],
    languages: ['Common'],
    specialAbilities: [],
    oppositionSchools: [],
    spellsPrepared: [],
    spellsKnown: [],
    trackedResources: [],
    conditions: [],
    currency: { pp: 0, gp: 4, sp: 0, cp: 0 },
    bio: 'Voss road brigand lurking along the river-valley trade road.',
    avatarAssetId: null,
    visibility: hidden ? 'gm_only' : 'party',
  };
}

/**
 * Seeds a complete, playable "Roadside Ambush + Provincial Hex" demo campaign featuring
 * Dexter Nightshade, his light horse, Compendium monsters, PF1e campfire lighting,
 * a secret ambush door, linked Atlas hexes & quests, voiced NPCs, a pending loot drop,
 * and a private Pale Signet whisper from Lord Valerius.
 */
export function seedRoadsideAmbushDemo(params: {
  engine: CommandEngine;
  compendium: Pf1eCompendiumService;
  ownerUserId: string;
  campaignId?: string;
}): SeedDemoResult {
  const { engine, compendium, ownerUserId, campaignId = 'camp-roadside-ambush' } = params;
  const repoRoot = findRepoRoot();
  const nowIso = new Date().toISOString();
  const issuedBy = { userId: ownerUserId, role: 'gm' as const, actorId: null };

  // Recreate cleanly if it already exists
  const existing = engine.listCampaigns().some((c) => c.id === campaignId);
  if (existing) {
    const emptyState = engine.getCampaignState(campaignId, {
      userId: ownerUserId,
      role: 'gm',
      actorIds: [],
    });
    const dexter = Object.values(emptyState.actors).find((a) => a.kind === 'pc');
    const horse = Object.values(emptyState.actors).find((a) => a.kind === 'minion');
    if (dexter && emptyState.campaign.activeSceneId) {
      return {
        campaignId,
        sceneId: emptyState.campaign.activeSceneId,
        dexterActorId: dexter.id,
        horseActorId: horse?.id ?? null,
        state: emptyState,
      };
    }
  } else {
    engine.createCampaign({
      id: campaignId,
      name: 'The Ashes of House Nightshade — Roadside Ambush',
      ownerUserId,
    });
  }

  const dispatch = (opSuffix: string, type: string, payload: Record<string, unknown>) =>
    engine.dispatch(
      {
        commandId: `cmd-${randomUUID().slice(0, 10)}`,
        opId: `seed-demo-${campaignId}-${opSuffix}`,
        campaignId,
        type,
        payload,
        issuedBy,
        issuedAt: nowIso,
      },
      'seed',
    );

  // 1. Import Dexter1.por + dexter_avatar.jpg + dexter_background.txt
  const porPath = resolve(repoRoot, 'Dexter1.por');
  const avatarPath = resolve(repoRoot, 'dexter_avatar.jpg');
  const bgPath = resolve(repoRoot, 'dexter_background.txt');

  let avatarAssetId: string | null = null;
  if (existsSync(avatarPath)) {
    const saved = engine.saveMapAsset({
      id: `asset-dexter-${campaignId}`,
      campaignId,
      name: 'dexter_avatar.jpg',
      mimeType: 'image/jpeg',
      bytes: readFileSync(avatarPath),
    });
    avatarAssetId = saved.id;
  }

  const bundle = importHeroLabPor({
    porBytes: readFileSync(porPath),
    campaignId,
    avatarAssetId,
    backgroundText: existsSync(bgPath) ? readFileSync(bgPath, 'utf8') : '',
  });

  engine.importPorBundle({
    campaignId,
    bundle,
    userId: ownerUserId,
    opPrefix: `seed-dexter-${campaignId}`,
  });

  const dexterId = bundle.primaryActor.id;
  const horseId = bundle.minions[0]?.id ?? null;

  // Put Dexter's potions cleanly in his Bandolier & rations in Bag of Holding I for instant UX testing
  const boh = bundle.containers.find((c) => c.name.toLowerCase().includes('bag of holding'));
  const bandolier = bundle.containers.find((c) => c.name.toLowerCase().includes('bandolier'));
  const potionItem = bundle.items.find((i) => i.name.toLowerCase().includes('potion'));
  const rationsItem = bundle.items.find((i) => i.name.toLowerCase().includes('trail rations'));
  if (bandolier && potionItem) {
    dispatch('pack-potion', 'inventory.transfer_item', {
      itemId: potionItem.id,
      targetOwnerActorId: dexterId,
      targetContainerId: bandolier.id,
    });
  }
  if (boh && rationsItem) {
    dispatch('pack-rations', 'inventory.transfer_item', {
      itemId: rationsItem.id,
      targetOwnerActorId: dexterId,
      targetContainerId: boh.id,
    });
  }

  // 2. Spawn 3 Compendium foes (2 visible + 1 hidden ambush scout)
  const goblinBp = compendium.getParsedMonsterBlueprint(
    'bestiary/monster-listings/humanoids/goblin',
  );
  const banditBp = compendium.getParsedMonsterBlueprint(
    'bestiary/npc-s/npcs-cr-0/bandit-human-warrior-2',
  );

  const foe1 = banditBp
    ? {
        ...monsterBlueprintToActor(banditBp, {
          campaignId,
          actorId: 'actor-bandit-marek',
          visibility: 'party',
        }),
        name: 'Bandit Captain Marek',
      }
    : buildFallbackBandit(campaignId, 'actor-bandit-marek', 'Bandit Captain Marek', false);

  const foe2 = goblinBp
    ? {
        ...monsterBlueprintToActor(goblinBp, {
          campaignId,
          actorId: 'actor-goblin-raider',
          visibility: 'party',
        }),
        name: 'Goblin Raider',
      }
    : buildFallbackBandit(campaignId, 'actor-goblin-raider', 'Goblin Raider', false);

  const foe3Hidden = goblinBp
    ? {
        ...monsterBlueprintToActor(goblinBp, {
          campaignId,
          actorId: 'actor-goblin-ambusher',
          visibility: 'gm_only',
        }),
        name: 'Hidden Ambush Scout',
      }
    : buildFallbackBandit(campaignId, 'actor-goblin-ambusher', 'Hidden Ambush Scout', true);

  dispatch('foe-1', 'actor.upsert', { actor: foe1 });
  dispatch('foe-2', 'actor.upsert', { actor: foe2 });
  dispatch('foe-3', 'actor.upsert', { actor: foe3Hidden });

  // 3. Create 2D Tactical Scene: River Road Ambush
  const sceneId = 'scene-roadside-ambush';
  dispatch('scene-ambush', 'scene.upsert', {
    activate: true,
    scene: {
      id: sceneId,
      campaignId,
      name: 'River Road Ambush',
      mapAssetId: null,
      widthPx: 1260,
      heightPx: 840,
      grid: {
        type: 'square',
        cellSizePx: 70,
        offsetX: 0,
        offsetY: 0,
        feetPerCell: 5,
        diagonalRule: '5-10-5',
        visible: true,
        color: '#94a3b8',
        opacity: 0.25,
      },
      ambientLight: 'dim',
      lightingEnabled: true,
      fogEnabled: true,
      fogOps: [],
      walls: [
        // Ruined roadside tollhouse walls
        {
          id: 'w-north',
          type: 'wall',
          x1: 420,
          y1: 140,
          x2: 840,
          y2: 140,
          open: false,
          locked: false,
          secret: false,
          revealed: true,
        },
        {
          id: 'w-west',
          type: 'wall',
          x1: 420,
          y1: 140,
          x2: 420,
          y2: 420,
          open: false,
          locked: false,
          secret: false,
          revealed: true,
        },
        {
          id: 'w-east',
          type: 'wall',
          x1: 840,
          y1: 140,
          x2: 840,
          y2: 420,
          open: false,
          locked: false,
          secret: false,
          revealed: true,
        },
        {
          id: 'w-south-l',
          type: 'wall',
          x1: 420,
          y1: 420,
          x2: 560,
          y2: 420,
          open: false,
          locked: false,
          secret: false,
          revealed: true,
        },
        {
          id: 'd-front',
          type: 'door',
          x1: 560,
          y1: 420,
          x2: 630,
          y2: 420,
          open: false,
          locked: false,
          secret: false,
          revealed: true,
        },
        {
          id: 'w-south-r',
          type: 'wall',
          x1: 630,
          y1: 420,
          x2: 840,
          y2: 420,
          open: false,
          locked: false,
          secret: false,
          revealed: true,
        },
        // Unrevealed secret ambush hatch on the eastern wall (disguised as wall in Player View!)
        {
          id: 'd-secret-ambush',
          type: 'door',
          x1: 840,
          y1: 210,
          x2: 840,
          y2: 280,
          open: false,
          locked: false,
          secret: true,
          revealed: false,
        },
      ],
      lights: [
        {
          id: 'light-campfire',
          name: 'Roadside Campfire (Torch)',
          kind: 'mundane',
          spellLevel: 0,
          x: 315,
          y: 525,
          attachedTokenId: null,
          enabled: true,
          innerRadiusFt: 20,
          outerRadiusFt: 40,
          color: '#ffb347',
        },
        {
          id: 'light-tollhouse',
          name: 'Hooded Lantern',
          kind: 'mundane',
          spellLevel: 0,
          x: 630,
          y: 280,
          attachedTokenId: null,
          enabled: true,
          innerRadiusFt: 30,
          outerRadiusFt: 60,
          color: '#ffd166',
        },
      ],
      paintAnnotations: [],
      pins: [
        {
          id: 'pin-ambush-cart',
          label: 'Overturned Nightshade Cart',
          x: 630,
          y: 525,
          icon: 'quest',
          notes: 'Splintered wheel bearing the crest of House Nightshade.',
          linkedQuestId: 'quest-ambush-clues',
          linkedNpcId: 'npc-marek',
          linkedSceneId: null,
          visibility: 'party',
        },
      ],
    },
  });

  // 4. Place Tokens on Map
  dispatch('tok-dexter', 'token.spawn', {
    token: {
      id: 'tok-dexter',
      sceneId,
      actorId: dexterId,
      label: 'Dexter Nightshade',
      x: 245,
      y: 525,
      elevationFt: 0,
      sizeSquares: 1,
      rotationDeg: 0,
      playerControl: true,
      visibility: 'party',
    },
  });
  if (horseId) {
    dispatch('tok-horse', 'token.spawn', {
      token: {
        id: 'tok-horse',
        sceneId,
        actorId: horseId,
        label: 'Horse, light',
        x: 175,
        y: 595,
        elevationFt: 0,
        sizeSquares: 2,
        rotationDeg: 0,
        playerControl: true,
        visibility: 'party',
      },
    });
  }
  dispatch('tok-marek', 'token.spawn', {
    token: {
      id: 'tok-marek',
      sceneId,
      actorId: foe1.id,
      label: 'Bandit Captain Marek',
      x: 630,
      y: 315,
      elevationFt: 0,
      sizeSquares: 1,
      rotationDeg: 180,
      playerControl: false,
      visibility: 'party',
    },
  });
  dispatch('tok-goblin', 'token.spawn', {
    token: {
      id: 'tok-goblin',
      sceneId,
      actorId: foe2.id,
      label: 'Goblin Raider',
      x: 525,
      y: 525,
      elevationFt: 0,
      sizeSquares: 1,
      rotationDeg: 270,
      playerControl: false,
      visibility: 'party',
    },
  });
  dispatch('tok-hidden', 'token.spawn', {
    token: {
      id: 'tok-hidden',
      sceneId,
      actorId: foe3Hidden.id,
      label: 'Hidden Ambush Scout',
      x: 945,
      y: 245,
      elevationFt: 0,
      sizeSquares: 1,
      rotationDeg: 270,
      playerControl: false,
      visibility: 'gm_only',
    },
  });

  // 5. Provincial Hex Atlas Sites + Travel Route
  dispatch('hex-hall', 'atlas.upsert_hex', {
    movePartyHere: true,
    position: 'Blackened gates of Nightshade Hall',
    hex: {
      id: 'hex-nightshade-hall',
      campaignId,
      name: 'Nightshade Hall Ruins',
      q: 0,
      r: 0,
      terrain: 'Hills',
      icon: 'ruin',
      surveyed: true,
      linkedSceneId: null,
      notes: 'Ancestral seat reduced to ash by Governor Hadrian Voss.',
      history: ['Dexter escaped into the rain-drenched ravine with Old Bram’s satchel.'],
      visibility: 'party',
    },
  });
  dispatch('hex-ambush', 'atlas.upsert_hex', {
    movePartyHere: true,
    position: 'Old tollhouse along the River Road',
    hex: {
      id: 'hex-river-road',
      campaignId,
      name: 'River Road Tollhouse',
      q: 1,
      r: 0,
      terrain: 'Plains',
      icon: 'camp',
      surveyed: false,
      linkedSceneId: sceneId,
      notes: 'Brigands and provincial bounty hunters watch this bridge.',
      history: ['Spotted campfire smoke near an overturned cart at twilight.'],
      visibility: 'party',
    },
  });
  dispatch('hex-oakhaven', 'atlas.upsert_hex', {
    movePartyHere: false,
    hex: {
      id: 'hex-oakhaven',
      campaignId,
      name: 'Oakhaven Market',
      q: 1,
      r: -1,
      terrain: 'Forest',
      icon: 'town',
      surveyed: false,
      linkedSceneId: null,
      notes: 'Rumored haven for disgraced clerks and quiet informants.',
      history: [],
      visibility: 'party',
    },
  });

  // 6. NPC Dossiers (adding Marek to the scene alongside imported Voss & Old Bram)
  dispatch('npc-marek', 'npc.upsert', {
    npc: {
      id: 'npc-marek',
      campaignId,
      name: 'Bandit Captain Marek',
      actorId: foe1.id,
      factionId: 'voss-bounty-ring',
      locationSiteId: 'hex-river-road',
      attitude: 'hostile',
      voiceProfileId: 'gruff-brigand',
      publicSummary: 'Scarred mercenary captain holding the ruined tollhouse with goblin scouts.',
      gmSecrets:
        'Carries a wax-sealed bounty writ signed by Governor Voss offering 500 gp for Dexter alive or dead.',
      history: [
        {
          id: 'hist-marek-1',
          text: 'Spotted blocking the River Road tollhouse.',
          visibility: 'party',
          occurredAt: nowIso,
        },
      ],
      visibility: 'party',
    },
  });

  // 7. Quests linked to Atlas hexes & NPCs
  dispatch('quest-voss', 'quest.upsert', {
    quest: {
      id: 'quest-ruin-voss',
      campaignId,
      title: 'The Architectural Ruin of Governor Voss',
      status: 'started',
      summary:
        'Grow in arcane mastery, dismantle Voss’s political empire, and reclaim House Nightshade’s legacy.',
      objectives: [
        {
          id: 'obj-1',
          text: 'Evade provincial bounty patrols along the River Road',
          completed: false,
        },
        {
          id: 'obj-2',
          text: 'Seek information in Oakhaven about the clerk who leaked Voss’s treason',
          completed: false,
        },
      ],
      linkedSiteId: 'hex-nightshade-hall',
      linkedNpcIds: ['npc-governor-hadrian-voss', 'npc-old-bram'],
      visibility: 'party',
    },
  });
  dispatch('quest-ambush', 'quest.upsert', {
    quest: {
      id: 'quest-ambush-clues',
      campaignId,
      title: 'Tollhouse Ambush',
      status: 'started',
      summary:
        'Clear or bypass Bandit Captain Marek’s tollhouse blockade and inspect the overturned Nightshade cart.',
      objectives: [
        { id: 'obj-a1', text: 'Deal with Marek and his raiders', completed: false },
        { id: 'obj-a2', text: 'Recover any documents from the tollhouse', completed: false },
      ],
      linkedSiteId: 'hex-river-road',
      linkedNpcIds: ['npc-marek'],
      visibility: 'party',
    },
  });

  // 8. Pending Encounter Loot Drop
  dispatch('loot-satchel', 'loot.create_drop', {
    drop: {
      id: 'loot-ambush-satchel',
      campaignId,
      sceneId,
      title: 'Roadside Ambush Satchel',
      currency: { pp: 0, gp: 18, sp: 5, cp: 0 },
      items: [
        {
          id: 'loot-item-scroll',
          name: 'Scroll of Ray of Enfeeblement',
          ownerActorId: null,
          containerId: null,
          equippedSlot: null,
          quantity: 1,
          charges: null,
          maxCharges: null,
          weightEachLb: 0,
          valueGp: 25,
          identified: false,
          isMagic: true,
          compendiumSlug: 'magic/all-spells/r/ray-of-enfeeblement',
          notes: 'DC 16 Spellcraft to identify.',
        },
        {
          id: 'loot-item-clw',
          name: 'Potion of Cure Light Wounds',
          ownerActorId: null,
          containerId: null,
          equippedSlot: null,
          quantity: 1,
          charges: null,
          maxCharges: null,
          weightEachLb: 0,
          valueGp: 50,
          identified: true,
          isMagic: true,
          compendiumSlug: null,
          notes: '',
        },
      ],
      claimed: false,
      visibility: 'party',
      createdAt: nowIso,
    },
  });

  // 9. Opening Narration + Private Pale Signet Whisper
  dispatch('msg-opening', 'message.post', {
    messageId: 'msg-demo-open',
    channelId: 'chan-public',
    senderName: 'GM Narrator',
    senderActorId: null,
    body: 'Cold drizzle hisses against a roadside campfire ahead. Beyond an overturned cart bearing the Nightshade crest, armed silhouettes watch from the ruined tollhouse.',
  });

  const relicChannel = bundle.starterChannels[0];
  if (relicChannel) {
    dispatch('msg-valerius', 'message.post', {
      messageId: 'msg-demo-valerius',
      channelId: relicChannel.id,
      senderName: 'Lord Valerius Nightshade',
      senderActorId: null,
      body: 'Mercenaries on our ancestral road, grandson. Do not waste steel when fear will break their spines.',
    });
  }

  // 10. Initial Faction Clock & Revealed Lore Handout
  dispatch('clock-voss-patrols', 'faction.upsert_clock', {
    clock: {
      id: 'clock-voss-patrols',
      campaignId,
      factionName: 'Governor Voss Bounty Network',
      title: 'Provincial Patrol Dragnet',
      filledSegments: 2,
      totalSegments: 6,
      visibility: 'gm_only',
    },
  });

  dispatch('journal-writ', 'journal.upsert', {
    entry: {
      id: 'journal-nightshade-writ',
      campaignId,
      title: 'Nightshade Estate Writ of Seizure',
      kind: 'handout',
      content:
        'By decree of Governor Hadrian Voss, the ancestral holdings of House Nightshade stand forfeit to the province pending inquiry into the late Lord Aldous Nightshade.',
      revealed: true,
      visibility: 'party',
      updatedAt: nowIso,
    },
  });

  const finalState = engine.getCampaignState(campaignId, {
    userId: ownerUserId,
    role: 'gm',
    actorIds: [],
  });

  return {
    campaignId,
    sceneId,
    dexterActorId: dexterId,
    horseActorId: horseId,
    state: finalState,
  };
}
