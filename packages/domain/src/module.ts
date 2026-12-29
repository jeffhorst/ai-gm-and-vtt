import { z } from 'zod';
import { JournalEntrySchema, NpcDossierSchema } from './entities.js';
import { EncounterBlueprintSchema, GridStateSchema } from './scene.js';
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
  })
  .strict()
  .refine(
    (a) => (a.kind === 'map' ? !!a.map : !a.map && !!a.text.trim()),
    'Check the map or provide asset text',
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
      kind: asset.kind === 'handout' ? 'handout' : 'note',
      revealed: false,
      updatedAt: now,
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
