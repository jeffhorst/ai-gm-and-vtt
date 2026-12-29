import { createServer } from 'node:http';
import {
  AI_GM_TOOL_CATALOG,
  GM_ROLE_PLAYBOOKS,
  type GmRoleId,
  buildSystemPromptForRole,
} from '@aigm/ai-gm';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  CallToolRequestSchema,
  ListResourceTemplatesRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';

export interface McpServerOptions {
  readonly vttServerUrl: string;
  readonly defaultCampaignId?: string;
  readonly authToken?: string;
}

async function fetchJson<T>(
  url: string,
  options?: { method?: string; body?: unknown; authToken?: string },
): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (options?.authToken) {
    headers.authorization = `Bearer ${options.authToken}`;
  }
  const res = await fetch(url, {
    method: options?.method ?? 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`VTT Server HTTP ${res.status} on ${url}: ${text}`);
  }
  return (text ? JSON.parse(text) : {}) as T;
}

async function resolveCampaignId(
  vttServerUrl: string,
  explicit?: string,
  fallback?: string,
  authToken?: string,
): Promise<string> {
  if (explicit && explicit.trim().length > 0) return explicit.trim();
  if (fallback && fallback.trim().length > 0) return fallback.trim();
  const list = await fetchJson<{ campaigns: Array<{ id: string }> }>(
    `${vttServerUrl}/api/campaigns`,
    { authToken },
  );
  const first = list.campaigns[0]?.id;
  if (!first) {
    throw new Error(
      'No campaigns found on VTT server. Seed the demo campaign or pass campaignId explicitly.',
    );
  }
  return first;
}

/**
 * Constructs a native TypeScript MCP Server exposing the full AI GM & 2D VTT
 * tool catalog + campaign/playbook resources for Antigravity (Gemini) and Codex (ChatGPT).
 */
export function createVttMcpServer(options: McpServerOptions): Server {
  const baseUrl = options.vttServerUrl.replace(/\/$/, '');

  const server = new Server(
    {
      name: 'ai-gm-and-vtt',
      version: '0.4.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
    },
  );

  // Build MCP tool list: meta tools + wait_for_player_action + full 36+ AI GM catalog
  const mcpTools = [
    {
      name: 'vtt_health',
      description: 'Check local AI GM & 2D VTT server health and dual SQLite database status.',
      inputSchema: { type: 'object' as const, properties: {} },
    },
    {
      name: 'vtt_list_campaigns',
      description: 'List available campaigns on the local VTT server.',
      inputSchema: { type: 'object' as const, properties: {} },
    },
    {
      name: 'wait_for_player_action',
      description:
        'Long-poll the browser VTT Player Turn Inbox until the player sends voice/chat, moves a token, or submits a digital/physical roll.',
      inputSchema: {
        type: 'object' as const,
        properties: {
          campaignId: {
            type: 'string',
            description: 'Optional campaign ID (defaults to active campaign).',
          },
          timeoutMs: {
            type: 'number',
            description: 'Max wait milliseconds (50..60000, default 15000).',
          },
        },
      },
    },
    ...AI_GM_TOOL_CATALOG.map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: {
        type: 'object' as const,
        properties: {
          campaignId: {
            type: 'string',
            description:
              'Optional campaign ID (auto-resolves to first active campaign when omitted).',
          },
          autonomyMode: {
            type: 'string',
            enum: ['autonomous', 'confirm_mechanics', 'co_gm_copilot'],
            description: 'Optional autonomy gate override (default autonomous).',
          },
          ...tool.inputSchema.properties,
        },
        ...(tool.inputSchema.required ? { required: [...tool.inputSchema.required] } : {}),
      },
    })),
  ];

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: mcpTools,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name } = request.params;
    const rawArgs = (request.params.arguments ?? {}) as Record<string, unknown>;

    if (name === 'vtt_health') {
      const data = await fetchJson(`${baseUrl}/api/health`, { authToken: options.authToken });
      return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    if (name === 'vtt_list_campaigns') {
      const data = await fetchJson(`${baseUrl}/api/campaigns`, { authToken: options.authToken });
      return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    const explicitCid = typeof rawArgs.campaignId === 'string' ? rawArgs.campaignId : undefined;
    const campaignId = await resolveCampaignId(
      baseUrl,
      explicitCid,
      options.defaultCampaignId,
      options.authToken,
    );

    if (name === 'wait_for_player_action') {
      const timeoutMs = typeof rawArgs.timeoutMs === 'number' ? rawArgs.timeoutMs : 15000;
      const data = await fetchJson(
        `${baseUrl}/api/campaigns/${encodeURIComponent(campaignId)}/ai/inbox/wait`,
        {
          method: 'POST',
          body: { timeoutMs },
          authToken: options.authToken,
        },
      );
      return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
    }

    const known = AI_GM_TOOL_CATALOG.find((t) => t.name === name);
    if (!known) {
      throw new Error(`Unknown MCP tool: ${name}`);
    }

    const { campaignId: _cid, autonomyMode, ...toolArgs } = rawArgs;
    const response = await fetchJson<{ result: unknown }>(
      `${baseUrl}/api/campaigns/${encodeURIComponent(campaignId)}/ai/tools/${encodeURIComponent(name)}`,
      {
        method: 'POST',
        body: {
          args: toolArgs,
          ...(typeof autonomyMode === 'string' ? { autonomyMode } : {}),
        },
        authToken: options.authToken,
      },
    );

    return {
      content: [{ type: 'text', text: JSON.stringify(response.result, null, 2) }],
    };
  });

  // Read-Only MCP Resources: Campaigns + Modular GM Playbooks
  server.setRequestHandler(ListResourcesRequestSchema, async () => ({
    resources: [
      {
        uri: 'vtt://campaigns',
        name: 'VTT Campaigns List',
        description: 'List all local Pathfinder 1e campaigns hosted by the VTT server.',
        mimeType: 'application/json',
      },
      ...Object.values(GM_ROLE_PLAYBOOKS).map((pb) => ({
        uri: `vtt://playbooks/${pb.id}`,
        name: `GM Playbook: ${pb.title}`,
        description: pb.mandate,
        mimeType: 'text/markdown',
      })),
    ],
  }));

  server.setRequestHandler(ListResourceTemplatesRequestSchema, async () => ({
    resourceTemplates: [
      {
        uriTemplate: 'vtt://campaign/{campaignId}/snapshot',
        name: 'Live 2D Tactical & Campaign Snapshot',
        description:
          'Full structured 2D tactical geometry, lighting, LOS, party gear, NPCs, quests, and Atlas.',
        mimeType: 'application/json',
      },
      {
        uriTemplate: 'vtt://campaign/{campaignId}/inbox',
        name: 'Player Turn Inbox',
        description: 'Pending voice, chat, map movement, and dice actions from the browser VTT.',
        mimeType: 'application/json',
      },
    ],
  }));

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const uri = request.params.uri;

    if (uri === 'vtt://campaigns') {
      const data = await fetchJson(`${baseUrl}/api/campaigns`, { authToken: options.authToken });
      return {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
      };
    }

    if (uri.startsWith('vtt://playbooks/')) {
      const roleId = uri.slice('vtt://playbooks/'.length) as GmRoleId;
      if (!(roleId in GM_ROLE_PLAYBOOKS)) {
        throw new Error(`Unknown playbook role: ${roleId}`);
      }
      return {
        contents: [{ uri, mimeType: 'text/markdown', text: buildSystemPromptForRole(roleId) }],
      };
    }

    const snapMatch = /^vtt:\/\/campaign\/([^/]+)\/snapshot$/.exec(uri);
    if (snapMatch?.[1]) {
      const cid = decodeURIComponent(snapMatch[1]);
      const data = await fetchJson(
        `${baseUrl}/api/campaigns/${encodeURIComponent(cid)}/ai/snapshot`,
        { authToken: options.authToken },
      );
      return {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
      };
    }

    const inboxMatch = /^vtt:\/\/campaign\/([^/]+)\/inbox$/.exec(uri);
    if (inboxMatch?.[1]) {
      const cid = decodeURIComponent(inboxMatch[1]);
      const data = await fetchJson(`${baseUrl}/api/campaigns/${encodeURIComponent(cid)}/ai/inbox`, {
        authToken: options.authToken,
      });
      return {
        contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(data, null, 2) }],
      };
    }

    throw new Error(`Unsupported MCP resource URI: ${uri}`);
  });

  return server;
}

