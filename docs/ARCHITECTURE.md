# Architecture — AI GM & 2D VTT (Pathfinder 1e)

> Living architecture reference updated at the end of every phase.

---

## 1. High-Level Topology

One authoritative TypeScript + Local SQLite engine serves three synchronized clients:
1. **Docked 2D Browser VTT (`apps/web`)**: PixiJS v8 WebGL tactical battlemap + SVG cartographic Atlas hex view + interactive PF1e Character Sheet, Party Gear, NPC Hub, Quests, Compendium Codex, and Voice STT/TTS.
2. **Native TypeScript MCP Server (`apps/mcp-server`)**: Primary AI GM control channel for **Antigravity (Gemini)** and **Codex (ChatGPT)** over `stdio` and Streamable HTTP.
3. **Optional Direct LLM Orchestrator (`packages/ai-gm`)**: Pluggable **Gemini** and **OpenAI (ChatGPT)** API runner sharing the exact same Tool Engine for standalone in-browser or LAN play.

```
[ Browser 2D VTT (React + PixiJS v8 + Voice) ] <-- HTTP/WS --> [ apps/server (Fastify + CommandEngine) ]
[ Antigravity / Codex ] <--- MCP ---> [ apps/mcp-server ] <---> [ packages/ai-gm (Tools + Perception) ]
                                                                          |
                                                +-------------------------+-------------------------+
                                                |                                                   |
                                      [ packages/rules-pf1e ]                           [ Dual Local SQLite ]
                                   (stackTypedTerms, LOS, Lighting,               - data/campaign.sqlite (RW, WAL)
                                    Encumbrance, .por, HTML Enricher)             - data/pf1e.sqlite (RO Sidecar)
```

---

## 2. Workspace Package Boundaries (Strictly Enforced)

| Package / App | Responsibility | Allowed Internal Dependencies | Forbidden Dependencies |
| :--- | :--- | :--- | :--- |
| `packages/domain` | Canonical Zod schemas & TS types (Campaign, 2D Scene, Atlas Hexes, Encounter Blueprints, Actors, Tokens, Containers/Party Gear, NPCs, Quests, Factions, Commands with `op_id`, DomainEvents with `uiAttention`, VisibilityScope, ModulePackage v1) | None | Fastify, SQLite, Drizzle, React, PixiJS, LLM SDKs |
| `packages/rules-pf1e` | Pure deterministic PF1e math (`stackTypedTerms`, live sheet recompute, encumbrance, undead HD control, 2D LOS/lighting/5-10-5, dual digital/physical dice), Hero Lab `.por` parser, `pf1e.sqlite` contracts & HTML-to-structured enrichers | `packages/domain` | Fastify, SQLite drivers, React, PixiJS, LLM SDKs |
| `packages/ai-gm` | Unified AI GM Tool Registry, Live 2D + Campaign Perception Snapshot Builder, Modular GM Role Playbooks, `detectPrivateLeak`, Provider-Agnostic Gemini/OpenAI LLM Adapter | `packages/domain`, `packages/rules-pf1e` | Fastify, React, PixiJS, raw SQLite drivers |
| `apps/server` | Fastify HTTP + WebSocket server, Drizzle SQLite persistence (`data/campaign.sqlite`), read-only `data/pf1e.sqlite` sidecar adapter, `CommandEngine`, server-side Visibility Projections, LAN auth/lobby | `packages/domain`, `packages/rules-pf1e`, `packages/ai-gm` | React, PixiJS |
| `apps/mcp-server` | Native TypeScript MCP Server (`stdio` + Streamable HTTP) exposing `packages/ai-gm` tools & campaign resources to Antigravity & Codex | `packages/domain`, `packages/ai-gm` | React, PixiJS |
| `apps/web` | Docked React + Vite + Tailwind 2D VTT, PixiJS v8 tactical canvas, SVG Atlas hex view, live Character Sheet, Party Gear, NPC Hub, Quests, Voice STT/TTS | `packages/domain`, `packages/rules-pf1e` | Fastify, SQLite, Drizzle, Node-only `fs` modules |

---

## 3. Dual Local SQLite Storage Design

1. **`data/campaign.sqlite` (Read/Write, WAL Mode, SQLite migrations with a Drizzle mapping subset)**:
   - Stores all mutable campaign state across 28 tables (`users`, `sessions`, `campaigns`, `campaign_members`, `maps`, `scenes`, `encounter_blueprints`, `atlas_hexes`, `atlas_routes`, `actors`, `tokens`, `containers`, `items`, `party_treasury`, `loot_drops`, `npcs`, `quests`, `factions`, `combats`, `journals`, `chapters`, `channels`, `messages`, `domain_events`, `snapshots`, `audit_log`, plus `custom_compendium_entries` and `compendium_parsed_cache`).
   - All campaign-scoped entity tables use composite primary keys `(campaign_id, id)` so multiple campaigns and restored backups coexist cleanly in one SQLite file without ID collisions.
   - Kept lean so online backups (`sqlite.backup()`) and JSON export/restore stay fast and portable.
