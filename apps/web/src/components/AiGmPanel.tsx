import { useCallback, useEffect, useState } from 'react';
import { vttApi } from '../lib/api.js';

interface AiGmPanelProps {
  readonly campaignId: string;
  readonly revision: number;
  readonly onRefreshState: () => Promise<void>;
  readonly onUndo: () => void;
}

interface TraceItem {
  id: string;
  toolName: string;
  category: string;
  mutatesState: boolean;
  ok: boolean;
  summary: string;
  ruleCitations: string[];
  warnings: string[];
  createdAt: string;
}

interface ApprovalItem {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
}

interface InboxItem {
  id: string;
  kind: string;
  actorName: string;
  summary: string;
  createdAt: string;
}

export function AiGmPanel(props: AiGmPanelProps) {
  const { campaignId, revision, onRefreshState, onUndo } = props;

  const [autonomyMode, setAutonomyMode] = useState<
    'autonomous' | 'confirm_mechanics' | 'co_gm_copilot'
  >('autonomous');
  const [provider, setProvider] = useState<'mock' | 'gemini' | 'openai'>('mock');
  const [role, setRole] = useState<string>('lead_gm');
  const [apiKey, setApiKey] = useState('');
  const [directive, setDirective] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSummary, setLastSummary] = useState<string | null>(null);
  const [showMcpConfig, setShowMcpConfig] = useState(false);
  const [showTraces, setShowTraces] = useState(true);

  const [traces, setTraces] = useState<TraceItem[]>([]);
  const [approvals, setApprovals] = useState<ApprovalItem[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);

  const loadAiData = useCallback(async () => {
    try {
      const [tRes, aRes, iRes] = await Promise.all([
        vttApi.getAiTraces(campaignId, 30),
        vttApi.getAiApprovals(campaignId),
        vttApi.getAiInbox(campaignId),
      ]);
      setTraces(tRes.traces);
      setApprovals(aRes.approvals);
      setInbox(iRes.actions);
    } catch {
      // ignore background poll errors
    }
  }, [campaignId]);

  useEffect(() => {
    if (revision >= 0) {
      void loadAiData();
    }
  }, [revision, loadAiData]);

  const handleRunTurn = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await vttApi.runAiTurn(campaignId, {
        playerInput: directive.trim() || 'Advance the roadside ambush scene and react to Dexter.',
        provider,
        apiKey: apiKey.trim() || undefined,
        role,
        autonomyMode,
      });
      setLastSummary(
        res.turn.finalNarration ||
          `Executed ${res.turn.executedTools.length} tool(s) via ${res.turn.provider}.`,
      );
      setDirective('');
      await Promise.all([onRefreshState(), loadAiData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'AI GM turn failed');
    } finally {
      setBusy(false);
    }
  };

  const handleDecision = async (approvalId: string, decision: 'approve' | 'reject') => {
    setBusy(true);
    setError(null);
    try {
      await vttApi.resolveAiApproval(campaignId, approvalId, decision);
      await Promise.all([onRefreshState(), loadAiData()]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to resolve approval');
    } finally {
      setBusy(false);
    }
  };

  const pendingApprovals = approvals.filter((a) => a.status === 'pending');

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      {/* Header & MCP Setup Drawer Toggle */}
      <div className="flex items-center justify-between rounded-lg border border-purple-500/40 bg-purple-950/20 px-2.5 py-2">
        <div>
          <div className="font-bold text-purple-200">Native AI GM & MCP Control</div>
          <div className="text-[10px] text-slate-400">
            Antigravity / Codex MCP + Direct Gemini / OpenAI
          </div>
        </div>
        <button
          type="button"
          onClick={() => setShowMcpConfig((v) => !v)}
          className="rounded bg-slate-800 px-2 py-1 text-[10px] font-semibold text-amber-200 hover:bg-slate-700"
        >
          {showMcpConfig ? 'Hide MCP' : 'MCP Setup'}
        </button>
      </div>

      {showMcpConfig && (
        <div className="rounded-lg border border-slate-700 bg-slate-950 p-2 text-[10px] text-slate-300">
          <div className="mb-1 font-semibold text-amber-300">
            Antigravity / Codex MCP Config (stdio or HTTP :3002/mcp)
          </div>
          <pre className="overflow-x-auto rounded bg-slate-900 p-1.5 font-mono text-[9px] text-emerald-300">
            {JSON.stringify(
              {
                mcpServers: {
                  'ai-gm-vtt': {
                    command: 'node',
                    args: ['apps/mcp-server/dist/index.js'],
                    env: { VTT_SERVER_URL: 'http://127.0.0.1:3001' },
                  },
                },
              },
              null,
              2,
            )}
          </pre>
          <div className="mt-1 text-slate-400">
            Full Antigravity &amp; Codex instructions in <code>docs/MCP_SETUP.md</code>.
          </div>
        </div>
      )}

      {/* Pending Confirm-Mechanics Approvals */}
      {pendingApprovals.length > 0 && (
        <div className="rounded-lg border border-amber-500/60 bg-amber-950/25 p-2">
          <div className="mb-1.5 flex items-center justify-between font-bold text-amber-300">
            <span>Pending Confirmations ({pendingApprovals.length})</span>
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[9px]">PAUSED</span>
          </div>
          <div className="flex flex-col gap-1.5">
            {pendingApprovals.map((ap) => (
              <div
                key={ap.id}
                className="rounded border border-amber-500/30 bg-slate-950/80 p-2 text-[11px]"
              >
                <div className="font-mono font-semibold text-amber-200">{ap.toolName}</div>
                <div className="mt-0.5 break-all font-mono text-[10px] text-slate-400">
                  {JSON.stringify(ap.args)}
                </div>
                <div className="mt-1.5 flex gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecision(ap.id, 'approve')}
                    className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-emerald-500"
                  >
                    Approve &amp; Run
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDecision(ap.id, 'reject')}
                    className="rounded bg-rose-900/70 px-2 py-0.5 text-[10px] text-rose-200 hover:bg-rose-800"
                  >
                    Reject
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Direct LLM / Co-GM Runner */}
      <div className="flex flex-col gap-2 rounded-lg border border-slate-800 bg-slate-900/70 p-2.5">
        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <label className="flex flex-col gap-0.5 text-slate-400">
            Autonomy Mode
            <select
              value={autonomyMode}
              onChange={(e) =>
                setAutonomyMode(
                  e.target.value as 'autonomous' | 'confirm_mechanics' | 'co_gm_copilot',
                )
              }
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-200"
            >
              <option value="autonomous">Autonomous GM</option>
              <option value="confirm_mechanics">Confirm Mechanics</option>
              <option value="co_gm_copilot">Co-GM Copilot</option>
            </select>
          </label>

          <label className="flex flex-col gap-0.5 text-slate-400">
            Role Playbook
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-200"
            >
              <option value="lead_gm">Lead GM</option>
              <option value="rules_referee">Rules Referee</option>
              <option value="tactical_combat">Tactical Combat</option>
              <option value="npc_companions">NPCs &amp; Companions</option>
              <option value="relic_guardian">Relic (Pale Signet)</option>
              <option value="historian">Historian &amp; Atlas</option>
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <label className="flex flex-col gap-0.5 text-slate-400">
            Direct Provider
            <select
              value={provider}
              onChange={(e) => setProvider(e.target.value as 'mock' | 'gemini' | 'openai')}
              className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-200"
            >
              <option value="mock">Offline Mock Replay</option>
              <option value="gemini">Google Gemini API</option>
              <option value="openai">OpenAI (ChatGPT) API</option>
            </select>
          </label>

          {provider !== 'mock' && (
            <label className="flex flex-col gap-0.5 text-slate-400">
              API Key (or server env)
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="Optional key override"
                className="rounded border border-slate-700 bg-slate-950 px-1.5 py-1 text-slate-200"
              />
            </label>
          )}
        </div>

        <textarea
          rows={2}
          value={directive}
          onChange={(e) => setDirective(e.target.value)}
          placeholder="Direct GM prompt (or leave blank to process pending player inbox)..."
          className="rounded border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
        />

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRunTurn()}
            className="flex-1 rounded bg-purple-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-purple-500 disabled:opacity-40"
          >
            {busy ? 'Running AI GM Turn…' : '▶ Run AI GM Turn'}
          </button>
          <button
            type="button"
            onClick={onUndo}
            className="rounded bg-slate-800 px-2 py-1.5 text-[11px] text-slate-300 hover:bg-slate-700"
            title="Undo last AI/GM state mutation"
          >
            ↶ Undo
          </button>
        </div>

        {error && (
          <div className="rounded border border-rose-500/40 bg-rose-950/30 p-1.5 text-[11px] text-rose-200">
            {error}
          </div>
        )}
        {lastSummary && (
          <div className="rounded border border-emerald-500/30 bg-emerald-950/20 p-1.5 text-[11px] text-emerald-200">
            {lastSummary}
          </div>
        )}
      </div>

      {/* Player Turn Inbox */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
        <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-sky-300">
          <span>Player Turn Inbox ({inbox.length})</span>
          <button
            type="button"
            onClick={() => void loadAiData()}
            className="text-slate-400 hover:text-slate-200"
          >
            ↻
          </button>
        </div>
        {inbox.length === 0 ? (
          <div className="text-[11px] italic text-slate-500">
            Inbox clear — player voice/chat/moves appear here for Antigravity &amp; Codex.
          </div>
        ) : (
          <div className="flex flex-col gap-1">
            {inbox.slice(-4).map((item) => (
              <div key={item.id} className="rounded bg-slate-950/70 px-2 py-1 text-[11px]">
                <span className="mr-1 rounded bg-sky-900/60 px-1 py-0.5 text-[9px] uppercase text-sky-200">
                  {item.kind}
                </span>
                <span className="text-slate-200">{item.summary}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Collapsible GM Tool Trace Inspector */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/60 p-2">
        <button
          type="button"
          onClick={() => setShowTraces((v) => !v)}
          className="flex w-full items-center justify-between text-[10px] font-semibold uppercase tracking-wide text-amber-300"
        >
          <span>GM Tool Trace Inspector ({traces.length})</span>
          <span>{showTraces ? '▾' : '▸'}</span>
        </button>

        {showTraces && (
          <div className="mt-1.5 flex max-h-60 flex-col gap-1 overflow-y-auto">
            {traces.length === 0 ? (
              <div className="text-[11px] italic text-slate-500">
                No AI GM tool calls recorded yet.
              </div>
            ) : (
              [...traces].reverse().map((tr) => (
                <div
                  key={tr.id}
                  className={`rounded border px-2 py-1 text-[10px] ${
                    tr.ok ? 'border-slate-800 bg-slate-950/70' : 'border-rose-500/40 bg-rose-950/25'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono font-semibold text-amber-200">{tr.toolName}</span>
                    <span
                      className={`rounded px-1 text-[9px] font-bold ${
                        tr.ok
                          ? 'bg-emerald-900/60 text-emerald-200'
                          : 'bg-rose-900/70 text-rose-200'
                      }`}
                    >
                      {tr.ok ? 'OK' : 'BLOCKED'}
                    </span>
                  </div>
                  <div className="mt-0.5 text-slate-300">{tr.summary}</div>
                  {tr.ruleCitations.length > 0 && (
                    <div className="mt-0.5 text-[9px] text-sky-300">
                      Rules: {tr.ruleCitations.join(' • ')}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
