import { buildLiveSceneSnapshot } from './perception.js';
import { type GmRoleId, buildSystemPromptForRole } from './playbooks.js';
import {
  AI_GM_TOOL_CATALOG,
  type AiGmBackendPort,
  type AiGmToolDescriptor,
  type AiGmToolExecutor,
  type GmAutonomyMode,
  type ToolExecutionResult,
} from './tools.js';

function providerSignal(parent?: AbortSignal) {
  const deadline = AbortSignal.timeout(45000);
  return parent ? AbortSignal.any([parent, deadline]) : deadline;
}

export interface LlmTextRequest {
  readonly signal?: AbortSignal;
  readonly tier: 'fast' | 'primary';
  readonly systemPrompt: string;
  readonly userPrompt: string;
}

export interface LlmToolCall {
  readonly id: string;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export interface LlmTurnStepResponse {
  readonly text: string;
  readonly toolCalls: readonly LlmToolCall[];
}

export interface LlmChatMessage {
  readonly role: 'system' | 'user' | 'assistant' | 'tool';
  readonly content: string;
  readonly toolCallId?: string;
  readonly toolName?: string;
}

export interface LlmProviderAdapter {
  readonly providerId: 'gemini' | 'openai' | 'mock';
  generateText(req: LlmTextRequest): Promise<string>;
  generateWithTools?(params: {
    tier: 'fast' | 'primary';
    systemPrompt: string;
    signal?: AbortSignal;
    messages: readonly LlmChatMessage[];
    tools: readonly AiGmToolDescriptor[];
  }): Promise<LlmTurnStepResponse>;
}

/**
 * Direct Google Gemini REST adapter (v1beta generateContent with native functionDeclarations).
 */
export class GeminiLlmAdapter implements LlmProviderAdapter {
  readonly providerId = 'gemini' as const;

  constructor(
    private readonly config: {
      readonly apiKey: string;
      readonly fastModel?: string;
      readonly primaryModel?: string;
    },
  ) {}

  private modelFor(tier: 'fast' | 'primary'): string {
    return tier === 'fast'
      ? (this.config.fastModel ?? 'gemini-2.5-flash')
      : (this.config.primaryModel ?? 'gemini-2.5-pro');
  }

  async generateText(req: LlmTextRequest): Promise<string> {
    const res = await this.generateWithTools({
      signal: req.signal,
      tier: req.tier,
      systemPrompt: req.systemPrompt,
      messages: [{ role: 'user', content: req.userPrompt }],
      tools: [],
    });
    return res.text;
  }

