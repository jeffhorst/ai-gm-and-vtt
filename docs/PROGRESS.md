# Build Progress — AI GM & 2D VTT (Pathfinder 1e)

## Phase Checklist

- [x] **Phase 0**: Architecture Lock, Living Docs & Clean Monorepo Foundation *(Completed 2026-12-29)*
- [x] **Phase 1**: Unified SQLite State Engine, Party Gear, Encounter Blueprints & Hero Lab `.por` Importer *(Completed 2026-12-29)*
- [x] **Phase 2**: `pf1e.sqlite` Sidecar Adapter, HTML Enricher & Deterministic PF1e Engine *(Completed 2026-12-29)*
- [x] **Phase 3**: Docked 2D VTT (PixiJS v8), Integrated Atlas, Live Sheet, Party Gear, NPC Hub & Voice I/O *(Completed 2026-12-29)*
- [ ] **Phase 4**: Native TypeScript MCP Server (Antigravity & Codex) + Optional Direct Gemini/OpenAI Mode *(Next)*
- [ ] **Phase 5**: Long-Horizon Campaign Memory, Chapter Compaction & Overland Hex Play
- [ ] **Phase 6**: PF1e Adventure Path & Standalone Module PDF Ingestion + Review Studio
- [ ] **Phase 7**: World & Campaign Forge, 2D Procedural Map Forge & AI GM Eval Harness

---

## Phase 0, 1 & 2 Summary (2026-12-29)
- **Phase 0**: Living docs, 6-workspace All-TypeScript monorepo, Biome/Vitest, local `start.mjs`/`stop.mjs`/`start.ps1`/`stop.ps1`.
- **Phase 1**: Unified 26-table Drizzle SQLite `CommandEngine` (`opId` idempotency, Undo/Redo, audit log, JSON export/restore, online SQLite backup), pure server-side Visibility Projections (`gm_only` / `party` / `actor:<id>` + secret-door masking), LAN auth & live WebSocket streaming, and pure-Node XXE-safe Hero Lab `.por` importer verified against `Dexter1.por`.
- **Phase 2**: Read-only `pf1e.sqlite` sidecar adapter + `fixtures/pf1e-test.sqlite`, HTML breadcrumb/spell/bestiary enricher, deterministic 21-type PF1e bonus stacking, 18 conditions w/ fear escalation & round-wrap ticking, live sheet & encumbrance (*Heavyload Belt* + *Bag of Holding*), undead HD control pool, `5-10-5` spatial/LOS/AoE/lighting math, and dual digital + physical dice engine.

---

## Phase 3 Verification Log (2026-12-29)

### Delivered
- **One-Command Demo Seeder & Server Endpoints (`apps/server`)**:
  - `pnpm seed:demo` (`apps/server/src/cli/seed-demo.ts` & `seed-demo-logic.ts`) + `POST /api/campaigns/seed-demo` seeds a complete playable **Roadside Ambush + Provincial Hex** campaign featuring Dexter Nightshade (`.por` + portrait + backstory), `Horse, light`, 3 Compendium foes (including a hidden ambush scout behind an unrevealed secret door), ruined tollhouse walls/doors, PF1e Campfire & Hooded Lantern lights, 3 Atlas hexes + route, 2 linked Quests, 3 voiced NPCs, claimable `Roadside Ambush Satchel` loot, opening narration, and Dexter's private *Pale Signet* whisper.
  - Added `POST /api/campaigns/:id/maps`, `POST /api/campaigns/:id/spawn-monster`, and GM-to-Player live perspective preview (`GET /api/campaigns/:id/state?viewAs=player&actorId=...`).
- **PixiJS v8 2D Tactical Battlemap (`apps/web/src/vtt/BattlemapCanvas.tsx`)**:
  - Hardware-accelerated 2D canvas with auto-fit initial camera, pan/zoom-to-cursor, square/hex grids, paint annotations, 2D AoE templates (`burst`/`cone`/`line`), PF1e dynamic lighting overlays, interactive map pins, walls/doors/secret doors, tokens with portraits/HP bars/condition badges/active-turn halos, 2D raycast LOS vision polygon fog mask, drag-and-drop `5-10-5` ruler, ping highlight, and smooth focus pan.
  - Auto grid detection (`apps/web/src/lib/grid-detect.ts`) via horizontal/vertical gradient autocorrelation.
