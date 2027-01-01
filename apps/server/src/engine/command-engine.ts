import { randomUUID } from 'node:crypto';
import {
  type CampaignState,
  CampaignStateSchema,
  type CommandEnvelope,
  CommandEnvelopeSchema,
  type DomainEvent,
  DomainEventSchema,
  type ModulePackage,
  ModulePackageSchema,
  type ViewerContext,
  applyCommandToState,
  captureOpeningWealth,
  createEmptyCampaignState,
  projectCampaignForViewer,
  projectEventForViewer,
  wealthTriggers,
} from '@aigm/domain';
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
  readonly assets?: Array<{
    id: string;
    name: string;
    mimeType: string;
    base64: string;
    widthPx: number | null;
    heightPx: number | null;
  }>;
  readonly state: CampaignState;
  readonly events: readonly DomainEvent[];
  readonly modules?: Record<string, ModulePackage>;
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

  private pending: DomainEvent[] | undefined;

  // Each group is synchronous. Nested dispatches use SQLite savepoints but share
  // one history slot and publish only after the outer transaction commits.
  atomic<T>(run: () => T): T {
    if (this.pending) return run();
    const events: DomainEvent[] = [];
    this.pending = events;
    let result: T;
    try {
      result = this.handle.sqlite.transaction(run).immediate();
    } finally {
      this.pending = undefined;
    }
    for (const event of events) this.emit(event.campaignId, event);
    return result;
  }

  resolveOnce<T>(campaignId: string, opId: string, request: unknown, run: () => T): T {
    const db = this.handle.sqlite;
    const key = JSON.stringify(request, (_, value) =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
        : value,
    );
    return this.atomic(() => {
      const prior = db
        .prepare(
          'SELECT request_json,response_json FROM action_receipts WHERE campaign_id=? AND op_id=?',
        )
        .get(campaignId, opId) as { request_json: string; response_json: string } | undefined;
      if (prior?.request_json === key) return JSON.parse(prior.response_json) as T;
      if (
        prior ||
        db
          .prepare('SELECT 1 FROM domain_events WHERE campaign_id=? AND op_id=?')
          .get(campaignId, opId)
      ) {
        throw Object.assign(
          new Error('Operation ID already used with a different or legacy request.'),
          { statusCode: 409 },
        );
      }
      const result = run();
      db.prepare('INSERT INTO action_receipts VALUES (?,?,?,?)').run(
        campaignId,
        opId,
        key,
        JSON.stringify(result),
      );
      return result;
    });
  }

  previousSenseMotive(campaignId: string, key: string): string | undefined {
    // Exclude undone events and discarded branches.
    const row = this.handle.sqlite
      .prepare(
        `SELECT json_extract(e.payload_json, '$.summary') AS summary
       FROM domain_events e JOIN campaigns c ON c.id=e.campaign_id
       JOIN snapshots s ON s.campaign_id=e.campaign_id AND s.seq=e.seq
       WHERE e.campaign_id=? AND e.type='rules.record_roll' AND s.history_index<=c.cursor_index
       AND json_extract(e.payload_json, '$.details.senseMotiveKey')=? LIMIT 1`,
      )
      .get(campaignId, key) as { summary: string } | undefined;
    return row?.summary;
  }

  streamHead(campaignId: string) {
    const initial = this.handle.sqlite
      .prepare('SELECT created_at FROM snapshots WHERE campaign_id=? AND history_index=0')
      .get(campaignId) as { created_at: string } | undefined;
    if (!initial) throw new Error('Campaign not found');
    return { generation: initial.created_at, seq: this.getNextSeq(campaignId) - 1 };
  }

  private emit(campaignId: string, event: DomainEvent): void {
    for (const listener of this.listeners) {
      try {
        listener(campaignId, event);
      } catch {
        console.warn('Campaign listener failed after commit', event.eventId);
      }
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

  private syncRelationalTables(
    state: CampaignState,
    cursorIndex: number,
    movedTokenId?: string,
  ): void {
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

    // token.move only changes the campaign header and one token. Keep the
    // full rebuild for history navigation, imports and missing projections.
    const moved = movedTokenId ? state.tokens[movedTokenId] : undefined;
    if (
      moved &&
      db
        .prepare('UPDATE tokens SET x=?,y=?,data_json=? WHERE campaign_id=? AND id=?')
        .run(moved.x, moved.y, JSON.stringify(moved), cid, moved.id).changes === 1
    )
      return;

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

    const state = CampaignStateSchema.parse(JSON.parse(snap.state_json));
    if (!state.wealthBaseline) {
      // Older saves have no opening balances. Only use the active undo branch.
      const openings = this.handle.sqlite.prepare(`
        SELECT prior.state_json FROM snapshots s
        JOIN domain_events e ON e.campaign_id=s.campaign_id AND e.seq=s.seq
        JOIN snapshots prior ON prior.campaign_id=s.campaign_id AND prior.history_index=s.history_index-1
        WHERE s.campaign_id=? AND s.history_index<=? AND e.type IN (SELECT value FROM json_each(?))
        ORDER BY s.history_index`);
      const pcs = Object.values(state.actors).filter((a) => a.kind === 'pc');
      state.wealthBaseline = { coinsCp: {}, quantities: {} };
      for (const row of openings.iterate(
        campaignId,
        camp.cursor_index,
        JSON.stringify(wealthTriggers),
      ) as Iterable<{ state_json: string }>) {
        captureOpeningWealth(state, CampaignStateSchema.parse(JSON.parse(row.state_json)));
        if (pcs.every((a) => state.wealthBaseline?.coinsCp[a.id] !== undefined)) break;
      }
      const initial = this.handle.sqlite
        .prepare('SELECT seq FROM snapshots WHERE campaign_id=? AND history_index=0')
        .get(campaignId) as { seq: number } | undefined;
      if (initial?.seq) state.wealthBaseline.needsReview = true;
    }
    return { state, cursorIndex: camp.cursor_index };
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

  dispatch(
    rawCommand: CommandEnvelope,
    origin: NonNullable<DomainEvent['origin']> = 'table',
  ): DispatchReceipt {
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

      if (existing && this.pending)
        throw Object.assign(new Error('Operation step already committed.'), { statusCode: 409 });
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

      const { nextState, event: applied } = applyCommandToState({
        state,
        command,
        nextSeq,
        eventId,
        nowIso,
      });

      const event = { ...applied, origin };
      // Store heavy image data once. Snapshots control which packages are reachable.
      if (command.type === 'module.import') {
        this.storeModule(command.campaignId, eventId, command.payload.package);
      }

      // Discard redo branch if dispatching after an Undo.
      db.prepare('DELETE FROM snapshots WHERE campaign_id = ? AND history_index > ?').run(
        command.campaignId,
        cursorIndex,
      );

      const continued = this.pending?.some((evt) => evt.campaignId === command.campaignId);
      const nextHistoryIndex = continued ? cursorIndex : cursorIndex + 1;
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
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(campaign_id,history_index) DO UPDATE SET seq=excluded.seq,state_json=excluded.state_json,created_at=excluded.created_at`,
      ).run(command.campaignId, nextHistoryIndex, event.seq, JSON.stringify(nextState), nowIso);

      this.syncRelationalTables(
        nextState,
        nextHistoryIndex,
        event.type === 'token.move' ? String(event.payload.tokenId) : undefined,
      );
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
      if (this.pending) this.pending.push(result.event);
      else this.emit(command.campaignId, result.event);
    }
    return result;
  }

  undo(campaignId: string, userId: string) {
    return this.moveHistory(campaignId, userId, 'undo');
  }

  redo(campaignId: string, userId: string) {
    return this.moveHistory(campaignId, userId, 'redo');
  }

  private moveHistory(
    campaignId: string,
    userId: string,
    direction: 'undo' | 'redo',
  ): { state: CampaignState; event: DomainEvent } {
    const db = this.handle.sqlite;
    const outcome = db.transaction(() => {
      const { cursorIndex } = this.loadRawState(campaignId);
      if (direction === 'undo' && cursorIndex <= 0) {
        throw new Error('Nothing to undo.');
      }

      const targetIndex = cursorIndex + (direction === 'undo' ? -1 : 1);
      const snap = db
        .prepare('SELECT state_json FROM snapshots WHERE campaign_id = ? AND history_index = ?')
        .get(campaignId, targetIndex) as { state_json: string } | undefined;
      if (!snap)
        throw new Error(direction === 'undo' ? 'Undo snapshot missing.' : 'Nothing to redo.');

      const restoredState = CampaignStateSchema.parse(JSON.parse(snap.state_json));
      const nextSeq = this.getNextSeq(campaignId);
      const nowIso = new Date().toISOString();
      const event: DomainEvent = {
        eventId: `evt-${randomUUID().slice(0, 12)}`,
        seq: nextSeq,
        opId: `${direction}-${nextSeq}`,
        campaignId,
        type: `campaign.${direction}`,
        payload: { restoredHistoryIndex: targetIndex, revision: restoredState.campaign.revision },
        visibility: 'party',
        uiAttention: {
          domains: ['map', 'character', 'party_gear', 'quests', 'npcs'],
          summary: `${direction === 'undo' ? 'Undid last change' : 'Redid change'} (history step ${targetIndex}).`,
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
      this.logAudit(campaignId, userId, `campaign.${direction}`, {
        restoredHistoryIndex: targetIndex,
      });
      return { state: restoredState, event };
    })();

    this.emit(campaignId, outcome.event);
    return outcome;
  }

  getEventsSince(campaignId: string, sinceSeq: number, viewer: ViewerContext): DomainEvent[] {
    const events: DomainEvent[] = [];
    for (const page of this.eventPages(
      campaignId,
      sinceSeq,
      viewer,
      this.streamHead(campaignId).seq,
    ))
      events.push(...page.events);
    return events;
  }

  *eventPages(campaignId: string, sinceSeq: number, viewer: ViewerContext, through: number) {
    let cursor = sinceSeq;
    while (cursor < through) {
      const page = this.eventPage(campaignId, cursor, viewer, through);
      yield page;
      cursor = page.nextSeq;
    }
  }

  eventPage(
    campaignId: string,
    sinceSeq: number,
    viewer: ViewerContext,
    through: number,
    limit = 128,
  ) {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 256)
      throw new Error('Invalid event page size');
    const rows = this.handle.sqlite
      .prepare(
        'SELECT * FROM domain_events WHERE campaign_id=? AND seq>? AND seq<=? ORDER BY seq LIMIT ?',
      )
      .all(campaignId, sinceSeq, through, limit) as Array<{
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
    // Advance over private rows too, including fully hidden pages.
    const nextSeq = rows.length < limit ? through : (rows.at(-1)?.seq ?? through);
    return { events: out, nextSeq, through };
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

  assetCampaign(assetId: string) {
    return (
      this.handle.sqlite.prepare('SELECT campaign_id FROM maps WHERE id=?').get(assetId) as
        | { campaign_id: string }
        | undefined
    )?.campaign_id;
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

  private storeModule(campaignId: string, id: string, data: unknown): void {
    const pkg = ModulePackageSchema.parse(data);
    this.handle.sqlite
      .prepare('INSERT INTO module_packages (campaign_id, id, package_json) VALUES (?, ?, ?)')
      .run(campaignId, id, JSON.stringify(pkg));
  }

  private readModule(campaignId: string, id: string): ModulePackage {
    const row = this.handle.sqlite
      .prepare('SELECT package_json FROM module_packages WHERE campaign_id = ? AND id = ?')
      .get(campaignId, id) as { package_json: string } | undefined;
    if (!row) throw new Error('Missing module package.');
    return ModulePackageSchema.parse(JSON.parse(row.package_json));
  }

  getModule(campaignId: string, id: string, viewer: ViewerContext): ModulePackage | null {
    if (viewer.role !== 'gm' || !Object.hasOwn(this.loadRawState(campaignId).state.modules, id))
      return null;
    return this.readModule(campaignId, id);
  }

  exportCampaignJson(campaignId: string): CampaignExportBundle {
    const { state } = this.loadRawState(campaignId);
    const gmViewer: ViewerContext = { userId: 'export', role: 'gm', actorIds: [] };
    const events = this.getEventsSince(campaignId, 0, gmViewer);
    return {
      format: 'aigm.campaign.export.v1',
      exportedAt: new Date().toISOString(),
      assets: (
        this.handle.sqlite
          .prepare(
            'SELECT id,name,mime_type AS mimeType,width_px AS widthPx,height_px AS heightPx,data_blob FROM maps WHERE campaign_id=?',
          )
          .all(campaignId) as Array<{
          id: string;
          name: string;
          mimeType: string;
          widthPx: number | null;
          heightPx: number | null;
          data_blob: Buffer;
        }>
      ).map(({ data_blob, ...meta }) => ({ ...meta, base64: data_blob.toString('base64') })),
      modules: Object.fromEntries(
        Object.keys(state.modules).map((id) => [id, this.readModule(campaignId, id)]),
      ),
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
    if (typeof targetId !== 'string' || !targetId.trim() || targetId.length > 128)
      throw new Error('Invalid campaign ID.');
    const assets = new Map<string, string>();
    for (const asset of bundle.assets ?? []) {
      if (assets.has(asset.id)) throw new Error('Duplicate asset ID.');
      assets.set(asset.id, `asset-${randomUUID()}`);
    }
    // V1 is a state import. Never trust archive pointers into another campaign.
    const remapped = CampaignStateSchema.parse(
      JSON.parse(JSON.stringify(parsedState), (key, value) => {
        if (key === 'campaignId') return targetId;
        if (key === 'avatarAssetId' || key === 'mapAssetId') return assets.get(value) ?? null;
        return value;
      }),
    );
    remapped.maps = Object.fromEntries(
      Object.entries(remapped.maps).flatMap(([key, map]) => {
        const id = assets.get(key);
        return id ? [[id, { ...map, id }]] : [];
      }),
    );
    const nowIso = new Date().toISOString();
    const stateToStore: CampaignState = {
      ...remapped,
      campaign: {
        ...parsedState.campaign,
        id: targetId,
        updatedAt: nowIso,
      },
    };

    this.handle.sqlite.transaction(() => {
      if (this.handle.sqlite.prepare('SELECT 1 FROM campaigns WHERE id=?').get(targetId)) {
        throw Object.assign(
          new Error('Campaign already exists. Import a state copy with a new campaign ID.'),
          { statusCode: 409 },
        );
      }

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

      for (const asset of bundle.assets ?? []) {
        const bytes = Buffer.from(asset.base64, 'base64');
        if (bytes.toString('base64') !== asset.base64) throw new Error('Invalid asset data.');
        this.saveMapAsset({ ...asset, id: assets.get(asset.id), campaignId: targetId, bytes });
      }
      for (const id of Object.keys(stateToStore.modules)) {
        this.storeModule(targetId, id, bundle.modules?.[id]);
      }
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
