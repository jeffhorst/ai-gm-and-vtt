# Project Context & Vision — AI GM & 2D VTT (Pathfinder 1e)

> **Purpose**: Preserve the guiding philosophy, end goal, locked decisions, and non-negotiable engineering invariants of this project across iterations and AI sessions.

## Development Philosophy

This project is the culmination of iterative exploration across multiple Virtual Tabletop (VTT) and AI Game Master (AI GM) prototypes (`jeffhorst/vtt`, `jeffhorst/aikingmaker`, `jeffhorst/aicampaign`) built in collaboration with several AIs.

- **Learn, then rebuild cleanly**: As better architectures emerge, we start from a clean slate rather than patching legacy monoliths or duct-taping separate apps together.
- **Preserve what matters**: Every prior breakthrough (PF1e lighting, auto grid detection, Atlas hex cartography, `vtt_mcp.py` tools, `stackTypedTerms`, pure-Node `.por` parsing, `extract_map.py` raw PDF XObject map extraction, and our 245 MB `pf1e.sqlite` rules database) is carried forward deliberately (see `docs/LEGACY_AUDIT.md`).
- **Ambitious vision, disciplined steps**: Build incrementally in focused vertical phases (Phases 0–7), verifying each foundation before layering on the next.

## End Goal

Build the **next generation of AI Kingmaker**: a unified **2D Virtual Tabletop** and **native AI Game Master** platform for **Pathfinder 1st Edition (PF1e)** where the AI GM and the VTT share a single source of truth for game state, rules, entities, maps, quests, NPCs, party gear, and narrative.

### Locked Scope & Play Profile

- **Strictly 2D VTT**: PixiJS v8 (WebGL) for crisp 60fps tactical battlemaps, dynamic PF1e lighting/vision shadows, and 2D spell VFX + integrated SVG cartographic Atlas hex view. Zero 3D rendering scope.
- **Flagship Ruleset**: **Pathfinder 1st Edition (PF1e)** — including full minions/companions/necromancy undead control, intelligent items, physical + digital dice, and Kingmaker/Ultimate Campaign rules retained as structured reference for AI inspiration and future expansion.
- **Hosting & Ergonomics**: **All-TypeScript + Dual Local SQLite** (`data/campaign.sqlite` + read-only `data/pf1e.sqlite` sidecar) — zero Docker, one-command local startup (`start.ps1` / `pnpm start`), solo local play by default with optional **LAN play for up to 5 friends**.
- **Primary Play Mode**: Solo player controlling **1 primary PC** (e.g., Dexter Nightshade) alongside **autonomous AI companions/minions** and private intelligent-relic telepathy — while cleanly supporting multi-PC/LAN tables.
- **AI Harness**: **MCP-First** (`apps/mcp-server`) so **Antigravity (Gemini)** and **Codex (ChatGPT)** natively control the live browser VTT and campaign state, paired with an optional direct **Gemini / OpenAI API** adapter sharing the exact same Tool Engine.
- **Core UX Priorities**:
  - **Docked 2D tabletop workspace** with unmistakable live **"What Changed" update visibility** (unread tab badges, click-to-jump toasts, `NEW`/`UPDATED` highlights).
  - **Deeply interactive & accurate PF1e Character Sheet + Party Gear** (live math tooltips, buff toggles, containers, Party Stash, Encounter Loot Claim Drawer).
  - **First-class NPC Directory & Scene Presence Bar** (attitudes, portraits, voice profiles, interaction timelines, quick actions).
  - **Mandatory Voice I/O** (free browser/local STT + per-NPC TTS queue out of the box, plus optional OpenAI/Gemini neural voice settings).

## Core Pillars

1. **Tight AI ↔ 2D VTT Integration**: Bidirectional, zero-split-brain connection between AI GM decision-making/narration (via MCP or direct API) and live VTT state (tokens, maps, Atlas hexes, combat, character sheets, party gear, NPCs, quests, conditions, PF1e lighting/vision, voice TTS).
2. **Extensive PF1e Rules & Content Database + Deterministic Engine**: Read-only access to the 27,390-entry `pf1e.sqlite` database (plus 53,401 Codex tree nodes & FTS5) paired with deterministic PF1e rules math so neither the UI nor the AI hallucinates core math.
3. **Module & Adventure Path Ingestion**: Upload PF1e Adventure Path and standalone module PDFs; extract player-safe unkeyed maps, room keys, reconciled statblocks, NPCs, loot, and handouts via a human-in-the-loop Review Studio.
4. **World & Campaign Generation**: Generate original, CR-grounded PF1e worlds, factions, NPCs, hex maps, and native-geometry 2D battlemaps compiling into the exact same `ModulePackage v1` format.

## Six Non-Negotiable Engineering Invariants

1. **One Database, Zero Prose-Only Mutations**: Every state mutation flows through an idempotent (`op_id`) validated **Command** that appends an immutable **Domain Event** (full Undo/Redo, audit log, Chapter compaction without history loss).
2. **MCP-First Tool Parity**: All AI GM capabilities live in `packages/ai-gm` and are exposed identically via `apps/mcp-server` (for Antigravity & Codex) and internal APIs (for optional direct Gemini/OpenAI mode).
3. **Deterministic Pathfinder 1e Math**: All bonus stacking, live sheet stats, encumbrance/containers, LOS, PF1e lighting spell-level resolution, and digital/physical dice receipts live in `packages/rules-pf1e`.
4. **Built-In UI Attention Metadata**: Every `DomainEvent` emits `uiAttention` metadata (`map`, `atlas`, `quests`, `npcs`, `character`, `party_gear`, `chronicle`, `combat`) driving automatic unread badges, toasts, and highlight diffs.
5. **Server-Enforced Visibility Scoping**: `gm_only`, `party`, and `actor:<id>` visibility boundaries are enforced strictly on the server (plus `detectPrivateLeak` guards on AI outputs).
6. **Unified `ModulePackage v1` Format**: Ingested PF1e AP/Module PDFs (Phase 6) and generated original campaigns (Phase 7) share one canonical runtime package schema.
