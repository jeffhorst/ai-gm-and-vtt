# Module Review Studio

In GM view, choose **Modules → Add files**. Select PDF, TXT or Markdown files together, name the package and choose Adventure Path or Standalone module. Use unique PDF filenames in a draft. Text files can use form feeds for page breaks.

## Review before import

1. Check the source file and page number on each entry. Headings such as `Chapter 1`, `A1. Courtyard`, `NPC: Name`, `Creatures:`, `Treasure:`, `Handout:` and `Read aloud:` help identify passages. Unclassified prose becomes notes. PDF reading order, especially across columns, may need correction. Scans require a transcription for text search.
2. Edit titles, types and text. Use **Split at cursor** to separate a player passage from GM notes. Use **+ Entry** for missing material. A stat block shows the printed CR, AC and HP. **Compare & link** looks for an exact name in the mounted bestiary and displays its values. Resolve differences in the text before approving. No actor is spawned.
3. Review image candidates. PDF.js extracts embedded images without separate text or vector overlays. Artwork and backgrounds can appear alongside maps. Use **Add page as map** with a page number for vector or tiled maps. This renders the whole page, including keys. Inspect at full size, drag to mask labels or switch to crop mode, and verify grid size and offsets. Confirm the image is safe before approving it.
4. Approve entries individually or filter the list and approve matching text together. Edits clear approval. **Import approved** saves only selected entries. Closing the studio discards unsaved work. The browser keeps the PDF local. Explicit bestiary lookups send the candidate name to the local server.
5. Reopen **Modules** and select an imported package. **Share with party** creates a separate public journal with the reviewed title and text. **Apply map to active scene** replaces its background and grid while retaining existing tokens and walls. Check alignment. Shared maps use the VTT's existing asset service. Keep originals private.

Each import supports up to 3,000 entries and 24 MiB of serialized content in the studio. Split large adventures by chapter or map set. Campaign restore uses the server's 25 MiB HTTP body limit, which can affect large exports.

## Runtime contract

The schema in `packages/domain/src/module.ts` accepts version 1 PF1e packages with a title, kind and ordered assets. The [Forge](FORGE.md) uses kind `generated`. Each asset has a type (`kind`), source, one-based page, title and text. Chapter and room context, bestiary slug and map data are optional. Stat values are derived from the reviewed text. PDF map assets require JPEG data, dimensions, grid and explicit label review. Generated battlemaps use native floor rectangles, wall segments, doors, lights and grid settings.

A GM submits `module.import` with `{approved: true, package}` through the existing campaign command endpoint. Reuse the same operation ID for retries. The engine stores the package once in `module_packages` within the command transaction. Snapshots carry a manifest and runtime entries. The GM-only event identifies the package without streaming image data. Undo removes access and redo restores it. Campaign exports include active packages.

The GM-only route `GET /api/campaigns/:campaignId/modules/:id` reads active packages. Private journals support the existing `search_campaign_memory` tool. Rooms and encounters also produce private encounter blueprints, and NPCs produce private dossiers. Loot is reference material until awarded. Imported chapters stay separate from the campaign's historical chapter summaries.

As with other GM features, use authenticated player sessions for LAN play. A server with solo fallback enabled treats requests without credentials as the local GM.
