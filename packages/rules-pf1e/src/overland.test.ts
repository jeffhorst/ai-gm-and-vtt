import { describe, expect, it } from 'vitest';
import { createSeededRng } from './dice.js';
import {
  computeAxialHexDistance,
  getPf1eOverlandMph,
  getTerrainTravelRule,
  resolveOverlandHexTravel,
} from './overland.js';

describe('@aigm/rules-pf1e Phase 5 Overland Hex Travel', () => {
  it('computes exact axial hex distances and PF1e terrain multipliers', () => {
    expect(computeAxialHexDistance({ q: 0, r: 0 }, { q: 1, r: -1 })).toBe(1);
    expect(computeAxialHexDistance({ q: 0, r: 0 }, { q: 2, r: -1 })).toBe(2);
    expect(computeAxialHexDistance({ q: -1, r: 0 }, { q: 1, r: -1 })).toBe(2);

    expect(getPf1eOverlandMph(30)).toBe(3);
    expect(getPf1eOverlandMph(50)).toBe(5);
    expect(getTerrainTravelRule('River Road').multiplier).toBe(1.0);
    expect(getTerrainTravelRule('Forest').multiplier).toBe(0.5);
    expect(getTerrainTravelRule('Hills').survivalForageDc).toBe(12);
  });

  it('resolves deterministic PF1e overland travel speed, foraging penalty, and rations', () => {
    const res = resolveOverlandHexTravel({
      fromHex: { name: 'River Road Tollhouse', q: 0, r: 0, terrain: 'Road' },
      toHex: { name: 'Oakhaven Market', q: 1, r: -1, terrain: 'Forest' },
      hexMiles: 12,
      partySpeedFt: 30,
      forage: true,
      leadActor: {
        id: 'actor-scout',
        campaignId: 'camp-1',
        name: 'Ranger Scout',
        kind: 'pc',
        ownerActorId: null,
        race: 'Human',
        alignment: 'N',
        classSummary: 'Ranger 1',
        level: 1,
        size: 'Medium',
        visionMode: 'normal',
        darkvisionFt: 0,
        speedFt: 30,
        hpCurrent: 10,
        hpMax: 10,
        ac: { normal: 14, touch: 12, flatFooted: 12 },
        saves: { fort: 2, ref: 2, will: 0, notes: [] },
        bab: 1,
        cmb: 2,
        cmd: 14,
        initiativeMod: 2,
        casterLevel: 0,
        concentrationMod: 0,
        abilities: { str: 12, dex: 14, con: 12, int: 10, wis: 14, cha: 10 },
        attacks: [],
        skills: [
          {
            name: 'Survival',
            total: 8,
            ranks: 1,
            ability: 'wis',
            classSkill: true,
            situational: '',
          },
        ],
        feats: [],
        traits: [],
        languages: ['Common'],
        specialAbilities: [],
        oppositionSchools: [],
        spellsPrepared: [],
        spellsKnown: [],
        trackedResources: [],
        conditions: [],
        currency: { pp: 0, gp: 0, sp: 0, cp: 0 },
        bio: '',
        avatarAssetId: null,
        visibility: 'party',
      },
      rng: createSeededRng(42),
    });

    // 30 ft = 3 mph * 0.5 (Forest) * 0.5 (Foraging) = 0.75 mph -> 12 mi / 0.75 = 16h
    expect(res.hexDistance).toBe(1);
    expect(res.effectiveMph).toBe(0.75);
    expect(res.travelHours).toBe(16);
    expect(res.foraging.attempted).toBe(true);
    expect(res.foraging.rationsFound).toBeGreaterThanOrEqual(1);
    expect(res.summary).toContain('Oakhaven Market');
  });
});