export async function startStdioMcpServer(options?: Partial<McpServerOptions>): Promise<void> {
  const vttServerUrl =
    options?.vttServerUrl ?? process.env.VTT_SERVER_URL ?? 'http://127.0.0.1:3001';
  const defaultCampaignId = options?.defaultCampaignId ?? process.env.VTT_CAMPAIGN_ID;
  const authToken = options?.authToken ?? process.env.VTT_AUTH_TOKEN;
  const server = createVttMcpServer({ vttServerUrl, defaultCampaignId, authToken });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

export interface RunningHttpMcpServer {
  readonly url: string;
  readonly port: number;
  close(): Promise<void>;
}

/**
 * Starts a stateless Streamable HTTP MCP endpoint (`/mcp`) for clients that connect
 * over HTTP/SSE (Antigravity HTTP MCP, Codex HTTP MCP, or local LAN tooling).
 */
export async function startHttpMcpServer(params: {
  vttServerUrl: string;
  defaultCampaignId?: string;
  authToken?: string;
  host?: string;
  port?: number;
}): Promise<RunningHttpMcpServer> {
  const host = params.host ?? process.env.MCP_HOST ?? '127.0.0.1';
  const requestedPort = params.port ?? Number(process.env.MCP_PORT ?? '3002');

  const httpServer = createServer(async (req, res) => {
    // Allow local browser / IDE MCP clients
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('access-control-allow-headers', 'content-type, mcp-session-id, authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const path = (req.url ?? '/').split('?')[0];
    if (path === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          transport: 'streamable-http',
          tools: AI_GM_TOOL_CATALOG.length + 3,
        }),
      );
      return;
    }

    if (path !== '/mcp') {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'Use /mcp for Streamable HTTP MCP requests.' }));
      return;
    }

    const mcpServer = createVttMcpServer({
      vttServerUrl: params.vttServerUrl,
      defaultCampaignId: params.defaultCampaignId,
      authToken: params.authToken,
    });
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });

    res.on('close', () => {
      void transport.close();
      void mcpServer.close();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            error: err instanceof Error ? err.message : 'MCP Streamable HTTP error',
          }),
        );
      }
    }
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    httpServer.once('error', rejectListen);
    httpServer.listen(requestedPort, host, () => resolveListen());
  });

  const addr = httpServer.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  const url = `http://${host}:${actualPort}/mcp`;

  return {
    url,
    port: actualPort,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        httpServer.close((err) => (err ? rejectClose(err) : resolveClose()));
      }),
  };
}
