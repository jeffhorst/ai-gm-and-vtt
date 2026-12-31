import { randomUUID } from 'node:crypto';
import {
  AI_GM_TOOL_CATALOG,
  type AiGmBackendPort,
  AiGmOrchestrator,
  AiGmToolExecutor,
  type EphemeralVttSignal,
  type GmAutonomyMode,
  type PendingToolApproval,
  type PlayerActionItem,
  type ToolExecutionResult,
  type ToolTraceEntry,
  supportsActionReceipt,
} from '@aigm/ai-gm';
import { TABLE_EVENTS } from '@aigm/domain';
import type { CampaignState, DomainEvent, PendingRollRequest, ViewerContext } from '@aigm/domain';
import type { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';
import type { CommandEngine } from '../engine/command-engine.js';
import type { CampaignMemoryService, MemoryEntityType } from '../memory/campaign-memory-service.js';
import { spawnMonster } from '../operations/spawn.js';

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
      try {
        fn(campaignId, signal);
      } catch {
        console.warn('Signal listener failed', signal.kind);
      }
    }
  }

  getCampaignState(campaignId: string): CampaignState {
    const gmViewer: ViewerContext = { userId: this.gmUserId, role: 'gm', actorIds: [] };
    return this.engine.getCampaignState(campaignId, gmViewer);
  }

  previousSenseMotive(campaignId: string, key: string) {
    return this.engine.previousSenseMotive(campaignId, key);
  }

  atomic<T>(run: () => T): T {
    return this.engine.atomic(run);
  }

  dispatchCommand(
    campaignId: string,
    type: string,
    payload: Record<string, unknown>,
    opPrefix = 'ai',
  ): { revision: number; event: DomainEvent; state: CampaignState } {
    const receipt = this.engine.dispatch(
      {
        commandId: `cmd-${randomUUID().slice(0, 10)}`,
        opId: `${opPrefix}-${Date.now()}-${randomUUID().slice(0, 6)}`,
        campaignId,
        type,
        payload,
        issuedBy: { userId: this.gmUserId, role: 'gm', actorId: null },
        issuedAt: new Date().toISOString(),
      },
      'ai',
    );
    return {
      revision: receipt.revision,
      event: receipt.event,
      state: receipt.state,
    };
  }

  spawnCompendiumMonster(
    campaignId: string,
    params: Parameters<AiGmBackendPort['spawnCompendiumMonster']>[1],
  ) {
    const { actorId, tokenId } = spawnMonster(
      this.engine,
      this.compendium,
      campaignId,
      this.gmUserId,
      params,
      `ai-spawn-${randomUUID()}`,
      'ai',
    );
    return { actorId, tokenId, state: this.getCampaignState(campaignId) };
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
    list.push({ ...approval, proposedSeq: this.engine.streamHead(approval.campaignId).seq });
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
      throw Object.assign(new Error('Approval not found.'), { statusCode: 404 });
    }
    const existing = list[idx];
    if (!existing) throw Object.assign(new Error('Approval not found.'), { statusCode: 404 });
    if (existing.status !== 'pending') {
      return { approval: existing };
    }

    if (decision === 'approve' && existing.proposedSeq !== this.engine.streamHead(campaignId).seq) {
      throw Object.assign(new Error('Campaign changed. Reject and regenerate the proposal.'), {
        statusCode: 409,
      });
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
    const resolved = { ...updated, executionOk: execution.ok, executionSummary: execution.summary };
    list[idx] = resolved;
    return { approval: resolved, execution };
  }

  executeTool(params: {
    operation?: { id: string; userId: string };
    campaignId: string;
    toolName: string;
    args: Record<string, unknown>;
    autonomyMode?: GmAutonomyMode;
  }): ToolExecutionResult {
    const { operation, ...input } = params;
    const tool = AI_GM_TOOL_CATALOG.find((t) => t.name === input.toolName);
    if (
      !operation ||
      !tool ||
      !supportsActionReceipt(tool) ||
      (input.autonomyMode && input.autonomyMode !== 'autonomous')
    ) {
      return this.executor.execute(input);
    }
    // An executor converts errors to results. Rethrow failures inside the
    // transaction so earlier effects cannot be committed on a failed tool.
    let failure: ToolExecutionResult | undefined;
    try {
      return this.engine.resolveOnce(
        input.campaignId,
        operation.id,
        { userId: operation.userId, input },
        () => {
          const result = this.executor.execute(input);
          if (!result.ok) {
            failure = result;
            throw new Error('Tool action failed.');
          }
          return result;
        },
      );
    } catch (error) {
      if (failure) return failure;
      throw error;
    }
  }

  private captureDomainEventToInbox(campaignId: string, event: DomainEvent): void {
    // Skip AI-issued internal commands so the AI does not echo back to itself
    if (event.origin === 'ai' || event.origin === 'seed') return;

    if (event.type === TABLE_EVENTS.chat) {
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
    } else if (event.type === TABLE_EVENTS.move) {
      const p = event.payload as { tokenId?: string; x?: number; y?: number };
      this.enqueuePlayerAction(campaignId, {
        kind: 'token_move',
        actorId: null,
        actorName: 'Player',
        summary: event.uiAttention?.summary ?? `Moved token ${p.tokenId ?? ''}`,
        payload: event.payload,
      });
    } else if (event.type === TABLE_EVENTS.roll) {
      const p = event.payload as {
        details?: { requestId?: string };
        mode?: string;
        summary?: string;
        actorId?: string | null;
      };
      // Clear fulfilled physical roll request if matching
      if (p.mode === 'physical') {
        const current = this.pendingRollsByCampaign.get(campaignId) ?? [];
        this.pendingRollsByCampaign.set(
          campaignId,
          current.filter((r) => r.requestId !== p.details?.requestId || r.actorId !== p.actorId),
        );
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
