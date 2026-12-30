import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { GridState, LightSource, WallSegment } from '@aigm/domain';
import { describe, expect, it } from 'vitest';
import {
  abilityAdjustments,
  applyConditionWithEscalation,
  computeAoeCells,
  computeEffectiveActorStats,
  computeEffectiveAttack,
  computeEncumbrance,
  computeUndeadControlPool,
  createSeededRng,
  deriveCombatToggles,
  hasLineOfSight,
  isFlankingTarget,
  maxHpBreakdown,
  measureGridDistanceFt,
  provokesAooOnMove,
  resolveAttack,
  resolveGraveTouch,
  resolvePf1eLightAtPoint,
  resolvePhysicalRoll,
  resolveSkillCheck,
  resolveSpellCast,
  skillBreakdown,
  skillCatalog,
  stackTypedTerms,
  tickConditionDurations,
} from './index.js';
import { importHeroLabPor } from './por-importer.js';

function loadDexterBundle() {
  const repoRoot = resolve(import.meta.dirname, '../../..');
  return importHeroLabPor({
    porBytes: readFileSync(resolve(repoRoot, 'Dexter1.por')),
    campaignId: 'camp-rules-test',
    backgroundText: readFileSync(resolve(repoRoot, 'dexter_background.txt'), 'utf8'),
  });
}

