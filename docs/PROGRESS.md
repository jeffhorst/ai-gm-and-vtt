# Build Progress — AI GM & 2D VTT (Pathfinder 1e)

## Phase Checklist

- [x] **Phase 0**: Architecture Lock, Living Docs & Clean Monorepo Foundation *(Completed 2026-12-29)*
- [x] **Phase 1**: Unified SQLite State Engine, Party Gear, Encounter Blueprints & Hero Lab `.por` Importer *(Completed 2026-12-29)*
- [x] **Phase 2**: `pf1e.sqlite` Sidecar Adapter, HTML Enricher & Deterministic PF1e Engine *(Completed 2026-12-29)*
- [x] **Phase 3**: Docked 2D VTT (PixiJS v8), Integrated Atlas, Live Sheet, Party Gear, NPC Hub & Voice I/O *(Completed 2026-12-29)*
- [x] **Phase 4**: Native TypeScript MCP Server (Antigravity & Codex) + Optional Direct Gemini/OpenAI Mode *(Completed 2026-12-29)*
- [ ] **Phase 5**: Long-Horizon Campaign Memory, Chapter Compaction & Overland Hex Play *(Next)*
- [ ] **Phase 6**: PF1e Adventure Path & Standalone Module PDF Ingestion + Review Studio
- [ ] **Phase 7**: World & Campaign Forge, 2D Procedural Map Forge & AI GM Eval Harness

---

## Phase 0–3 Summary (2026-12-29)
- **Phase 0**: Living docs, 6-workspace All-TypeScript monorepo, Biome/Vitest, local `start.mjs`/`stop.mjs`/`start.ps1`/`stop.ps1`.
- **Phase 1**: Unified 26-table Drizzle SQLite `CommandEngine`, server-side Visibility Projections, LAN auth & WebSocket streaming, and pure-Node XXE-safe Hero Lab `.por` importer.
- **Phase 2**: Read-only `pf1e.sqlite` sidecar adapter + `fixtures/pf1e-test.sqlite`, HTML enricher, 21-type PF1e bonus stacking, 18 conditions w/ fear escalation, live sheet/encumbrance/undead control, `5-10-5` spatial/LOS/AoE/lighting math, and dual digital + physical dice engine.
- **Phase 3**: Docked PixiJS v8 2D battlemap, auto grid detection, SVG Overland Hex Atlas, interactive PF1e Character Sheet, Party Gear/Loot Workbench, NPC Directory + Scene Presence Bar, Voice STT/TTS, unread badges + click-to-jump toasts, and `pnpm seed:demo`.

---

## Phase 4 Verification Log (2026-12-29)

### Delivered
- **Unified AI GM Core (`packages/ai-gm`)**:
  - `perception.ts`: `buildLiveSceneSnapshot()` generating compact 2D tactical + campaign ground truth (scene doors/lights/pins, per-token PF1e effective light levels & concealment, pairwise `5-10-5` distances, 2D LOS, flanking flags, active combat order, party encumbrance & loot, NPCs, quests, Atlas state, and pending Player Turn Inbox).
  - `playbooks.ts`: 6 modular PF1e GM Role Playbooks (`lead_gm`, `rules_referee`, `tactical_combat`, `npc_companions`, `relic_guardian`, `historian`) + `extractCampaignSecretSnippets()` & `detectPrivateLeak()` guard.
  - `tools.ts`: Complete **40-tool** `AI_GM_TOOL_CATALOG` & `AiGmToolExecutor` covering Read & PF1e Rules (14), Deterministic Mechanics (9), Live 2D VTT & Atlas Control (14), and Interactive Story/NPCs/Quests/Voice (7), with wall/closed-door clipping prevention, PF1e AoO detection, automatic `detectPrivateLeak` enforcement on `narrate_public`, strict `actor:<id>` *Pale Signet* whisper isolation, `Confirm Mechanics` / `Co-GM Copilot` pause & approval gating, and full GM Tool Trace logging.
  - `llm.ts`: Provider-agnostic direct REST adapters (`GeminiLlmAdapter`, `OpenAiLlmAdapter`, `MockReplayLlmAdapter`) + multi-step `AiGmOrchestrator` sharing the exact same `AiGmToolExecutor`.
