# Build Progress — AI GM & 2D VTT (Pathfinder 1e)

## Phase Checklist

- [x] **Phase 0**: Architecture Lock, Living Docs & Clean Monorepo Foundation *(Completed 2026-12-29)*
- [x] **Phase 1**: Unified SQLite State Engine, Party Gear, Encounter Blueprints & Hero Lab `.por` Importer *(Completed 2026-12-29)*
- [x] **Phase 2**: `pf1e.sqlite` Sidecar Adapter, HTML Enricher & Deterministic PF1e Engine *(Completed 2026-12-29)*
- [x] **Phase 3**: Docked 2D VTT (PixiJS v8), Integrated Atlas, Live Sheet, Party Gear, NPC Hub & Voice I/O *(Completed 2026-12-29)*
- [x] **Phase 4**: Native TypeScript MCP Server (Antigravity & Codex) + Optional Direct Gemini/OpenAI Mode *(Completed 2026-12-29)*
- [x] **Phase 5**: Long-Horizon Campaign Memory, Chapter Compaction & Overland Hex Play *(Completed 2026-12-29)*
- [x] **Phase 6**: PF1e Adventure Path & Standalone Module PDF Ingestion + Review Studio ([guide](MODULES.md))
- [x] **Phase 7**: World & Campaign Forge, 2D Procedural Map Forge & AI GM Eval Harness ([guide](FORGE.md))

---

## Phase 0–4 Summary (2026-12-29)
- **Phase 0**: Living docs, 6-workspace All-TypeScript monorepo, Biome/Vitest, local `start.mjs`/`stop.mjs`/`start.ps1`/`stop.ps1`.
- **Phase 1**: Unified Drizzle SQLite `CommandEngine`, server-side Visibility Projections, LAN auth & WebSocket streaming, and pure-Node XXE-safe Hero Lab `.por` importer.
- **Phase 2**: Read-only `pf1e.sqlite` sidecar adapter + `fixtures/pf1e-test.sqlite`, HTML enricher, 21-type PF1e bonus stacking, 18 conditions w/ fear escalation, live sheet/encumbrance/undead control, `5-10-5` spatial/LOS/AoE/lighting math, and dual digital + physical dice engine.
- **Phase 3**: Docked PixiJS v8 2D battlemap, auto grid detection, SVG Overland Hex Atlas, interactive PF1e Character Sheet, Party Gear/Loot Workbench, NPC Directory + Scene Presence Bar, Voice STT/TTS, unread badges + click-to-jump toasts, and `pnpm seed:demo`.
- **Phase 4**: Native dual-transport MCP Server (`stdio` + Streamable HTTP) for Antigravity & Codex, 40-tool AI GM engine, 2D perception snapshot, 6 modular playbooks, `detectPrivateLeak`, direct Gemini/OpenAI/Mock adapters, Player Turn Inbox, ephemeral `ws.signal` bus, and `docs/MCP_SETUP.md`.

---

## Phase 5 Verification Log (2026-12-29)

### Delivered
- **Domain & Deterministic PF1e Overland Engine (`packages/domain` + `packages/rules-pf1e`)**:
  - Added `chapter.compact` and `party.rest` commands to `packages/domain/src/transitions.ts` (PF1e 8h overnight `1 HP/level` & 24h bed rest `2 HP/level` natural healing, daily/encounter tracked resource restoration, prepared spell slot recovery, clearing round-timed conditions).
  - Created browser-safe `packages/rules-pf1e/src/overland.ts` (`computeAxialHexDistance`, `getPf1eOverlandMph`, `PF1E_TERRAIN_TRAVEL_RULES`, `resolveOverlandHexTravel` with terrain multipliers, half-speed Survival foraging & rations yield, weather, and seeded wandering encounter rolls).
