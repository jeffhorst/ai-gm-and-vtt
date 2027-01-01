import { z } from 'zod';
import {
  ActiveConditionSchema,
  ActorSchema,
  type AttackEntry,
  ChapterSummarySchema,
  CombatantSchema,
  ContainerSchema,
  CurrencyPurseSchema,
  FactionClockSchema,
  InventoryItemSchema,
  JournalEntrySchema,
  LootDropSchema,
  MessageChannelSchema,
  NpcAttitudeSchema,
  NpcDossierSchema,
  QuestSchema,
  TokenSchema,
} from './entities.js';
import type { CommandEnvelope, DomainEvent } from './events.js';
import { FeatureChangeSchema, changeFeature } from './features.js';
import { runGearLine, setGearQuantity, spendCopper } from './gear.js';
import {
  EntityIdSchema,
  type UiAttention,
  type VisibilityScope,
  VisibilityScopeSchema,
} from './ids.js';
import { ModuleImportSchema, installModule } from './module.js';
import {
  AtlasHexSiteSchema,
  EncounterBlueprintSchema,
  FogOpSchema,
  LightSourceSchema,
  MapPinSchema,
  PaintAnnotationSchema,
  Scene2DSchema,
  WallSegmentSchema,
} from './scene.js';
import type { CampaignState } from './state.js';
import { canViewerSee, controlsActor, intersectScope } from './visibility.js';
import { SpeechSchema, castNpc } from './voices.js';
import { captureOpeningWealth, wealthTriggers } from './wealth.js';

export const CommandPayloadSchemas = {
  'module.import': ModuleImportSchema,
  'scene.activate': z.object({ sceneId: EntityIdSchema }),
  'scene.upsert': z.object({
    placeParty: z.boolean().default(false),
    scene: Scene2DSchema,
    activate: z.boolean().default(false),
  }),
  'scene.upsert_wall': z.object({
    sceneId: EntityIdSchema,
    wall: WallSegmentSchema,
  }),
  'scene.toggle_door': z.object({
    sceneId: EntityIdSchema,
    wallId: EntityIdSchema,
    open: z.boolean().optional(),
    revealed: z.boolean().optional(),
  }),
  'scene.upsert_light': z.object({
    sceneId: EntityIdSchema,
    light: LightSourceSchema,
  }),
  'scene.add_fog_op': z.object({
    sceneId: EntityIdSchema,
    op: FogOpSchema,
  }),
  'scene.add_paint': z.object({
    sceneId: EntityIdSchema,
    annotation: PaintAnnotationSchema,
  }),
  'scene.upsert_pin': z.object({
    sceneId: EntityIdSchema,
    pin: MapPinSchema,
  }),
  'blueprint.save': z.object({
    blueprint: EncounterBlueprintSchema,
  }),
  'blueprint.apply': z.object({
    blueprintId: EntityIdSchema,
    sceneId: EntityIdSchema,
    sceneName: z.string().min(1),
    activate: z.boolean().default(true),
  }),
  'atlas.upsert_hex': z.object({
    hex: AtlasHexSiteSchema,
    movePartyHere: z.boolean().default(false),
    position: z.string().default(''),
  }),
  'actor.upsert': z.object({
    actor: ActorSchema,
  }),
  'actor.set_hp': z.object({
    actorId: EntityIdSchema,
    field: z.enum(['hpCurrent', 'hpTemp']),
    value: z.number().int().safe(),
  }),
  'actor.modify_hp': z.object({
    actorId: EntityIdSchema,
    delta: z.number().int(),
    reason: z.string().default(''),
  }),
  'actor.set_bio': z.object({ actorId: EntityIdSchema, bio: z.string() }),
  'actor.change_feature': FeatureChangeSchema,
  'actor.spend_resource': z.object({
    actorId: EntityIdSchema,
    resourceId: EntityIdSchema,
    delta: z.number().int(),
  }),
  'actor.add_condition': z.object({
    actorId: EntityIdSchema,
    condition: ActiveConditionSchema,
  }),
  'actor.remove_condition': z.object({
    actorId: EntityIdSchema,
    conditionId: EntityIdSchema,
  }),
  'token.spawn': z.object({
    token: TokenSchema,
  }),
  'token.move': z.object({
    tokenId: EntityIdSchema,
    x: z.number(),
    y: z.number(),
    elevationFt: z.number().optional(),
  }),
  'token.update_visibility': z.object({
    tokenId: EntityIdSchema,
    visibility: VisibilityScopeSchema,
  }),
  'token.remove': z.object({
    tokenId: EntityIdSchema,
  }),
  'inventory.upsert_container': z.object({
    container: ContainerSchema,
  }),
  'inventory.upsert_item': z.object({
    item: InventoryItemSchema,
  }),
  'inventory.command': z.object({
    text: z.string().trim().min(1).max(2000),
    defaultActorId: EntityIdSchema.optional(),
  }),
  'inventory.purchase_item': z.object({ item: InventoryItemSchema }),
  'inventory.equip_item': z.object({
    itemId: EntityIdSchema,
    equippedSlot: z.string().min(1),
  }),
  'inventory.unequip_item': z.object({
    itemId: EntityIdSchema,
  }),
  'inventory.transfer_item': z.object({
    itemId: EntityIdSchema,
    targetOwnerActorId: EntityIdSchema.nullable(),
    targetContainerId: EntityIdSchema.nullable().default(null),
  }),
  'inventory.consume_item': z.object({
    itemId: EntityIdSchema,
    amount: z.number().int().positive().default(1),
  }),
  'inventory.adjust_quantity': z.object({
    itemId: EntityIdSchema,
    delta: z.union([z.literal(-1), z.literal(1)]),
  }),
  'inventory.remove_item': z.object({
    itemId: EntityIdSchema,
    expectedQuantity: z.number().int().nonnegative(),
  }),
  'loot.create_drop': z.object({
    drop: LootDropSchema,
  }),
  'loot.claim_item': z.object({
    dropId: EntityIdSchema,
    itemId: EntityIdSchema,
    targetOwnerActorId: EntityIdSchema.nullable(),
    targetContainerId: EntityIdSchema.nullable().default(null),
  }),
  'loot.claim_currency': z.object({
    dropId: EntityIdSchema,
    targetActorId: EntityIdSchema.nullable().default(null),
    amount: CurrencyPurseSchema.optional(),
  }),
  'npc.upsert': z.object({
    npc: NpcDossierSchema,
  }),
  'npc.update_attitude': z.object({
    npcId: EntityIdSchema,
    attitude: NpcAttitudeSchema,
    note: z.string().default(''),
    visibility: VisibilityScopeSchema.default('party'),
  }),
  'quest.upsert': z.object({
    quest: QuestSchema,
  }),
  'faction.upsert_clock': z.object({
    clock: FactionClockSchema,
  }),
  'faction.advance_clock': z.object({
    clockId: EntityIdSchema,
    delta: z.number().int(),
  }),
  'combat.start': z.object({
    combatId: EntityIdSchema,
    sceneId: EntityIdSchema,
    combatants: z.array(CombatantSchema).min(1),
  }),
  'combat.advance_turn': z.object({
    combatId: EntityIdSchema,
  }),
  'combat.end': z.object({
    combatId: EntityIdSchema,
  }),
  'journal.upsert': z.object({
    entry: JournalEntrySchema,
  }),
  'journal.delete': z.object({
    journalId: EntityIdSchema,
  }),
  'channel.create': z.object({
    channel: MessageChannelSchema,
  }),
  'message.post': z.object({
    speech: SpeechSchema.optional(),
    messageId: EntityIdSchema,
    channelId: EntityIdSchema,
    senderName: z.string().min(1),
    senderActorId: EntityIdSchema.nullable().default(null),
    body: z.string().min(1),
    visibility: VisibilityScopeSchema.optional(),
  }),
  'actor.consume_spell_slot': z.object({
    actorId: EntityIdSchema,
    spellName: z.string().min(1),
    slotCost: z.number().int().positive().default(1),
  }),
  'actor.set_conditions': z.object({
    actorId: EntityIdSchema,
    conditions: z.array(ActiveConditionSchema),
  }),
  'rules.record_roll': z.object({
    attackId: EntityIdSchema.optional(),
    label: z.string().min(1),
    actorId: EntityIdSchema.nullable().default(null),
    mode: z.enum(['digital', 'physical']).default('digital'),
    expression: z.string().min(1),
    total: z.number().int(),
    dc: z.number().int().nullable().default(null),
    success: z.boolean().nullable().default(null),
    summary: z.string().min(1),
    details: z.record(z.unknown()).default({}),
    visibility: VisibilityScopeSchema.default('party'),
  }),
  'chapter.compact': z.object({
    chapter: ChapterSummarySchema,
  }),
  'party.rest': z.object({
    hours: z.number().int().min(1).max(72).default(8),
    restoreSpells: z.boolean().default(true),
    restoreResources: z.boolean().default(true),
    actorIds: z.array(EntityIdSchema).optional(),
    note: z.string().default(''),
  }),
} as const;

