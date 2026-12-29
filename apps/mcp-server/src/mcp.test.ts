import { describe, expect, it } from 'vitest';
import { createVttMcpServer } from './server.js';

describe('@aigm/mcp-server Phase 0 skeleton', () => {
  it('constructs an MCP Server instance targeting the local VTT server URL', () => {
    const server = createVttMcpServer({ vttServerUrl: 'http://127.0.0.1:3001' });
    expect(server).toBeDefined();
  });
});
