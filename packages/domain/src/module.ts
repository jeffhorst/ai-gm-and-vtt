import { z } from 'zod';
import {
  FactionClockSchema,
  JournalEntrySchema,
  NpcDossierSchema,
  QuestSchema,
} from './entities.js';
import {
  AtlasHexSiteSchema,
  EncounterBlueprintSchema,
  FloorSchema,
  GridStateSchema,
  LightSourceSchema,
  WallSegmentSchema,
} from './scene.js';
import type { CampaignState } from './state.js';

export const assetKinds = [
  'chapter',
  'room',
  'encounter',
  'npc',
  'statblock',
  'loot',
  'handout',
  'read-aloud',
  'map',
  'notes',
  'battlemap',
  'hex',
  'faction',
  'quest',
] as const;
const title = z.string().trim().min(1).max(200);
const dimension = z.number().int().positive().max(8192);
const mapSchema = z.object({
  jpeg: z
    .string()
    .max(16000000)
    .regex(/^\/9j\/[a-zA-Z0-9+/]+={0,2}$/),
  width: dimension,
  height: dimension,
  grid: GridStateSchema,
  checked: z.boolean().refine((v) => v, 'Confirm that the map has no GM labels'),
});
export const GeometrySchema = z
  .object({
    widthPx: dimension,
    heightPx: dimension,
    grid: GridStateSchema.extend({
      cellSizePx: z.number().min(12).max(200),
      offsetX: z.literal(0),
      offsetY: z.literal(0),
    }),
    floors: z.array(FloorSchema).min(1).max(500),
    walls: z.array(WallSegmentSchema).min(1).max(1200),
    lights: z.array(LightSourceSchema).max(64),
  })
  .refine(
    (g) =>
      g.floors.every((f) => f.x + f.w <= g.widthPx && f.y + f.h <= g.heightPx) &&
      g.walls.every(
        (w) =>
          [w.x1, w.x2].every((x) => x >= 0 && x <= g.widthPx) &&
          [w.y1, w.y2].every((y) => y >= 0 && y <= g.heightPx),
      ) &&
      new Set(g.walls.map((w) => w.id)).size === g.walls.length,
    'Invalid floor or wall geometry',
  );
export type Geometry = z.infer<typeof GeometrySchema>;
export const ModuleAssetSchema = z
  .object({
    kind: z.enum(assetKinds),
    title,
    source: z.string().trim().min(1).max(512),
    page: z.number().int().positive(),
    text: z.string().max(150000),
    chapter: title.optional(),
    room: title.optional(),
    stats: z
      .object({ cr: z.string().optional(), ac: z.number().optional(), hp: z.number().optional() })
      .optional(),
    compendiumSlug: z.string().min(1).max(300).optional(),
    map: mapSchema.optional(),
    geometry: GeometrySchema.optional(),
    hex: AtlasHexSiteSchema.pick({ q: true, r: true, terrain: true, icon: true }).optional(),
    budget: z.object({ cr: z.string().min(1), xp: z.number().int().positive() }).optional(),
  })
  .strict()
  .refine(
    (a) => (a.kind === 'map' ? !!a.map : !a.map && !!a.text.trim()),
    'Check the map or provide asset text',
  )
  .refine(
    (a) =>
      (a.kind === 'battlemap') === !!a.geometry &&
      (a.kind === 'hex') === !!a.hex &&
      (!a.budget || a.kind === 'encounter'),
    'Asset type and data do not match',
  )
  .transform(({ stats, ...asset }) => {
    // Always derive these values from the reviewed text, including after manual corrections.
    if (asset.kind === 'statblock') return { ...asset, stats: readStatBlock(asset.text) };
    return asset;
  });
export type ModuleAsset = z.infer<typeof ModuleAssetSchema>;
export const ModulePackageSchema = z
  .object({
    version: z.literal(1),
    ruleset: z.literal('pf1e'),
    title,
    kind: z.enum(['adventure-path', 'standalone', 'generated']),
    assets: z.array(ModuleAssetSchema).min(1).max(3000),
  })
  .strict();
export type ModulePackage = z.infer<typeof ModulePackageSchema>;
export const ModuleImportSchema = z
  .object({ approved: z.literal(true), package: ModulePackageSchema })
  .strict();
export const ModuleRecordSchema = z.object({
  id: z.string(),
  title,
  kind: ModulePackageSchema.shape.kind,
  count: z.number().int().positive(),
});

export function readStatBlock(text: string) {
  const number = (pattern: RegExp) => {
    const match = pattern.exec(text);
    return match ? Number(match[1]) : undefined;
  };
  return {
    cr: /\bCR\s*(\d+(?:\/\d+)?)/i.exec(text)?.[1],
    ac: number(/\bAC\s*(\d+)/i),
    hp: number(/\bhp\s*(\d+)/i),
  };
}

// Preserve source order. Runtime IDs also identify the corresponding package entry.
export function installModule(state: CampaignState, pkg: ModulePackage, id: string, now: string) {
  const campaignId = state.campaign.id;
  state.modules[id] = { id, title: pkg.title, kind: pkg.kind, count: pkg.assets.length };
  // Place a new region east of existing sites without changing relative axial distances.
  const sites = Object.values(state.atlasHexes);
  const region = pkg.assets.flatMap((a) => (a.hex ? [a.hex.q] : []));
  const shift =
    sites.length && region.length
      ? Math.max(...sites.map((s) => s.q)) + 1 - Math.min(...region)
      : 0;
  const used = new Set<string>();
  pkg.assets.forEach((asset, i) => {
    const key = `${id}-${i}`;
    const base = { id: key, campaignId, visibility: 'gm_only' as const };
    const context = [
      pkg.title,
      asset.kind,
      asset.chapter,
      asset.room,
      `${asset.source} p. ${asset.page}`,
    ]
      .filter(Boolean)
      .join(' / ');
    const content = [context, asset.text, asset.compendiumSlug].filter(Boolean).join('\n');
    state.journals[key] = JournalEntrySchema.parse({
      ...base,
      title: asset.title,
      content,
      folder: pkg.title,
      tags: [asset.kind, ...(asset.chapter ? [asset.chapter] : [])].filter(Boolean),
      contextEnabled: true,
      kind: asset.kind === 'handout' ? 'handout' : 'note',
      revealed: false,
      updatedAt: now,
    });
    if (asset.hex) {
      const { q, r } = asset.hex;
      const pos = `${q},${r}`;
      if (used.has(pos)) throw new Error('Duplicate hex in module');
      used.add(pos);
      state.atlasHexes[key] = AtlasHexSiteSchema.parse({
        ...base,
        ...asset.hex,
        q: q + shift,
        name: asset.title,
        notes: asset.text,
      });
    }
    if (asset.kind === 'quest')
      state.quests[key] = QuestSchema.parse({
        ...base,
        title: asset.title,
        summary: asset.text,
        updatedAt: now,
      });
    if (asset.kind === 'faction')
      state.factions[key] = FactionClockSchema.parse({
        ...base,
        factionName: asset.title,
        title: asset.text.slice(0, 150),
      });
    if (asset.kind === 'npc')
      state.npcs[key] = NpcDossierSchema.parse({ ...base, name: asset.title, gmSecrets: content });
    if (asset.kind === 'encounter' || asset.kind === 'room')
      state.encounterBlueprints[key] = EncounterBlueprintSchema.parse({
        ...base,
        name: asset.title,
        notes: content,
        grid: {},
      });
  });
}
