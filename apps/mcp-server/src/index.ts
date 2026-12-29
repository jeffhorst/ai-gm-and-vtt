import { startHttpMcpServer, startStdioMcpServer } from './server.js';

const useHttp =
  process.argv.includes('--http') || (process.env.MCP_TRANSPORT ?? '').toLowerCase() === 'http';

const vttServerUrl = process.env.VTT_SERVER_URL ?? 'http://127.0.0.1:3001';

if (useHttp) {
  const running = await startHttpMcpServer({ vttServerUrl });
  console.error(`[ai-gm-mcp] Streamable HTTP MCP listening at ${running.url} -> ${vttServerUrl}`);
} else {
  await startStdioMcpServer({ vttServerUrl });
}