  async generateWithTools(params: {
    tier: 'fast' | 'primary';
    systemPrompt: string;
    signal?: AbortSignal;
    messages: readonly LlmChatMessage[];
    tools: readonly AiGmToolDescriptor[];
  }): Promise<LlmTurnStepResponse> {
    const model = this.modelFor(params.tier);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(this.config.apiKey)}`;

    const contents = params.messages.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.toolName ? `[Tool Result: ${m.toolName}]\n${m.content}` : m.content }],
    }));

    const body: Record<string, unknown> = {
      systemInstruction: { parts: [{ text: params.systemPrompt }] },
      contents,
    };

    if (params.tools.length > 0) {
      body.tools = [
        {
          functionDeclarations: params.tools.map((t) => ({
            name: t.name,
            description: t.description,
            parameters: t.inputSchema,
          })),
        },
      ];
    }

    const res = await fetch(url, {
      signal: providerSignal(params.signal),
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`Gemini API error (HTTP ${res.status})`);
    }
    const json = (await res.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            text?: string;
            functionCall?: { name: string; args?: Record<string, unknown> };
          }>;
        };
      }>;
    };

    const parts = json.candidates?.[0]?.content?.parts ?? [];
    const textParts: string[] = [];
    const toolCalls: LlmToolCall[] = [];
    let idx = 0;
    for (const part of parts) {
      if (part.text) textParts.push(part.text);
      if (part.functionCall) {
        idx += 1;
        toolCalls.push({
          id: `gem-call-${Date.now()}-${idx}`,
          name: part.functionCall.name,
          args: part.functionCall.args ?? {},
        });
      }
    }
    return { text: textParts.join('\n').trim(), toolCalls };
  }
}

/**
 * Direct OpenAI (ChatGPT) REST adapter (/v1/chat/completions with native function calling).
 */
export class OpenAiLlmAdapter implements LlmProviderAdapter {
  readonly providerId = 'openai' as const;

  constructor(
    private readonly config: {
      readonly apiKey: string;
      readonly baseUrl?: string;
      readonly fastModel?: string;
      readonly primaryModel?: string;
    },
  ) {}

  private modelFor(tier: 'fast' | 'primary'): string {
    return tier === 'fast'
      ? (this.config.fastModel ?? 'gpt-4.1-mini')
      : (this.config.primaryModel ?? 'gpt-4.1');
  }

  async generateText(req: LlmTextRequest): Promise<string> {
    const res = await this.generateWithTools({
      signal: req.signal,
      tier: req.tier,
      systemPrompt: req.systemPrompt,
      messages: [{ role: 'user', content: req.userPrompt }],
      tools: [],
    });
    return res.text;
  }

  async generateWithTools(params: {
    tier: 'fast' | 'primary';
    systemPrompt: string;
    signal?: AbortSignal;
    messages: readonly LlmChatMessage[];
    tools: readonly AiGmToolDescriptor[];
  }): Promise<LlmTurnStepResponse> {
    const baseUrl = (this.config.baseUrl ?? 'https://api.openai.com/v1').replace(/\/$/, '');
    const messages = [
      { role: 'system', content: params.systemPrompt },
      ...params.messages.map((m) => ({
        role: m.role === 'tool' ? 'user' : m.role,
        content: m.toolName ? `[Tool Result: ${m.toolName}]\n${m.content}` : m.content,
      })),
    ];

    const body: Record<string, unknown> = {
      model: this.modelFor(params.tier),
      messages,
    };

    if (params.tools.length > 0) {
      body.tools = params.tools.map((t) => ({
        type: 'function',
        function: {
          name: t.name,
          description: t.description,
          parameters: t.inputSchema,
        },
      }));
    }

    const res = await fetch(`${baseUrl}/chat/completions`, {
      signal: providerSignal(params.signal),
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      throw new Error(`OpenAI API error (HTTP ${res.status})`);
    }

    const json = (await res.json()) as {
      choices?: Array<{
        message?: {
          content?: string | null;
          tool_calls?: Array<{
            id: string;
            function: { name: string; arguments: string };
          }>;
        };
      }>;
    };

    const msg = json.choices?.[0]?.message;
    const toolCalls: LlmToolCall[] = (msg?.tool_calls ?? []).map((tc) => ({
      id: tc.id,
      name: tc.function.name,
      args: (() => {
        try {
          return JSON.parse(tc.function.arguments || '{}') as Record<string, unknown>;
        } catch {
          return {};
        }
      })(),
    }));

    return {
      text: (msg?.content ?? '').trim(),
      toolCalls,
    };
  }
}

/**
 * Deterministic Mock/Replay LLM adapter requiring zero live API keys for CI & offline testing.
 */
export class MockReplayLlmAdapter implements LlmProviderAdapter {
  readonly providerId = 'mock' as const;
  private stepIdx = 0;

  constructor(private readonly script: readonly LlmTurnStepResponse[]) {}

  async generateText(): Promise<string> {
    return this.script[this.stepIdx]?.text ?? 'The shadows settle quietly around the road.';
  }

  async generateWithTools(): Promise<LlmTurnStepResponse> {
    const step = this.script[this.stepIdx] ?? {
      text: 'The scene awaits Dexter’s next move.',
      toolCalls: [],
    };
    this.stepIdx += 1;
    return step;
  }
}

export interface RunAiTurnResult {
  readonly provider: LlmProviderAdapter['providerId'];
  readonly role: GmRoleId;
  readonly autonomyMode: GmAutonomyMode;
  readonly stepsExecuted: number;
  readonly executedTools: readonly ToolExecutionResult[];
  readonly pendingApprovalIds: readonly string[];
  readonly finalNarration: string;
}

/**
 * Provider-agnostic AI GM Turn Orchestrator sharing the exact same `AiGmToolExecutor`
 * and Live 2D Perception Snapshot used by the MCP server.
 */
export class AiGmOrchestrator {
  constructor(
    private readonly port: AiGmBackendPort,
    private readonly executor: AiGmToolExecutor,
  ) {}

  async runTurn(params: {
    campaignId: string;
    playerInput: string;
    adapter: LlmProviderAdapter;
    role?: GmRoleId;
    autonomyMode?: GmAutonomyMode;
    tier?: 'fast' | 'primary';
    signal?: AbortSignal;
    maxSteps?: number;
  }): Promise<RunAiTurnResult> {
    const {
      campaignId,
      playerInput,
      adapter,
      role = 'lead_gm',
      autonomyMode = 'autonomous',
      tier = 'primary',
      maxSteps = 6,
    } = params;

    const state = this.port.getCampaignState(campaignId);
    const snapshot = buildLiveSceneSnapshot({
      state,
      includeGmSecrets: true,
      pendingPlayerActions: this.port.getPendingPlayerActions(campaignId),
      pendingRollRequests: this.port.getPendingRollRequests(campaignId),
    });

    const systemPrompt = buildSystemPromptForRole(role);
    const messages: LlmChatMessage[] = [
      {
        role: 'user',
        content: [
          '## Live 2D Tactical & Campaign Snapshot',
          JSON.stringify(snapshot),
          '',
          '## Player Turn / Directive',
          playerInput || 'Process pending player inbox actions and advance the scene.',
        ].join('\n'),
      },
    ];

    const executedTools: ToolExecutionResult[] = [];
    const pendingApprovalIds: string[] = [];
    let finalNarration = '';
    let stepsExecuted = 0;

    const deadline = AbortSignal.timeout(120000);
    const signal = params.signal ? AbortSignal.any([params.signal, deadline]) : deadline;
    for (let step = 0; step < maxSteps; step += 1) {
      signal.throwIfAborted();
      stepsExecuted += 1;
      const response = adapter.generateWithTools
        ? await adapter.generateWithTools({
            signal,
            tier,
            systemPrompt,
            messages,
            tools: AI_GM_TOOL_CATALOG,
          })
        : {
            text: await adapter.generateText({
              signal,
              tier,
              systemPrompt,
              userPrompt: messages[messages.length - 1]?.content ?? playerInput,
            }),
            toolCalls: [],
          };

      signal.throwIfAborted();
      if (response.text) {
        finalNarration = response.text;
      }

      if (response.toolCalls.length === 0) {
        break;
      }

      messages.push({
        role: 'assistant',
        content:
          response.text || `Calling tools: ${response.toolCalls.map((tc) => tc.name).join(', ')}`,
      });

      for (const tc of response.toolCalls) {
        const res = this.executor.execute({
          campaignId,
          toolName: tc.name,
          args: tc.args,
          autonomyMode,
        });
        executedTools.push(res);
        if (res.pendingApprovalId) {
          pendingApprovalIds.push(res.pendingApprovalId);
        }
        messages.push({
          role: 'tool',
          toolCallId: tc.id,
          toolName: tc.name,
          content: JSON.stringify(res),
        });
      }

      // If Confirm Mechanics paused an action, halt the loop cleanly so the user can approve/reject
      if (pendingApprovalIds.length > 0) {
        break;
      }
    }

    return {
      provider: adapter.providerId,
      role,
      autonomyMode,
      stepsExecuted,
      executedTools,
      pendingApprovalIds,
      finalNarration,
    };
  }
}
