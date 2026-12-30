import { randomUUID } from 'node:crypto';
import {
  type CampaignState,
  type ChapterSummary,
  type ViewerContext,
  type VisibilityScope,
  canViewerSee,
  intersectScope,
} from '@aigm/domain';
import type { CampaignDbHandle } from '../db/sqlite.js';
import type { CommandEngine } from '../engine/command-engine.js';

export type MemoryEntityType =
  | 'chapter'
  | 'journal'
  | 'quest'
  | 'npc'
  | 'npc_secret'
  | 'atlas_hex'
  | 'faction_clock'
  | 'message';

export interface CampaignMemoryHit {
  readonly entityType: MemoryEntityType;
  readonly entityId: string;
  readonly title: string;
  readonly snippet: string;
  readonly visibility: VisibilityScope;
  readonly updatedAt: string;
}

function buildFtsQuery(raw: string): string {
  const tokens = raw
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `${t}*`).join(' AND ');
}

/**
 * Long-Horizon Campaign Memory & Chapter Compaction engine backed by local SQLite FTS5
 * (`campaign_memory_fts`) with strict visibility isolation (`party`, `gm_only`, `actor:<id>`).
 */
export class CampaignMemoryService {
  constructor(
    private readonly db: CampaignDbHandle,
    private readonly engine: CommandEngine,
  ) {}

