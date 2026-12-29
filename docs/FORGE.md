# World & Campaign Forge

Open **Modules** in GM view. Choose **Full campaign** or **Battlemap only**. Choose marsh, forest or mountain terrain, set a seed and select three to six chambers. Campaign mode also takes a premise, character level and party size. **Generate draft** opens the existing [review studio](MODULES.md). All generation runs locally.

## Try a campaign

1. Choose **Mystery**, a forest, seed `Glasshouse`, five rooms and four level-three PCs. Review the seven hexes, rival faction clocks, two NPC dossiers, quest and three chapters. Compare the clue at the kiln with the name in the archive. The printed row and column in each room key locate it on the floor plan.
2. Edit the draft before import. **Approve matching text** applies to the filtered list. Approve the battlemap separately. Importing adds GM-only records to the current campaign. Each region keeps its relative axial coordinates and is placed east of existing sites. No scene changes until you choose to share a map.
3. Reopen the saved module, select the battlemap and choose **Create & activate scene**. This shows the title and geometry to players. The scene has 5-foot squares, linked chambers, clickable doors and lanterns. Public PCs and companions receive entrance tokens referencing their existing actors. The prior scene and its tokens remain intact. Use the GM scene selector to switch back.
4. Review the handout and read-aloud passage individually before sharing. The Forge creates encounter budgets and objectives. Select stat blocks from the bestiary and place opponents when appropriate.

## Generation and encounter budgets

The generator combines authored story elements, seeded choices and procedural floor plans. It supports a faction dispute, an underground rescue or a shipment mystery. Reusing settings reproduces the draft. Each chamber joins an earlier neighbor. Floor boundaries become native wall segments, with a door in each connection. The SVG preview and PixiJS scene use the same coordinates.

Encounter targets use [PF1e encounter design and experience awards](https://legacy.aonprd.com/coreRulebook/gamemastering.html). Enter the rounded average level for a mixed-level party. The generator adjusts for party size, then budgets an easy, average and challenging encounter. For targets below CR 1 the Forge uses CR 1/2 and 1/3 as fractional steps. These budgets are guidance. Encounter objectives, terrain, party composition and creature abilities still need GM judgment.

The shared AI tool `forge_module` accepts `seed`, `mode`, `theme`, `premise`, `level`, `partySize` and `rooms`. It returns a ModulePackage v1 draft without changing campaign state. Reuse those settings in the studio for review. Only the explicit GM import command installs a draft.

## Offline AI GM evaluation

After building the workspaces, run `pnpm run eval:gm` from the repository root. The command emits JSON with per-scenario results, the pass count and a score from 0 to 1. A failed scenario sets a nonzero exit code. Each scenario runs against a fresh in-memory SQLite campaign, the fixture compendium and the real HTTP tool handlers. The damage approval case uses the mock turn adapter. No API key, external model or live campaign is involved.

The checks cover grounded bestiary lookup, closed-door movement, narration leaks, confirmation before damage, generated scene activation and undo, and private campaign recall. Add named cases to `apps/server/src/evaluations.ts`. The integration test runs the same suite. These tests measure tool behavior and scripted orchestration. They do not score prose quality or external model performance.
