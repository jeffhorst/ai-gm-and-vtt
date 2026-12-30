import { z } from 'zod';
import { AbilityFeatureSchema, type Actor } from './entities.js';
import { EntityIdSchema } from './ids.js';

export const FeatureChangeSchema = z.object({
  actorId: EntityIdSchema,
  section: z.enum(['racial', 'trait', 'class', 'feat', 'special']),
  original: z.string().min(1).nullable(),
  entry: AbilityFeatureSchema.extend({ name: z.string().trim().min(1) }).nullable(),
});
export type FeatureChange = z.infer<typeof FeatureChangeSchema>;

export function changeFeature(actor: Actor, { section, original, entry }: FeatureChange) {
  if (!original && !entry) throw new Error('Select a feature.');
  const racial = actor.racialAbilities ?? [];
  const classes = actor.classAbilities ?? [];
  const names =
    section === 'feat'
      ? actor.feats
      : section === 'trait'
        ? actor.traits
        : [...classes, ...racial].map((a) => a.name).concat(actor.specialAbilities);
  if (entry && names.some((n) => n !== original && n.toLowerCase() === entry.name.toLowerCase())) {
    throw new Error('A feature with this name already exists.');
  }
  function replace<T>(values: T[], name: (value: T) => string, next: T | null) {
    const index = values.findIndex((v) => name(v) === original);
    const result = values.filter((v) => name(v) !== original);
    if (next !== null) result.splice(index < 0 ? result.length : index, 0, next);
    return result;
  }
  const byName = (a: { name: string }) => a.name;
  const byString = (s: string) => s;
  if (section === 'feat' || section === 'trait') {
    const list = section === 'feat' ? 'feats' : 'traits';
    const levels = section === 'feat' ? 'featLevels' : 'traitLevels';
    const descriptions = section === 'feat' ? 'featDescriptions' : 'traitDescriptions';
    if (original && !actor[list].includes(original)) throw new Error('Feature no longer exists.');
    actor[list] = replace(actor[list], byString, entry?.name ?? null);
    const ranks = { ...actor[levels] };
    const texts = { ...actor[descriptions] };
    if (original) {
      delete ranks[original];
      delete texts[original];
    }
    if (entry) {
      actor[levels] = { ...ranks, [entry.name]: entry.level };
      actor[descriptions] = { ...texts, [entry.name]: entry.description };
    } else {
      actor[levels] = ranks;
      actor[descriptions] = texts;
    }
    return;
  }

  // Imported class and racial powers can also appear in the rules engine's flat list.
  const mirrored = original !== null && actor.specialAbilities.includes(original);
  if (section === 'racial') {
    const excluded = new Set(actor.excludedRacialAbilities);
    if (original) excluded.add(original.toLowerCase());
    if (entry) excluded.delete(entry.name.toLowerCase());
    actor.excludedRacialAbilities = [...excluded];
    actor.racialAbilities = replace(racial, byName, entry);
  } else if (section === 'class') {
    if (original && !classes.some((a) => a.name === original))
      throw new Error('Class feature no longer exists.');
    actor.classAbilities = replace(classes, byName, entry);
  } else {
    if (original && !mirrored) throw new Error('Special ability no longer exists.');
    actor.specialAbilityDetails = replace(actor.specialAbilityDetails ?? [], byName, entry);
  }
  if (section === 'special' || mirrored) {
    actor.specialAbilities = replace(actor.specialAbilities, byString, entry?.name ?? null);
  }
}