  /**
   * Re-indexes all durable campaign entities into `campaign_memory_fts` cleanly,
   * splitting NPC `gmSecrets` into separate `gm_only` rows so player memory searches
   * can NEVER match or leak hidden GM secrets!
   */
  reindexCampaign(campaignId: string, state: CampaignState): number {
    const nowIso = new Date().toISOString();
    const rows: Array<{
      entityType: MemoryEntityType;
      entityId: string;
      visibility: VisibilityScope;
      title: string;
      body: string;
      updatedAt: string;
    }> = [];

    for (const ch of Object.values(state.chapters)) {
      rows.push({
        entityType: 'chapter',
        entityId: ch.id,
        visibility: ch.visibility,
        title: ch.title,
        body: ch.summary,
        updatedAt: ch.createdAt,
      });
    }

    for (const j of Object.values(state.journals)) {
      if (j.contextEnabled === false) continue;
      const meta = [j.folder, ...j.tags].filter(Boolean).join(' ');
      rows.push({
        entityType: 'journal',
        entityId: j.id,
        visibility: j.revealed ? j.visibility : 'gm_only',
        title: j.title,
        body: meta ? `${meta}\n${j.content}` : j.content,
        updatedAt: j.updatedAt,
      });
    }

    for (const q of Object.values(state.quests)) {
      const objText = q.objectives
        .map((o) => `${o.completed ? '[Done]' : '[Open]'} ${o.text}`)
        .join(' ');
      rows.push({
        entityType: 'quest',
        entityId: q.id,
        visibility: q.visibility,
        title: `${q.title} (${q.status})`,
        body: `${q.summary} ${objText}`.trim(),
        updatedAt: q.updatedAt ?? nowIso,
      });
    }

    for (const npc of Object.values(state.npcs)) {
      for (const h of npc.history) {
        rows.push({
          entityType: 'npc',
          entityId: npc.id,
          visibility: intersectScope(npc.visibility, h.visibility),
          title: npc.name,
          body: h.text,
          updatedAt: h.occurredAt,
        });
      }
      rows.push({
        entityType: 'npc',
        entityId: npc.id,
        visibility: npc.visibility,
        title: `${npc.name} (${npc.attitude})`,
        body: npc.publicSummary,
        updatedAt: nowIso,
      });
      if (npc.gmSecrets.trim().length > 0) {
        rows.push({
          entityType: 'npc_secret',
          entityId: npc.id,
          visibility: 'gm_only',
          title: `${npc.name} — GM Secret`,
          body: npc.gmSecrets.trim(),
          updatedAt: nowIso,
        });
      }
    }

    for (const hex of Object.values(state.atlasHexes)) {
      rows.push({
        entityType: 'atlas_hex',
        entityId: hex.id,
        visibility: hex.visibility,
        title: `${hex.name} (${hex.terrain}, ${hex.q},${hex.r})`,
        body: `${hex.notes} ${hex.history.join(' ')}`.trim(),
        updatedAt: nowIso,
      });
    }

    for (const clk of Object.values(state.factions)) {
      rows.push({
        entityType: 'faction_clock',
        entityId: clk.id,
        visibility: clk.visibility,
        title: `${clk.factionName}: ${clk.title}`,
        body: `Progress ${clk.filledSegments}/${clk.totalSegments} segments.`,
        updatedAt: nowIso,
      });
    }

    for (const msg of Object.values(state.messages)) {
      rows.push({
        entityType: 'message',
        entityId: msg.id,
        visibility: intersectScope(
          state.channels[msg.channelId]?.visibility ?? 'gm_only',
          msg.visibility,
        ),
        title: msg.senderName,
        body: msg.body,
        updatedAt: msg.createdAt,
      });
    }

    const tx = this.db.sqlite.transaction(() => {
      this.db.sqlite
        .prepare('DELETE FROM campaign_memory_fts WHERE campaign_id = ?')
        .run(campaignId);
      const insert = this.db.sqlite.prepare(
        `INSERT INTO campaign_memory_fts
          (campaign_id, entity_type, entity_id, visibility, title, body, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      for (const r of rows) {
        insert.run(
          campaignId,
          r.entityType,
          r.entityId,
          r.visibility,
          r.title,
          r.body,
          r.updatedAt,
        );
      }
      this.db.sqlite.prepare('INSERT OR IGNORE INTO memory_index_ready VALUES (?)').run(campaignId);
    });
    tx();
    return rows.length;
  }

  /**
   * Searches episodic campaign memory via SQLite FTS5, enforcing strict visibility projection.
   */
  searchMemory(params: {
    campaignId: string;
    query: string;
    viewer: ViewerContext;
    entityType?: MemoryEntityType;
    limit?: number;
  }): CampaignMemoryHit[] {
    const { campaignId, query, viewer, entityType, limit = 12 } = params;
    const ftsQuery = buildFtsQuery(query);
    if (!ftsQuery) return [];
    const scopes = ['party', ...viewer.actorIds.map((id) => `actor:${id}`)];
    const sql = `SELECT entity_type, entity_id, visibility, title, body, updated_at FROM campaign_memory_fts
     WHERE campaign_memory_fts MATCH ? AND campaign_id=?
     ${entityType ? 'AND entity_type=?' : ''}
     ${viewer.role === 'gm' ? '' : 'AND visibility IN (SELECT value FROM json_each(?))'}
     ORDER BY bm25(campaign_memory_fts),rowid LIMIT ?`;
    const db = this.db.sqlite;
    const rawRows = db.transaction(() => {
      if (!db.prepare('SELECT 1 FROM memory_index_ready WHERE campaign_id=?').get(campaignId)) {
        this.reindexCampaign(
          campaignId,
          this.engine.getCampaignState(campaignId, {
            userId: viewer.userId,
            role: 'gm',
            actorIds: [],
          }),
        );
      }
      return db
        .prepare(sql)
        .all(
          ftsQuery,
          campaignId,
          ...(entityType ? [entityType] : []),
          ...(viewer.role === 'gm' ? [] : [JSON.stringify(scopes)]),
          Math.max(1, limit),
        );
    })() as Array<{
      entity_type: MemoryEntityType;
      entity_id: string;
      visibility: VisibilityScope;
      title: string;
      body: string;
      updated_at: string;
    }>;

    const hits: CampaignMemoryHit[] = [];
    for (const row of rawRows) {
      if (!canViewerSee(row.visibility, viewer)) continue;
      hits.push({
        entityType: row.entity_type,
        entityId: row.entity_id,
        title: row.title,
        snippet: row.body.slice(0, 280),
        visibility: row.visibility,
        updatedAt: row.updated_at,
      });
      if (hits.length >= limit) break;
    }
    return hits;
  }

  /**
   * Deterministically compacts a sequence range of `domain_events` into a durable
   * `ChapterSummary` record (persisted via `chapter.compact` and indexed into FTS5).
   */
  compactChapter(params: {
    campaignId: string;
    gmUserId: string;
    title?: string;
    fromSeq?: number;
    toSeq?: number;
    customSummary?: string;
    visibility?: VisibilityScope;
  }): { chapter: ChapterSummary; eventsCompacted: number; indexedRows: number } {
    const { campaignId, gmUserId, customSummary, visibility = 'party' } = params;
    const gmViewer: ViewerContext = { userId: gmUserId, role: 'gm', actorIds: [] };
    const state = this.engine.getCampaignState(campaignId, gmViewer);

    const existingChapters = Object.values(state.chapters).sort((a, b) => a.toSeq - b.toSeq);
    const lastArchivedSeq =
      existingChapters.length > 0 ? (existingChapters[existingChapters.length - 1]?.toSeq ?? 0) : 0;

    const maxSeq = Math.max(1, this.engine.streamHead(campaignId).seq);
    const fromSeq = Math.max(1, params.fromSeq ?? lastArchivedSeq + 1);
    const toSeq = Math.max(fromSeq, params.toSeq ?? maxSeq);
    let eventsCompacted = 0;
    const uniqueLines: string[] = [];
    for (const page of this.engine.eventPages(campaignId, fromSeq - 1, gmViewer, toSeq)) {
      eventsCompacted += page.events.length;
      for (const event of page.events) {
        if (uniqueLines.length >= 14) break;
        if (visibility !== 'gm_only' && event.visibility !== 'party') continue;
        const line = event.uiAttention?.summary;
        if (line?.trim() && !uniqueLines.includes(line)) uniqueLines.push(line);
      }
    }

    const chapterNum = existingChapters.length + 1;
    const title = params.title?.trim() || `Chapter ${chapterNum} (Events #${fromSeq}–#${toSeq})`;
    const summary =
      customSummary?.trim() ||
      (uniqueLines.length > 0
        ? uniqueLines.map((l) => `• ${l}`).join('\n')
        : `Campaign chronicle archived across events #${fromSeq}–#${toSeq}.`);

    const chapter: ChapterSummary = {
      id: `chap-${chapterNum}-${randomUUID().slice(0, 6)}`,
      campaignId,
      title,
      fromSeq,
      toSeq,
      summary,
      visibility,
      createdAt: new Date().toISOString(),
    };

    const receipt = this.engine.dispatch({
      commandId: `cmd-${randomUUID().slice(0, 10)}`,
      opId: `chapter-compact-${Date.now()}-${randomUUID().slice(0, 5)}`,
      campaignId,
      type: 'chapter.compact',
      payload: { chapter },
      issuedBy: { userId: gmUserId, role: 'gm', actorId: null },
      issuedAt: chapter.createdAt,
    });

    const indexedRows = this.reindexCampaign(campaignId, receipt.state);
    return { chapter, eventsCompacted, indexedRows };
  }
}
