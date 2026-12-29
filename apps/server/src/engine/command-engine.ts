import { randomUUID } from 'node:crypto';
import {
  type CampaignState,
  CampaignStateSchema,
  type CommandEnvelope,
  CommandEnvelopeSchema,
  type DomainEvent,
  DomainEventSchema,
  PendingRollRequestSchema,
  type RollMode,
  type ViewerContext,
  applyCommandToState,
  createEmptyCampaignState,
  projectCampaignForViewer,
  projectEventForViewer,
} from '@aigm/domain';
import {
  type ActiveBuff,
  type ComputedCharacterSheet,
  recomputeCharacterSheet,
  resolveAttack,
  resolveConcentrationCheck,
  resolveGraveTouch,
  resolveSavingThrow,
  resolveSkillCheck,
  resolveSpellCast,
  submitPhysicalRoll,
} from '@aigm/rules-pf1e';
import type { PorImportBundle } from '@aigm/rules-pf1e/por';
import type { CampaignDbHandle } from '../db/sqlite.js';

export interface DispatchReceipt {
  readonly event: DomainEvent;
  readonly revision: number;
  readonly idempotentReplay: boolean;
  readonly state: CampaignState;
}

export interface CampaignExportBundle {
  readonly format: 'aigm.campaign.export.v1';
  readonly exportedAt: string;
  readonly state: CampaignState;
  readonly events: readonly DomainEvent[];
}

export type CampaignEventListener = (campaignId: string, event: DomainEvent) => void;

export class CommandEngine {
  private readonly listeners = new Set<CampaignEventListener>();

  constructor(private readonly handle: CampaignDbHandle) {}

