# Legacy Prototype & Asset Audit (`vtt` + `aikingmaker` + `aicampaign` + `pf1e.sqlite`)

> **Completed**: 2026-12-29. Captures verified assets and proven designs across all three prior repositories and the user's Google Drive PF1e rules database so we carry forward every breakthrough cleanly while leaving behind split-brain glue and monoliths.

---

## 1. Audited Sources

### A. `jeffhorst/vtt` — Arena 2D Tactical VTT
- **Stack**: TypeScript (Vite + Express + `ws` + SQLite WAL + HTML5 Canvas 2D), zero Docker, `start.ps1` / `stop.ps1`.
- **Carry Forward (`PORT_DESIGN`)**:
  - PF1e lighting/vision model (`src/ui/lightingPanel.ts`, `src/types.ts`): `AmbientLightLevel` (`bright`/`normal`/`dim`/`darkness`), `VisionMode` (`normal`/`low-light`/`darkvision`), `LightKind` (`mundane`/`light-spell`/`darkness-spell`) with `spellLevel` interaction, token-attached lights, and PF1e presets (Torch, Lantern, Sunrod, Candle, *Light*, *Continual Flame*, *Daylight*).
  - Auto grid detection (`src/gridDetect.ts`) with confidence score.
  - Walls, doors, secret doors (`open`, `secret`, `revealed`), GM `los.peek` / `fog.peek`, fog brush ops.
  - Vector paint & annotation layer (`src/paint/paintEngine.ts`, `src/transformGizmo.ts`).
  - Campaign lobby, GM/Player roles, audit logging, configurable PF1e `5-10-5` diagonals, instant Windows startup scripts.
- **Drop (`DROP`)**: Monolithic `src/main.ts` (62 KB), `server/index.ts` (48 KB), `server/gameState.ts` (28 KB).

