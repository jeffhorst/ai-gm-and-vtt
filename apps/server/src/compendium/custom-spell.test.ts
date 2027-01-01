import { expect, it } from 'vitest';
import { openCampaignDb } from '../db/sqlite.js';
import { Pf1eCompendiumService } from './pf1e-compendium-service.js';

it('finds a custom spell by exact name and respects class, level and category', () => {
  const db = openCampaignDb(':memory:');
  const service = new Pf1eCompendiumService('missing-sidecar.sqlite', db);
  try {
    service.upsertCustomEntry({
      slug: 'custom/exhaustion',
      title: 'Exhaustion',
      category: 'magic',
      subcategory: 'all-spells',
      contentHtml: 'School necromancy; Level sorcerer/wizard 2; Casting Time 1 standard action',
    });
    const filters = { spellClass: 'wizard', spellLevel: 2 };
    expect(service.searchFts(' exhaustion ', filters)[0]?.slug).toBe('custom/exhaustion');
    expect(service.searchFts('Exhaustion', { ...filters, spellLevel: 3 })).toEqual([]);
    expect(service.searchFts('Exhaustion', { category: 'feats' })).toEqual([]);
  } finally {
    service.close();
    db.close();
  }
});