2. **`data/pf1e.sqlite` (Read-Only Sidecar, Gitignored)**:
   - Configured via `PF1E_DB_PATH` (defaults to `data/pf1e.sqlite`).
   - Houses the user's pre-built 245 MB Pathfinder 1e database:
     - `pf1e_rules` (27,390 rows — Bestiary, Magic Items, Classes, Spells, Feats, Traits, Equipment, Gamemastering incl. Conditions & Kingdom Building, Alternative Rule Systems, Races, Skills).
     - `pf1e_codex_nodes` (53,401 rows — hierarchical Codex browser tree).
     - `pf1e_rules_fts` (FTS5 full-text index).
   - Never mutated by the application; homebrew overrides and HTML-parsed statblock/spell caches live in `campaign.sqlite`.
   - Schema-identical `fixtures/pf1e-test.sqlite` (476 KB, 22 real PF1e entries + 50 Codex nodes + FTS5) is committed in git for fast offline CI testing.

### Subpath Export Isolation (`@aigm/rules-pf1e/por`)
- Pure browser-safe PF1e rules stay under `@aigm/rules-pf1e`, while the pure-Node ZIP/XML Hero Lab `.por` importer lives under `@aigm/rules-pf1e/por` so Node `zlib`/`crypto` built-ins never leak into `apps/web` browser bundles.

---

## 4. Command, Event & UI Attention Protocol

1. **Idempotent Commands**: Every command carries `{ commandId, opId, campaignId, type, payload, issuedBy }` validated by Zod. Duplicate `opId` calls return the verified original receipt without re-applying mutations.
2. **Domain Events + `uiAttention`**: Every committed mutation appends a monotonically sequenced `DomainEvent` tagged with:
   ```ts
   uiAttention?: {
     domains: Array<'map' | 'atlas' | 'quests' | 'npcs' | 'character' | 'party_gear' | 'chronicle' | 'combat'>;
     entityId?: string;
     summary: string;
     severity: 'info' | 'highlight' | 'urgent';
   }
   ```
   The web client uses this single stream to drive docked tab unread counters, click-to-jump update toasts, and `NEW`/`UPDATED` pills automatically.
3. **Visibility Projections**: Every REST response and WebSocket event passes through server-side visibility filters enforcing `gm_only`, `party`, and `actor:<id>` scopes before leaving `apps/server`.
4. **WebSocket Convention**: `GET /ws/campaigns/:campaignId?sinceSeq=N` streams sequenced, visibility-filtered `DomainEvent` envelopes plus ephemeral realtime signals (`camera_focus`, `square_ping`, `tts_speak`, `presence`).

---

## 5. Golden Test Fixtures

- Primary character thread (preserved intact at repo root and indexed via `fixtures/dexter/manifest.json`):
  - `Dexter1.por` — Level 1 Human Necromancer Hero Lab portfolio (+ `Horse, light` minion).
  - `dexter_avatar.jpg` — Portrait & token artwork.
  - `dexter_background.txt` — Backstory, Governor Hadrian Voss intrigue, and *The Pale Signet of Nightshade* scaling intelligent relic.

---

## 6. Docked 2D VTT Client Architecture (`apps/web`)

- **Single Source of Truth**: All persistent table mutations flow through `POST /api/campaigns/:id/commands`, `/rules/*`, `/maps`, `/spawn-monster`, or `/import/por`; the browser subscribes to `GET /ws/campaigns/:id?sinceSeq=<stream.seq>&generation=<stream.generation>` with debounced state refreshes. The snapshot revision can decrease during undo. See [safety and recovery](SAFETY.md) for action receipts and stream semantics.
- **2D Rendering Layer (`apps/web/src/vtt/BattlemapCanvas.tsx`)**: PixiJS v8 WebGL/Canvas2D renderer with auto-fit initial framing, pan/zoom, square/hex grids, paint annotations, 2D AoE templates, PF1e dynamic lighting circles, walls/doors/secret doors, portraits via `/api/assets/:assetId`, HP bars, active-turn halos, and 2D raycast LOS vision polygon fog masking.
- **Overland & Docked Panels (`apps/web/src/components/`)**: SVG cartographic `AtlasHexView`, live-computed `CharacterSheetPanel`, `PartyGearPanel`, `NpcDirectoryPanel`, `QuestsPanel`, `CombatTrackerPanel`, `CompendiumPanel`, `ChatVoicePanel` (Web Speech STT + per-NPC `VoiceTtsController`), `AiGmPanel`, and `ImportModals` (`.por`, map auto-grid upload, physical die-face entry).
- **GM ↔ Player Perspective Preview**: `GET /api/campaigns/:id/state?viewAs=player&actorId=<pcId>` allows a solo GM to verify server-enforced visibility masking (hiding `gm_only` tokens, unrevealed secret doors, and NPC GM secrets while preserving `actor:<pcId>` private relic channels).