export type SupportedCommandType = keyof typeof CommandPayloadSchemas;

export function ammunitionForAttack(state: CampaignState, actorId: string, attack: AttackEntry) {
  const ammo = attack.ammunition;
  if (!ammo) return null;
  const stacks = Object.values(state.items).filter(
    (item) =>
      item.ownerActorId === actorId &&
      item.quantity > 0 &&
      item.name.trim().toLowerCase() === ammo.name.toLowerCase(),
  );
  const stack = stacks.find((item) => item.containerId === ammo.preferredContainerId) ?? stacks[0];
  if (!stack) throw new Error(`Out of ammunition for ${attack.name}. Need ${ammo.name}.`);
  return stack;
}

export interface TransitionResult {
  readonly nextState: CampaignState;
  readonly event: DomainEvent;
}

const PLAYER_ALLOWED_COMMANDS = new Set<string>([
  'actor.set_hp',
  'actor.modify_hp',
  'token.move',
  'actor.spend_resource',
  'actor.set_bio',
  'actor.change_feature',
  'actor.consume_spell_slot',
  'inventory.command',
  'inventory.equip_item',
  'inventory.unequip_item',
  'inventory.transfer_item',
  'inventory.consume_item',
  'inventory.adjust_quantity',
  'inventory.remove_item',
  'loot.claim_item',
  'loot.claim_currency',
  'message.post',
  'rules.record_roll',
]);

export const TABLE_EVENTS = {
  chat: 'message.post',
  move: 'token.move',
  roll: 'rules.record_roll',
} as const satisfies Record<string, SupportedCommandType>;

export function assertCommandAuthorized(state: CampaignState, command: CommandEnvelope): void {
  if (command.issuedBy.role === 'gm') return;

  if (!PLAYER_ALLOWED_COMMANDS.has(command.type)) {
    throw new Error(`Forbidden: player role cannot execute command "${command.type}".`);
  }

  const ownedActorId = command.issuedBy.actorId;
  if (!ownedActorId) {
    throw new Error('Forbidden: player context has no assigned actorId.');
  }

  const viewer = { ...command.issuedBy, actorIds: command.issuedBy.actorIds ?? [ownedActorId] };
  const controls = (id: unknown) => typeof id === 'string' && controlsActor(state, viewer, id);
  const { actorId, targetActorId, targetOwnerActorId, targetContainerId, dropId, senderActorId } =
    command.payload;
  if (
    [
      'actor.set_bio',
      'actor.change_feature',
      'actor.set_hp',
      'actor.modify_hp',
      'actor.spend_resource',
      'actor.consume_spell_slot',
      'rules.record_roll',
    ].includes(command.type) &&
    !controls(actorId)
  ) {
    throw new Error('Forbidden: assigned actor required.');
  }
  if (
    [targetActorId, targetOwnerActorId, senderActorId].some((id) => id != null && !controls(id))
  ) {
    throw new Error('Forbidden: actor not controlled.');
  }
  if (typeof targetContainerId === 'string') {
    const container = state.containers[targetContainerId];
    if (!container || container.ownerActorId !== targetOwnerActorId)
      throw new Error('Forbidden: container owner mismatch.');
  }
  if (typeof dropId === 'string') {
    const drop = state.lootDrops[dropId];
    if (!drop || !canViewerSee(drop.visibility, viewer)) throw new Error('Forbidden: hidden loot.');
  }
  if (command.type === 'token.move') {
    const tokenId = String(command.payload.tokenId ?? '');
    const token = state.tokens[tokenId];
    if (!token || !canViewerSee(token.visibility, viewer) || !controls(token.actorId)) {
      throw new Error('Forbidden: player does not control this token.');
    }
  }

  if (
    command.type === 'inventory.equip_item' ||
    command.type === 'inventory.unequip_item' ||
    command.type === 'inventory.transfer_item' ||
    command.type === 'inventory.consume_item' ||
    command.type === 'inventory.adjust_quantity' ||
    command.type === 'inventory.remove_item'
  ) {
    const itemId = String(command.payload.itemId ?? '');
    const item = state.items[itemId];
    if (!item) return; // let transition throw not found
    const isPartyStash = item.ownerActorId === null;
    const isOwnedOrMinion = controls(item.ownerActorId);
    if (!isPartyStash && !isOwnedOrMinion) {
      throw new Error('Forbidden: player cannot modify another character item.');
    }
  }

  if (command.type === 'message.post') {
    const channelId = String(command.payload.channelId ?? '');
    const channel = state.channels[channelId];
    if (!channel) return;
    if (channel.visibility === 'gm_only') {
      throw new Error('Forbidden: player cannot post to gm_only channel.');
    }
    if (channel.visibility.startsWith('actor:') && !canViewerSee(channel.visibility, viewer)) {
      throw new Error('Forbidden: player cannot post to another actor private channel.');
    }
  }
}

