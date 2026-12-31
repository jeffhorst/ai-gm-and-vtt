import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { importHeroLabPor, parseCharacterBackground, readZipEntries } from './por-importer.js';
import { parseXmlSafe } from './xml-safe.js';

describe('Hero Lab .por pure-Node XXE-safe importer', () => {
  it('blocks XML DOCTYPE / ENTITY payloads to prevent XXE attacks', () => {
    const xxePayload = `<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><root>&xxe;</root>`;
    expect(() => parseXmlSafe(xxePayload)).toThrow(/XXE protection/i);
  });

  it('supports legacy heirloom labels without treating passing mentions as channels', () => {
    expect(
      parseCharacterBackground(
        'Intelligent Heirloom: The Pale Signet of Nightshade (Stage 1)\r\nOrigin: echoes of Lord Valerius Nightshade, founder.',
      ),
    ).toMatchObject({
      relicChannelName: 'The Pale Signet of Nightshade',
      relicPersona: 'Lord Valerius Nightshade',
    });
    expect(
      parseCharacterBackground('He wore the Pale Signet of Nightshade.').relicChannelName,
    ).toBeNull();
  });

  it('imports Dexter1.por and dexter_background.txt matching fixtures/dexter/manifest.json', () => {
    const repoRoot = resolve(import.meta.dirname, '../../..');
    const manifest = JSON.parse(
      readFileSync(resolve(repoRoot, 'fixtures/dexter/manifest.json'), 'utf8'),
    );
    const porBytes = readFileSync(resolve(repoRoot, 'Dexter1.por'));
    const backgroundText = readFileSync(resolve(repoRoot, 'dexter_background.txt'), 'utf8');

    const bundle = importHeroLabPor({
      porBytes,
      campaignId: 'camp-dexter',
      avatarAssetId: 'asset-dexter-avatar',
      backgroundText,
    });

    expect(bundle.externalEntitiesBlocked).toBe(true);
    expect(bundle.primaryActor.name).toBe('Dexter Nightshade');
    expect(bundle.primaryActor.hpRolls).toEqual([{ level: 1, roll: 6, favoredHp: 0 }]);
    expect(bundle.primaryActor.baseAbilities?.dex).toBe(13);
    expect(bundle.primaryActor.racialAbilityChoice).toBe('int');
    expect(bundle.primaryActor.personal).toEqual({
      gender: 'Male',
      age: '26',
      height: `5' 9"`,
      weight: '170 lb.',
      hair: 'Black',
      skin: 'Pale',
      eyes: 'Blue',
    });
    expect(bundle.primaryActor.race.toLowerCase()).toBe('human');
    expect(bundle.primaryActor.alignment).toBe(manifest.expectedGoldenStats.alignment);
    expect(bundle.primaryActor.deity).toBe('Malrec the Undying');
    expect(bundle.primaryActor.bio).toBe(backgroundText.trim());
    expect(bundle.primaryActor.bio).toContain('Origin: March of Alder, Edran (Avenor)');
    expect(bundle.primaryActor.traitDescriptions?.['Inured to Death']).toContain(
      'followers of Malrec, keepers of family crypts in the March of Alder',
    );
    expect(bundle.items.map((item) => item.name)).toContain(
      'Unholy symbol, platinum (Malrec the Undying)',
    );
    expect(bundle.primaryActor.hpMax).toBe(manifest.expectedGoldenStats.hpMax);
    expect(bundle.primaryActor.hpCurrent).toBe(manifest.expectedGoldenStats.hpMax);
    expect(bundle.primaryActor.ac).toEqual(manifest.expectedGoldenStats.ac);
    expect(bundle.primaryActor.saves.fort).toBe(manifest.expectedGoldenStats.saves.fort);
    expect(bundle.primaryActor.saves.ref).toBe(manifest.expectedGoldenStats.saves.ref);
    expect(bundle.primaryActor.saves.will).toBe(manifest.expectedGoldenStats.saves.will);
    expect(bundle.primaryActor.abilities).toEqual(manifest.expectedGoldenStats.abilities);
    expect(bundle.primaryActor.oppositionSchools).toEqual(
      expect.arrayContaining(manifest.expectedGoldenStats.oppositionSchools),
    );
    expect(bundle.primaryActor.feats).toContain('Wizard Weapon Proficiencies');
    expect(bundle.primaryActor.featDescriptions?.['Spell Focus (Necromancy)']).toContain(
      'Difficulty Class',
    );
    expect(bundle.primaryActor.featLevels?.['Spell Focus (Necromancy)']).toBe(1);
    expect(bundle.primaryActor.featLevels?.['Wizard Weapon Proficiencies']).toBe(1);
    expect(bundle.primaryActor.traitDescriptions?.Deathspeaker).toContain('Diplomacy');
    expect(bundle.primaryActor.traitLevels?.Deathspeaker).toBe(1);
    expect(bundle.primaryActor.classAbilities?.some((a) => a.name.startsWith('Grave Touch'))).toBe(
      true,
    );
    expect(bundle.primaryActor.currency).toEqual({ pp: 15, gp: 1, sp: 0, cp: 0 });

    // Prepared spells including Cause Fear DC 16
    const causeFear = bundle.primaryActor.spellsPrepared.find((s) => s.name === 'Cause Fear');
    expect(causeFear?.level).toBe(1);
    expect(causeFear?.saveDc).toBe(16);

    // Tracked resources (including Turn Undead 7/7 quirk!)
    const graveTouch = bundle.primaryActor.trackedResources.find((r) =>
      r.name.includes('Grave Touch'),
    );
    const turnUndead = bundle.primaryActor.trackedResources.find((r) =>
      r.name.includes('Turn Undead'),
    );
    const wand = bundle.primaryActor.trackedResources.find((r) =>
      r.name.includes('Wand of magic missile'),
    );
    expect(graveTouch).toMatchObject({ current: 7, max: 7 });
    expect(turnUndead).toMatchObject({ current: 7, max: 7 });
    expect(wand).toMatchObject({ current: 50, max: 50 });

    // Minion (Horse, light + Saddlebags)
    expect(bundle.minions).toHaveLength(1);
    expect(bundle.minions[0]?.name).toBe('Horse, light');
    expect(bundle.minions[0]?.size).toBe('Large');
    expect(bundle.minions[0]?.hpMax).toBe(15);

    // Containers (Bag of Holding I ignores content weight + Bandolier + Belt pouch + Saddlebags)
    const boh = bundle.containers.find((c) => c.name.toLowerCase().includes('bag of holding'));
    expect(boh?.ignoresContentWeight).toBe(true);
    expect(bundle.containers.some((c) => c.name.toLowerCase().includes('bandolier'))).toBe(true);
    expect(bundle.containers.some((c) => c.name.toLowerCase().includes('saddlebags'))).toBe(true);

    // Background hooks: Governor Hadrian Voss, Old Bram, and actor-only Pale Signet channel
    expect(bundle.starterNpcs.some((n) => n.name === 'Governor Hadrian Voss')).toBe(true);
    expect(bundle.starterNpcs.some((n) => n.name === 'Old Bram')).toBe(true);
    expect(bundle.starterChannels).toHaveLength(1);
    const relic = manifest.expectedGoldenStats.intelligentRelic;
    expect(bundle.starterChannels[0]?.name).toBe(relic.name);
    expect(parseCharacterBackground(backgroundText).relicPersona).toBe(relic.persona);
    expect(bundle.starterChannels[0]?.visibility).toBe(`actor:${bundle.primaryActor.id}`);
  });
});

it('rejects invalid, encrypted and oversized archive entries before import', () => {
  const zip = readFileSync(resolve(import.meta.dirname, '../../../Dexter1.por'));
  const end = zip.lastIndexOf(Buffer.from('504b0506', 'hex'));
  const cd = zip.readUInt32LE(end + 16);
  for (const [pos, value] of [
    [cd + 24, 0x40000000],
    [cd + 24, 1],
    [cd + 16, 0],
    [cd + 42, 0xfffffffe],
    [cd + 8, 1],
    [end + 10, 5000],
  ] as const) {
    const bad = Buffer.from(zip);
    bad.writeUInt32LE(value, pos);
    expect(() => readZipEntries(bad)).toThrow(/archive|limit|encrypted|ZIP/i);
  }
});
