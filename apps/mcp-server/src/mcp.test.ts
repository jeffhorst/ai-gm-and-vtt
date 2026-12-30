import { createServer } from 'node:http';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { afterEach, describe, expect, it } from 'vitest';
import { createVttMcpServer, startHttpMcpServer } from './server.js';

describe('@aigm/mcp-server Phase 4 stdio + Streamable HTTP protocol tests', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('constructs a stdio-ready MCP server instance targeting a VTT URL', () => {
    const server = createVttMcpServer({ vttServerUrl: 'http://127.0.0.1:3001' });
    expect(server).toBeDefined();
  });

  it('serves full MCP tool discovery, resources, and live tool calls over Streamable HTTP', async () => {
    // Spin up a lightweight stub VTT HTTP backend to test the full MCP protocol wire path cleanly
    let ambiguous = false;
    const vttStub = createServer(async (req, res) => {
      const url = req.url ?? '/';
      res.setHeader('content-type', 'application/json');

      if (url === '/api/health') {
        res.end(JSON.stringify({ ok: true, phase: 4, ruleset: 'pf1e' }));
        return;
      }
      if (url === '/api/campaigns') {
        res.end(
          JSON.stringify({
            campaigns: [
              { id: 'camp-roadside-ambush', name: 'Demo' },
              ...(ambiguous ? [{ id: 'other' }] : []),
            ],
          }),
        );
        return;
      }
      if (url === '/api/campaigns/camp-roadside-ambush/ai/tools/lookup_pf1e_rule') {
        res.end(
          JSON.stringify({
            result: {
              ok: true,
              toolName: 'lookup_pf1e_rule',
              summary: 'Found 1 PF1e rule matching "cause fear".',
              data: [{ slug: 'magic/all-spells/c/cause-fear', title: 'Cause Fear' }],
            },
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end(JSON.stringify({ error: 'Not found' }));
    });

    await new Promise<void>((resolveListen) => vttStub.listen(0, '127.0.0.1', resolveListen));
    cleanups.push(() => new Promise<void>((resolveClose) => vttStub.close(() => resolveClose())));
    const vttAddr = vttStub.address();
    const vttPort = typeof vttAddr === 'object' && vttAddr ? vttAddr.port : 0;

    // Start real Streamable HTTP MCP Server
    const mcpHttp = await startHttpMcpServer({
      vttServerUrl: `http://127.0.0.1:${vttPort}`,
      host: '127.0.0.1',
      port: 0,
    });
    cleanups.push(() => mcpHttp.close());

    // Connect with official MCP SDK Client over StreamableHTTPClientTransport!
    const client = new Client({ name: 'test-antigravity-codex-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL(mcpHttp.url));
    await client.connect(transport);
    cleanups.push(async () => {
      await transport.close();
      await client.close();
    });

    // 1. Discover tools
    const toolsRes = await client.listTools();
    expect(toolsRes.tools.length).toBeGreaterThanOrEqual(42);
    const toolNames = new Set(toolsRes.tools.map((t) => t.name));
    expect(toolNames.has('vtt_health')).toBe(true);
    expect(toolNames.has('wait_for_player_action')).toBe(true);
    expect(toolNames.has('get_live_scene_snapshot')).toBe(true);
    expect(toolNames.has('move_token')).toBe(true);
    expect(toolNames.has('whisper_to_actor')).toBe(true);

    // 2. Discover & read MCP resources (Playbooks + Campaigns)
    const resourcesRes = await client.listResources();
    expect(resourcesRes.resources.some((r) => r.uri === 'vtt://playbooks/lead_gm')).toBe(true);
    const playbook = await client.readResource({ uri: 'vtt://playbooks/lead_gm' });
    const pbFirst = playbook.contents[0];
    expect(pbFirst && 'text' in pbFirst ? pbFirst.text : '').toContain('Lead Game Master');

    // 3. Execute live MCP tool calls (`vtt_health` + `lookup_pf1e_rule` with auto-resolved campaignId!)
    const healthCall = await client.callTool({ name: 'vtt_health', arguments: {} });
    const healthText = (healthCall.content as Array<{ text?: string }>)[0]?.text ?? '';
    expect(JSON.parse(healthText)).toMatchObject({ ok: true, phase: 4, ruleset: 'pf1e' });

    const ruleCall = await client.callTool({
      name: 'lookup_pf1e_rule',
      arguments: { query: 'cause fear' },
    });
    const ruleText = (ruleCall.content as Array<{ text?: string }>)[0]?.text ?? '';
    expect(JSON.parse(ruleText)).toMatchObject({ ok: true, toolName: 'lookup_pf1e_rule' });
    ambiguous = true;
    const rejected = await client
      .callTool({ name: 'modify_hp', arguments: { actorId: 'a', delta: 1 } })
      .catch((err: Error) => err.message);
    expect(JSON.stringify(rejected)).toMatch(/multiple campaigns|ambiguous/i);
  });
});
