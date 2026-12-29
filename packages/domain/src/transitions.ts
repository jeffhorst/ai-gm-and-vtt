import { z } from 'zod';
import {
  ActiveConditionSchema,
  ActorSchema,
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
import {
  EntityIdSchema,
  type UiAttention,
  type VisibilityScope,
  VisibilityScopeSchema,
} from './ids.js';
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

export const CommandPayloadSchemas = {
  'scene.upsert': z.object({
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
  'actor.modify_hp': z.object({
    actorId: EntityIdSchema,
    delta: z.number().int(),
    reason: z.string().default(''),
  }),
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
  'channel.create': z.object({
    channel: MessageChannelSchema,
  }),
  'message.post': z.object({
    messageId: EntityIdSchema,
    channelId: EntityIdSchema,
    senderName: z.string().min(1),
    senderActorId: EntityIdSchema.nullable().default(null),
    body: z.string().min(1),
    visibility: VisibilityScopeSchema.optional(),
  }),
  'rules.resolve_check': z.object({
    actorId: EntityIdSchema,
    checkKind: z.enum(['skill', 'save', 'concentration']),
    skillName: z.string().optional(),
    saveType: z.enum(['fort', 'ref', 'will']).optional(),
    reason: z.string().optional(),
    dc: z.number().int().nullable().default(null),
    label: z.string().min(1).default('Check'),
    succeeded: z.boolean().nullable().default(null),
    breakdown: z.record(z.unknown()).optional(),
    rollReceipt: z.record(z.unknown()).optional(),
    pendingRollRequest: z.record(z.unknown()).optional(),
    visibility: VisibilityScopeSchema.optional(),
  }),
  'rules.resolve_attack': z.object({
    attackerId: EntityIdSchema,
    targetId: EntityIdSchema,
    attackId: z.string().optional(),
    attackName: z.string().min(1).default('Attack'),
    attackKind: z.enum(['melee', 'ranged', 'special']).default('melee'),
    touchAttack: z.boolean().default(false),
    targetFlatFooted: z.boolean().default(false),
    flanking: z.boolean().default(false),
    coverAcBonus: z.number().int().default(0),
    applyDamage: z.boolean().default(true),
    targetAc: z.number().int().optional(),
    hit: z.boolean().nullable().default(null),
    criticalThreat: z.boolean().default(false),
    totalDamage: z.number().int().min(0).default(0),
    attackBreakdown: z.record(z.unknown()).optional(),
    rollReceipt: z.record(z.unknown()).optional(),
    damageReceipt: z.record(z.unknown()).optional(),
    pendingRollRequest: z.record(z.unknown()).optional(),
    visibility: VisibilityScopeSchema.optional(),
  }),
  'rules.cast_spell': z.object({
    casterId: EntityIdSchema,
    spellName: z.string().min(1),
    spellLevel: z.number().int().min(0).max(9).optional(),
    school: z.string().optional(),
    useArcaneBond: z.boolean().default(false),
    wearingArcaneBondItem: z.boolean().optional(),
    saveDc: z.number().int().optional(),
    isOppositionSchool: z.boolean().default(false),
    slotsRequired: z.number().int().min(0).default(1),
    castSucceeded: z.boolean().default(true),
    failureReason: z.string().optional(),
    saveDcBreakdown: z.record(z.unknown()).optional(),
    arcaneBondConcentrationCheck: z.record(z.unknown()).optional(),
    resourceDeltas: z
      .array(
        z.object({
          kind: z.enum(['prepared_spell', 'tracked_resource']),
          id: z.string().min(1),
          delta: z.number().int(),
        }),
      )
      .default([]),
    visibility: VisibilityScopeSchema.optional(),
  }),
  'rules.grave_touch': z.object({
    casterId: EntityIdSchema,
    targetId: EntityIdSchema,
    resourceId: z.string().min(1).optional(),
    usesBefore: z.number().int().min(0).optional(),
    usesAfter: z.number().int().min(0).optional(),
    maxUses: z.number().int().min(0).optional(),
    touchAttack: z.record(z.unknown()).optional(),
    appliedCondition: ActiveConditionSchema.nullable().default(null),
    escalatedToFrightened: z.boolean().default(false),
    nextTargetConditions: z.array(ActiveConditionSchema).optional(),
    visibility: VisibilityScopeSchema.optional(),
  }),
  'rules.tick_round': z.object({
    rounds: z.number().int().positive().default(1),
    actorIds: z.array(EntityIdSchema).optional(),
    expiredConditions: z
      .array(
        z.object({
          actorId: EntityIdSchema,
          actorName: z.string(),
          conditionId: EntityIdSchema,
          conditionName: z.string(),
        }),
      )
      .default([]),
  }),
  'rules.submit_physical_roll': z.object({
    request: z.record(z.unknown()),
    rawFaces: z.array(z.number().int().positive()).min(1),
    receipt: z.record(z.unknown()).optional(),
    visibility: VisibilityScopeSchema.optional(),
  }),
} as const;

export type SupportedCommandType = keyof typeof CommandPayloadSchemas;

export interface TransitionResult {
  readonly nextState: CampaignState;
  readonly event: DomainEvent;
}

const PLAYER_ALLOWED_COMMANDS = new Set<string>([
  'token.move',
  'actor.spend_resource',
  'inventory.equip_item',
  'inventory.unequip_item',
  'inventory.transfer_item',
  'inventory.consume_item',
  'loot.claim_item',
  'loot.claim_currency',
  'message.post',
  'rules.resolve_check',
  'rules.resolve_attack',
  'rules.cast_spell',
  'rules.grave_touch',
  'rules.submit_physical_roll',
]);

export function assertCommandAuthorized(state: CampaignState, command: CommandEnvelope): void {
  if (command.issuedBy.role === 'gm') return;

  if (!PLAYER_ALLOWED_COMMANDS.has(command.type)) {
    throw new Error(`Forbidden: player role cannot execute command "${command.type}".`);
  }

  const ownedActorId = command.issuedBy.actorId;
  if (!ownedActorId) {
    throw new Error('Forbidden: player context has no assigned actorId.');
  }

  if (command.type === 'token.move') {
    const tokenId = String(command.payload.tokenId ?? '');
    const token = state.tokens[tokenId];
    if (!token || (!token.playerControl && token.actorId !== ownedActorId)) {
      throw new Error('Forbidden: player does not control this token.');
    }
  }

  if (command.type === 'actor.spend_resource') {
    const actorId = String(command.payload.actorId ?? '');
    const actor = state.actors[actorId];
    if (!actor || (actor.id !== ownedActorId && actor.ownerActorId !== ownedActorId)) {
      throw new Error('Forbidden: player cannot spend resources for another actor.');
    }
  }

  if (
    command.type === 'inventory.equip_item' ||
    command.type === 'inventory.unequip_item' ||
    command.type === 'inventory.transfer_item' ||
    command.type === 'inventory.consume_item'
  ) {
    const itemId = String(command.payload.itemId ?? '');
    const item = state.items[itemId];
    if (!item) return; // let transition throw not found
    const owner = item.ownerActorId ? state.actors[item.ownerActorId] : null;
    const isPartyStash = item.ownerActorId === null;
    const isOwnedOrMinion =
      item.ownerActorId === ownedActorId || owner?.ownerActorId === ownedActorId;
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
    if (channel.visibility.startsWith('actor:') && channel.visibility !== `actor:${ownedActorId}`) {
      throw new Error('Forbidden: player cannot post to another actor private channel.');
    }
  }

  if (
    command.type === 'rules.resolve_check' ||
    command.type === 'rules.resolve_attack' ||
    command.type === 'rules.cast_spell' ||
    command.type === 'rules.grave_touch'
  ) {
    const actingId = String(
      command.payload.actorId ?? command.payload.attackerId ?? command.payload.casterId ?? '',
    );
    const actor = state.actors[actingId];
    if (!actor || (actor.id !== ownedActorId && actor.ownerActorId !== ownedActorId)) {
      throw new Error('Forbidden: player can only resolve rules actions for their own actor.');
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
  nextState.campaign.revision += 1;
  nextState.campaign.updatedAt = nowIso;

  let visibility: VisibilityScope = 'party';
  let uiAttention: UiAttention | undefined;

  switch (command.type as SupportedCommandType) {
    case 'scene.upsert': {
      const { scene, activate } = CommandPayloadSchemas['scene.upsert'].parse(command.payload);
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

    case 'actor.modify_hp': {
      const { actorId, delta, reason } = CommandPayloadSchemas['actor.modify_hp'].parse(
        command.payload,
      );
      const actor = nextState.actors[actorId];
      if (!actor) throw new Error(`Actor not found: ${actorId}`);
      actor.hpCurrent = Math.min(actor.hpMax, actor.hpCurrent + delta);
      visibility = actor.visibility;
      uiAttention = {
        domains: ['character', 'combat'],
        entityId: actor.id,
        summary: `${actor.name} HP ${delta >= 0 ? `+${delta}` : delta} (${actor.hpCurrent}/${actor.hpMax})${reason ? ` — ${reason}` : ''}`,
        severity: delta < 0 ? 'highlight' : 'info',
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

    case 'inventory.equip_item': {
      const { itemId, equippedSlot } = CommandPayloadSchemas['inventory.equip_item'].parse(
        command.payload,
      );
      const item = nextState.items[itemId];
      if (!item) throw new Error(`Item not found: ${itemId}`);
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
      nextState.npcs[npc.id] = npc;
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
      visibility = entryVis === 'gm_only' ? 'gm_only' : npc.visibility;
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

    case 'channel.create': {
      const { channel } = CommandPayloadSchemas['channel.create'].parse(command.payload);
      nextState.channels[channel.id] = channel;
      visibility = channel.visibility;
      break;
    }

    case 'message.post': {
      const {
        messageId,
        channelId,
        senderName,
        senderActorId,
        body,
        visibility: msgVis,
      } = CommandPayloadSchemas['message.post'].parse(command.payload);
      const channel = nextState.channels[channelId];
      if (!channel) throw new Error(`Channel not found: ${channelId}`);
      const effectiveVis = msgVis ?? channel.visibility;
      nextState.messages[messageId] = {
        id: messageId,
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

    case 'rules.resolve_check': {
      const parsed = CommandPayloadSchemas['rules.resolve_check'].parse(command.payload);
      const actor = nextState.actors[parsed.actorId];
      if (!actor) throw new Error(`Actor not found: ${parsed.actorId}`);
      visibility = parsed.visibility ?? actor.visibility;
      uiAttention = {
        domains: ['character', 'combat'],
        entityId: actor.id,
        summary: `${parsed.label}${parsed.succeeded !== null ? (parsed.succeeded ? ' — SUCCESS' : ' — FAIL') : ''}`,
        severity: 'info',
      };
      break;
    }

    case 'rules.resolve_attack': {
      const parsed = CommandPayloadSchemas['rules.resolve_attack'].parse(command.payload);
      const attacker = nextState.actors[parsed.attackerId];
      if (!attacker) throw new Error(`Attacker not found: ${parsed.attackerId}`);
      const target = nextState.actors[parsed.targetId];
      if (!target) throw new Error(`Target not found: ${parsed.targetId}`);
      if (parsed.applyDamage && parsed.hit && parsed.totalDamage > 0) {
        target.hpCurrent = Math.min(target.hpMax, target.hpCurrent - parsed.totalDamage);
      }
      visibility = parsed.visibility ?? (target.visibility === 'gm_only' ? 'gm_only' : 'party');
      uiAttention = {
        domains: ['combat', 'character'],
        entityId: target.id,
        summary:
          parsed.hit === null
            ? `${attacker.name} awaits roll for ${parsed.attackName} vs ${target.name}.`
            : parsed.hit
              ? `${attacker.name} hit ${target.name} with ${parsed.attackName} for ${parsed.totalDamage} damage.`
              : `${attacker.name} missed ${target.name} with ${parsed.attackName}.`,
        severity: parsed.hit ? 'highlight' : 'info',
      };
      break;
    }

    case 'rules.cast_spell': {
      const parsed = CommandPayloadSchemas['rules.cast_spell'].parse(command.payload);
      const caster = nextState.actors[parsed.casterId];
      if (!caster) throw new Error(`Caster not found: ${parsed.casterId}`);
      for (const delta of parsed.resourceDeltas) {
        if (delta.kind === 'prepared_spell') {
          const sp = caster.spellsPrepared.find((s) => s.id === delta.id);
          if (sp && !sp.unlimited) {
            sp.castsLeft = Math.max(0, sp.castsLeft + delta.delta);
          }
        } else if (delta.kind === 'tracked_resource') {
          const res = caster.trackedResources.find((r) => r.id === delta.id);
          if (res) {
            res.current = Math.max(0, Math.min(res.max, res.current + delta.delta));
          }
        }
      }
      visibility = parsed.visibility ?? caster.visibility;
      uiAttention = {
        domains: ['character', 'combat'],
        entityId: caster.id,
        summary: parsed.castSucceeded
          ? `${caster.name} cast ${parsed.spellName}${parsed.saveDc ? ` (DC ${parsed.saveDc})` : ''}.`
          : `${caster.name} failed to cast ${parsed.spellName}${parsed.failureReason ? `: ${parsed.failureReason}` : ''}`,
        severity: parsed.castSucceeded ? 'highlight' : 'urgent',
      };
      break;
    }

    case 'rules.grave_touch': {
      const parsed = CommandPayloadSchemas['rules.grave_touch'].parse(command.payload);
      const caster = nextState.actors[parsed.casterId];
      if (!caster) throw new Error(`Caster not found: ${parsed.casterId}`);
      const target = nextState.actors[parsed.targetId];
      if (!target) throw new Error(`Target not found: ${parsed.targetId}`);
      if (parsed.resourceId) {
        const res = caster.trackedResources.find((r) => r.id === parsed.resourceId);
        if (res && res.current > 0) {
          res.current -= 1;
        }
      }
      if (parsed.nextTargetConditions) {
        target.conditions = parsed.nextTargetConditions.map((c) => ({ ...c }));
      } else if (parsed.appliedCondition) {
        target.conditions.push({ ...parsed.appliedCondition });
      }
      visibility = parsed.visibility ?? (target.visibility === 'gm_only' ? 'gm_only' : 'party');
      uiAttention = {
        domains: ['combat', 'character'],
        entityId: target.id,
        summary: parsed.appliedCondition
          ? `${caster.name} used Grave Touch on ${target.name} (${parsed.appliedCondition.name}${parsed.escalatedToFrightened ? ' — escalated!' : ''}).`
          : `${caster.name} missed Grave Touch against ${target.name}.`,
        severity: parsed.appliedCondition ? 'highlight' : 'info',
      };
      break;
    }

    case 'rules.tick_round': {
      const parsed = CommandPayloadSchemas['rules.tick_round'].parse(command.payload);
      const targetIds = parsed.actorIds ?? Object.keys(nextState.actors);
      const expiredNow: Array<{
        actorId: string;
        actorName: string;
        conditionId: string;
        conditionName: string;
      }> = [];

      for (const actorId of targetIds) {
        const actor = nextState.actors[actorId];
        if (!actor) continue;
        const kept = [];
        for (const cond of actor.conditions) {
          if (cond.remainingRounds === null) {
            kept.push(cond);
            continue;
          }
          const nextRem = cond.remainingRounds - parsed.rounds;
          if (nextRem <= 0) {
            expiredNow.push({
              actorId: actor.id,
              actorName: actor.name,
              conditionId: cond.id,
              conditionName: cond.name,
            });
          } else {
            kept.push({ ...cond, remainingRounds: nextRem });
          }
        }
        actor.conditions = kept;
      }

      // Attach computed expirations into event payload for auditable round receipts
      command.payload.expiredConditions =
        parsed.expiredConditions.length > 0 ? parsed.expiredConditions : expiredNow;

      uiAttention = {
        domains: ['combat', 'character'],
        summary:
          expiredNow.length > 0
            ? `Round ticked (+${parsed.rounds}): ${expiredNow.map((e) => `${e.actorName}'s ${e.conditionName} expired`).join(', ')}.`
            : `Round ticked (+${parsed.rounds}).`,
        severity: expiredNow.length > 0 ? 'highlight' : 'info',
      };
      break;
    }

    case 'rules.submit_physical_roll': {
      const parsed = CommandPayloadSchemas['rules.submit_physical_roll'].parse(command.payload);
      visibility = parsed.visibility ?? 'party';
      uiAttention = {
        domains: ['combat', 'character'],
        summary: `Physical dice recorded: [${parsed.rawFaces.join(', ')}].`,
        severity: 'info',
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
    payload: command.payload,
    visibility,
    uiAttention,
    occurredAt: nowIso,
  };

  return { nextState, event };
}