describe('Phase 2 Deterministic PF1e Rules Engine', () => {
  it('separates HP rolls, Constitution, favored class and other adjustments', () => {
    const actor = loadDexterBundle().primaryActor;
    actor.level = 2;
    actor.abilities.con = 12;
    actor.hpMax = 20;
    actor.hpRolls = [
      { level: 1, roll: 8, favoredHp: 0 },
      { level: 2, roll: 8, favoredHp: 1 },
    ];
    expect(maxHpBreakdown(actor)).toMatchObject({
      constitution: 2,
      favored: 1,
      other: 1,
      complete: true,
    });
    actor.hpRolls.pop();
    expect(maxHpBreakdown(actor)).toMatchObject({ favored: undefined, complete: false });
  });
  it('merges all core skills and specialties without changing sheet ranks or totals', () => {
    const actor = loadDexterBundle().primaryActor;
    const original = structuredClone(actor.skills);
    const list = skillCatalog(actor);
    expect(list.filter((s) => s.name.startsWith('Knowledge ('))).toHaveLength(10);
    expect(list.length).toBeGreaterThanOrEqual(95);
    expect(new Set(list.map((s) => s.name.toLowerCase())).size).toBe(list.length);
    for (const sk of actor.skills) expect(list).toContain(sk);
    const dance = list.find((s) => s.name === 'Perform (dance)');
    expect(dance).toMatchObject({
      ranks: 0,
      ability: 'cha',
      total: Math.floor((actor.abilities.cha - 10) / 2),
    });
    expect(resolveSkillCheck({ actor, skillName: 'Perform (dance)' }).roll.modifierTotal).toBe(
      dance?.total,
    );
    expect(actor.skills).toEqual(original);
  });

  it('explains trained and untrained Catfolk skills without duplicating live penalties', () => {
    const actor = loadDexterBundle().primaryActor;
    actor.race = 'catfolk';
    actor.abilities.dex = 16;
    actor.abilities.wis = 14;
    actor.conditions = [{ id: 'c1', name: 'shaken', remainingRounds: 2, source: 'Aura' }];
    const stealth = {
      name: 'Stealth',
      ability: 'dex' as const,
      total: 7,
      ranks: 2,
      classSkill: true,
      armorCheckPenalty: -3,
      situational: '',
    };
    const perception = {
      name: 'Perception',
      ability: 'wis' as const,
      total: 4,
      ranks: 0,
      classSkill: true,
      situational: '+1 to locate traps',
    };
    actor.skills = [stealth, perception];
    const live = computeEffectiveActorStats(actor).skillModifier;
    const result = skillBreakdown(actor, stealth, live);
    expect(result.terms.map((t) => t.value)).toEqual([3, 2, 3, -3, 2, -2]);
    expect(result.total).toBe(5);
    expect(result.total).toBe(
      resolveSkillCheck({ actor, skillName: 'Stealth' }).roll.modifierTotal,
    );
    const untrained = skillBreakdown(actor, perception, live);
    expect(untrained.terms.map((t) => t.value)).toEqual([2, 0, 2, -2]);
    expect(untrained.total).toBe(2);
    actor.traits = ['Curiosity'];
    expect(
      skillBreakdown(actor, perception, live).terms.some((t) => t.label.includes('racial')),
    ).toBe(false);
  });

  it('separates Catfolk adjustments from other changes without adding them twice', () => {
    const actor = loadDexterBundle().primaryActor;
    actor.race = 'Catfolk';
    actor.racialAbilityChoice = undefined;
    actor.baseAbilities = { dex: 14, cha: 14, wis: 16 };
    Object.assign(actor.abilities, { dex: 16, cha: 16, wis: 14 });
    for (const key of ['dex', 'cha', 'wis'] as const) {
      const value = key === 'wis' ? -2 : 2;
      expect(abilityAdjustments(actor, key)).toEqual([{ label: 'Catfolk (racial)', value }]);
      expect(actor.abilities[key]).toBe(key === 'wis' ? 14 : 16);
    }
    actor.abilities.dex = 18;
    expect(abilityAdjustments(actor, 'dex')).toEqual([
      { label: 'Catfolk (racial)', value: 2 },
      { label: 'Other adjustments', value: 2 },
    ]);
  });

  it('enforces 21-type PF1e bonus stacking, duplicate source suppression, and live Shield/Shaken recompute', () => {
    const stacked = stackTypedTerms([
      { label: 'Bless', value: 1, bonusType: 'morale', sourceId: 'bless', sourceLabel: 'Bless' },
      {
        label: 'Heroism',
        value: 2,
        bonusType: 'morale',
        sourceId: 'heroism',
        sourceLabel: 'Heroism',
      },
      {
        label: 'Dodge Feat',
        value: 1,
        bonusType: 'dodge',
        sourceId: 'dodge',
        sourceLabel: 'Dodge',
      },
      {
        label: 'Haste Dodge',
        value: 1,
        bonusType: 'dodge',
        sourceId: 'haste',
        sourceLabel: 'Haste',
      },
      {
        label: 'Duplicate Haste',
        value: 1,
        bonusType: 'dodge',
        sourceId: 'haste',
        sourceLabel: 'Haste',
      },
      {
        label: 'Inactive',
        value: 5,
        bonusType: 'untyped',
        sourceId: 'off',
        sourceLabel: 'Off',
        active: false,
      },
    ]);

    // Heroism (2 morale) supersedes Bless (1); Dodge (1) + Haste (1) stack; duplicate Haste blocked -> total 4
    expect(stacked.total).toBe(4);
    expect(stacked.terms.find((t) => t.sourceId === 'bless')?.applied).toBe(false);
    expect(stacked.terms.find((t) => t.sourceId === 'heroism')?.applied).toBe(true);

    const { primaryActor: dexter } = loadDexterBundle();
    const baseEff = computeEffectiveActorStats(dexter);
    expect(baseEff.ac.normal.total).toBe(11);
    expect(baseEff.ac.touch.total).toBe(11);
    expect(baseEff.ac.flatFooted.total).toBe(10);
    expect(baseEff.combat.initiative.total).toBe(dexter.initiativeMod);
    expect(baseEff.combat.bab.total).toBe(dexter.bab);
    expect(baseEff.combat.cmb.total).toBe(dexter.cmb);
    expect(baseEff.combat.cmd.total).toBe(dexter.cmd);
    expect(baseEff.combat.cmb.terms.map((t) => t.label)).toEqual(
      expect.arrayContaining(['Base Attack Bonus', 'Strength']),
    );
    expect(baseEff.combat.cmd.terms.map((t) => t.label)).toEqual(
      expect.arrayContaining(['Base', 'Base Attack Bonus', 'Strength', 'Dexterity']),
    );

    // Toggle Shield spell (+4 shield AC) -> Normal AC 15, Flat-Footed 14, Touch stays 11!
    const shielded = computeEffectiveActorStats(dexter, [
      { id: 'shield', name: 'Shield', active: true, target: 'ac', value: 4, bonusType: 'shield' },
    ]);
    expect(shielded.ac.normal.total).toBe(15);
    expect(shielded.ac.flatFooted.total).toBe(14);
    expect(shielded.ac.touch.total).toBe(11);
    expect(shielded.combat.cmd.total).toBe(dexter.cmd);

    // Add Shaken (-2 saves/attacks/skills)
    const shakenDexter = {
      ...dexter,
      conditions: [{ id: 'c1', name: 'shaken', remainingRounds: 2, source: 'Aura' }],
    };
    const shakenEff = computeEffectiveActorStats(shakenDexter);
    expect(shakenEff.saves.will.total).toBe(1); // base 3 - 2
    expect(shakenEff.attackModifier.total).toBe(-2);
    expect(shakenEff.combat.cmb.total).toBe(dexter.cmb - 2);
  });

  it('resolves Dexter Cause Fear DC 16, opposition schools (2 slots), Arcane Bond concentration (DC 21), and Grave Touch escalation', () => {
    const bundle = loadDexterBundle();
    const dexter = bundle.primaryActor;
    const goblin = {
      ...dexter,
      id: 'actor-goblin',
      name: 'Goblin',
      kind: 'monster' as const,
      hpCurrent: 6,
      hpMax: 6,
      ac: { normal: 16, touch: 13, flatFooted: 14 },
      saves: { fort: 3, ref: 2, will: -1, notes: [] },
      conditions: [],
    };

    // 1. Cause Fear DC 16 (10 + 1 lvl + 4 Int + 1 Spell Focus Necromancy)
    const cast = resolveSpellCast({
      caster: dexter,
      spellName: 'Cause Fear',
      casterItems: bundle.items,
      target: goblin,
      rng: createSeededRng(42),
    });
    expect(cast.saveDc).toBe(16);
    expect(cast.slotCost).toBe(1);
    expect(cast.isOppositionSchool).toBe(false);
    expect(cast.arcaneBondConcentrationCheck).toBeNull();
    expect(cast.appliedCondition?.name).toMatch(/^(shaken|frightened)$/);

    // 2. Opposition school (Enchantment / Illusion) requires 2 slots
    const oppCast = resolveSpellCast({
      caster: dexter,
      spellName: 'Charm Person',
      spellLevel: 1,
      school: 'Enchantment',
      casterItems: bundle.items,
      rng: createSeededRng(7),
    });
    expect(oppCast.isOppositionSchool).toBe(true);
    expect(oppCast.slotCost).toBe(2);

    // 3. Unequipping Arcane Bond ring requires DC (20 + spell level) = DC 21 concentration check
    const withoutRingItems = bundle.items.map((i) =>
      i.equippedSlot === 'ring' ? { ...i, equippedSlot: null } : i,
    );
    const bondCheckCast = resolveSpellCast({
      caster: dexter,
      spellName: 'Cause Fear',
      casterItems: withoutRingItems,
      rng: () => 0.2, // rolls 5 + 5 conc = 10 < 21 -> fails!
    });
    expect(bondCheckCast.arcaneBondConcentrationCheck?.dc).toBe(21);
    expect(bondCheckCast.castSucceeded).toBe(false);

    // 4. Grave Touch twice -> 1st touch shaken (1 rd), 2nd touch escalates to frightened!
    const gt1 = resolveGraveTouch({
      caster: dexter,
      target: goblin,
      rng: () => 0.9, // guaranteed touch hit
    });
    expect(gt1.remainingUses).toBe(6);
    expect(gt1.appliedCondition).toBe('shaken');
    expect(gt1.escalatedToFrightened).toBe(false);

    const dexterAfter1 = {
      ...dexter,
      trackedResources: dexter.trackedResources.map((r) =>
        r.id === gt1.resourceId ? { ...r, current: gt1.remainingUses } : r,
      ),
    };
    const goblinAfter1 = { ...goblin, conditions: gt1.nextTargetConditions };
    const gt2 = resolveGraveTouch({
      caster: dexterAfter1,
      target: goblinAfter1,
      rng: () => 0.9,
    });
    expect(gt2.remainingUses).toBe(5);
    expect(gt2.appliedCondition).toBe('frightened');
    expect(gt2.escalatedToFrightened).toBe(true);

    // 5. Condition duration ticking removes 1-round effects cleanly
    const ticked = tickConditionDurations(gt2.nextTargetConditions);
    expect(ticked.remaining).toHaveLength(0);
    expect(ticked.expired).toHaveLength(1);
  });

  it('counts each ration in an imported stack and includes the personal purse once', () => {
    const bundle = loadDexterBundle();
    const items = bundle.items.filter((item) => item.name === 'Trail rations');
    expect(items).toMatchObject([{ quantity: 30, weightEachLb: 1 }]);
    const load = computeEncumbrance({ actor: bundle.primaryActor, containers: [], items });
    expect(load.carriedWeightLb).toBe(30.32);
  });

  it('computes Heavyload Belt + Bag of Holding I encumbrance, Undead Master HD pool, and Physical Die-Face receipts', () => {
    const bundle = loadDexterBundle();
    const boh = bundle.containers.find((c) => c.name.toLowerCase().includes('bag of holding'));
    if (!boh) throw new Error('Expected Bag of Holding I container.');

    // Move heavy items (50 lb fake loot) inside Bag of Holding I -> ignored weight = 50 lb!
    const itemsWithLoot = [
      ...bundle.items,
      {
        id: 'heavy-anvil',
        name: 'Iron Anvil',
        ownerActorId: bundle.primaryActor.id,
        containerId: boh.id,
        equippedSlot: null,
        quantity: 1,
        charges: null,
        maxCharges: null,
        weightEachLb: 50,
        valueGp: 10,
        identified: true,
        isMagic: false,
        compendiumSlug: null,
        notes: '',
      },
    ];

    const enc = computeEncumbrance({
      actor: bundle.primaryActor,
      containers: bundle.containers,
      items: itemsWithLoot,
    });
    expect(enc.carryingMultiplier).toBe(3); // Heavyload Belt equipped!
    expect(enc.lightMaxLb).toBe(99);
    expect(enc.mediumMaxLb).toBe(198);
    expect(enc.heavyMaxLb).toBe(300);
    expect(enc.ignoredContainerWeightLb).toBe(50);
    expect(enc.loadCategory).toBe('light');

    // Undead Master adds +4 effective CL for Animate Dead single-cast cap
    const undeadPool = computeUndeadControlPool({
      actor: { ...bundle.primaryActor, casterLevel: 5, level: 5 },
      controlledUndeadHd: 6,
    });
    expect(undeadPool.hasUndeadMaster).toBe(true);
    expect(undeadPool.effectiveAnimateCl).toBe(9);
    expect(undeadPool.maxAnimateSingleCastHd).toBe(18);
    expect(undeadPool.maxControlPoolHd).toBe(20);
    expect(undeadPool.remainingControlHd).toBe(14);

    // Physical die-face validation
    const physReq = {
      requestId: 'req-1',
      campaignId: 'camp-1',
      actorId: bundle.primaryActor.id,
      label: 'Knowledge (arcana)',
      diceSides: [20],
      modifierTotal: 8,
      targetDc: 20,
      preferredMode: 'physical' as const,
      visibility: 'party' as const,
    };
    const physRoll = resolvePhysicalRoll(physReq, [14]);
    expect(physRoll.mode).toBe('physical');
    expect(physRoll.total).toBe(22);
    expect(() => resolvePhysicalRoll(physReq, [21])).toThrow(/out of valid range/i);
    expect(() => resolvePhysicalRoll(physReq, [0])).toThrow(/out of valid range/i);
  });

  it('resolves PF1e 5-10-5 diagonals, 2D wall LOS, flanking, AoOs, AoE bursts, and Daylight vs Darkness lighting', () => {
    // 5-10-5 diagonals: 1 diag = 5ft, 2 diags = 15ft, 3 diags = 20ft
    expect(measureGridDistanceFt({ from: { col: 0, row: 0 }, to: { col: 1, row: 1 } })).toBe(5);
    expect(measureGridDistanceFt({ from: { col: 0, row: 0 }, to: { col: 2, row: 2 } })).toBe(15);
    expect(measureGridDistanceFt({ from: { col: 0, row: 0 }, to: { col: 3, row: 3 } })).toBe(20);
    // Flying token 20 ft up + 20 ft horizontal -> 4 squares + 4 vertical diagonals = 30 ft (4 straight + 4 diag -> 30ft)
    expect(
      measureGridDistanceFt({
        from: { col: 0, row: 0 },
        to: { col: 2, row: 0 },
        fromElevationFt: 0,
        toElevationFt: 10,
      }),
    ).toBe(15);

    const grid: GridState = {
      type: 'square',
      cellSizePx: 70,
      offsetX: 0,
      offsetY: 0,
      feetPerCell: 5,
      diagonalRule: '5-10-5',
      visible: true,
      color: '#fff',
      opacity: 0.25,
    };

    const closedDoor: WallSegment = {
      id: 'd1',
      type: 'door',
      x1: 140,
      y1: 0,
      x2: 140,
      y2: 280,
      open: false,
      locked: false,
      secret: false,
      revealed: true,
    };
    expect(hasLineOfSight({ x: 35, y: 105 }, { x: 245, y: 105 }, [closedDoor])).toBe(false);
    expect(
      hasLineOfSight({ x: 35, y: 105 }, { x: 245, y: 105 }, [{ ...closedDoor, open: true }]),
    ).toBe(true);

    // Flanking: attacker west (0,1), target center (1,1), ally east (2,1) -> true
    expect(
      isFlankingTarget({
        attacker: { x: 35, y: 105 },
        target: { x: 105, y: 105 },
        ally: { x: 175, y: 105 },
        grid,
      }),
    ).toBe(true);
    // Non-flanking: attacker west (0,1), ally north (1,0) -> false
    expect(
      isFlankingTarget({
        attacker: { x: 35, y: 105 },
        target: { x: 105, y: 105 },
        ally: { x: 105, y: 35 },
        grid,
      }),
    ).toBe(false);

    // AoO provocation on leaving threatened square vs 5-ft step
    const banditToken = {
      id: 'tok-b',
      sceneId: 's1',
      actorId: 'a-b',
      label: 'Bandit',
      x: 105,
      y: 105,
      elevationFt: 0,
      sizeSquares: 1,
      rotationDeg: 0,
      playerControl: false,
      visibility: 'party' as const,
    };
    expect(
      provokesAooOnMove({
        fromCell: { col: 0, row: 1 },
        toCell: { col: 0, row: 2 },
        threatenerToken: banditToken,
        grid,
      }),
    ).toBe(true);
    expect(
      provokesAooOnMove({
        fromCell: { col: 0, row: 1 },
        toCell: { col: 0, row: 2 },
        threatenerToken: banditToken,
        grid,
        isFiveFootStep: true,
      }),
    ).toBe(false);

    // 10-ft AoE burst around (5,5)
    const burstCells = computeAoeCells({
      shape: 'burst',
      origin: { col: 5, row: 5 },
      radiusFt: 10,
    });
    expect(burstCells.length).toBeGreaterThanOrEqual(13);

    // PF1e Lighting: Torch (20/40 ft) with Low-Light Vision reaches 70 ft as dim!
    const torch: LightSource = {
      id: 'l-torch',
      name: 'Torch',
      kind: 'mundane',
      spellLevel: 0,
      x: 0,
      y: 0,
      attachedTokenId: null,
      enabled: true,
      innerRadiusFt: 20,
      outerRadiusFt: 40,
      color: '#ffb347',
    };
    // 50 ft = 10 squares * 70 px = 700 px
    const normalAt50 = resolvePf1eLightAtPoint({
      point: { x: 700, y: 0 },
      ambient: 'darkness',
      lights: [torch],
      walls: [],
      grid,
      visionMode: 'normal',
    });
    const lowLightAt50 = resolvePf1eLightAtPoint({
      point: { x: 700, y: 0 },
      ambient: 'darkness',
      lights: [torch],
      walls: [],
      grid,
      visionMode: 'low-light',
    });
    expect(normalAt50.perceivedLightLevel).toBe('darkness');
    expect(lowLightAt50.perceivedLightLevel).toBe('dim');

    // Daylight (spellLevel 3) overrides Darkness (spellLevel 2)!
    const darknessSpell: LightSource = {
      id: 'l-dark',
      name: 'Darkness',
      kind: 'darkness-spell',
      spellLevel: 2,
      x: 0,
      y: 0,
      attachedTokenId: null,
      enabled: true,
      innerRadiusFt: 20,
      outerRadiusFt: 20,
      color: '#312e81',
    };
    const daylightSpell: LightSource = {
      id: 'l-day',
      name: 'Daylight',
      kind: 'light-spell',
      spellLevel: 3,
      x: 0,
      y: 0,
      attachedTokenId: null,
      enabled: true,
      innerRadiusFt: 60,
      outerRadiusFt: 120,
      color: '#fef9c3',
    };

    const countered = resolvePf1eLightAtPoint({
      point: { x: 70, y: 0 },
      ambient: 'normal',
      lights: [darknessSpell, daylightSpell],
      walls: [],
      grid,
    });
    expect(countered.baseLightLevel).toBe('bright');
    expect(countered.winningMagicSource).toBe('Daylight');

    // Condition ladder: frightened + fear -> panicked
    const panickedRes = applyConditionWithEscalation(
      [{ id: 'f1', name: 'frightened', remainingRounds: 2, source: 'Spell' }],
      { id: 'f2', name: 'shaken', remainingRounds: 1, source: 'Aura' },
    );
    expect(panickedRes.appliedName).toBe('panicked');
    expect(panickedRes.escalated).toBe(true);
  });

  it('derives Sneak Attack toggle, previews weapon + situational modifiers, and does not multiply precision dice on crits', () => {
    const { primaryActor: base } = loadDexterBundle();
    const rogue = {
      ...base,
      id: 'actor-rogue',
      name: 'Rose',
      bab: 1,
      abilities: { str: 14, dex: 16, con: 12, int: 14, wis: 14, cha: 16 },
      feats: ['Weapon Finesse', 'Weapon Focus (Short sword)'],
      classAbilities: [
        { name: 'Sneak Attack (Unchained) +1d6', description: '', level: 1, source: 'Rogue' },
      ],
      attacks: [
        {
          id: 'atk-sword',
          name: 'Short sword',
          kind: 'melee' as const,
          attackBonus: '+5',
          damage: '1d6+2',
          crit: '19-20/×2',
          damageType: 'P',
          modifiers: [
            {
              id: 'gear-plus1',
              label: '+1 Magic',
              attackBonus: 1,
              damageBonus: 1,
              damageDice: '',
              damageType: '',
              bonusType: 'enhancement',
              multipliesOnCrit: true,
              appliesTo: 'all' as const,
              enabled: true,
            },
          ],
        },
      ],
    };

    const toggles = deriveCombatToggles(rogue);
    const sneak = toggles.find((t) => t.id === 'toggle:sneak-attack');
    const flanking = toggles.find((t) => t.id === 'toggle:flanking');
    const sword = rogue.attacks[0];
    if (!sneak || !flanking || !sword) throw new Error('Expected derived toggles and weapon');
    expect(sneak.damageDice).toBe('1d6');
    expect(sneak.multipliesOnCrit).toBe(false);
    expect(flanking.attackBonus).toBe(2);

    const active = [
      { ...sneak, enabled: true },
      { ...flanking, enabled: true },
    ];
    const eff = computeEffectiveActorStats(rogue);
    const preview = computeEffectiveAttack(rogue, sword, active, eff.attackModifier);
    // Base +1 BAB +3 Dex (Weapon Finesse) +1 Weapon Focus = +5, +1 Magic, +2 Flanking = +8
    expect(preview.attackTotal).toBe(8);
    expect(preview.attackDisplay).toBe('+8');
    expect(preview.attackBreakdown.terms.map((t) => [t.label, t.value])).toEqual(
      expect.arrayContaining([
        ['Base Attack Bonus', 1],
        ['Dexterity (Weapon Finesse)', 3],
        ['Weapon Focus (Short sword)', 1],
      ]),
    );
    expect(preview.damageDisplay).toBe('1d6+3 + 1d6 precision');

    // Roll a confirmed critical hit (rng -> 0.99 => nat 20, confirm 20, max dice 6)
    // Base damage per hit: 6 + 2 + 1 = 9 -> x2 crit = 18; Sneak Attack 1d6 = 6 (NOT multiplied!) -> total 24
    const target = { ...base, id: 'actor-target', ac: { normal: 15, touch: 12, flatFooted: 13 } };
    const res = resolveAttack({
      attacker: rogue,
      target,
      attackName: 'Short sword',
      activeModifiers: active,
      rng: () => 0.99,
    });
    expect(res.hit).toBe(true);
    expect(res.criticalConfirmed).toBe(true);
    expect(res.extraDamageRolls).toHaveLength(1);
    expect(res.extraDamageRolls[0]?.label).toBe('Sneak Attack');
    expect(res.finalDamage).toBe(24);
  });
});