- **Authoritative Server Bridge & Ephemeral Signal Bus (`apps/server`)**:
  - `ai/vtt-ai-service.ts` & `routes/ai-routes.ts`: Live Player Turn Inbox (auto-capturing player chat/moves/rolls + long-poll `wait_for_player_action`), AI tool execution, snapshot, trace inspector, approval resolution, and direct turn orchestration (`/api/campaigns/:id/ai/*`).
  - `routes/ws-routes.ts`: Visibility-filtered `ws.signal` frames (`camera_focus`, `square_ping`, `tts_speak`, `roll_request`, `aoe_preview`) streaming live from MCP / AI GM to connected browser VTTs.
- **Native TypeScript MCP Server (`apps/mcp-server`) & Setup Guide (`docs/MCP_SETUP.md`)**:
  - Dual transport: `stdio` (default) AND stateless **Streamable HTTP** (`--http` / `MCP_TRANSPORT=http` on `/mcp`), exposing all 43 MCP tools (`vtt_health`, `vtt_list_campaigns`, `wait_for_player_action`, + 40 `AI_GM_TOOL_CATALOG` tools with automatic active-campaign resolution) and read-only MCP Resources (`vtt://campaigns`, `vtt://playbooks/*`, `vtt://campaign/{id}/snapshot`, `vtt://campaign/{id}/inbox`).
  - Copy-paste Antigravity (Gemini) & OpenAI Codex (ChatGPT) configs + drop-in campaign GM session template in `docs/MCP_SETUP.md`.
- **In-VTT AI GM Dock & Live Signal Reactions (`apps/web`)**:
  - `AiGmPanel.tsx`: Autonomy mode selector (`Autonomous GM` / `Confirm Mechanics` / `Co-GM Copilot`), Pending Confirmations Approve/Reject queue, Direct Gemini/OpenAI/Mock turn runner, Player Turn Inbox preview, collapsible GM Tool Trace Inspector with rule citations & 1-click Undo, and quick MCP setup config drawer.
  - `App.tsx`: Real-time handling of `ws.signal` frames to pan/ping the PixiJS map, enqueue per-NPC TTS narration, and pop the Digital/Physical roll prompt modal.

### Verification Results
- `pnpm build`: PASS (6/6 workspaces compiled; Vite production bundle clean).
- `pnpm typecheck`: PASS (6/6 workspaces, strict TS).
- `pnpm lint`: PASS (92 files checked by Biome, 0 errors).
- `pnpm test`: PASS (**13 test files, 26/26 tests green**):
  - `packages/ai-gm`: 40-tool catalog parity, 6 modular playbooks, case-insensitive `detectPrivateLeak`.
  - `apps/mcp-server`: Live Streamable HTTP MCP client/server end-to-end test (`Client` + `StreamableHTTPClientTransport`) verifying 43-tool discovery, playbook resource reads, and live `vtt_health` + `lookup_pf1e_rule` tool calls.
  - `apps/server`: Full Phase 4 integration test proving 2D perception snapshots, `move_token` wall/closed-door blocking + door-open legal move, PF1e spell/Grave Touch/Kingmaker lookups, loot/NPC/quest creation + 1-click Undo, `detectPrivateLeak` blocking Marek's `gm_only` bounty writ, strict *Pale Signet* actor-scoped whisper isolation, live ephemeral `tts_speak`/`camera_focus`/`square_ping`/`roll_request` signals, `Confirm Mechanics` pause/approval flow, and `waitForPlayerAction` inbox wakeup.

### Handoff for Phase 5
- Implement **Long-Horizon Campaign Memory, Chapter Compaction & Overland Hex Play** (`packages/ai-gm` + `apps/server` + `apps/web`): structured Chapter Summary compaction over `domain_events`, entity-linked episodic retrieval (so long campaigns stay crisp inside context limits), Overland Hex travel/foraging/random encounter & Kingdom Building reference hooks, and persistent campaign chronicle timeline!