/**
 * Pure, deterministic state reducer applying a validated CommandEnvelope to CampaignState.
 * Returns the next CampaignState and the emitted DomainEvent (with uiAttention + visibility).
 */
export function applyCommandToState(params: {
  state: CampaignState;
  command: CommandEnvelope;
  nextSeq: number;
  eventId: string;
  nowIso: string;
}): TransitionResult {
  const { state, command, nextSeq, eventId, nowIso } = params;
  assertCommandAuthorized(state, command);

  if (!(command.type in CommandPayloadSchemas)) {
    throw new Error(`Unsupported command type: ${command.type}`);
  }

  const nextState: CampaignState = structuredClone(state);
  if (wealthTriggers.includes(command.type)) captureOpeningWealth(nextState);
  nextState.campaign.revision += 1;
  nextState.campaign.updatedAt = nowIso;

  let visibility: VisibilityScope = 'party';
  let uiAttention: UiAttention | undefined;

  switch (command.type as SupportedCommandType) {
    case 'module.import': {
      const { package: pkg } = ModuleImportSchema.parse(command.payload);
      installModule(nextState, pkg, eventId, nowIso);
      visibility = 'gm_only';
      uiAttention = {
        domains: [
          'chronicle',
          ...new Set(
            pkg.assets.flatMap((a) =>
              a.hex
                ? ['atlas' as const]
                : a.kind === 'npc'
                  ? ['npcs' as const]
                  : a.kind === 'quest'
                    ? ['quests' as const]
                    : [],
            ),
          ),
        ],
        entityId: eventId,
        summary: `Imported ${pkg.assets.length} assets from ${pkg.title}.`,
        severity: 'highlight',
      };
      break;
    }
    case 'scene.activate': {
      const { sceneId } = CommandPayloadSchemas['scene.activate'].parse(command.payload);
      const scene = nextState.scenes[sceneId];
      if (!Object.hasOwn(nextState.scenes, sceneId) || !scene) throw new Error('Unknown scene');
      nextState.campaign.activeSceneId = sceneId;
      uiAttention = {
        domains: ['map'],
        entityId: sceneId,
        summary: `Switched to ${scene.name}.`,
        severity: 'info',
      };
      break;
    }
    case 'scene.upsert': {
      const { scene, activate, placeParty } = CommandPayloadSchemas['scene.upsert'].parse(
        command.payload,
      );
      if (placeParty) {
        const entry = scene.floors?.[0];
        if (!entry || nextState.scenes[scene.id])
          throw new Error('Party placement requires a new scene with an entrance.');
        const step = scene.grid.cellSizePx;
        const cols = Math.floor(entry.w / step);
        const party = Object.values(nextState.actors).filter(
          (a) => a.visibility === 'party' && (a.kind === 'pc' || a.kind === 'companion'),
        );
        if (party.length > cols * Math.floor(entry.h / step))
          throw new Error('Party does not fit the entry chamber.');
        party.forEach((actor, i) => {
          const id = `${eventId}-party-${i}`;
          nextState.tokens[id] = TokenSchema.parse({
            id,
            actorId: actor.id,
            sceneId: scene.id,
            label: actor.name,
            x: entry.x + step * (0.5 + (i % cols)),
            y: entry.y + step * (0.5 + Math.floor(i / cols)),
            playerControl: actor.kind === 'pc',
            visibility: 'party',
          });
        });
      }
      nextState.scenes[scene.id] = scene;
      if (activate || !nextState.campaign.activeSceneId) {
        nextState.campaign.activeSceneId = scene.id;
      }
      uiAttention = {
        domains: ['map'],
        entityId: scene.id,
        summary: `Scene "${scene.name}" updated.`,
        severity: 'info',
      };
      break;
    }

    case 'scene.upsert_wall': {
      const { sceneId, wall } = CommandPayloadSchemas['scene.upsert_wall'].parse(command.payload);
      const scene = nextState.scenes[sceneId];
      if (!scene) throw new Error(`Scene not found: ${sceneId}`);
      const idx = scene.walls.findIndex((w) => w.id === wall.id);
      if (idx >= 0) scene.walls[idx] = wall;
      else scene.walls.push(wall);
      visibility = wall.secret && !wall.revealed ? 'gm_only' : 'party';
      uiAttention = {
        domains: ['map'],
        entityId: wall.id,
        summary: wall.type === 'door' ? 'Door updated on map.' : 'Wall updated on map.',
        severity: 'info',
      };
      break;
    }

    case 'scene.toggle_door': {
      const { sceneId, wallId, open, revealed } = CommandPayloadSchemas['scene.toggle_door'].parse(
        command.payload,
      );
      const scene = nextState.scenes[sceneId];
      if (!scene) throw new Error(`Scene not found: ${sceneId}`);
      const wall = scene.walls.find((w) => w.id === wallId);
      if (!wall) throw new Error(`Wall/door not found: ${wallId}`);
      if (revealed !== undefined) wall.revealed = revealed;
      wall.open = open !== undefined ? open : !wall.open;
      visibility = wall.secret && !wall.revealed ? 'gm_only' : 'party';
      uiAttention = {
        domains: ['map'],
        entityId: wall.id,
        summary:
          wall.secret && wall.revealed
            ? 'A secret door was revealed!'
            : `Door ${wall.open ? 'opened' : 'closed'}.`,
        severity: wall.secret && wall.revealed ? 'highlight' : 'info',
      };
      break;
    }

    case 'scene.upsert_light': {
      const { sceneId, light } = CommandPayloadSchemas['scene.upsert_light'].parse(command.payload);
      const scene = nextState.scenes[sceneId];
      if (!scene) throw new Error(`Scene not found: ${sceneId}`);
      const idx = scene.lights.findIndex((l) => l.id === light.id);
      if (idx >= 0) scene.lights[idx] = light;
      else scene.lights.push(light);
      uiAttention = {
        domains: ['map'],
        entityId: light.id,
        summary: `Light source "${light.name}" updated.`,
        severity: 'info',
      };
      break;
    }

    case 'scene.add_fog_op': {
      const { sceneId, op } = CommandPayloadSchemas['scene.add_fog_op'].parse(command.payload);
      const scene = nextState.scenes[sceneId];
      if (!scene) throw new Error(`Scene not found: ${sceneId}`);
      scene.fogOps.push(op);
      uiAttention = {
        domains: ['map'],
        entityId: sceneId,
        summary: `Fog of war ${op.mode === 'reveal' ? 'revealed' : 'hidden'}.`,
        severity: 'info',
      };
      break;
    }

    case 'scene.add_paint': {
      const { sceneId, annotation } = CommandPayloadSchemas['scene.add_paint'].parse(
        command.payload,
      );
      const scene = nextState.scenes[sceneId];
      if (!scene) throw new Error(`Scene not found: ${sceneId}`);
      scene.paintAnnotations.push(annotation);
      visibility = annotation.visibility;
      uiAttention = {
        domains: ['map'],
        entityId: annotation.id,
        summary: 'Map annotation added.',
        severity: 'info',
      };
      break;
    }

    case 'scene.upsert_pin': {
      const { sceneId, pin } = CommandPayloadSchemas['scene.upsert_pin'].parse(command.payload);
      const scene = nextState.scenes[sceneId];
      if (!scene) throw new Error(`Scene not found: ${sceneId}`);
      const idx = scene.pins.findIndex((p) => p.id === pin.id);
      if (idx >= 0) scene.pins[idx] = pin;
      else scene.pins.push(pin);
      visibility = pin.visibility;
      uiAttention = {
        domains: pin.linkedQuestId ? ['map', 'quests'] : ['map'],
        entityId: pin.id,
        summary: `Map pin "${pin.label}" updated.`,
        severity: 'highlight',
      };
      break;
    }

    case 'blueprint.save': {
      const { blueprint } = CommandPayloadSchemas['blueprint.save'].parse(command.payload);
      nextState.encounterBlueprints[blueprint.id] = blueprint;
      visibility = blueprint.visibility;
      uiAttention = {
        domains: ['map'],
        entityId: blueprint.id,
        summary: `Encounter blueprint "${blueprint.name}" saved.`,
        severity: 'info',
      };
      break;
    }

    case 'blueprint.apply': {
      const { blueprintId, sceneId, sceneName, activate } = CommandPayloadSchemas[
        'blueprint.apply'
      ].parse(command.payload);
      const bp = nextState.encounterBlueprints[blueprintId];
      if (!bp) throw new Error(`Encounter blueprint not found: ${blueprintId}`);
      nextState.scenes[sceneId] = {
        id: sceneId,
        campaignId: nextState.campaign.id,
        name: sceneName,
        mapAssetId: bp.mapAssetId,
        widthPx: 1400,
        heightPx: 1000,
        grid: structuredClone(bp.grid),
        ambientLight: bp.ambientLight,
        lightingEnabled: true,
        fogEnabled: bp.fogEnabled,
        fogOps: structuredClone(bp.fogOps),
        walls: structuredClone(bp.walls),
        lights: structuredClone(bp.lights),
        paintAnnotations: [],
        pins: [],
      };
      if (activate) nextState.campaign.activeSceneId = sceneId;
      for (let i = 0; i < bp.tokenSeeds.length; i += 1) {
        const seed = bp.tokenSeeds[i];
        if (!seed) continue;
        if (seed.actorId) {
          const tokenId = `tok-${sceneId}-${i + 1}`;
          nextState.tokens[tokenId] = {
            id: tokenId,
            sceneId,
            actorId: seed.actorId,
            label: seed.label,
            x: seed.x,
            y: seed.y,
            elevationFt: seed.elevationFt,
            sizeSquares: seed.sizeSquares,
            rotationDeg: 0,
            playerControl: false,
            visibility: seed.visibility,
          };
        }
      }
      uiAttention = {
        domains: ['map'],
        entityId: sceneId,
        summary: `Applied blueprint "${bp.name}" to scene "${sceneName}".`,
        severity: 'highlight',
      };
      break;
    }

    case 'atlas.upsert_hex': {
      const { hex, movePartyHere, position } = CommandPayloadSchemas['atlas.upsert_hex'].parse(
        command.payload,
      );
      nextState.atlasHexes[hex.id] = hex;
      if (movePartyHere) {
        nextState.atlasRoutes.push({
          id: `route-${nextSeq}`,
          siteId: hex.id,
          position,
          arrivedAt: nowIso,
        });
      }
      visibility = hex.visibility;
      uiAttention = {
        domains: ['atlas'],
        entityId: hex.id,
        summary: movePartyHere
          ? `Party traveled to ${hex.name}.`
          : `Atlas hex "${hex.name}" updated.`,
        severity: 'highlight',
      };
      break;
    }

    case 'actor.upsert': {
      const { actor } = CommandPayloadSchemas['actor.upsert'].parse(command.payload);
      nextState.actors[actor.id] = actor;
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character'],
        entityId: actor.id,
        summary: `Character "${actor.name}" updated.`,
        severity: 'info',
      };
      break;
    }

    case 'actor.set_hp': {
      const { actorId, field, value } = CommandPayloadSchemas['actor.set_hp'].parse(
        command.payload,
      );
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      if (field === 'hpTemp' && value < 0) throw new Error('Temporary HP cannot be negative.');
      if (field === 'hpCurrent' && value > actor.hpMax)
        throw new Error('Current HP cannot exceed max HP.');
      actor[field] = value;
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character', 'combat'],
        entityId: actor.id,
        summary: `${actor.name} · ${field === 'hpTemp' ? 'Temp HP' : 'Current HP'} set to ${value}.`,
        severity: 'info',
      };
      break;
    }

    case 'actor.modify_hp': {
      const { actorId, delta, reason } = CommandPayloadSchemas['actor.modify_hp'].parse(
        command.payload,
      );
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      const absorbed = Math.min(actor.hpTemp ?? 0, Math.max(0, -delta));
      if (absorbed) actor.hpTemp = (actor.hpTemp ?? 0) - absorbed;
      actor.hpCurrent = Math.min(actor.hpMax, actor.hpCurrent + delta + absorbed);
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character', 'combat'],
        entityId: actor.id,
        summary: `${actor.name} HP ${delta >= 0 ? `+${delta}` : delta} (${actor.hpCurrent}/${actor.hpMax})${absorbed ? ` · ${absorbed} absorbed by temp HP` : ''}${reason ? ` — ${reason}` : ''}`,
        severity: delta < 0 ? 'highlight' : 'info',
      };
      break;
    }

    case 'actor.change_feature': {
      const change = FeatureChangeSchema.parse(command.payload);
      const actor = nextState.actors[change.actorId];
      if (!actor) throw new Error(`Actor not found: ${change.actorId}`);
      changeFeature(actor, change);
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character'],
        entityId: actor.id,
        summary: `${actor.name} updated ${change.entry?.name ?? change.original}.`,
        severity: 'info',
      };
      break;
    }

    case 'actor.set_bio': {
      const { actorId, bio } = CommandPayloadSchemas['actor.set_bio'].parse(command.payload);
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      actor.bio = bio;
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character'],
        entityId: actorId,
        summary: `${actor.name}'s background story saved.`,
        severity: 'info',
      };
      break;
    }

    case 'actor.spend_resource': {
      const { actorId, resourceId, delta } = CommandPayloadSchemas['actor.spend_resource'].parse(
        command.payload,
      );
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      const res = actor.trackedResources.find((r) => r.id === resourceId);
      if (!res) throw new Error(`Tracked resource not found: ${resourceId}`);
      const nextVal = res.current + delta;
      if (nextVal < 0 || nextVal > res.max) {
        throw new Error(`Resource "${res.name}" out of bounds (${nextVal} not in 0..${res.max}).`);
      }
      res.current = nextVal;
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character'],
        entityId: actor.id,
        summary: `${actor.name}: ${res.name} is now ${res.current}/${res.max}.`,
        severity: 'info',
      };
      break;
    }

    case 'actor.add_condition': {
      const { actorId, condition } = CommandPayloadSchemas['actor.add_condition'].parse(
        command.payload,
      );
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      actor.conditions.push(condition);
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character', 'combat'],
        entityId: actor.id,
        summary: `${actor.name} gained condition: ${condition.name}.`,
        severity: 'highlight',
      };
      break;
    }

    case 'actor.remove_condition': {
      const { actorId, conditionId } = CommandPayloadSchemas['actor.remove_condition'].parse(
        command.payload,
      );
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      actor.conditions = actor.conditions.filter((c) => c.id !== conditionId);
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character', 'combat'],
        entityId: actor.id,
        summary: `Condition removed from ${actor.name}.`,
        severity: 'info',
      };
      break;
    }

    case 'token.spawn': {
      const { token } = CommandPayloadSchemas['token.spawn'].parse(command.payload);
      if (!nextState.scenes[token.sceneId]) throw new Error(`Scene not found: ${token.sceneId}`);
      nextState.tokens[token.id] = token;
      visibility = token.visibility;
      uiAttention = {
        domains: ['map'],
        entityId: token.id,
        summary: `Token "${token.label}" placed on map.`,
        severity: 'info',
      };
      break;
    }

    case 'token.move': {
      const { tokenId, x, y, elevationFt } = CommandPayloadSchemas['token.move'].parse(
        command.payload,
      );
      const token = nextState.tokens[tokenId];
      if (!token) throw new Error(`Token not found: ${tokenId}`);
      token.x = x;
      token.y = y;
      if (elevationFt !== undefined) token.elevationFt = elevationFt;
      visibility = token.visibility;
      uiAttention = {
        domains: ['map'],
        entityId: token.id,
        summary: `${token.label} moved to (${x}, ${y}).`,
        severity: 'info',
      };
      break;
    }

    case 'token.update_visibility': {
      const { tokenId, visibility: newVis } = CommandPayloadSchemas[
        'token.update_visibility'
      ].parse(command.payload);
      const token = nextState.tokens[tokenId];
      if (!token) throw new Error(`Token not found: ${tokenId}`);
      token.visibility = newVis;
      visibility = newVis;
      uiAttention = {
        domains: ['map'],
        entityId: token.id,
        summary:
          newVis === 'party'
            ? `${token.label} revealed on map.`
            : `${token.label} visibility updated.`,
        severity: newVis === 'party' ? 'highlight' : 'info',
      };
      break;
    }

    case 'token.remove': {
      const { tokenId } = CommandPayloadSchemas['token.remove'].parse(command.payload);
      const token = nextState.tokens[tokenId];
      if (!token) throw new Error(`Token not found: ${tokenId}`);
      visibility = token.visibility;
      delete nextState.tokens[tokenId];
      uiAttention = {
        domains: ['map'],
        entityId: tokenId,
        summary: `${token.label} removed from map.`,
        severity: 'info',
      };
      break;
    }

    case 'inventory.upsert_container': {
      const { container } = CommandPayloadSchemas['inventory.upsert_container'].parse(
        command.payload,
      );
      nextState.containers[container.id] = container;
      uiAttention = {
        domains: ['party_gear'],
        entityId: container.id,
        summary: `Container "${container.name}" updated.`,
        severity: 'info',
      };
      break;
    }

    case 'inventory.purchase_item': {
      const { item } = CommandPayloadSchemas['inventory.purchase_item'].parse(command.payload);
      if (nextState.items[item.id] || item.containerId !== null || item.equippedSlot !== null)
        throw new Error('Purchase must be a new, loose item.');
      const purse =
        item.ownerActorId === null
          ? nextState.partyTreasury
          : nextState.actors[item.ownerActorId]?.currency;
      if (!purse) throw new Error('Buyer not found.');
      const unit = Math.round(item.valueGp * 100);
      const due = unit * item.quantity;
      if (!Number.isSafeInteger(due) || due <= 0 || unit / 100 !== item.valueGp)
        throw new Error('Enter a positive price in whole copper pieces.');
      spendCopper(purse, due);
      nextState.items[item.id] = item;
      uiAttention = {
        domains: ['party_gear', 'character'],
        entityId: item.id,
        summary: `Bought ${item.quantity} × ${item.name} for ${(unit * item.quantity) / 100} gp.`,
        severity: 'info',
      };
      break;
    }
    case 'inventory.upsert_item': {
      const { item } = CommandPayloadSchemas['inventory.upsert_item'].parse(command.payload);
      nextState.items[item.id] = item;
      uiAttention = {
        domains: ['party_gear', 'character'],
        entityId: item.id,
        summary: `Item "${item.name}" updated.`,
        severity: 'info',
      };
      break;
    }

    case 'inventory.command': {
      const { text, defaultActorId } = CommandPayloadSchemas['inventory.command'].parse(
        command.payload,
      );
      const table = nextState.channels['chan-public'];
      if (table?.kind !== 'public' || table.visibility !== 'party')
        throw new Error('Table Chat unavailable.');
      const lines = text.split(/\r?\n/);
      if (lines.length > 20) throw new Error('Use at most 20 gear commands per transaction.');
      const receipt = lines
        .map((line, index) =>
          runGearLine(
            nextState,
            command.issuedBy.role === 'gm' && defaultActorId
              ? { ...command.issuedBy, actorId: defaultActorId }
              : command.issuedBy,
            line,
            `gear-${eventId}-${index}`,
            (type, payload) => editGear(nextState, { type, payload }).summary,
          ),
        )
        .join('\n');
      const id = `gear-${eventId}`;
      nextState.messages[id] = {
        id,
        campaignId: nextState.campaign.id,
        channelId: table.id,
        senderName: command.issuedBy.role === 'gm' ? 'GM · Gear' : 'Player · Gear',
        senderActorId: null,
        body: receipt,
        visibility: 'party',
        createdAt: nowIso,
      };
      uiAttention = {
        domains: ['party_gear', 'character', 'chronicle'],
        entityId: id,
        summary: receipt.slice(0, 280),
        severity: 'info',
      };
      break;
    }
    case 'inventory.equip_item':
    case 'inventory.unequip_item':
    case 'inventory.transfer_item':
    case 'inventory.adjust_quantity':
    case 'inventory.remove_item':
    case 'inventory.consume_item':
      uiAttention = editGear(nextState, command);
      break;
    case 'loot.create_drop': {
      const { drop } = CommandPayloadSchemas['loot.create_drop'].parse(command.payload);
      nextState.lootDrops[drop.id] = drop;
      visibility = drop.visibility;
      uiAttention = {
        domains: ['party_gear'],
        entityId: drop.id,
        summary: `New loot available: ${drop.title}.`,
        severity: 'highlight',
      };
      break;
    }

    case 'loot.claim_item': {
      const { dropId, itemId, targetOwnerActorId, targetContainerId } = CommandPayloadSchemas[
        'loot.claim_item'
      ].parse(command.payload);
      const drop = nextState.lootDrops[dropId];
      if (!drop) throw new Error(`Loot drop not found: ${dropId}`);
      visibility = drop.visibility;
      const itemIdx = drop.items.findIndex((i) => i.id === itemId);
      if (itemIdx < 0) throw new Error(`Loot item not found: ${itemId}`);
      const [claimed] = drop.items.splice(itemIdx, 1);
      if (!claimed) throw new Error(`Loot item missing: ${itemId}`);
      nextState.items[claimed.id] = {
        ...claimed,
        ownerActorId: targetOwnerActorId,
        containerId: targetContainerId,
        equippedSlot: null,
      };
      if (
        drop.items.length === 0 &&
        drop.currency.pp === 0 &&
        drop.currency.gp === 0 &&
        drop.currency.sp === 0 &&
        drop.currency.cp === 0
      ) {
        drop.claimed = true;
      }
      uiAttention = {
        domains: ['party_gear', 'character'],
        entityId: claimed.id,
        summary: `Claimed ${claimed.name} from ${drop.title}.`,
        severity: 'highlight',
      };
      break;
    }

    case 'loot.claim_currency': {
      const { dropId, targetActorId, amount } = CommandPayloadSchemas['loot.claim_currency'].parse(
        command.payload,
      );
      const drop = nextState.lootDrops[dropId];
      if (!drop) throw new Error(`Loot drop not found: ${dropId}`);
      visibility = drop.visibility;
      const take = amount ?? { ...drop.currency };
      for (const coin of ['pp', 'gp', 'sp', 'cp'] as const) {
        if (take[coin] > drop.currency[coin]) {
          throw new Error(`Insufficient ${coin} in loot drop.`);
        }
        drop.currency[coin] -= take[coin];
        if (targetActorId) {
          const actor = nextState.actors[targetActorId];
          if (!actor) throw new Error(`Actor not found: ${targetActorId}`);
          actor.currency[coin] += take[coin];
        } else {
          nextState.partyTreasury[coin] += take[coin];
        }
      }
      if (
        drop.items.length === 0 &&
        drop.currency.pp === 0 &&
        drop.currency.gp === 0 &&
        drop.currency.sp === 0 &&
        drop.currency.cp === 0
      ) {
        drop.claimed = true;
      }
      uiAttention = {
        domains: ['party_gear'],
        entityId: drop.id,
        summary: `Claimed currency from ${drop.title}.`,
        severity: 'info',
      };
      break;
    }

    case 'npc.upsert': {
      const { npc } = CommandPayloadSchemas['npc.upsert'].parse(command.payload);
      nextState.npcs[npc.id] = { ...npc, cast: castNpc(npc) };
      visibility = npc.visibility;
      uiAttention = {
        domains: ['npcs'],
        entityId: npc.id,
        summary: `NPC dossier updated: ${npc.name}.`,
        severity: 'highlight',
      };
      break;
    }

    case 'npc.update_attitude': {
      const {
        npcId,
        attitude,
        note,
        visibility: entryVis,
      } = CommandPayloadSchemas['npc.update_attitude'].parse(command.payload);
      const npc = nextState.npcs[npcId];
      if (!npc) throw new Error(`NPC not found: ${npcId}`);
      const prev = npc.attitude;
      npc.attitude = attitude;
      if (note) {
        npc.history.push({
          id: `hist-${nextSeq}`,
          text: note,
          visibility: entryVis,
          occurredAt: nowIso,
        });
      }
      visibility = intersectScope(npc.visibility, entryVis);
      uiAttention = {
        domains: ['npcs'],
        entityId: npc.id,
        summary: `${npc.name} attitude shifted (${prev} -> ${attitude}).`,
        severity: 'highlight',
      };
      break;
    }

    case 'quest.upsert': {
      const { quest } = CommandPayloadSchemas['quest.upsert'].parse(command.payload);
      nextState.quests[quest.id] = { ...quest, updatedAt: nowIso };
      visibility = quest.visibility;
      uiAttention = {
        domains: quest.linkedSiteId ? ['quests', 'atlas'] : ['quests'],
        entityId: quest.id,
        summary: `Quest "${quest.title}" (${quest.status}).`,
        severity: 'highlight',
      };
      break;
    }

    case 'faction.upsert_clock': {
      const { clock } = CommandPayloadSchemas['faction.upsert_clock'].parse(command.payload);
      nextState.factions[clock.id] = clock;
      visibility = clock.visibility;
      uiAttention = {
        domains: ['chronicle'],
        entityId: clock.id,
        summary: `Faction clock "${clock.title}" updated.`,
        severity: 'info',
      };
      break;
    }

    case 'faction.advance_clock': {
      const { clockId, delta } = CommandPayloadSchemas['faction.advance_clock'].parse(
        command.payload,
      );
      const clock = nextState.factions[clockId];
      if (!clock) throw new Error(`Faction clock not found: ${clockId}`);
      clock.filledSegments = Math.max(
        0,
        Math.min(clock.totalSegments, clock.filledSegments + delta),
      );
      visibility = clock.visibility;
      uiAttention = {
        domains: ['chronicle'],
        entityId: clock.id,
        summary: `Faction clock "${clock.title}": ${clock.filledSegments}/${clock.totalSegments}.`,
        severity: 'highlight',
      };
      break;
    }

    case 'combat.start': {
      const { combatId, sceneId, combatants } = CommandPayloadSchemas['combat.start'].parse(
        command.payload,
      );
      const sorted = [...combatants].sort((a, b) =>
        b.initiative !== a.initiative ? b.initiative - a.initiative : b.tieBreaker - a.tieBreaker,
      );
      nextState.combats[combatId] = {
        id: combatId,
        campaignId: nextState.campaign.id,
        sceneId,
        active: true,
        round: 1,
        turnIndex: 0,
        combatants: sorted,
      };
      nextState.campaign.activeCombatId = combatId;
      uiAttention = {
        domains: ['combat', 'map'],
        entityId: combatId,
        summary: 'Combat started!',
        severity: 'urgent',
      };
      break;
    }

    case 'combat.advance_turn': {
      const { combatId } = CommandPayloadSchemas['combat.advance_turn'].parse(command.payload);
      const combat = nextState.combats[combatId];
      if (!combat || !combat.active) throw new Error(`Active combat not found: ${combatId}`);
      if (combat.combatants.length === 0) throw new Error('Combat has no combatants.');
      combat.turnIndex += 1;
      if (combat.turnIndex >= combat.combatants.length) {
        combat.turnIndex = 0;
        combat.round += 1;
        // Decrement timed condition durations across combatants on round wrap.
        for (const c of combat.combatants) {
          const actor = nextState.actors[c.actorId];
          if (!actor) continue;
          actor.conditions = actor.conditions
            .map((cond) =>
              cond.remainingRounds === null
                ? cond
                : { ...cond, remainingRounds: cond.remainingRounds - 1 },
            )
            .filter((cond) => cond.remainingRounds === null || cond.remainingRounds > 0);
        }
      }
      const activeCombatant = combat.combatants[combat.turnIndex];
      if (!activeCombatant) throw new Error('Active combatant missing.');
      visibility = activeCombatant.visibility;
      uiAttention = {
        domains: ['combat'],
        entityId: combat.id,
        summary: `Round ${combat.round}: ${activeCombatant.name}'s turn.`,
        severity: 'info',
      };
      break;
    }

    case 'combat.end': {
      const { combatId } = CommandPayloadSchemas['combat.end'].parse(command.payload);
      const combat = nextState.combats[combatId];
      if (!combat) throw new Error(`Combat not found: ${combatId}`);
      combat.active = false;
      if (nextState.campaign.activeCombatId === combatId) {
        nextState.campaign.activeCombatId = null;
      }
      uiAttention = {
        domains: ['combat'],
        entityId: combatId,
        summary: 'Combat ended.',
        severity: 'info',
      };
      break;
    }

    case 'journal.upsert': {
      const { entry } = CommandPayloadSchemas['journal.upsert'].parse(command.payload);
      nextState.journals[entry.id] = entry;
      visibility = entry.revealed ? entry.visibility : 'gm_only';
      uiAttention = {
        domains: ['chronicle'],
        entityId: entry.id,
        summary: `Journal "${entry.title}" updated.`,
        severity: entry.kind === 'handout' ? 'highlight' : 'info',
      };
      break;
    }

    case 'journal.delete': {
      const { journalId } = CommandPayloadSchemas['journal.delete'].parse(command.payload);
      const existing = nextState.journals[journalId];
      if (existing) {
        delete nextState.journals[journalId];
        visibility = existing.revealed ? existing.visibility : 'gm_only';
        uiAttention = {
          domains: ['chronicle'],
          entityId: journalId,
          summary: `Lore "${existing.title}" deleted.`,
          severity: 'info',
        };
      }
      break;
    }

    case 'channel.create': {
      const { channel } = CommandPayloadSchemas['channel.create'].parse(command.payload);
      nextState.channels[channel.id] = channel;
      visibility = channel.visibility;
      break;
    }

    case 'message.post': {
      const {
        messageId,
        speech,
        channelId,
        senderName,
        senderActorId,
        body,
        visibility: msgVis,
      } = CommandPayloadSchemas['message.post'].parse(command.payload);
      const channel = nextState.channels[channelId];
      if (!channel) throw new Error(`Channel not found: ${channelId}`);
      const effectiveVis = intersectScope(channel.visibility, msgVis ?? 'party');
      nextState.messages[messageId] = {
        id: messageId,
        ...(speech && command.issuedBy.role === 'gm' ? { speech } : {}),
        campaignId: nextState.campaign.id,
        channelId,
        senderName,
        senderActorId,
        body,
        visibility: effectiveVis,
        createdAt: nowIso,
      };
      visibility = effectiveVis;
      uiAttention = {
        domains: ['chronicle'],
        entityId: messageId,
        summary: `${senderName} posted in ${channel.name}.`,
        severity: channel.kind === 'relic' || channel.kind === 'whisper' ? 'highlight' : 'info',
      };
      break;
    }

    case 'actor.consume_spell_slot': {
      const { actorId, spellName, slotCost } = CommandPayloadSchemas[
        'actor.consume_spell_slot'
      ].parse(command.payload);
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      const spell = actor.spellsPrepared.find(
        (s) => s.name.toLowerCase() === spellName.toLowerCase(),
      );
      if (!spell) throw new Error(`Prepared spell not found: ${spellName}`);
      if (!spell.unlimited) {
        if (spell.castsLeft < slotCost) {
          throw new Error(
            `Insufficient prepared slots for ${spell.name} (${spell.castsLeft} < ${slotCost}).`,
          );
        }
        spell.castsLeft -= slotCost;
      }
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character'],
        entityId: actor.id,
        summary: `${actor.name} cast ${spell.name} (remaining: ${spell.unlimited ? 'at-will' : spell.castsLeft}).`,
        severity: 'info',
      };
      break;
    }

    case 'actor.set_conditions': {
      const { actorId, conditions } = CommandPayloadSchemas['actor.set_conditions'].parse(
        command.payload,
      );
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      actor.conditions = conditions;
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character', 'combat'],
        entityId: actor.id,
        summary: `${actor.name} conditions updated (${conditions.map((c) => c.name).join(', ') || 'none'}).`,
        severity: 'highlight',
      };
      break;
    }

    case 'rules.record_roll': {
      const rollData = CommandPayloadSchemas['rules.record_roll'].parse(command.payload);
      if (rollData.attackId) {
        const actor = rollData.actorId ? nextState.actors[rollData.actorId] : undefined;
        const attack = actor?.attacks.find((entry) => entry.id === rollData.attackId);
        if (!actor || !attack) throw new Error('Attack no longer available.');
        const stack = ammunitionForAttack(nextState, actor.id, attack);
        if (stack && --stack.quantity === 0) delete nextState.items[stack.id];
      }
      visibility = intersectScope(
        rollData.visibility,
        rollData.actorId ? (nextState.actors[rollData.actorId]?.visibility ?? 'gm_only') : 'party',
      );
      // Store the same summary as the toast in the roll's own snapshot. This
      // keeps retries, undo and reconnect from creating extra chat entries.
      const table = nextState.channels['chan-public'];
      if (visibility === 'party' && table?.kind === 'public' && table.visibility === 'party') {
        const id = `roll-${eventId}`;
        nextState.messages[id] = {
          id,
          campaignId: nextState.campaign.id,
          channelId: table.id,
          senderActorId: rollData.actorId,
          senderName: rollData.mode === 'physical' ? 'Physical roll' : 'Dice roll',
          body: rollData.summary,
          visibility,
          createdAt: nowIso,
        };
      }
      uiAttention = {
        domains: rollData.attackId
          ? ['combat', 'chronicle', 'party_gear']
          : ['combat', 'chronicle'],
        entityId: rollData.actorId ?? undefined,
        summary: rollData.summary,
        severity: 'info',
      };
      break;
    }

    case 'chapter.compact': {
      const { chapter } = CommandPayloadSchemas['chapter.compact'].parse(command.payload);
      nextState.chapters[chapter.id] = chapter;
      visibility = chapter.visibility;
      uiAttention = {
        domains: ['chronicle'],
        entityId: chapter.id,
        summary: `Chapter "${chapter.title}" archived (events #${chapter.fromSeq}–#${chapter.toSeq}).`,
        severity: 'highlight',
      };
      break;
    }

    case 'party.rest': {
      const { hours, restoreSpells, restoreResources, actorIds, note } = CommandPayloadSchemas[
        'party.rest'
      ].parse(command.payload);
      const targetSet = actorIds && actorIds.length > 0 ? new Set(actorIds) : null;
      const healMultiplier = hours >= 24 ? 2 : 1;
      const restedNames: string[] = [];

      for (const actor of Object.values(nextState.actors)) {
        const isEligibleParty =
          actor.kind === 'pc' || actor.kind === 'companion' || actor.kind === 'minion';
        if (targetSet ? !targetSet.has(actor.id) : !isEligibleParty) continue;

        const naturalHeal = Math.max(1, actor.level) * healMultiplier;
        actor.hpCurrent = Math.min(actor.hpMax, actor.hpCurrent + naturalHeal);

        if (restoreResources) {
          for (const res of actor.trackedResources) {
            if (res.resetOn === 'daily' || res.resetOn === 'encounter') {
              res.current = res.max;
            }
          }
        }

        if (restoreSpells && hours >= 8) {
          for (const sp of actor.spellsPrepared) {
            if (!sp.unlimited && sp.castsLeft < 1) {
              sp.castsLeft = 1;
            }
          }
        }

        // Clear short-duration round-based conditions during rest
        actor.conditions = actor.conditions.filter((c) => c.remainingRounds === null);
        restedNames.push(actor.name);
      }

      visibility = 'party';
      uiAttention = {
        domains: ['character', 'chronicle'],
        summary: `Party rested ${hours}h (${restedNames.join(', ') || 'party'}): HP, daily resources & prepared spells recovered.${note ? ` ${note}` : ''}`,
        severity: 'highlight',
      };
      break;
    }
  }

  const event: DomainEvent = {
    eventId,
    seq: nextSeq,
    opId: command.opId,
    campaignId: command.campaignId,
    type: command.type,
    payload:
      command.type === 'module.import' ? { module: nextState.modules[eventId] } : command.payload,
    visibility,
    uiAttention,
    occurredAt: nowIso,
  };

  // Consumed starting units cannot exempt later purchases added to the same stack.
  const excluded = nextState.wealthBaseline?.quantities;
  if (excluded && (command.type.startsWith('inventory.') || command.type === 'loot.claim_item')) {
    for (const [id, count] of Object.entries(excluded)) {
      excluded[id] = Math.min(count, nextState.items[id]?.quantity ?? 0);
    }
  }
  return { nextState, event };
}