- **Visibility-Scoped SQLite FTS5 Campaign Memory & Chapter Compaction (`apps/server`)**:
  - Added `campaign_memory_fts` virtual table (`0.4.0-phase5`) in `apps/server/src/db/sqlite.ts`.
  - Created `apps/server/src/memory/campaign-memory-service.ts` (`reindexCampaign`, `searchMemory`, `compactChapter`) splitting NPC public summaries (`party`) from `gmSecrets` (`gm_only`) and enforcing `canViewerSee` on every hit so player memory searches can never leak GM secrets or another actor's private *Pale Signet* whispers.
  - Created `apps/server/src/routes/memory-overland-routes.ts` exposing `/memory/search`, `/memory/compact`, `/overland/travel`, and `/overland/rest`, and seeded an initial Faction Clock (`Governor Voss Bounty Network — Provincial Patrol Dragnet`, `2/6`, `gm_only`) + Lore Handout (`Nightshade Estate Writ of Seizure`) in `seed-demo-logic.ts`.
- **AI GM & MCP Long-Horizon Tools (`packages/ai-gm` + `apps/mcp-server`)**:
  - Extended `AI_GM_TOOL_CATALOG` to **45 tools** (48 total via MCP) with `search_campaign_memory`, `compact_chapter`, `travel_to_hex`, `rest_party`, and `advance_faction_clock`, and included compacted `chapters` & `factionClocks` in `buildLiveSceneSnapshot()`.
- **Chronicle, Faction Clocks & Overland Travel UI (`apps/web`)**:
  - Built `ChroniclePanel.tsx` (left dock `Lore` tab) with live FTS5 episodic memory recall, Chapter Compaction controls & archive timeline, segmented Faction Clocks with GM `-`/`+` ticks, 1-click PF1e Rest (`8h` / `24h`) recovery, and Handouts reader.
  - Added 1-click **"Travel Here (PF1e)"** + **Forage** toggle directly inside `AtlasHexView.tsx`'s selected hex card.

### Verification Results
- `pnpm build`: PASS (6/6 workspaces compiled; Vite production bundle clean).
- `pnpm typecheck`: PASS (6/6 workspaces, strict TS).
- `pnpm lint`: PASS (98 files checked by Biome, 0 errors).
- `pnpm test`: PASS (**15 test files, 29/29 tests green**):
  - `packages/rules-pf1e/src/overland.test.ts`: axial hex distance, terrain multipliers, mounted vs foot mph, and Survival foraging speed/rations math.
  - `apps/server/src/phase5.integration.test.ts`: visibility-scoped FTS5 recall (GM recalls Marek's `gm_only` bounty writ; Dexter sees 0 results for GM secrets while recalling his own *Pale Signet* whisper; bystander PC sees 0 results for Dexter's whisper), `compact_chapter` archival + snapshot inclusion + FTS5 recall, `travel_to_hex` moving party route + surveying hex + ticking Faction Clock (`2/6 -> 3/6`), and PF1e `8h` + `24h` `rest_party` recovery.

## Phase 6 — Adventure import and review

- Added browser-local PDF and text extraction, GM review, bestiary comparisons, map masking and grid alignment. See the [studio guide](MODULES.md) for limitations and format details.
- Added validated ModulePackage v1 imports, private campaign memory entries, NPC dossiers, room and encounter blueprints, a GM library, and explicit party sharing.
- Tested with synthetic PDF and text input in Chrome, including selective approval, map activation and handout visibility. Automated tests cover parsing, authorization, replay, undo, redo and restore.

## Phase 7 — World generation, battlemaps and AI GM evaluation

- Added seeded regional campaign and standalone battlemap generation, private Atlas regions, quests, faction clocks, NPCs and PF1e encounter targets through the shared ModulePackage v1 workflow.
- Added native floors, walls, doors, lights, scene activation and party placement. Creating a live battlemap remains an explicit GM action.
- Added the read-only `forge_module` tool and a repeatable offline evaluation command. See the [Forge guide](FORGE.md) for settings, limits and scenario coverage.