---

## 7. Native AI GM & MCP Architecture (Phase 4)

- **Shared Parity Contract (`packages/ai-gm`)**: One 40-tool `AI_GM_TOOL_CATALOG` + `AiGmToolExecutor` + `buildLiveSceneSnapshot()` powers **both** MCP clients (`apps/mcp-server`) and the optional direct LLM runner (`GeminiLlmAdapter`, `OpenAiLlmAdapter`, `MockReplayLlmAdapter`).
- **Dual-Transport MCP Server (`apps/mcp-server`)**: Supports `stdio` (default) and stateless Streamable HTTP (`/mcp`, `--http` or `MCP_TRANSPORT=http`), exposing 43 tools + read-only campaign & playbook resources (`vtt://campaigns`, `vtt://playbooks/*`, `vtt://campaign/{id}/snapshot`, `vtt://campaign/{id}/inbox`). Setup templates live in `docs/MCP_SETUP.md`.
- **Player Turn Inbox & Ephemeral Signals (`apps/server/src/ai/vtt-ai-service.ts`)**: Player chat, voice transcripts, token moves, and digital/physical rolls enqueue into the per-campaign inbox (`get_pending_player_actions` / `wait_for_player_action`), while AI tools broadcast visibility-filtered `ws.signal` frames (`camera_focus`, `square_ping`, `tts_speak`, `roll_request`, `aoe_preview`) to update the open browser VTT live.
- **Safety & Governance**: `narrate_public` enforces automatic `detectPrivateLeak` against all `gm_only` NPC secrets, hidden token labels, and unrevealed journals/quests; `confirm_mechanics` / `co_gm_copilot` pause mechanical/VTT mutations for human approval; every committed mutation supports 1-click Undo and logs to the GM Tool Trace Inspector.

---

## 8. Long-Horizon Campaign Memory & Overland Hex Play (Phase 5)

- **Visibility-Scoped Episodic FTS5 Index (`campaign_memory_fts`)**: `CampaignMemoryService` indexes compacted chapters, journals/handouts, quests, NPCs (splitting `publicSummary` as `party` and `gmSecrets` as `gm_only`), Atlas hexes, faction clocks, and messages (including `actor:<id>` private whispers), enforcing `canViewerSee` on every recall query.
- **Chapter Compaction (`chapter.compact`)**: Compacts `domain_events` ranges into concise `ChapterSummary` records surfaced in `buildLiveSceneSnapshot().chapters` and `ChroniclePanel`, keeping long multi-session campaigns crisp inside LLM/MCP context budgets.
- **PF1e Overland Hex Travel & Recovery (`packages/rules-pf1e/src/overland.ts` + `party.rest`)**: Deterministic axial hex distance, PF1e terrain movement multipliers, half-speed Survival foraging & rations, weather/encounter triggers, Faction Clock ticks, and PF1e `8h`/`24h` rest recovery (`1×`/`2×` level natural HP healing, daily resource reset, prepared spell restoration).




## Campaign persistence and synchronization

The SQL migrations in `apps/server/src/db/sqlite.ts` own the schema. Drizzle maps a subset of tables. SQL also manages module packages, operation receipts, search and migration bookkeeping. Revision 1 adopts the legacy schema and adds missing campaign columns. Revision 2 tracks whether each campaign's memory index is current. The startup transaction checks the ledger and critical schema objects before committing. The health endpoint reports the ledger version independently of the application phase.

Memory queries filter scopes in SQLite before ranking and limiting. A trigger invalidates the derived index in the same transaction as searchable events, undo and redo. The first query rebuilds missing rows. When adding a searchable event, extend the trigger in a new migration. Token movement updates the campaign header and one token projection while preserving full snapshots. Undo, redo and state imports still rebuild projections.

The browser stream hook reconnects from a projected snapshot. The server reads up to 128 raw events per page and advances through hidden rows. WebSocket delivery switches to live events after draining the initial range and intervening commits. A slow or failed connection may need a fresh snapshot. For bounded HTTP reads use `GET /api/campaigns/<id>/events?sinceSeq=0&limit=128`. Carry the returned `through` watermark forward and use `nextSeq` as the next `sinceSeq` until they match. Empty visible pages can still advance the cursor. Omitting the limit preserves the legacy full response.

Tactical hexes use pointy tops and alternating row offsets. Their origin, scale and persisted world coordinates are unchanged. Square grids retain their diagonal rules. The overland atlas uses its own coordinates.

## Repeatable performance checks

After building, run `node scripts/profile-campaign.mjs 10000 1 5` for 10,000 moves, one synthetic actor and five in-process event subscribers. The harness uses a temporary disk database, validates moves, catch-up order, undo, redo and backup reopening, then removes the scratch files. Large actor counts multiply full snapshot storage. For short runs use `100 100 1` or `100 500 5`. Subscribers measure local delivery only. The browser smoke drill measures board construction time in development and checks that chat skips redraw while movement redraws.
