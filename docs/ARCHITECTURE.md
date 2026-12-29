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

1. **`data/campaign.sqlite` (Read/Write, WAL Mode, Drizzle ORM, `0.3.0-phase2`)**:
   - Stores all mutable campaign state across **28 tables**: 26 core campaign/entity/event/auth tables (`users`, `sessions`, `campaigns`, `campaign_members`, `maps`, `scenes`, `encounter_blueprints`, `atlas_hexes`, `atlas_routes`, `actors`, `tokens`, `containers`, `items`, `party_treasury`, `loot_drops`, `npcs`, `quests`, `factions`, `combats`, `journals`, `chapters`, `channels`, `messages`, `domain_events`, `snapshots`, `audit_log`) plus 2 Phase 2 compendium overlay tables (`custom_compendium_entries` for campaign homebrew/overrides and `compendium_parsed_cache` for versioned HTML-to-structured enrichment caching).
   - All campaign-scoped entity tables use composite primary keys `(campaign_id, id)` so multiple campaigns and restored backups coexist cleanly in one SQLite file without ID collisions.
   - Kept lean so online backups (`sqlite.backup()`) and JSON export/restore stay fast and portable.
2. **`data/pf1e.sqlite` (Read-Only Sidecar, Gitignored)**:
   - Configured via `PF1E_DB_PATH` (defaults to `data/pf1e.sqlite`) and strictly mounted read-only via `CompendiumService` (`{ readonly: true, fileMustExist: true }`).
   - Houses the user's pre-built 245 MB Pathfinder 1e database:
     - `pf1e_rules` (27,390 rows — Bestiary, Magic Items, Classes, Spells, Feats, Traits, Equipment, Gamemastering incl. Conditions & Kingdom Building, Alternative Rule Systems, Races, Skills).
     - `pf1e_codex_nodes` (53,401 rows — hierarchical Codex browser tree).
     - `pf1e_rules_fts` (FTS5 full-text index).
   - Never mutated by the application; custom overrides live in `campaign.sqlite`'s `custom_compendium_entries` and shadow sidecar slugs cleanly.
   - Committed schema-identical `fixtures/pf1e-test.sqlite` (25 real Paizo entries + 99 Codex nodes + FTS5, built via `scripts/build-pf1e-fixture.mjs`) enables fast offline CI tests.

### Compendium REST Surface (`apps/server/src/routes/compendium-routes.ts`)
- `GET /api/compendium/search?q=&category=&limit=` — FTS5 + custom overlay search (`<30ms`).
- `GET /api/compendium/rule/*` — cached enriched rule (`cleanHtml`, `cleanText`, `parsed`) with d20pfsrd breadcrumbs/chrome stripped.
- `GET /api/compendium/codex?path=` — hierarchical Codex folder/leaf navigation.
- `GET /api/compendium/monsters/:slug/blueprint` — spawn-ready `ParsedBestiaryBlueprint` + `Actor` template.
- `PUT /api/compendium/custom` & `DELETE /api/compendium/custom/*` — GM-only custom overlay entries.

### Subpath Export Isolation (`@aigm/rules-pf1e` vs `@aigm/rules-pf1e/por`)
- Pure browser-safe PF1e rules stay under `@aigm/rules-pf1e`:
  - `html-enricher.ts`: Bestiary statblock parser, empty-JSON Spell parser, Magic Item & Conditions parsers, and breadcrumb/chrome stripper.
  - `stacking.ts`: 21-type `stackTypedTerms`, duplicate `sourceId` blocking, inactive/expired filtering, `RulePackRegistry`, `HouseRulings`.
  - `dice.ts`: Seeded Mulberry32 digital RNG + validated Physical Die-Face Reporting (`PendingRollRequest` / `submitPhysicalRoll`).
  - `conditions.ts`: PF1e condition modifiers, fear (`shaken -> frightened -> panicked`) & fatigue (`fatigued -> exhausted`) escalation, and `tickConditionDurations`.
  - `encumbrance.ts`: PF1e carrying capacity table, *Heavyload Belt* / *Ant Haul* 3x capacity, *Bag of Holding* content-weight exemption, and Necromancy Undead HD control pool (`4 × CL`, scaled by *Undead Master*).
  - `sheet.ts`: Live `recomputeCharacterSheet` (AC normal/touch/FF, saves, attacks, skills, CMB/CMD, speed, concentration, spell DCs, buffs like *Shield* & *Mage Armor*).
  - `resolvers.ts`: `resolveAttack`, `resolveSavingThrow`, `resolveSkillCheck`, `resolveConcentrationCheck`, `resolveSpellCast` (opposition school 2-slot rule + Arcane Bond removal DC `20 + spellLevel`), `resolveGraveTouch`.
  - `spatial-lighting.ts`: `5-10-5` diagonals (with `elevationFt`), 2D wall/door raycast LOS, cover, flanking, AoO provocation, 2D AoE templates (`burst`, `emanation`, `cone`, `line`), and PF1e spell-level + vision-mode lighting math.
- The pure-Node ZIP/XML Hero Lab `.por` importer remains isolated under `@aigm/rules-pf1e/por` so Node built-ins (`zlib`/`crypto`) never leak into `apps/web` browser bundles.

---

## 4. Command, Event & UI Attention Protocol

1. **Idempotent Commands**: Every command carries `{ commandId, opId, campaignId, type, payload, issuedBy }` validated by Zod. Duplicate `opId` calls return the verified original receipt without re-applying mutations.
2. **Deterministic Rules Commands (`rules.*`)**: `CommandEngine.dispatch()` pre-resolves `rules.resolve_check`, `rules.resolve_attack`, `rules.cast_spell`, `rules.grave_touch`, `rules.tick_round`, and `rules.submit_physical_roll` via `@aigm/rules-pf1e` against the authoritative campaign snapshot before applying state transitions — persisting verifiable `ModifierTerm` breakdowns and roll receipts in `domain_events`. Live computed sheets are also served via `GET /api/campaigns/:campaignId/actors/:actorId/sheet`.
3. **Domain Events + `uiAttention`**: Every committed mutation appends a monotonically sequenced `DomainEvent` tagged with:
   ```ts
   uiAttention?: {
     domains: Array<'map' | 'atlas' | 'quests' | 'npcs' | 'character' | 'party_gear' | 'chronicle' | 'combat'>;
     entityId?: string;
     summary: string;
     severity: 'info' | 'highlight' | 'urgent';
   }
   ```
   The web client uses this single stream to drive docked tab unread counters, click-to-jump update toasts, and `NEW`/`UPDATED` pills automatically.
4. **Visibility Projections**: Every REST response and WebSocket event passes through server-side visibility filters enforcing `gm_only`, `party`, and `actor:<id>` scopes before leaving `apps/server`.
5. **WebSocket Convention**: `GET /ws/campaigns/:campaignId?sinceSeq=N` streams sequenced, visibility-filtered `DomainEvent` envelopes plus ephemeral realtime signals (`camera_focus`, `square_ping`, `tts_speak`, `presence`).

---

## 5. Golden Test Fixtures

- Primary character thread (preserved intact at repo root and indexed via `fixtures/dexter/manifest.json`):
  - `Dexter1.por` — Level 1 Human Necromancer Hero Lab portfolio (+ `Horse, light` minion).
  - `dexter_avatar.jpg` — Portrait & token artwork.
  - `dexter_background.txt` — Backstory, Governor Hadrian Voss intrigue, and *The Pale Signet of Nightshade* scaling intelligent relic.
