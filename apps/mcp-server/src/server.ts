import { CORE_AI_GM_TOOLS } from '@aigm/ai-gm';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

export interface McpServerOptions {
  readonly vttServerUrl: string;
}

export function createVttMcpServer(options: McpServerOptions): Server {
  const server = new Server(
    {
      name: 'ai-gm-and-vtt',
      version: '0.1.0',
    },
    {
      capabilities: {
        tools: {},
      },
    },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: 'vtt_health',
        description: 'Check local AI GM & 2D VTT server health and dual SQLite database status.',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
      {
        name: 'vtt_list_planned_tools',
        description:
          'List the canonical Phase 4 AI GM tool catalog shared between MCP and direct LLM modes.',
        inputSchema: {
          type: 'object',
          properties: {},
        },
      },
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name } = request.params;

    if (name === 'vtt_health') {
      const response = await fetch(`${options.vttServerUrl}/api/health`);
      const data = await response.json();
      return {
        content: [{ type: 'text', text: JSON.stringify(data, null, 2) }],
      };
    }

    if (name === 'vtt_list_planned_tools') {
      return {
        content: [{ type: 'text', text: JSON.stringify(CORE_AI_GM_TOOLS, null, 2) }],
      };
    }

    throw new Error(`Unknown MCP tool: ${name}`);
  });

  return server;
}

export async function startStdioMcpServer(): Promise<void> {
  const vttServerUrl = process.env.VTT_SERVER_URL ?? 'http://127.0.0.1:3001';
  const server = createVttMcpServer({ vttServerUrl });
  const transport = new StdioServerTransport();
  await server.connect(transport);
}