### B. `jeffhorst/aikingmaker` — 300+ Turns of Live Play (Codex/Antigravity + Atlas + VTT Glue)
- **Stack**: Python (`campaign.py`, `companion.py`, `vtt_ctl.py`, `vtt_mcp.py`, `extract_map.py`) + SVG Atlas (`atlas/`) + per-turn SQLite checkpoints (`Saves/`) + `Chapters/`.
- **Carry Forward (`PORT_DESIGN` / `PORT_DATA`)**:
  - Proven MCP VTT tool surface (`vtt_mcp.py`): map upload, scene config, token/wall/light/fog/combat management, **`focus_camera`**, **`ping_square` + AoE templates**, and reusable **`EncounterBlueprint`s** (`km_blueprints`).
  - Paizo PDF unkeyed map extraction (`extract_map.py`): extracts raw unkeyed embedded XObject rasters beneath vector GM room keys, auto-calibrates grids via autocorrelation, and supports masking/inpainting baked-in labels.
  - Kingmaker Atlas (`atlas/atlas.js`, `atlas/greenbelt.json`, `atlas/quests.json`): pointy axial `(q, r)` hex cartography, toggleable layers (`Grid`, `Names`, `Surveys`, `Journey`, `Resources`, `Development`), survey icons (`✓`/`◇`/`○`), `sceneId` linking, and clean quest statuses.
  - 19-Role GM Architecture (`AGENTS.md`, `Agents/*.md`): solo PC + autonomous loyal companions + exclusive-telepathy intelligent heirloom (`Patient Guardian` — same archetype as Dexter's *Pale Signet of Nightshade*).
  - Idempotent `op_id` checkpoints, full-history `Chapters/` compaction, and optional **physical die-face reporting** alongside digital rolls.
- **Eliminate Permanently (`DROP`)**: Three disconnected apps/databases (`campaign.py` + `atlas` on port 18731 + VTT) glued via fragile `@atlas {json}` strings in journal text.

### C. `jeffhorst/aicampaign` (`Lanternfall-Daystar/Daystar`) — TypeScript Monorepo Engine Prototype
- **Stack**: TypeScript workspaces (`contracts`, `domain`, `pf1`, `maps`, `gm`, `adapters`, `server`, `web`), Fastify + SQLite + React + Vite + Vitest + Playwright.
- **Carry Forward (`PORT_DESIGN` / `PORT_DATA`)**:
  - Clean package separation & thin `apps/server` / `apps/web` discipline (`F-architecture/SYSTEM.md`).
  - Deterministic PF1e bonus stacking (`packages/pf1/src/rules-engine.ts` `stackTypedTerms()` across 21 bonus types with duplicate `sourceId` suppression and applied/suppressed audit breakdowns) + `RulePackRegistry` / `HouseRulings` (`packs.ts`).
  - Pure-Node XXE-safe Hero Lab `.por` ZIP/XML reader (`packages/adapters/src/archive-parsers.ts`).
  - `detectPrivateLeak` secret guard (`packages/gm`), Character Workbench live/draft diff & `.por` re-import, SQLite backup CLI, and extra `.por` multi-PC test fixtures (`Mauve`, `Nuim`, `Quinn`, `Sonya`).
- **Drop (`DROP`)**: Manual JSON paste bridge (`antigravity-bridge.ts` — replaced by native MCP), isometric/pseudo-3D view ambitions, and 17-phase micro-fragmentation.

### D. Google Drive Compendium Asset: `pf1e.sqlite` (245.0 MB)
- **Verified Tables & Counts**:
  - `pf1e_rules` (**27,390 rows**): `bestiary` (9,030; 8,307 structured), `magic-items` (3,810; incl. `Bag of Holding`, `Belt, Heavyload`, `Intelligent Items`), `classes` (3,556), `magic` (3,415; 2,086 structured, ~1,329 parseable from `content_html`), `feats` (3,322), `traits` (1,466), `equipment` (1,174), `gamemastering` (835; incl. `gamemastering/conditions` & `gamemastering/other-rules/kingdom-building/*`), `alternative-rule-systems` (542), `races` (187), `skills` (36), `basics-ability-scores` (14), `alignment-description` (3).
  - `pf1e_codex_nodes` (**53,401 rows**): Pre-built hierarchical Codex browser tree (`parent_path`, `node_path`, `label`, `is_folder`, `rule_id`, `sort_order`, `child_count`).
  - `pf1e_rules_fts` (**FTS5 virtual table**): Full-text index over `title`, `category`, `summary`.
- **Integration Strategy (`PORT_DATA`)**: Mount read-only at `data/pf1e.sqlite` (gitignored) alongside lean `data/campaign.sqlite`; enrich empty/partial HTML statblocks & spells deterministically into a cache table in `campaign.sqlite`; ship a schema-identical ~200 KB `fixtures/pf1e-test.sqlite` in git for fast offline CI tests.
- *(Note: Google Drive `vtt.db` was verified at 0 bytes / empty and marked `DROP`.)*

---

## 2. Carry-Forward Decision Matrix

| Source | Capability / Asset | Decision | Target Phase |
| :--- | :--- | :--- | :--- |
| `Drive: pf1e.sqlite` | 27,390 PF1e rules + 53,401 Codex nodes + FTS5 + Kingdom Building rules | `PORT_DATA` | Phase 0 & 2 |
| `aicampaign` | Strict TS workspace package boundaries + Fastify + React + Vite + Vitest | `PORT_DESIGN` | Phase 0 |
| `vtt` | `start.ps1`/`stop.ps1` + LAN lobby/roles/audit log | `PORT_DESIGN` | Phase 0–1 |
| `aicampaign` | Pure-Node XXE-safe `.por` ZIP/XML reader | `PORT_DESIGN` | Phase 1 |
| `aikingmaker` | Idempotent `op_id` receipts + full-history `Chapters/` compaction | `PORT_DESIGN` | Phase 1 & 5 |
| `aicampaign` | PF1e `stackTypedTerms()` + `RulePackRegistry` + `HouseRulings` | `PORT_DESIGN` | Phase 2 |
| `aikingmaker` | Optional physical die-face entry (`PendingRollRequest`) alongside digital rolls | `PORT_DESIGN` | Phase 2–3 |
| `vtt` | PF1e lighting/darkness spell-level system + presets + auto grid detection + walls/secret doors + paint/gizmo | `PORT_DESIGN` | Phase 2–3 |
| `aikingmaker` | Pointy axial `(q, r)` Atlas hex cartography + Quest Journal | `PORT_DESIGN` | Phase 3 & 5 |
| `aikingmaker` | `vtt_mcp.py` tool surface (`focus_camera`, pings, AoE, combat, `EncounterBlueprint`s) | `PORT_DESIGN` | Phase 4 |
| `aikingmaker` + `aicampaign` | Modular GM Role Playbooks + `detectPrivateLeak` secret guard | `PORT_DESIGN` | Phase 4–5 |
| `aikingmaker` | `extract_map.py` (unkeyed PDF XObject extraction + autocorrelation + label masking) | `PORT_DESIGN` | Phase 6 |
| `vtt` / `aicampaign` | Monoliths, manual JSON paste bridge, isometric/3D views, `@atlas` journal string glue | `DROP` | — |