function editGear(
  nextState: CampaignState,
  command: Pick<CommandEnvelope, 'type' | 'payload'>,
): UiAttention {
  let uiAttention: UiAttention;
  switch (command.type) {
    case 'inventory.equip_item': {
      const { itemId, equippedSlot } = CommandPayloadSchemas['inventory.equip_item'].parse(
        command.payload,
      );
      const item = nextState.items[itemId];
      if (!item) throw new Error(`Item not found: ${itemId}`);
      if (
        equippedSlot !== 'worn' &&
        Object.values(nextState.items).some(
          (other) =>
            other.ownerActorId === item.ownerActorId &&
            other.id !== item.id &&
            other.equippedSlot === equippedSlot,
        )
      )
        throw new Error('Unequip the item in that slot first.');
      item.equippedSlot = equippedSlot;
      item.containerId = null;
      uiAttention = {
        domains: ['party_gear', 'character'],
        entityId: item.id,
        summary: `Equipped ${item.name} (${equippedSlot}).`,
        severity: 'info',
      };
      break;
    }

    case 'inventory.unequip_item': {
      const { itemId } = CommandPayloadSchemas['inventory.unequip_item'].parse(command.payload);
      const item = nextState.items[itemId];
      if (!item) throw new Error(`Item not found: ${itemId}`);
      item.equippedSlot = null;
      uiAttention = {
        domains: ['party_gear', 'character'],
        entityId: item.id,
        summary: `Unequipped ${item.name}.`,
        severity: 'info',
      };
      break;
    }

    case 'inventory.transfer_item': {
      const { itemId, targetOwnerActorId, targetContainerId } = CommandPayloadSchemas[
        'inventory.transfer_item'
      ].parse(command.payload);
      const item = nextState.items[itemId];
      if (!item) throw new Error(`Item not found: ${itemId}`);
      if (targetContainerId && !nextState.containers[targetContainerId]) {
        throw new Error(`Container not found: ${targetContainerId}`);
      }
      item.ownerActorId = targetOwnerActorId;
      item.containerId = targetContainerId;
      item.equippedSlot = null;
      const destLabel = targetContainerId
        ? (nextState.containers[targetContainerId]?.name ?? targetContainerId)
        : targetOwnerActorId
          ? (nextState.actors[targetOwnerActorId]?.name ?? targetOwnerActorId)
          : 'Party Stash';
      uiAttention = {
        domains: ['party_gear', 'character'],
        entityId: item.id,
        summary: `Moved ${item.name} to ${destLabel}.`,
        severity: 'info',
      };
      break;
    }

    case 'inventory.adjust_quantity':
    case 'inventory.remove_item': {
      const change =
        command.type === 'inventory.remove_item'
          ? CommandPayloadSchemas['inventory.remove_item'].parse(command.payload)
          : CommandPayloadSchemas['inventory.adjust_quantity'].parse(command.payload);
      const item = nextState.items[change.itemId];
      if (!item) throw new Error(`Item not found: ${change.itemId}`);
      const removing = 'expectedQuantity' in change;
      if (removing && item.quantity !== change.expectedQuantity)
        throw new Error('Quantity changed. Review the stack before removing it.');
      const quantity = removing ? 0 : item.quantity + change.delta;
      if (!removing && (!Number.isSafeInteger(quantity) || quantity < 1))
        throw new Error('Use Remove to delete the last copy.');

      setGearQuantity(nextState, item, quantity);
      uiAttention = {
        domains: ['party_gear', 'character'],
        entityId: item.id,
        summary: removing
          ? `Removed ${item.name} ×${item.quantity}.`
          : `${item.name} ×${quantity}.`,
        severity: 'info',
      };
      break;
    }

    case 'inventory.consume_item': {
      const { itemId, amount } = CommandPayloadSchemas['inventory.consume_item'].parse(
        command.payload,
      );
      const item = nextState.items[itemId];
      if (!item) throw new Error(`Item not found: ${itemId}`);
      if (item.charges !== null) {
        if (item.charges < amount) {
          throw new Error(`Not enough charges on ${item.name} (${item.charges} < ${amount}).`);
        }
        item.charges -= amount;
      } else {
        if (item.quantity < amount) {
          throw new Error(`Not enough quantity of ${item.name} (${item.quantity} < ${amount}).`);
        }
        item.quantity -= amount;
      }
      uiAttention = {
        domains: ['party_gear', 'character'],
        entityId: item.id,
        summary: `Consumed ${amount}x ${item.name}.`,
        severity: 'info',
      };
      break;
    }

    default:
      throw new Error('Unknown gear edit.');
  }
  return uiAttention;
}
