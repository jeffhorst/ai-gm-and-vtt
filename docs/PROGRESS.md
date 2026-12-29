# Build Progress — AI GM & 2D VTT (Pathfinder 1e)

## Phase Checklist

- [x] **Phase 0**: Architecture Lock, Living Docs & Clean Monorepo Foundation *(Completed 2026-12-29)*
- [x] **Phase 1**: Unified SQLite State Engine, Party Gear, Encounter Blueprints & Hero Lab `.por` Importer *(Completed 2026-12-29)*
- [x] **Phase 2**: `pf1e.sqlite` Sidecar Adapter, HTML Enricher & Deterministic PF1e Engine *(Completed 2026-12-29)*
- [ ] **Phase 3**: Docked 2D VTT (PixiJS v8), Integrated Atlas, Live Sheet, Party Gear, NPC Hub & Voice I/O *(Next)*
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
- `pnpm test`: PASS (9 test files, 16/16 tests green).

---

## Phase 2 Verification Log (2026-12-29)

### Delivered
- **Schema-Identical Offline Test Fixture (`fixtures/pf1e-test.sqlite`)**:
  - Generated via [`scripts/build-pf1e-fixture.mjs`](scripts/build-pf1e-fixture.mjs) from the real 245 MB `data/pf1e.sqlite`: 25 real Paizo entries (Dexter's spells/feats/traits/items including `Cause Fear`, `Magic Missile`, `Shield`, `Mage Armor`, `Spell Focus`, `Undead Master`, `Bag of Holding`, `Belt, Heavyload`, plus `Goblin`, `Bandit (Human Warrior 2)`, `Skeleton`, `Horse, Light`, `Conditions`, and `Kingdom Building`) and 99 Codex nodes + FTS5 index (368 KB).
- **Read-Only `pf1e.sqlite` Sidecar Adapter & Overlay (`apps/server`)**:
  - Added `custom_compendium_entries` and `compendium_parsed_cache` overlay tables in `campaign.sqlite` (`0.3.0-phase2`, 28 tables total); `data/pf1e.sqlite` is strictly opened read-only.
  - Implemented [`CompendiumService`](apps/server/src/compendium/compendium-service.ts) implementing `Pf1eCompendiumPort` with FTS5 search, custom overlay shadowing, parsed-entry caching, Codex tree navigation, and monster blueprint lookup.
  - Added REST endpoints in [`compendium-routes.ts`](apps/server/src/routes/compendium-routes.ts): `GET /api/compendium/search`, `GET /api/compendium/rule/*`, `GET /api/compendium/codex`, `GET /api/compendium/monsters/:slug/blueprint`, `PUT /api/compendium/custom`, `DELETE /api/compendium/custom/*`, plus live sheet endpoint `GET /api/campaigns/:campaignId/actors/:actorId/sheet`.
- **Deterministic HTML-to-Structured Enrichers (`packages/rules-pf1e/src/html-enricher.ts`)**:
  - `stripBreadcrumbsAndChrome` strips `<div class="breadcrumbs">`, TOC chrome, childpages widgets, and source logos for clean Codex views and lean AI responses.
  - `parseBestiaryFromHtml` + `bestiaryBlueprintToActor` converts HTML statblocks into spawn-ready PF1e `Actor` blueprints (handling undead non-abilities like `Con —`, `Int —`, darkvision/low-light senses, attacks, feats, skills, DR/immunities).
  - `parseSpellFromHtml` extracts school, subschool, descriptors, class levels, casting time, components, range, duration, saving throw, and SR even when `structured_json` is `{}` (e.g. `Cause Fear`, `Shield`, `Mage Armor`, `Daylight`).
  - `parseMagicItemFromHtml` and `parseConditionsFromHtml` enrich items and the Conditions catalog.
- **Deterministic PF1e Rules Engine (`packages/rules-pf1e`, 100% browser-safe & zero LLM calls)**:
  - [`stacking.ts`](packages/rules-pf1e/src/stacking.ts): `stackTypedTerms` across all 21 PF1e bonus types, duplicate `sourceId` blocking, inactive/expired filtering with suppression reasons, plus `RulePackRegistry` and `HouseRulings`.
  - [`dice.ts`](packages/rules-pf1e/src/dice.ts): Auditable seeded Mulberry32 digital RNG (`rollDiceDigital`, `rollFormulaDigital`) and validated Physical Die-Face Reporting (`createPendingRollRequest`, `submitPhysicalRoll`).
  - [`conditions.ts`](packages/rules-pf1e/src/conditions.ts): Full PF1e condition modifiers (`shaken`, `frightened`, `panicked`, `prone`, `flat-footed`, `blinded`, `entangled`, `fatigued`, `exhausted`, `sickened`, `staggered`, `stunned`, `dying`, `unconscious`, `invisible`), fear (`shaken -> frightened -> panicked`) & fatigue (`fatigued -> exhausted`) escalation, and `tickConditionDurations`.
  - [`encumbrance.ts`](packages/rules-pf1e/src/encumbrance.ts): Official PF1e STR carrying capacity table, size/quadruped multipliers, *Heavyload Belt* / *Ant Haul* 3x capacity, *Bag of Holding* content-weight exemption, and Necromancy Undead HD Control Pool (`4 × CL`, scaled by *Undead Master*).
  - [`sheet.ts`](packages/rules-pf1e/src/sheet.ts): Live character sheet recomputation (`recomputeCharacterSheet`, `computeSpellDc`, `PF1E_BUFF_PRESETS` incl. *Shield* & *Mage Armor*).
  - [`resolvers.ts`](packages/rules-pf1e/src/resolvers.ts): `resolveAttack`, `resolveSavingThrow`, `resolveSkillCheck`, `resolveConcentrationCheck`, `resolveSpellCast` (opposition school 2-slot rule + Arcane Bond removal concentration DC `20 + spellLevel`), and `resolveGraveTouch`.
  - [`spatial-lighting.ts`](packages/rules-pf1e/src/spatial-lighting.ts): `5-10-5` diagonals (with `elevationFt`), 2D wall/door raycast LOS, corner cover, flanking, AoO provocation, 2D AoE templates (`burst`, `emanation`, `cone`, `line`), and PF1e mundane / `light-spell` / `darkness-spell` `spellLevel` + vision-mode lighting resolver.
- **Command Engine Integration (`packages/domain` + `apps/server`)**:
  - Added 6 deterministic commands (`rules.resolve_check`, `rules.resolve_attack`, `rules.cast_spell`, `rules.grave_touch`, `rules.tick_round`, `rules.submit_physical_roll`) wired into `CommandEngine.dispatch()` emitting auditable math breakdowns and roll receipts.

### Verification Results
- `pnpm build`: PASS (6/6 workspaces compiled; `apps/web` Vite production bundle verified clean with zero Node built-ins leaked from `@aigm/rules-pf1e`).
- `pnpm typecheck`: PASS (6/6 workspaces, strict TS).
- `pnpm lint`: PASS (67 files checked by Biome, 0 errors).
- `pnpm test`: PASS (11 test files, 33/33 tests green):
  - `packages/rules-pf1e`: 18 tests covering `stackTypedTerms` edge cases, live AC recalculation (*Shield*, *Mage Armor*, *Shaken*), Dexter Nightshade golden suite (*Cause Fear* DC 16, *Grave Touch* `shaken -> frightened` + 2/7 uses, opposition school 2-slot rule, Arcane Bond missing concentration DC `20 + spellLevel`, *Heavyload Belt* 3x + *Bag of Holding I* weight exemption, *Undead Master* HD control pool, physical die-face validation), 2D spatial (`5-10-5` + elevation, LOS, cover, flanking, AoO, AoE) & PF1e lighting (`Low-Light Vision`, `Darkvision`, `Daylight` lvl 3 vs `Darkness` lvl 2), and HTML enrichers.
  - `apps/server`: 7 tests including `fixtures/pf1e-test.sqlite` adapter & `<30ms` retrieval/enrichment with breadcrumb stripping, custom overlay isolation, full `CommandEngine` deterministic rules workflow, and full 245 MB `data/pf1e.sqlite` smoke test (`27,390` rules, `53,401` codex nodes).

### Handoff for Phase 3
- Build the Docked 2D VTT (`apps/web`): PixiJS v8 WebGL tactical battlemap with dynamic PF1e lighting/vision shadows, walls/doors/secret doors, fog of war, AoE/ping overlays, SVG cartographic Atlas hex view, live interactive PF1e Character Sheet (powered by `@aigm/rules-pf1e` `recomputeCharacterSheet` + `/api/compendium/*`), Party Gear & Encounter Loot Drawer, NPC Hub, Quests, Compendium Codex browser, and Voice STT/TTS.
