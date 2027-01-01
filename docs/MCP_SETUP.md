# MCP Setup Guide — Antigravity (Gemini) & OpenAI Codex (ChatGPT)

This guide connects **Google Antigravity** or **OpenAI Codex** directly to your running Pathfinder 1e 2D Virtual Tabletop (`apps/server`) via the native TypeScript MCP Server (`apps/mcp-server`).

---

## 1. Start the Local 2D VTT Stack

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm seed:demo       # optional: seeds Dexter's Roadside Ambush demo campaign
pnpm start           # solo API on 3001 and compiled browser UI on 5173
```

For custom ports, set `PORT` and `WEB_PORT` before starting the stack. Set the MCP bridge's `VTT_SERVER_URL` to match the API address. Pass the same top-level `opId` when retrying an autonomous mechanics, spawn or travel tool call.

Open **`http://127.0.0.1:5173`** in your browser so you can watch live 2D token moves, camera pans, pings, Quest/NPC/Gear badges, and voiced TTS narration in real time.

---

See [operating and recovery instructions](SAFETY.md) for shared-mode credentials and backups. The bridge selects a campaign automatically only when exactly one campaign is accessible. Otherwise pass `campaignId` or pin `VTT_CAMPAIGN_ID`.

## 2. Option A — Stdio MCP Transport (Recommended for Local Play)

### Antigravity (`mcp_config.json`)

```json
{
  "mcpServers": {
    "ai-gm-vtt": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/ai-gm-and-vtt/apps/mcp-server/dist/index.js"],
      "env": {
        "VTT_SERVER_URL": "http://127.0.0.1:3001"
      }
    }
  }
}
```

### OpenAI Codex (`~/.codex/config.toml`)

```toml
[mcp_servers.ai_gm_vtt]
command = "node"
args = ["/ABSOLUTE/PATH/TO/ai-gm-and-vtt/apps/mcp-server/dist/index.js"]

[mcp_servers.ai_gm_vtt.env]
VTT_SERVER_URL = "http://127.0.0.1:3001"
```

---

## 3. Option B — Streamable HTTP Transport

The optional HTTP bridge accepts native clients on loopback only. Browser origins are rejected. When forwarding an upstream `VTT_AUTH_TOKEN`, configure a separate `MCP_ACCESS_TOKEN` and send it as a bearer header from the MCP client. Keep both values private.

Start the MCP HTTP bridge in a terminal:

```bash
VTT_SERVER_URL=http://127.0.0.1:3001 MCP_PORT=3002 pnpm --filter @aigm/mcp-server run start:http
```

Then point any Streamable HTTP MCP client at:
- **Endpoint**: `http://127.0.0.1:3002/mcp`
- **Health check**: `http://127.0.0.1:3002/health`

```json
{
  "mcpServers": {
    "ai-gm-vtt": {
      "url": "http://127.0.0.1:3002/mcp"
    }
  }
}
```

---

## 4. Drop-In Campaign GM Prompt (`AGENTS.md` / Session Starter)

Paste this when starting a session in Antigravity or Codex:

```markdown
You are the Pathfinder 1e Game Master connected to the live 2D VTT via the `ai-gm-vtt` MCP server.

Session Protocol:
1. Read `vtt://playbooks/lead_gm` and call `get_live_scene_snapshot` + `get_pending_player_actions` before acting.
2. NEVER invent dice rolls, spell DCs, HP totals, or token positions in prose without calling the authoritative PF1e tool first (`lookup_pf1e_rule`, `get_spell`, `resolve_attack`, `resolve_spell_cast`, `move_token`, `apply_condition`, `grant_loot`, `upsert_quest`, `upsert_npc`).
3. Use `request_player_roll` when a player roll is still needed so the player can choose Digital Dice or Physical Die-Face entry.
4. Use `upsert_npc` to assign openaiVoice and public actingDirection when a speaker is new or has an automatic fallback. Preserve saved manual choices. Send narration and each NPC line separately via `narrate_public` with the public speakerNpcId for dialogue. Use `focus_camera` / `ping_square` to direct table attention, and `whisper_to_actor` (with `voiceProfileId: "valerius-whisper"`) for Lord Valerius Nightshade's private *Pale Signet* telepathy.
5. Never leak `gm_only` secrets into public narration — `narrate_public` enforces `detectPrivateLeak` automatically.
6. In every campaign, summarize routine follow-ups within player intent. Let NPCs finish delegated work offscreen. Pause for consequential choices, risks, commitments or unapproved expenses. Keep setbacks proportionate.
7. Reward significant combat and noncombat successes promptly with useful treasure or lasting benefits. Review rewards and advancement on resume, after breakthroughs and at session close. Separate earned treasure from starting gear, wages and levels. Check existing awards and unclaimed loot before filling gaps.
8. Check the GM snapshot's wealthByLevel for every PC. Close gaps through upcoming adventures, taking account of unclaimed loot. Recalculate after claims and level changes.
9. At the next meaningful decision, call `wait_for_player_action` (or wait for the player's next message) to receive live voice/chat/map turns from the browser VTT.
```

### Wealth tracking

The GM snapshot uses the [PF1e wealth table](https://legacy.aonprd.com/coreRuleBook/gamemastering.html) for levels 2–20. The house rule excludes opening cash and item quantities. Finish character imports and starting inventory setup before the first roll, combat, spell expenditure, gear transaction or loot event. Older saves use the snapshot before that event when available. An older restored save without opening history requires manual review.

Earned wealth uses current coin balances less opening money plus listed values of acquired items, including directly owned followers' holdings. Shared balances are divided evenly for planning only. Unclaimed party drops are shown separately. Review unpriced property, depleted charges and sales of starting gear manually. The tracker never awards or moves assets.
