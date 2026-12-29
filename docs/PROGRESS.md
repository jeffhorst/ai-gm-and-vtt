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

## Phase 0 & 1 Summary (2026-12-29)
- **Phase 0**: Living docs, 6-workspace All-TypeScript monorepo, Biome/Vitest, local `start.mjs`/`stop.mjs`/`start.ps1`/`stop.ps1`.
- **Phase 1**: Unified 26-table Drizzle SQLite `CommandEngine` (`opId` idempotency, Undo/Redo, audit log, JSON export/restore, online SQLite backup), pure server-side Visibility Projections (`gm_only` / `party` / `actor:<id>` + secret-door masking), LAN auth & live WebSocket streaming, and pure-Node XXE-safe Hero Lab `.por` importer verified against `Dexter1.por`.

---

## Phase 2 Verification Log (2026-12-29)

### Delivered
- **CI Compendium Fixture (`fixtures/pf1e-test.sqlite`)**: Schema-identical 476 KB SQLite fixture with 22 authentic real records from `pf1e.sqlite` (Dexter's spells/feats/items, `Goblin`, `Skeleton`, `Horse`, `Bandit`, `Conditions`, `Kingdom Building`, `Settlements`), 50 Codex nodes, and FTS5 index.
- **Browser-Safe Deterministic PF1e Rules Engine (`packages/rules-pf1e`)**:
  - `html-enricher.ts`: Breadcrumb/TOC/childpages chrome stripper (`stripCodexChrome`, `htmlToCleanText`), deterministic spell metadata parser (`parseSpellFromRule`), and Bestiary statblock-to-Actor parser (`parseMonsterFromRule`, `monsterBlueprintToActor`).
  - `dice.ts`: Seeded deterministic PRNG (`createSeededRng`), auditable `rollExpression()`, and validated **Physical Die-Face Reporting (`resolvePhysicalRoll`)**.
  - `stacking.ts`: 21-type PF1e bonus stacking (`stackTypedTerms`) with duplicate `sourceId` suppression and applied/suppressed `ModifierTerm` breakdowns + `RulePackRegistry` & `HouseRulings`.
  - `conditions.ts`: 18 core PF1e conditions, fear & fatigue escalation ladders (`shaken` + `shaken` -> `frightened` -> `panicked`), and `tickConditionDurations()`.
  - `sheet-engine.ts`: Live `computeEffectiveActorStats()` (AC normal/touch/FF, saves, attacks, skills, Spell Focus DCs), PF1e `computeEncumbrance()` (*Heavyload Belt* 3x capacity + *Bag of Holding I* weight exemption), and `computeUndeadControlPool()` (*Undead Master* +4 effective CL).
  - `actions.ts`: `resolveSkillCheck`, `resolveSavingThrow`, `resolveConcentrationCheck` (missing *Arcane Bond* DC `20 + spell level`), `resolveAttack` (crits/confirmations/DR), `resolveSpellCast` (opposition school 2-slot rule + *Cause Fear* DC 16), and `resolveGraveTouch` (1/7 uses + fear escalation).
  - `spatial.ts` & `lighting.ts`: PF1e `5-10-5` diagonals (with `elevationFt`), 2D wall/door raycast LOS, flanking, AoO movement checks, 2D AoE templates (burst/emanation/cone/line), and PF1e mundane/`light-spell`/`darkness-spell` `spellLevel` + vision-mode lighting resolution.
- **Read-Only `pf1e.sqlite` Adapter, Routes & CommandEngine Wiring (`apps/server` + `packages/domain`)**:
  - Added `custom_compendium_entries` and `compendium_parsed_cache` tables (`0.3.0-phase2`) in `campaign.sqlite` keeping `data/pf1e.sqlite` strictly read-only.
  - `Pf1eCompendiumService` + `/api/compendium/*` routes (`search`, `codex`, `rule/*`, `spells/*`, `monsters/*`, `kingdom`).
  - `/api/campaigns/:id/actors/:actorId/effective` + `/rules/*` endpoints (`skill-check`, `attack`, `cast-spell`, `grave-touch`, `physical-roll`) emitting auditable `rules.record_roll` events + automatic timed condition expiration on `combat.advance_turn` round wrap!

### Verification Results
- `pnpm build`: PASS (6/6 workspaces compiled; Vite browser bundle clean in 1.11s).
- `pnpm typecheck`: PASS (6/6 workspaces, strict TS).
- `pnpm lint`: PASS (68 files checked by Biome, 0 errors).
- `pnpm test`: PASS (**11 test files, 21/21 tests green**):
  - `packages/rules-pf1e`: 21-type stacking, *Shield*/*Shaken* live recompute, Dexter *Cause Fear* DC 16, opposition schools (2 slots), missing *Arcane Bond* DC 21 concentration, *Grave Touch* `shaken` -> `frightened` escalation, *Heavyload Belt* + *Bag of Holding I* encumbrance (`99/198/300`, 50 lb ignored), *Undead Master* HD pool, physical die bounds validation, `5-10-5` diagonals, wall LOS, flanking, AoOs, AoE bursts, `Low-Light Vision`, and `Daylight` (lvl 3) countering `Darkness` (lvl 2).
  - `apps/server`: `fixtures/pf1e-test.sqlite` FTS5, Codex tree, breadcrumb stripping, `Cause Fear` & `Goblin` HTML enrichment, live Dexter vs Goblin combat + round-wrap condition expiry, and physical die roll receipts.
- **Live 245 MB `pf1e.sqlite` Smoke Test**: Verified instant search over 27,390 rules, `Skeleton` statblock parsing (`CR 1/3`, `AC 16`, `hp 4`, `Con 0`), and `Kingdom Building` edicts lookup.

### Handoff for Phase 3
- Build the docked 2D VTT frontend in `apps/web` using **PixiJS v8** (tactical battlemap + auto grid detection + walls/doors/secret doors + PF1e dynamic lighting/vision + fog of war + paint/gizmo + `5-10-5` ruler + GM vs Player perspective toggle), integrated **SVG Overland Hex Atlas & Quest Tab**, deeply interactive **PF1e Character Sheet** (digital + physical dice toggle, buff toggles, clickable resource pips, live `ModifierTerm` tooltips, Minions & Undead tab), **Party Gear & Loot Claim Workbench**, **NPC Directory + Scene Presence Bar**, live **`uiAttention` Unread Badges & Click-to-Jump Update Toasts**, mandatory **Voice STT/TTS Engine**, and a one-command seeded **Roadside Ambush + Provincial Hex** demo!
