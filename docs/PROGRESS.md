# Build Progress — AI GM & 2D VTT (Pathfinder 1e)

## Phase Checklist

- [x] **Phase 0**: Architecture Lock, Living Docs & Clean Monorepo Foundation *(Completed 2026-12-29)*
- [x] **Phase 1**: Unified SQLite State Engine, Party Gear, Encounter Blueprints & Hero Lab `.por` Importer *(Completed 2026-12-29)*
- [ ] **Phase 2**: `pf1e.sqlite` Sidecar Adapter, HTML Enricher & Deterministic PF1e Engine *(Next)*
- [ ] **Phase 3**: Docked 2D VTT (PixiJS v8), Integrated Atlas, Live Sheet, Party Gear, NPC Hub & Voice I/O
- [ ] **Phase 4**: Native TypeScript MCP Server (Antigravity & Codex) + Optional Direct Gemini/OpenAI Mode
- [ ] **Phase 5**: Long-Horizon Campaign Memory, Chapter Compaction & Overland Hex Play
- [ ] **Phase 6**: PF1e Adventure Path & Standalone Module PDF Ingestion + Review Studio
- [ ] **Phase 7**: World & Campaign Forge, 2D Procedural Map Forge & AI GM Eval Harness

---

## Phase 0 Verification Log (2026-12-29)
- Delivered living docs (`VISION.md`, `LEGACY_AUDIT.md`, `ARCHITECTURE.md`, `PROGRESS.md`), 6-package All-TypeScript monorepo, Biome/Vitest tooling, `start.mjs`/`stop.mjs`/`start.ps1`/`stop.ps1`, and verified live server boot mounting real 245 MB `pf1e.sqlite` (`27,390` rules, `53,401` Codex nodes).

---

## Phase 1 Verification Log (2026-12-29)

### Delivered
- **`packages/domain`**:
  - Full `CampaignState` schema (`scenes`, `maps`, `encounterBlueprints`, `atlasHexes`, `atlasRoutes`, `actors`, `tokens`, `containers`, `items`, `partyTreasury`, `lootDrops`, `npcs`, `quests`, `factions`, `combats`, `journals`, `chapters`, `channels`, `messages`).
  - Pure command reducer [`applyCommandToState`](packages/domain/src/transitions.ts) supporting 31 validated commands across scenes, walls/doors, lights, fog, paint, map pins, encounter blueprints, Atlas hexes, actors/HP/resources/conditions, tokens, equipment/containers/party gear/loot drops, NPCs & attitudes, quests, faction clocks, combat, journals, and public/private channels — emitting structured `uiAttention` metadata on every event.
  - Pure server-side visibility projections ([`projectCampaignForViewer`](packages/domain/src/visibility.ts) & [`projectEventForViewer`](packages/domain/src/visibility.ts)) enforcing `gm_only`, `party`, and `actor:<id>` scopes (including masking unrevealed secret doors as ordinary walls for players).
- **`packages/rules-pf1e/por` (Browser-Safe Subpath Export)**:
  - Pure-Node XXE-safe ZIP + XML Hero Lab `.por` importer (`xml-safe.ts`, `por-importer.ts`) blocking `DOCTYPE`/`ENTITY` payloads.
  - Extracts full PF1e character stats, saves, AC, BAB/CMB/CMD, attacks, skills, feats, traits, opposition schools, prepared spells, currency, nested containers (`Bag of Holding I` with `ignoresContentWeight: true`, `Bandolier`, `Belt pouch`, `Saddlebags`), tracked daily resources (handling Hero Lab's `Turn Undead` `left="0"` quirk), nested `<minions>` (`Horse, light`), and background hooks (starter NPCs *Governor Hadrian Voss* & *Old Bram* + private `actor:<dexterId>` *Pale Signet of Nightshade* relic channel).
- **`apps/server`**:
  - Full 26-table Drizzle SQLite schema (`0.2.0-phase1`) with composite `(campaign_id, id)` primary keys for multi-campaign & restore safety.
  - Idempotent SQLite `CommandEngine` (`opId` deduplication, transactional relational sync + history snapshots, Undo/Redo, audit log, JSON export/restore, online `sqlite.backup()`).
  - Solo instant-GM + multi-user LAN `AuthService` (`scrypt` password hashing, session tokens, per-campaign member roles & assigned `actorIds`).
  - Modular routes: `auth-routes.ts`, `campaign-routes.ts` (including `/import/por` & `/api/assets/:assetId`), and `ws-routes.ts` (visibility-filtered live event broadcasts + `sinceSeq` catch-up).

### Verification Results
- `pnpm build`: PASS (6/6 workspaces compiled; Vite bundle clean, zero Node leaks into `apps/web`).
- `pnpm typecheck`: PASS (6/6 workspaces, strict TS).
- `pnpm lint`: PASS (54 files checked by Biome, 0 errors, zero non-null assertions).
- `pnpm test`: PASS (9 test files, 16/16 tests green):
  - `packages/domain`: pure transitions & visibility masking (`gm_only`, secret doors, hidden tokens/combatants, `gmSecrets`, private `actor:<id>` whispers).
  - `packages/rules-pf1e`: XXE attack rejection + exact `Dexter1.por` & `dexter_background.txt` verification against `fixtures/dexter/manifest.json`.
  - `apps/server`: end-to-end Dexter `.por` + avatar + background import, container/party-stash transfers, `opId` replay idempotency, Undo/Redo, Atlas hex + Quest + Encounter Blueprint save/apply, JSON export/restore, SQLite online backup, and live multi-user LAN WebSocket visibility & 403 RBAC isolation.

### Handoff for Phase 2
- Build the read-only `pf1e.sqlite` sidecar adapter & custom overlay cache tables in `apps/server`, generate the schema-identical ~200 KB `fixtures/pf1e-test.sqlite` slice in git, implement deterministic HTML-to-structured enrichers (Bestiary statblocks, spells with empty `structured_json` like `Cause Fear`, and Conditions), and implement the full deterministic Pathfinder 1e Rules Engine (`stackTypedTerms`, live sheet recompute, *Heavyload Belt* + *Bag of Holding I* encumbrance, *Undead Master* HD control, digital + physical dice receipts, `5-10-5` 2D spatial/LOS/flanking/AoE, and PF1e `Daylight` vs `Darkness` lighting math).