- **Docked 2D Tabletop Workspace (`apps/web/src/App.tsx` & `apps/web/src/components/`)**:
  - **Overland Hex Atlas (`AtlasHexView.tsx`)**: Pointy axial `(q, r)` SVG hex map with `Grid`/`Names`/`Surveys`/`Journey` toggles, survey toggles, route trail, and 1-click jump to Tactical Battlemap & Quests.
  - **Interactive PF1e Character Sheet (`CharacterSheetPanel.tsx`)**: PC/Minion switcher, live PF1e **Buff Toggle Bar** (*Shield*, *Mage Armor*, *Bless*, *Resistance*, *Protection from Evil*), clickable itemized `ModifierTerm` formula breakdown inspector, clickable **Tracked Resource Pips**, Skills, Spells & Prep, Feats & Abilities, Minions & Undead HD Control Pool, Bio, and **Digital vs Physical Die-Face Entry** modal (`ImportModals.tsx`).
  - **Party Gear & Loot Workbench (`PartyGearPanel.tsx`)**: Equipped gear, container grouping (*Bag of Holding I* weight exemption, *Bandolier*, *Horse Saddlebags*), live encumbrance bar (*Heavyload Belt* 3× badge), 1-click Equip/Transfer/Consume, and Encounter Loot Claim + *Identify (Spellcraft)* drawer.
  - **NPC Directory (`NpcDirectoryPanel.tsx`) & Scene Presence Bar**: Attitude controls, per-NPC TTS voice selector + speak preview, GM secrets (auto-stripped in Player View), social skill roll shortcuts, and clickable Scene Presence chips + *Pale Signet* whisper button.
  - **Quests (`QuestsPanel.tsx`), Combat Tracker (`CombatTrackerPanel.tsx`), & Compendium (`CompendiumPanel.tsx`)**: `UPDATED` pills, status/objective controls, initiative start/advance/end with round-wrap condition ticking, PF1e FTS5 search, Kingdom Rules quick-jump, Codex tree browser, and 1-click Bestiary **+ Spawn**.
  - **Voice I/O & Multi-Channel Chat (`ChatVoicePanel.tsx` & `apps/web/src/lib/voice.ts`)**: `Table Chat`, `GM Notes`, private *Pale Signet* relic channel, auditable dice roll feed (`PHYS` badge), Web Speech STT (Push-to-Talk & Hands-Free), and per-NPC browser-native TTS queue with mute/skip/speed and OpenAI/Gemini neural settings ready for Phase 4.
  - **"What Changed" Update Engine**: Sequenced WebSocket sync (`?sinceSeq=...` + debounced refresh) feeding docked tab unread counters, `UPDATED` pills, and click-to-jump update toasts.

### Verification Results
- `pnpm build`: PASS (6/6 workspaces compiled; Vite production bundle built cleanly).
- `pnpm typecheck`: PASS (6/6 workspaces, strict TS).
- `pnpm lint`: PASS (84 files checked by Biome, 0 errors).
- `pnpm test`: PASS (**12 test files, 23/23 tests green**):
  - `apps/web`: synthetic gridded canvas auto-detection (60px exact fundamental) & `VoiceTtsController` queue tests.
  - `apps/server`: `seedRoadsideAmbushDemo` + `viewAs=player` perspective masking integration test.
- **Live Browser & Proxy E2E Verification (`http://localhost:5173` → `http://127.0.0.1:3001` with full 245 MB `pf1e.sqlite`)**:
  - Verified zero initial 404s, Dexter's portrait loaded, PixiJS v8 2D battlemap framed cleanly with tokens/walls/door/secret door/PF1e lights, live `Shield +4` buff stacking (`AC 11 → 15`) + formula breakdown, Bag of Holding & Heavyload Belt encumbrance, Overland Hex Atlas SVG rendering, and live Vite-proxied `physical-roll` (`16 + 1 = 17 vs DC 15`), `loot.claim_currency` (`18 gp, 5 sp`), Compendium FTS search over 27,390 rules, and `viewAs=player` hiding the ambush scout, secret door, and GM secrets while keeping Dexter's *Pale Signet* channel visible.

### Handoff for Phase 4
- Wire the **Native TypeScript MCP Server (`apps/mcp-server`)** over `stdio` and Streamable HTTP exposing the unified AI GM toolset, live 2D spatial + campaign perception snapshot builder, modular GM role playbooks, `detectPrivateLeak` guard, and optional direct Gemini / OpenAI API runner in `packages/ai-gm` so Antigravity (Gemini) and Codex (ChatGPT) can run Dexter's live campaign directly through the shared `CommandEngine`!
