# Build Progress — AI GM & 2D VTT (Pathfinder 1e)

## Phase Checklist

- [x] **Phase 0**: Architecture Lock, Living Docs & Clean Monorepo Foundation *(Completed 2026-12-29)*
- [ ] **Phase 1**: Unified SQLite State Engine, Party Gear, Encounter Blueprints & Hero Lab `.por` Importer *(Next)*
- [ ] **Phase 2**: `pf1e.sqlite` Sidecar Adapter, HTML Enricher & Deterministic PF1e Engine
- [ ] **Phase 3**: Docked 2D VTT (PixiJS v8), Integrated Atlas, Live Sheet, Party Gear, NPC Hub & Voice I/O
- [ ] **Phase 4**: Native TypeScript MCP Server (Antigravity & Codex) + Optional Direct Gemini/OpenAI Mode
- [ ] **Phase 5**: Long-Horizon Campaign Memory, Chapter Compaction & Overland Hex Play
- [ ] **Phase 6**: PF1e Adventure Path & Standalone Module PDF Ingestion + Review Studio
- [ ] **Phase 7**: World & Campaign Forge, 2D Procedural Map Forge & AI GM Eval Harness

---

## Phase 0 Verification Log (2026-12-29)

### Delivered
- **Living Docs**: `docs/VISION.md`, `docs/LEGACY_AUDIT.md`, `docs/ARCHITECTURE.md`, `docs/PROGRESS.md`.
- **Clean All-TypeScript Monorepo** (`pnpm` native topological workspaces, strict TS, Biome, Vitest):
  - `packages/domain` (`@aigm/domain`): Zod/TS schemas for VisibilityScope, `uiAttention`, 2D Scenes, Walls/Doors/Secret Doors, PF1e Lights, Atlas Hexes, Encounter Blueprints, Actors, Tokens, Containers/Inventory, NPC Dossiers, Quests, Faction Clocks, Idempotent Commands (`opId`), Domain Events, and `PendingRollRequest` (digital + physical dice).
  - `packages/rules-pf1e` (`@aigm/rules-pf1e`): PF1e bonus types, canonical `PF1E_LIGHT_PRESETS`, `Pf1eCompendiumPort` read-only sidecar contract, and `abilityModifier()`.
  - `packages/ai-gm` (`@aigm/ai-gm`): MCP-first `CORE_AI_GM_TOOLS` catalog, autonomy modes, role IDs, `LlmProviderAdapter` interface, and `detectPrivateLeak()`.
  - `apps/server` (`@aigm/server`): Fastify v5 + WebSockets + Drizzle ORM + `better-sqlite3` (WAL `data/campaign.sqlite` + read-only `data/pf1e.sqlite` sidecar inspector) + `/api/health` + `/ws`.
  - `apps/mcp-server` (`@aigm/mcp-server`): Native TypeScript MCP stdio server skeleton (`vtt_health`, `vtt_list_planned_tools`) targeting Antigravity & Codex.
  - `apps/web` (`@aigm/web`): Docked React 19 + Vite 6 + Tailwind v4 workspace shell displaying live `/api/health` & `pf1e.sqlite` mount status.
- **Ergonomics & Fixtures**: `scripts/start.mjs`, `scripts/stop.mjs`, `start.ps1`, `stop.ps1`, `.env.example`, `.gitignore` (protecting `data/*.sqlite`), and `fixtures/dexter/manifest.json`.

### Verification Results
- `pnpm build`: PASS (6/6 workspaces compiled; Vite production bundle built in 1.03s).
- `pnpm typecheck`: PASS (6/6 workspaces, strict TS).
- `pnpm lint`: PASS (41 files checked by Biome, 0 errors).
- `pnpm test`: PASS (6 test files, 11/11 tests green).
- **Live Server Boot & Sidecar Smoke Check**: Booted via `pnpm start`, queried `/api/health` against real 245 MB `pf1e.sqlite` -> returned `ok: true`, `campaignDb.ready: true`, `pf1eDb.mounted: true` (`rulesCount: 27390`, `codexNodesCount: 53401`), and stopped cleanly via `pnpm stop`.

### Notes & Handoff for Phase 1
- Native `pnpm -r` topological scripts are used instead of `turbo` (avoids a pnpm 12 shebang-less shim `ENOEXEC` issue and keeps builds leaner).
- Phase 1 should expand `apps/server/src/db/schema.ts` into the full relational/event-sourced SQLite tables, implement pure state transitions + `CommandEngine.dispatch()` with `opId` idempotency, Undo/Redo, server-side Visibility Projections, and build the pure-Node XXE-safe Hero Lab `.por` importer inside `packages/rules-pf1e` verified against `Dexter1.por`, `dexter_avatar.jpg`, and `dexter_background.txt`.