  subscribe(listener: CampaignEventListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(campaignId: string, event: DomainEvent): void {
    for (const listener of this.listeners) {
      listener(campaignId, event);
    }
  }

  private logAudit(
    campaignId: string | null,
    userId: string | null,
    action: string,
    details: Record<string, unknown>,
  ): void {
    this.handle.sqlite
      .prepare(
        'INSERT INTO audit_log (campaign_id, user_id, action, details_json, created_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run(campaignId, userId, action, JSON.stringify(details), new Date().toISOString());
  }

  private syncRelationalTables(state: CampaignState, cursorIndex: number): void {
    const db = this.handle.sqlite;
    const cid = state.campaign.id;

    db.prepare(
      `UPDATE campaigns
       SET name = ?, active_scene_id = ?, active_combat_id = ?, revision = ?, cursor_index = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      state.campaign.name,
      state.campaign.activeSceneId,
      state.campaign.activeCombatId,
      state.campaign.revision,
      cursorIndex,
      state.campaign.updatedAt,
      cid,
    );

    // Replace materialized tables for this campaign atomically within the caller's transaction.
    const tablesToClear = [
      'scenes',
      'encounter_blueprints',
      'atlas_hexes',
      'atlas_routes',
      'actors',
      'tokens',
      'containers',
      'items',
      'loot_drops',
      'npcs',
      'quests',
      'factions',
      'combats',
      'journals',
      'chapters',
      'channels',
      'messages',
    ];
    for (const table of tablesToClear) {
      db.prepare(`DELETE FROM ${table} WHERE campaign_id = ?`).run(cid);
    }

    const insScene = db.prepare(
      'INSERT INTO scenes (id, campaign_id, name, data_json) VALUES (?, ?, ?, ?)',
    );
    for (const s of Object.values(state.scenes)) {
      insScene.run(s.id, cid, s.name, JSON.stringify(s));
    }

    const insBp = db.prepare(
      'INSERT INTO encounter_blueprints (id, campaign_id, name, visibility, data_json) VALUES (?, ?, ?, ?, ?)',
    );
    for (const bp of Object.values(state.encounterBlueprints)) {
      insBp.run(bp.id, cid, bp.name, bp.visibility, JSON.stringify(bp));
    }

    const insHex = db.prepare(
      'INSERT INTO atlas_hexes (id, campaign_id, name, q, r, visibility, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const h of Object.values(state.atlasHexes)) {
      insHex.run(h.id, cid, h.name, h.q, h.r, h.visibility, JSON.stringify(h));
    }

    const insRoute = db.prepare(
      'INSERT INTO atlas_routes (id, campaign_id, site_id, position, arrived_at) VALUES (?, ?, ?, ?, ?)',
    );
    for (const r of state.atlasRoutes) {
      insRoute.run(r.id, cid, r.siteId, r.position, r.arrivedAt);
    }

    const insActor = db.prepare(
      'INSERT INTO actors (id, campaign_id, name, kind, owner_actor_id, visibility, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const a of Object.values(state.actors)) {
      insActor.run(a.id, cid, a.name, a.kind, a.ownerActorId, a.visibility, JSON.stringify(a));
    }

    const insTok = db.prepare(
      'INSERT INTO tokens (id, campaign_id, scene_id, actor_id, x, y, visibility, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    );
    for (const t of Object.values(state.tokens)) {
      insTok.run(t.id, cid, t.sceneId, t.actorId, t.x, t.y, t.visibility, JSON.stringify(t));
    }

    const insCont = db.prepare(
      'INSERT INTO containers (id, campaign_id, owner_actor_id, name, data_json) VALUES (?, ?, ?, ?, ?)',
    );
    for (const c of Object.values(state.containers)) {
      insCont.run(c.id, cid, c.ownerActorId, c.name, JSON.stringify(c));
    }

    const insItem = db.prepare(
      'INSERT INTO items (id, campaign_id, owner_actor_id, container_id, name, data_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const i of Object.values(state.items)) {
      insItem.run(i.id, cid, i.ownerActorId, i.containerId, i.name, JSON.stringify(i));
    }

    db.prepare(
      `INSERT INTO party_treasury (campaign_id, pp, gp, sp, cp) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(campaign_id) DO UPDATE SET pp = excluded.pp, gp = excluded.gp, sp = excluded.sp, cp = excluded.cp`,
    ).run(
      cid,
      state.partyTreasury.pp,
      state.partyTreasury.gp,
      state.partyTreasury.sp,
      state.partyTreasury.cp,
    );

    const insLoot = db.prepare(
      'INSERT INTO loot_drops (id, campaign_id, title, visibility, data_json) VALUES (?, ?, ?, ?, ?)',
    );
    for (const l of Object.values(state.lootDrops)) {
      insLoot.run(l.id, cid, l.title, l.visibility, JSON.stringify(l));
    }

    const insNpc = db.prepare(
      'INSERT INTO npcs (id, campaign_id, name, attitude, visibility, data_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const n of Object.values(state.npcs)) {
      insNpc.run(n.id, cid, n.name, n.attitude, n.visibility, JSON.stringify(n));
    }

    const insQuest = db.prepare(
      'INSERT INTO quests (id, campaign_id, title, status, visibility, data_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const q of Object.values(state.quests)) {
      insQuest.run(q.id, cid, q.title, q.status, q.visibility, JSON.stringify(q));
    }

    const insFaction = db.prepare(
      'INSERT INTO factions (id, campaign_id, faction_name, title, visibility, data_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const f of Object.values(state.factions)) {
      insFaction.run(f.id, cid, f.factionName, f.title, f.visibility, JSON.stringify(f));
    }

    const insCombat = db.prepare(
      'INSERT INTO combats (id, campaign_id, scene_id, active, data_json) VALUES (?, ?, ?, ?, ?)',
    );
    for (const c of Object.values(state.combats)) {
      insCombat.run(c.id, cid, c.sceneId, c.active ? 1 : 0, JSON.stringify(c));
    }

    const insJournal = db.prepare(
      'INSERT INTO journals (id, campaign_id, title, visibility, data_json) VALUES (?, ?, ?, ?, ?)',
    );
    for (const j of Object.values(state.journals)) {
      insJournal.run(j.id, cid, j.title, j.visibility, JSON.stringify(j));
    }

    const insChapter = db.prepare(
      'INSERT INTO chapters (id, campaign_id, title, from_seq, to_seq, visibility, data_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
    );
    for (const ch of Object.values(state.chapters)) {
      insChapter.run(ch.id, cid, ch.title, ch.fromSeq, ch.toSeq, ch.visibility, JSON.stringify(ch));
    }

    const insChan = db.prepare(
      'INSERT INTO channels (id, campaign_id, name, kind, visibility) VALUES (?, ?, ?, ?, ?)',
    );
    for (const ch of Object.values(state.channels)) {
      insChan.run(ch.id, cid, ch.name, ch.kind, ch.visibility);
    }

    const insMsg = db.prepare(
      'INSERT INTO messages (id, campaign_id, channel_id, visibility, created_at, data_json) VALUES (?, ?, ?, ?, ?, ?)',
    );
    for (const m of Object.values(state.messages)) {
      insMsg.run(m.id, cid, m.channelId, m.visibility, m.createdAt, JSON.stringify(m));
    }
  }

  private loadRawState(campaignId: string): { state: CampaignState; cursorIndex: number } {
    const camp = this.handle.sqlite
      .prepare('SELECT cursor_index FROM campaigns WHERE id = ?')
      .get(campaignId) as { cursor_index: number } | undefined;
    if (!camp) {
      throw new Error(`Campaign not found: ${campaignId}`);
    }

    const snap = this.handle.sqlite
      .prepare('SELECT state_json FROM snapshots WHERE campaign_id = ? AND history_index = ?')
      .get(campaignId, camp.cursor_index) as { state_json: string } | undefined;
    if (!snap) {
      throw new Error(
        `Snapshot missing for campaign ${campaignId} at history_index ${camp.cursor_index}.`,
      );
    }

    return {
      state: CampaignStateSchema.parse(JSON.parse(snap.state_json)),
      cursorIndex: camp.cursor_index,
    };
  }

  private getNextSeq(campaignId: string): number {
    const row = this.handle.sqlite
      .prepare('SELECT COALESCE(MAX(seq), 0) AS max_seq FROM domain_events WHERE campaign_id = ?')
      .get(campaignId) as { max_seq: number };
    return row.max_seq + 1;
  }

  createCampaign(params: { id?: string; name: string; ownerUserId: string }): CampaignState {
    const id = params.id ?? `camp-${randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();
    const initialState = createEmptyCampaignState({ id, name: params.name, nowIso });

    const tx = this.handle.sqlite.transaction(() => {
      this.handle.sqlite
        .prepare(
          `INSERT INTO campaigns (id, name, ruleset, active_scene_id, active_combat_id, revision, cursor_index, created_at, updated_at)
           VALUES (?, ?, 'pf1e', NULL, NULL, 0, 0, ?, ?)`,
        )
        .run(id, params.name, nowIso, nowIso);

      this.handle.sqlite
        .prepare(
          `INSERT INTO campaign_members (campaign_id, user_id, role, actor_ids_json, joined_at)
           VALUES (?, ?, 'gm', '[]', ?)`,
        )
        .run(id, params.ownerUserId, nowIso);

      this.handle.sqlite
        .prepare(
          `INSERT INTO snapshots (campaign_id, history_index, seq, state_json, created_at)
           VALUES (?, 0, 0, ?, ?)`,
        )
        .run(id, JSON.stringify(initialState), nowIso);

      this.syncRelationalTables(initialState, 0);
      this.logAudit(id, params.ownerUserId, 'campaign.created', { name: params.name });
    });

    tx();
    return initialState;
  }

  listCampaigns(): Array<{
    id: string;
    name: string;
    ruleset: string;
    revision: number;
    updatedAt: string;
  }> {
    const rows = this.handle.sqlite
      .prepare(
        'SELECT id, name, ruleset, revision, updated_at FROM campaigns ORDER BY updated_at DESC',
      )
      .all() as Array<{
      id: string;
      name: string;
      ruleset: string;
      revision: number;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      ruleset: r.ruleset,
      revision: r.revision,
      updatedAt: r.updated_at,
    }));
  }

  getCampaignState(campaignId: string, viewer: ViewerContext): CampaignState {
    const { state } = this.loadRawState(campaignId);
    return projectCampaignForViewer(state, viewer);
  }

  getActorComputedSheet(
    campaignId: string,
    actorId: string,
    viewer: ViewerContext,
    buffs: readonly ActiveBuff[] = [],
  ): ComputedCharacterSheet {
    const visibleState = this.getCampaignState(campaignId, viewer);
    const actor = visibleState.actors[actorId];
    if (!actor) {
      throw new Error(`Actor not found or not visible: ${actorId}`);
    }
    const items = Object.values(visibleState.items);
    const containers = Object.values(visibleState.containers);
    const controlledUndead = Object.values(visibleState.actors).filter(
      (a) => a.kind === 'undead' && a.ownerActorId === actor.id,
    );
    return recomputeCharacterSheet(actor, {
      items,
      containers,
      buffs,
      controlledUndead,
    });
  }

  /**
   * Deterministic PF1e Command Pre-Resolution:
   * Evaluates `rules.*` commands using `@aigm/rules-pf1e` against the authoritative
   * state snapshot so every committed DomainEvent carries verifiable math breakdowns
   * and roll receipts.
   */
  private hydrateDeterministicRulesCommand(
    state: CampaignState,
    command: CommandEnvelope,
  ): CommandEnvelope {
    if (!command.type.startsWith('rules.')) {
      return command;
    }

    const p = command.payload;
    const rollInput = {
      mode: (p.rollMode as RollMode | undefined) ?? undefined,
      seed:
        typeof p.seed === 'string' && p.seed.length > 0
          ? p.seed
          : `${command.campaignId}:${command.opId}`,
      physicalFaces: Array.isArray(p.physicalFaces) ? (p.physicalFaces as number[]) : undefined,
      requestId: typeof p.requestId === 'string' ? p.requestId : `req-${command.opId}`,
      campaignId: command.campaignId,
    };

    const items = Object.values(state.items);
    const containers = Object.values(state.containers);
    const buffs = Array.isArray(p.buffs) ? (p.buffs as ActiveBuff[]) : [];

    switch (command.type) {
      case 'rules.resolve_check': {
        const actorId = String(p.actorId ?? '');
        const actor = state.actors[actorId];
        if (!actor) throw new Error(`Actor not found: ${actorId}`);
        const checkKind = String(p.checkKind ?? 'skill') as 'skill' | 'save' | 'concentration';

        if (checkKind === 'save') {
          const saveType = String(p.saveType ?? 'will') as 'fort' | 'ref' | 'will';
          const dc = Number(p.dc ?? 10);
          const res = resolveSavingThrow({ actor, saveType, dc, buffs, roll: rollInput });
          return {
            ...command,
            payload: {
              ...p,
              actorId,
              checkKind,
              saveType,
              dc,
              label: `${actor.name}: ${saveType.toUpperCase()} save (DC ${dc})`,
              succeeded: res.succeeded,
              breakdown: res.breakdown as unknown as Record<string, unknown>,
              rollReceipt: res.rollReceipt as unknown as Record<string, unknown> | undefined,
              pendingRollRequest: res.pendingRollRequest as unknown as
                | Record<string, unknown>
                | undefined,
            },
          };
        }

        if (checkKind === 'concentration') {
          const dc = Number(p.dc ?? 15);
          const reason = typeof p.reason === 'string' ? p.reason : 'Spellcasting';
          const res = resolveConcentrationCheck({
            actor,
            dc,
            reason,
            castingDefensively: Boolean(p.castingDefensively),
            buffs,
            roll: rollInput,
          });
          return {
            ...command,
            payload: {
              ...p,
              actorId,
              checkKind,
              dc,
              reason,
              label: `${actor.name}: Concentration (${reason}, DC ${dc})`,
              succeeded: res.succeeded,
              breakdown: res.breakdown as unknown as Record<string, unknown>,
              rollReceipt: res.rollReceipt as unknown as Record<string, unknown> | undefined,
              pendingRollRequest: res.pendingRollRequest as unknown as
                | Record<string, unknown>
                | undefined,
            },
          };
        }

        const skillName = String(p.skillName ?? 'Perception');
        const dc = typeof p.dc === 'number' ? p.dc : null;
        const res = resolveSkillCheck({
          actor,
          skillName,
          dc,
          items,
          containers,
          buffs,
          roll: rollInput,
        });
        return {
          ...command,
          payload: {
            ...p,
            actorId,
            checkKind: 'skill',
            skillName,
            dc,
            label: `${actor.name}: ${skillName}${dc !== null ? ` (DC ${dc})` : ''}`,
            succeeded: res.succeeded,
            breakdown: res.breakdown as unknown as Record<string, unknown>,
            rollReceipt: res.rollReceipt as unknown as Record<string, unknown> | undefined,
            pendingRollRequest: res.pendingRollRequest as unknown as
              | Record<string, unknown>
              | undefined,
          },
        };
      }

      case 'rules.resolve_attack': {
        const attackerId = String(p.attackerId ?? '');
        const targetId = String(p.targetId ?? '');
        const attacker = state.actors[attackerId];
        if (!attacker) throw new Error(`Attacker not found: ${attackerId}`);
        const target = state.actors[targetId];
        if (!target) throw new Error(`Target not found: ${targetId}`);

        const targetBuffs = Array.isArray(p.targetBuffs) ? (p.targetBuffs as ActiveBuff[]) : [];
        const res = resolveAttack({
          attacker,
          target,
          attackId: typeof p.attackId === 'string' ? p.attackId : undefined,
          attackName: typeof p.attackName === 'string' ? p.attackName : undefined,
          attackKind: p.attackKind as 'melee' | 'ranged' | 'special' | undefined,
          touchAttack: Boolean(p.touchAttack),
          targetFlatFooted: Boolean(p.targetFlatFooted),
          flanking: Boolean(p.flanking),
          coverAcBonus: typeof p.coverAcBonus === 'number' ? p.coverAcBonus : 0,
          attackerBuffs: buffs,
          targetBuffs,
          damageFormulaOverride:
            typeof p.damageFormulaOverride === 'string' ? p.damageFormulaOverride : undefined,
          roll: rollInput,
          damageSeed: typeof p.damageSeed === 'string' ? p.damageSeed : `${rollInput.seed}:damage`,
        });

        return {
          ...command,
          payload: {
            ...p,
            attackerId,
            targetId,
            attackName: res.attackName,
            attackKind: res.attackKind,
            targetAc: res.targetAc,
            hit: res.hit,
            criticalThreat: res.criticalThreat,
            totalDamage: res.totalDamage,
            attackBreakdown: res.attackBreakdown as unknown as Record<string, unknown>,
            rollReceipt: res.rollReceipt as unknown as Record<string, unknown> | undefined,
            damageReceipt: res.damageReceipt as unknown as Record<string, unknown> | undefined,
            pendingRollRequest: res.pendingRollRequest as unknown as
              | Record<string, unknown>
              | undefined,
          },
        };
      }

      case 'rules.cast_spell': {
        const casterId = String(p.casterId ?? '');
        const caster = state.actors[casterId];
        if (!caster) throw new Error(`Caster not found: ${casterId}`);
        const spellName = String(p.spellName ?? '');
        const res = resolveSpellCast({
          caster,
          spellName,
          spellLevel: typeof p.spellLevel === 'number' ? p.spellLevel : undefined,
          school: typeof p.school === 'string' ? p.school : undefined,
          useArcaneBond: Boolean(p.useArcaneBond),
          wearingArcaneBondItem:
            typeof p.wearingArcaneBondItem === 'boolean' ? p.wearingArcaneBondItem : undefined,
          items,
          buffs,
          roll: rollInput,
        });

        return {
          ...command,
          payload: {
            ...p,
            casterId,
            spellName: res.spellName,
            spellLevel: res.spellLevel,
            school: res.school,
            saveDc: res.saveDc,
            isOppositionSchool: res.isOppositionSchool,
            slotsRequired: res.slotsRequired,
            useArcaneBond: res.usedArcaneBond,
            castSucceeded: res.castSucceeded,
            failureReason: res.failureReason,
            saveDcBreakdown: res.saveDcBreakdown as unknown as Record<string, unknown>,
            arcaneBondConcentrationCheck: res.arcaneBondConcentrationCheck as unknown as
              | Record<string, unknown>
              | undefined,
            resourceDeltas: [...res.resourceDeltas],
          },
        };
      }

      case 'rules.grave_touch': {
        const casterId = String(p.casterId ?? '');
        const targetId = String(p.targetId ?? '');
        const caster = state.actors[casterId];
        if (!caster) throw new Error(`Caster not found: ${casterId}`);
        const target = state.actors[targetId];
        if (!target) throw new Error(`Target not found: ${targetId}`);

        const targetBuffs = Array.isArray(p.targetBuffs) ? (p.targetBuffs as ActiveBuff[]) : [];
        const res = resolveGraveTouch({
          caster,
          target,
          conditionId: `cond-gt-${command.opId}`,
          casterBuffs: buffs,
          targetBuffs,
          roll: rollInput,
        });

        return {
          ...command,
          payload: {
            ...p,
            casterId,
            targetId,
            resourceId: res.resourceId,
            usesBefore: res.usesBefore,
            usesAfter: res.usesAfter,
            maxUses: res.maxUses,
            touchAttack: res.touchAttack as unknown as Record<string, unknown>,
            appliedCondition: res.appliedCondition,
            escalatedToFrightened: res.escalatedToFrightened,
            nextTargetConditions: res.nextTargetConditions,
          },
        };
      }

      case 'rules.submit_physical_roll': {
        const req = PendingRollRequestSchema.parse(p.request);
        const rawFaces = Array.isArray(p.rawFaces) ? (p.rawFaces as number[]) : [];
        const receipt = submitPhysicalRoll(req, rawFaces);
        return {
          ...command,
          payload: {
            ...p,
            request: req as unknown as Record<string, unknown>,
            rawFaces,
            receipt: receipt as unknown as Record<string, unknown>,
          },
        };
      }

      default:
        return command;
    }
  }

  dispatch(rawCommand: CommandEnvelope): DispatchReceipt {
    const command = CommandEnvelopeSchema.parse(rawCommand);
    const db = this.handle.sqlite;

    const result = db.transaction((): DispatchReceipt => {
      // Idempotency check by (campaign_id, op_id)
      const existing = db
        .prepare('SELECT * FROM domain_events WHERE campaign_id = ? AND op_id = ?')
        .get(command.campaignId, command.opId) as
        | {
            event_id: string;
            campaign_id: string;
            seq: number;
            op_id: string;
            type: string;
            visibility: string;
            payload_json: string;
            ui_attention_json: string | null;
            occurred_at: string;
          }
        | undefined;

      if (existing) {
        const { state } = this.loadRawState(command.campaignId);
        const existingEvent = DomainEventSchema.parse({
          eventId: existing.event_id,
          seq: existing.seq,
          opId: existing.op_id,
          campaignId: existing.campaign_id,
          type: existing.type,
          payload: JSON.parse(existing.payload_json),
          visibility: existing.visibility,
          uiAttention: existing.ui_attention_json
            ? JSON.parse(existing.ui_attention_json)
            : undefined,
          occurredAt: existing.occurred_at,
        });
        return {
          event: existingEvent,
          revision: state.campaign.revision,
          idempotentReplay: true,
          state,
        };
      }

      const { state, cursorIndex } = this.loadRawState(command.campaignId);
      const nextSeq = this.getNextSeq(command.campaignId);
      const nowIso = new Date().toISOString();
      const eventId = `evt-${randomUUID().slice(0, 12)}`;

      const hydratedCommand = this.hydrateDeterministicRulesCommand(state, command);
      const { nextState, event } = applyCommandToState({
        state,
        command: hydratedCommand,
        nextSeq,
        eventId,
        nowIso,
      });

      // Discard redo branch if dispatching after an Undo.
      db.prepare('DELETE FROM snapshots WHERE campaign_id = ? AND history_index > ?').run(
        command.campaignId,
        cursorIndex,
      );

      const nextHistoryIndex = cursorIndex + 1;
      db.prepare(
        `INSERT INTO domain_events (event_id, campaign_id, seq, op_id, type, visibility, payload_json, ui_attention_json, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        event.eventId,
        event.campaignId,
        event.seq,
        event.opId,
        event.type,
        event.visibility,
        JSON.stringify(event.payload),
        event.uiAttention ? JSON.stringify(event.uiAttention) : null,
        event.occurredAt,
      );

      db.prepare(
        `INSERT INTO snapshots (campaign_id, history_index, seq, state_json, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(command.campaignId, nextHistoryIndex, event.seq, JSON.stringify(nextState), nowIso);

      this.syncRelationalTables(nextState, nextHistoryIndex);
      this.logAudit(command.campaignId, command.issuedBy.userId, command.type, {
        opId: command.opId,
        seq: event.seq,
      });

      return {
        event,
        revision: nextState.campaign.revision,
        idempotentReplay: false,
        state: nextState,
      };
    })();

    if (!result.idempotentReplay) {
      this.emit(command.campaignId, result.event);
    }
    return result;
  }

  undo(campaignId: string, userId: string): { state: CampaignState; event: DomainEvent } {
    const db = this.handle.sqlite;
    const outcome = db.transaction(() => {
      const { cursorIndex } = this.loadRawState(campaignId);
      if (cursorIndex <= 0) {
        throw new Error('Nothing to undo.');
      }

      const targetIndex = cursorIndex - 1;
      const snap = db
        .prepare('SELECT state_json FROM snapshots WHERE campaign_id = ? AND history_index = ?')
        .get(campaignId, targetIndex) as { state_json: string } | undefined;
      if (!snap) throw new Error('Undo snapshot missing.');

      const restoredState = CampaignStateSchema.parse(JSON.parse(snap.state_json));
      const nextSeq = this.getNextSeq(campaignId);
      const nowIso = new Date().toISOString();
      const event: DomainEvent = {
        eventId: `evt-${randomUUID().slice(0, 12)}`,
        seq: nextSeq,
        opId: `undo-${nextSeq}`,
        campaignId,
        type: 'campaign.undo',
        payload: { restoredHistoryIndex: targetIndex, revision: restoredState.campaign.revision },
        visibility: 'party',
        uiAttention: {
          domains: ['map', 'character', 'party_gear', 'quests', 'npcs'],
          summary: `Undid last change (history step ${targetIndex}).`,
          severity: 'info',
        },
        occurredAt: nowIso,
      };

      db.prepare(
        `INSERT INTO domain_events (event_id, campaign_id, seq, op_id, type, visibility, payload_json, ui_attention_json, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        event.eventId,
        event.campaignId,
        event.seq,
        event.opId,
        event.type,
        event.visibility,
        JSON.stringify(event.payload),
        JSON.stringify(event.uiAttention),
        event.occurredAt,
      );

      this.syncRelationalTables(restoredState, targetIndex);
      this.logAudit(campaignId, userId, 'campaign.undo', { restoredHistoryIndex: targetIndex });
      return { state: restoredState, event };
    })();

    this.emit(campaignId, outcome.event);
    return outcome;
  }

  redo(campaignId: string, userId: string): { state: CampaignState; event: DomainEvent } {
    const db = this.handle.sqlite;
    const outcome = db.transaction(() => {
      const { cursorIndex } = this.loadRawState(campaignId);
      const targetIndex = cursorIndex + 1;
      const snap = db
        .prepare('SELECT state_json FROM snapshots WHERE campaign_id = ? AND history_index = ?')
        .get(campaignId, targetIndex) as { state_json: string } | undefined;
      if (!snap) {
        throw new Error('Nothing to redo.');
      }

      const restoredState = CampaignStateSchema.parse(JSON.parse(snap.state_json));
      const nextSeq = this.getNextSeq(campaignId);
      const nowIso = new Date().toISOString();
      const event: DomainEvent = {
        eventId: `evt-${randomUUID().slice(0, 12)}`,
        seq: nextSeq,
        opId: `redo-${nextSeq}`,
        campaignId,
        type: 'campaign.redo',
        payload: { restoredHistoryIndex: targetIndex, revision: restoredState.campaign.revision },
        visibility: 'party',
        uiAttention: {
          domains: ['map', 'character', 'party_gear', 'quests', 'npcs'],
          summary: `Redid change (history step ${targetIndex}).`,
          severity: 'info',
        },
        occurredAt: nowIso,
      };

      db.prepare(
        `INSERT INTO domain_events (event_id, campaign_id, seq, op_id, type, visibility, payload_json, ui_attention_json, occurred_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        event.eventId,
        event.campaignId,
        event.seq,
        event.opId,
        event.type,
        event.visibility,
        JSON.stringify(event.payload),
        JSON.stringify(event.uiAttention),
        event.occurredAt,
      );

      this.syncRelationalTables(restoredState, targetIndex);
      this.logAudit(campaignId, userId, 'campaign.redo', { restoredHistoryIndex: targetIndex });
      return { state: restoredState, event };
    })();

    this.emit(campaignId, outcome.event);
    return outcome;
  }

  getEventsSince(campaignId: string, sinceSeq: number, viewer: ViewerContext): DomainEvent[] {
    const rows = this.handle.sqlite
      .prepare('SELECT * FROM domain_events WHERE campaign_id = ? AND seq > ? ORDER BY seq ASC')
      .all(campaignId, sinceSeq) as Array<{
      event_id: string;
      campaign_id: string;
      seq: number;
      op_id: string;
      type: string;
      visibility: string;
      payload_json: string;
      ui_attention_json: string | null;
      occurred_at: string;
    }>;

    const out: DomainEvent[] = [];
    for (const r of rows) {
      const evt = DomainEventSchema.parse({
        eventId: r.event_id,
        seq: r.seq,
        opId: r.op_id,
        campaignId: r.campaign_id,
        type: r.type,
        payload: JSON.parse(r.payload_json),
        visibility: r.visibility,
        uiAttention: r.ui_attention_json ? JSON.parse(r.ui_attention_json) : undefined,
        occurredAt: r.occurred_at,
      });
      const projected = projectEventForViewer(evt, viewer);
      if (projected) out.push(projected);
    }
    return out;
  }

  getAuditLog(campaignId: string): Array<{
    id: number;
    userId: string | null;
    action: string;
    details: Record<string, unknown>;
    createdAt: string;
  }> {
    const rows = this.handle.sqlite
      .prepare(
        'SELECT id, user_id, action, details_json, created_at FROM audit_log WHERE campaign_id = ? ORDER BY id DESC LIMIT 200',
      )
      .all(campaignId) as Array<{
      id: number;
      user_id: string | null;
      action: string;
      details_json: string;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      action: r.action,
      details: JSON.parse(r.details_json) as Record<string, unknown>,
      createdAt: r.created_at,
    }));
  }

  saveMapAsset(params: {
    id?: string;
    campaignId: string;
    name: string;
    mimeType: string;
    bytes: Buffer;
    widthPx?: number | null;
    heightPx?: number | null;
  }): { id: string; sizeBytes: number } {
    const id = params.id ?? `asset-${randomUUID().slice(0, 10)}`;
    const nowIso = new Date().toISOString();
    this.handle.sqlite
      .prepare(
        `INSERT INTO maps (id, campaign_id, name, mime_type, width_px, height_px, size_bytes, data_blob, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        params.campaignId,
        params.name,
        params.mimeType,
        params.widthPx ?? null,
        params.heightPx ?? null,
        params.bytes.byteLength,
        params.bytes,
        nowIso,
      );
    return { id, sizeBytes: params.bytes.byteLength };
  }

  getMapAsset(assetId: string): { mimeType: string; bytes: Buffer; name: string } | null {
    const row = this.handle.sqlite
      .prepare('SELECT name, mime_type, data_blob FROM maps WHERE id = ?')
      .get(assetId) as { name: string; mime_type: string; data_blob: Buffer } | undefined;
    if (!row) return null;
    return { name: row.name, mimeType: row.mime_type, bytes: row.data_blob };
  }

  importPorBundle(params: {
    campaignId: string;
    bundle: PorImportBundle;
    userId: string;
    opPrefix?: string;
  }): { primaryActorId: string; minionIds: string[]; eventCount: number } {
    const { campaignId, bundle, userId, opPrefix = `por-${bundle.sha256.slice(0, 10)}` } = params;
    const issuedAt = new Date().toISOString();
    const issuedBy = { userId, role: 'gm' as const, actorId: null };
    let count = 0;

    const runCmd = (suffix: string, type: string, payload: Record<string, unknown>) => {
      this.dispatch({
        commandId: `cmd-${randomUUID().slice(0, 10)}`,
        opId: `${opPrefix}-${suffix}`,
        campaignId,
        type,
        payload,
        issuedBy,
        issuedAt,
      });
      count += 1;
    };

    runCmd('primary-actor', 'actor.upsert', { actor: bundle.primaryActor });

    for (const minion of bundle.minions) {
      runCmd(`minion-${minion.id}`, 'actor.upsert', { actor: minion });
    }
    for (const container of bundle.containers) {
      runCmd(`cont-${container.id}`, 'inventory.upsert_container', { container });
    }
    for (const item of bundle.items) {
      runCmd(`item-${item.id}`, 'inventory.upsert_item', { item });
    }
    for (const npc of bundle.starterNpcs) {
      runCmd(`npc-${npc.id}`, 'npc.upsert', { npc });
    }
    for (const channel of bundle.starterChannels) {
      runCmd(`chan-${channel.id}`, 'channel.create', { channel });
    }

    return {
      primaryActorId: bundle.primaryActor.id,
      minionIds: bundle.minions.map((m) => m.id),
      eventCount: count,
    };
  }

  exportCampaignJson(campaignId: string): CampaignExportBundle {
    const { state } = this.loadRawState(campaignId);
    const gmViewer: ViewerContext = { userId: 'export', role: 'gm', actorIds: [] };
    const events = this.getEventsSince(campaignId, 0, gmViewer);
    return {
      format: 'aigm.campaign.export.v1',
      exportedAt: new Date().toISOString(),
      state,
      events,
    };
  }

  restoreCampaignJson(
    bundle: CampaignExportBundle,
    ownerUserId: string,
    newCampaignId?: string,
  ): CampaignState {
    if (bundle.format !== 'aigm.campaign.export.v1') {
      throw new Error(`Unsupported campaign export format: ${String(bundle.format)}`);
    }

    const parsedState = CampaignStateSchema.parse(bundle.state);
    const targetId = newCampaignId ?? parsedState.campaign.id;
    const nowIso = new Date().toISOString();
    const stateToStore: CampaignState = {
      ...parsedState,
      campaign: {
        ...parsedState.campaign,
        id: targetId,
        updatedAt: nowIso,
      },
    };

    this.handle.sqlite.transaction(() => {
      this.handle.sqlite.prepare('DELETE FROM campaigns WHERE id = ?').run(targetId);

      this.handle.sqlite
        .prepare(
          `INSERT INTO campaigns (id, name, ruleset, active_scene_id, active_combat_id, revision, cursor_index, created_at, updated_at)
           VALUES (?, ?, 'pf1e', ?, ?, ?, 0, ?, ?)`,
        )
        .run(
          targetId,
          stateToStore.campaign.name,
          stateToStore.campaign.activeSceneId,
          stateToStore.campaign.activeCombatId,
          stateToStore.campaign.revision,
          stateToStore.campaign.createdAt,
          nowIso,
        );

      this.handle.sqlite
        .prepare(
          `INSERT INTO campaign_members (campaign_id, user_id, role, actor_ids_json, joined_at)
           VALUES (?, ?, 'gm', '[]', ?)`,
        )
        .run(targetId, ownerUserId, nowIso);

      this.handle.sqlite
        .prepare(
          `INSERT INTO snapshots (campaign_id, history_index, seq, state_json, created_at)
           VALUES (?, 0, ?, ?, ?)`,
        )
        .run(targetId, stateToStore.campaign.revision, JSON.stringify(stateToStore), nowIso);

      this.syncRelationalTables(stateToStore, 0);
      this.logAudit(targetId, ownerUserId, 'campaign.restored', {
        sourceRevision: stateToStore.campaign.revision,
      });
    })();

    return stateToStore;
  }

  async backupSqlite(destinationPath: string): Promise<void> {
    await this.handle.sqlite.backup(destinationPath);
  }
}
