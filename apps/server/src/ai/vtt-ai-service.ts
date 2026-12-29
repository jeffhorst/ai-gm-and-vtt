import { randomUUID } from 'node:crypto';
import {
  type AiGmBackendPort,
  AiGmOrchestrator,
  AiGmToolExecutor,
  type EphemeralVttSignal,
  type GmAutonomyMode,
  type PendingToolApproval,
  type PlayerActionItem,
  type ToolExecutionResult,
  type ToolTraceEntry,
} from '@aigm/ai-gm';
import type { CampaignState, DomainEvent, PendingRollRequest, ViewerContext } from '@aigm/domain';
import { monsterBlueprintToActor } from '@aigm/rules-pf1e';
import type { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';
import type { CommandEngine } from '../engine/command-engine.js';
import type { CampaignMemoryService, MemoryEntityType } from '../memory/campaign-memory-service.js';

export type SignalListener = (campaignId: string, signal: EphemeralVttSignal) => void;

/**
 * Authoritative server-side AI GM service bridging `CommandEngine`, `Pf1eCompendiumService`,
 * `CampaignMemoryService`, the live Player Turn Inbox, ephemeral WebSocket signals,
 * Confirm-Mechanics approvals, and GM Tool Traces.
 */
export class VttAiService implements AiGmBackendPort {
  readonly executor: AiGmToolExecutor;
  readonly orchestrator: AiGmOrchestrator;

  private readonly inboxByCampaign = new Map<string, PlayerActionItem[]>();
  private readonly inboxWaiters = new Map<string, Set<(item: PlayerActionItem) => void>>();
  private readonly pendingRollsByCampaign = new Map<string, PendingRollRequest[]>();
  private readonly tracesByCampaign = new Map<string, ToolTraceEntry[]>();
  private readonly approvalsByCampaign = new Map<string, PendingToolApproval[]>();
  private readonly signalListeners = new Set<SignalListener>();
  private readonly unsubscribeEngine: () => void;

  constructor(
    private readonly engine: CommandEngine,
    private readonly compendium: Pf1eCompendiumService,
    private readonly gmUserId: string,
    private readonly memory?: CampaignMemoryService,
  ) {
    this.executor = new AiGmToolExecutor(this);
    this.orchestrator = new AiGmOrchestrator(this, this.executor);

    // Automatically capture player table actions into the Player Turn Inbox
    this.unsubscribeEngine = this.engine.subscribe((campaignId, event) => {
      this.captureDomainEventToInbox(campaignId, event);
    });
  }

  searchCampaignMemory(
    campaignId: string,
    params: { query: string; entityType?: string; includeGmSecrets?: boolean; limit?: number },
  ) {
    if (!this.memory) return [];
    const viewer: ViewerContext =
      params.includeGmSecrets === false
        ? { userId: this.gmUserId, role: 'player', actorIds: [] }
        : { userId: this.gmUserId, role: 'gm', actorIds: [] };
    return this.memory.searchMemory({
      campaignId,
      query: params.query,
      viewer,
      entityType: params.entityType as MemoryEntityType | undefined,
      limit: params.limit,
    });
  }

  compactChapter(
    campaignId: string,
    params: { title?: string; fromSeq?: number; toSeq?: number; customSummary?: string },
  ) {
    if (!this.memory) {
      throw new Error('CampaignMemoryService is not initialized.');
    }
    return this.memory.compactChapter({
      campaignId,
      gmUserId: this.gmUserId,
      ...params,
    });
  }

  dispose(): void {
    this.unsubscribeEngine();
    this.signalListeners.clear();
    this.inboxWaiters.clear();
  }

  subscribeSignals(fn: SignalListener): () => void {
    this.signalListeners.add(fn);
    return () => this.signalListeners.delete(fn);
  }

  broadcastSignal(campaignId: string, signal: EphemeralVttSignal): void {
    for (const fn of this.signalListeners) {
      fn(campaignId, signal);
    }
  }

  getCampaignState(campaignId: string): CampaignState {
    const gmViewer: ViewerContext = { userId: this.gmUserId, role: 'gm', actorIds: [] };
    return this.engine.getCampaignState(campaignId, gmViewer);
  }

  dispatchCommand(
    campaignId: string,
    type: string,
    payload: Record<string, unknown>,
    opPrefix = 'ai',
  ): { revision: number; event: DomainEvent; state: CampaignState } {
    const receipt = this.engine.dispatch({
      commandId: `cmd-${randomUUID().slice(0, 10)}`,
      opId: `${opPrefix}-${Date.now()}-${randomUUID().slice(0, 6)}`,
      campaignId,
      type,
      payload,
      issuedBy: { userId: this.gmUserId, role: 'gm', actorId: null },
      issuedAt: new Date().toISOString(),
    });
    return {
      revision: receipt.revision,
      event: receipt.event,
      state: receipt.state,
    };
  }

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
  ): { actorId: string; tokenId: string; state: CampaignState } {
    const bp = this.compendium.getParsedMonsterBlueprint(params.compendiumSlug);
    if (!bp) {
      throw new Error(`Compendium monster not found: ${params.compendiumSlug}`);
    }
    const suffix = randomUUID().slice(0, 6);
    const actorId = `actor-m-${suffix}`;
    const tokenId = `tok-m-${suffix}`;
    const vis = params.visibility ?? 'party';
    const actor = {
      ...monsterBlueprintToActor(bp, { campaignId, actorId, visibility: vis }),
      name: params.label ?? bp.name,
    };

    this.dispatchCommand(campaignId, 'actor.upsert', { actor }, 'ai-spawn-actor');
    const tokRes = this.dispatchCommand(
      campaignId,
      'token.spawn',
      {
        token: {
          id: tokenId,
          sceneId: params.sceneId,
          actorId,
          label: actor.name,
          x: params.x,
          y: params.y,
          elevationFt: 0,
          sizeSquares: actor.size === 'Large' ? 2 : actor.size === 'Huge' ? 3 : 1,
          rotationDeg: 0,
          playerControl: false,
          visibility: vis,
        },
      },
      'ai-spawn-tok',
    );
    return { actorId, tokenId, state: tokRes.state };
  }

  searchCompendium(query: string, filters?: { category?: string; limit?: number }) {
    return this.compendium.searchFts(query, filters);
  }

  getRuleExcerpt(slug: string) {
    return this.compendium.getCleanRuleExcerpt(slug);
  }

  getParsedSpell(slug: string) {
    return this.compendium.getParsedSpell(slug);
  }

  getParsedMonster(slug: string) {
    return this.compendium.getParsedMonsterBlueprint(slug);
  }

  getKingdomRules(query: string, limit = 5) {
    return this.compendium.getKingdomBuildingRules(query, limit);
  }

  enqueuePlayerAction(
    campaignId: string,
    input: {
      kind: PlayerActionItem['kind'];
      actorId?: string | null;
      actorName: string;
      summary: string;
      payload?: Record<string, unknown>;
    },
  ): PlayerActionItem {
    const item: PlayerActionItem = {
      id: `act-${Date.now()}-${randomUUID().slice(0, 6)}`,
      campaignId,
      kind: input.kind,
      actorId: input.actorId ?? null,
      actorName: input.actorName,
      summary: input.summary,
      payload: input.payload ?? {},
      createdAt: new Date().toISOString(),
      acknowledged: false,
    };
    const list = this.inboxByCampaign.get(campaignId) ?? [];
    list.push(item);
    if (list.length > 100) list.shift();
    this.inboxByCampaign.set(campaignId, list);

    const waiters = this.inboxWaiters.get(campaignId);
    if (waiters && waiters.size > 0) {
      for (const resolveFn of waiters) resolveFn(item);
      waiters.clear();
    }
    return item;
  }

  getPendingPlayerActions(campaignId: string): readonly PlayerActionItem[] {
    return (this.inboxByCampaign.get(campaignId) ?? []).filter((a) => !a.acknowledged);
  }

  acknowledgePlayerActions(campaignId: string, actionIds: readonly string[]): void {
    const set = new Set(actionIds);
    const list = this.inboxByCampaign.get(campaignId);
    if (!list) return;
    this.inboxByCampaign.set(
      campaignId,
      list.map((item) => (set.has(item.id) ? { ...item, acknowledged: true } : item)),
    );
  }

  async waitForPlayerAction(
    campaignId: string,
    timeoutMs = 15000,
  ): Promise<{ timedOut: boolean; actions: readonly PlayerActionItem[] }> {
    const existing = this.getPendingPlayerActions(campaignId);
    if (existing.length > 0) {
      return { timedOut: false, actions: existing };
    }

    const clamped = Math.max(50, Math.min(60000, timeoutMs));
    return new Promise((resolve) => {
      let waiters = this.inboxWaiters.get(campaignId);
      if (!waiters) {
        waiters = new Set();
        this.inboxWaiters.set(campaignId, waiters);
      }
      const onAction = () => {
        clearTimeout(timer);
        resolve({ timedOut: false, actions: this.getPendingPlayerActions(campaignId) });
      };
      const timer = setTimeout(() => {
        waiters?.delete(onAction);
        resolve({ timedOut: true, actions: this.getPendingPlayerActions(campaignId) });
      }, clamped);
      waiters.add(onAction);
    });
  }

  getPendingRollRequests(campaignId: string): readonly PendingRollRequest[] {
    return this.pendingRollsByCampaign.get(campaignId) ?? [];
  }

  addPendingRollRequest(campaignId: string, request: PendingRollRequest): void {
    const list = this.pendingRollsByCampaign.get(campaignId) ?? [];
    list.push(request);
    if (list.length > 25) list.shift();
    this.pendingRollsByCampaign.set(campaignId, list);
  }

  recordTrace(entry: ToolTraceEntry): void {
    const list = this.tracesByCampaign.get(entry.campaignId) ?? [];
    list.push(entry);
    if (list.length > 200) list.shift();
    this.tracesByCampaign.set(entry.campaignId, list);
  }

  getTraces(campaignId: string, limit = 50): readonly ToolTraceEntry[] {
    const list = this.tracesByCampaign.get(campaignId) ?? [];
    return list.slice(-limit);
  }

  queueApproval(approval: PendingToolApproval): void {
    const list = this.approvalsByCampaign.get(approval.campaignId) ?? [];
    list.push(approval);
    this.approvalsByCampaign.set(approval.campaignId, list);
  }

  getApprovals(campaignId: string): readonly PendingToolApproval[] {
    return this.approvalsByCampaign.get(campaignId) ?? [];
  }

  resolveApproval(
    campaignId: string,
    approvalId: string,
    decision: 'approve' | 'reject',
  ): { approval: PendingToolApproval; execution?: ToolExecutionResult } {
    const list = this.approvalsByCampaign.get(campaignId) ?? [];
    const idx = list.findIndex((a) => a.id === approvalId);
    if (idx < 0) {
      throw new Error(`Approval not found: ${approvalId}`);
    }
    const existing = list[idx];
    if (!existing) throw new Error(`Approval not found: ${approvalId}`);
    if (existing.status !== 'pending') {
      return { approval: existing };
    }

    const updated: PendingToolApproval = {
      ...existing,
      status: decision === 'approve' ? 'approved' : 'rejected',
    };
    list[idx] = updated;
    this.approvalsByCampaign.set(campaignId, list);

    if (decision === 'reject') {
      return { approval: updated };
    }

    const execution = this.executor.execute({
      campaignId,
      toolName: existing.toolName,
      args: existing.args,
      autonomyMode: 'autonomous',
      bypassApproval: true,
    });
    return { approval: updated, execution };
  }

  executeTool(params: {
    campaignId: string;
    toolName: string;
    args: Record<string, unknown>;
    autonomyMode?: GmAutonomyMode;
  }): ToolExecutionResult {
    return this.executor.execute(params);
  }

  private captureDomainEventToInbox(campaignId: string, event: DomainEvent): void {
    // Skip AI-issued internal commands so the AI does not echo back to itself
    if (event.opId.startsWith('ai-') || event.opId.startsWith('seed-')) return;

    if (event.type === 'message.posted') {
      const p = event.payload as {
        senderName?: string;
        senderActorId?: string | null;
        body?: string;
        channelId?: string;
      };
      if (p.body) {
        this.enqueuePlayerAction(campaignId, {
          kind: 'chat',
          actorId: p.senderActorId ?? null,
          actorName: p.senderName ?? 'Player',
          summary: `${p.senderName ?? 'Player'}: ${p.body}`,
          payload: event.payload,
        });
      }
    } else if (event.type === 'token.moved') {
      const p = event.payload as { tokenId?: string; x?: number; y?: number };
      this.enqueuePlayerAction(campaignId, {
        kind: 'token_move',
        actorId: null,
        actorName: 'Player',
        summary: event.uiAttention?.summary ?? `Moved token ${p.tokenId ?? ''}`,
        payload: event.payload,
      });
    } else if (event.type === 'rules.roll_recorded') {
      const p = event.payload as { mode?: string; summary?: string; actorId?: string | null };
      // Clear fulfilled physical roll request if matching
      if (p.mode === 'physical') {
        const current = this.pendingRollsByCampaign.get(campaignId) ?? [];
        if (current.length > 0) {
          this.pendingRollsByCampaign.set(campaignId, current.slice(1));
        }
      }
      this.enqueuePlayerAction(campaignId, {
        kind: p.mode === 'physical' ? 'physical_roll' : 'roll',
        actorId: p.actorId ?? null,
        actorName: 'Player',
        summary: p.summary ?? 'Roll recorded',
        payload: event.payload,
      });
    }
  }
}
