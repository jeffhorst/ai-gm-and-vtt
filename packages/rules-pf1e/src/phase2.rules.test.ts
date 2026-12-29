import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Actor, LightSource, WallSegment } from '@aigm/domain';
import { describe, expect, it } from 'vitest';
import {
  PF1E_BONUS_TYPES,
  applyConditionWithEscalation,
  arcaneBondRemovalConcentrationDc,
  bestiaryBlueprintToActor,
  checkAoOProvoked,
  computeAoeTemplateCells,
  computeEncumbrance,
  computeSpellDc,
  computeUndeadControlPool,
  createBuffFromPreset,
  createDefaultRulePackRegistry,
  createPendingRollRequest,
  evaluateCover,
  hasLineOfSight,
  isFlanking,
  measureDistanceFt,
  parseBestiaryFromHtml,
  parseSpellFromHtml,
  recomputeCharacterSheet,
  resolveAttack,
  resolveConcentrationCheck,
  resolveGraveTouch,
  resolveLightingAtPoint,
  resolveSavingThrow,
  resolveSkillCheck,
  resolveSpellCast,
  rollDiceDigital,
  stackTypedTerms,
  stripBreadcrumbsAndChrome,
  submitPhysicalRoll,
  tickConditionDurations,
} from './index.js';
import { importHeroLabPor } from './por-importer.js';

function loadDexterBundle() {
  const repoRoot = resolve(import.meta.dirname, '../../..');
  const porBytes = readFileSync(resolve(repoRoot, 'Dexter1.por'));
  const backgroundText = readFileSync(resolve(repoRoot, 'dexter_background.txt'), 'utf8');
  return importHeroLabPor({
    porBytes,
    campaignId: 'camp-dexter-p2',
    avatarAssetId: null,
    backgroundText,
  });
}

function makeGoblinActor(id = 'actor-goblin-1'): Actor {
  return {
    id,
    campaignId: 'camp-dexter-p2',
    name: 'Goblin',
    kind: 'monster',
    ownerActorId: null,
    race: 'humanoid',
    alignment: 'NE',
    classSummary: 'Goblin warrior 1',
    level: 1,
    size: 'Small',
    visionMode: 'darkvision',
    darkvisionFt: 60,
    speedFt: 30,
    hpCurrent: 6,
    hpMax: 6,
    ac: { normal: 16, touch: 13, flatFooted: 14 },
    saves: { fort: 3, ref: 2, will: -1, notes: [] },
    bab: 1,
    cmb: 0,
    cmd: 12,
    initiativeMod: 6,
    casterLevel: 0,
    concentrationMod: 0,
    abilities: { str: 11, dex: 15, con: 12, int: 10, wis: 9, cha: 6 },
    attacks: [
      {
        id: 'atk-short-sword',
        name: 'short sword',
        kind: 'melee',
        attackBonus: '+2',
        damage: '1d4',
        crit: '19-20/x2',
        damageType: 'P',
      },
    ],
    skills: [
      {
        name: 'Stealth',
        total: 10,
        ranks: 1,
        ability: 'dex',
        classSkill: true,
        situational: '',
      },
    ],
    feats: ['Improved Initiative'],
    traits: [],
    languages: ['Goblin'],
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
  };
}

describe('Phase 2: stackTypedTerms, RulePackRegistry & live AC recalculation', () => {
  it('supports all 21 PF1e bonus types, non-stacking max selection, duplicate sourceId blocking, and inactive/expired filtering', () => {
    expect(PF1E_BONUS_TYPES).toHaveLength(21);

    const res = stackTypedTerms([
      // Non-stacking armor: Mage Armor (+4) beats Leather (+2)
      {
        label: 'Leather Armor',
        value: 2,
        bonusType: 'armor',
        sourceId: 'item:leather',
        sourceLabel: 'Leather Armor',
      },
      {
        label: 'Mage Armor',
        value: 4,
        bonusType: 'armor',
        sourceId: 'spell:mage-armor',
        sourceLabel: 'Mage Armor',
      },
      // Stacking dodge from two different sources (+1 + +1 = +2)
      {
        label: 'Dodge feat',
        value: 1,
        bonusType: 'dodge',
        sourceId: 'feat:dodge',
        sourceLabel: 'Dodge',
      },
      {
        label: 'Haste',
        value: 1,
        bonusType: 'dodge',
        sourceId: 'spell:haste',
        sourceLabel: 'Haste',
      },
      // Duplicate sourceId blocked even for dodge!
      {
        label: 'Haste duplicate',
        value: 1,
        bonusType: 'dodge',
        sourceId: 'spell:haste',
        sourceLabel: 'Haste',
      },
      // Inactive & expired terms filtered cleanly
      {
        label: 'Inactive Shield',
        value: 4,
        bonusType: 'shield',
        sourceId: 'spell:shield',
        sourceLabel: 'Shield',
        active: false,
      },
      {
        label: 'Expired Deflection',
        value: 2,
        bonusType: 'deflection',
        sourceId: 'spell:shield-of-faith',
        sourceLabel: 'Shield of Faith',
        expired: true,
      },
      // Penalty stacks
      {
        label: 'Blinded penalty',
        value: -2,
        bonusType: 'penalty',
        sourceId: 'cond:blinded',
        sourceLabel: 'Blinded',
      },
    ]);

    // 4 (Mage Armor) + 1 (Dodge) + 1 (Haste) - 2 (Blinded) = 4
    expect(res.total).toBe(4);
    expect(res.applied).toHaveLength(4);
    expect(res.suppressed).toHaveLength(4);
    expect(res.suppressed.find((t) => t.sourceId === 'item:leather')?.suppressionReason).toBe(
      'same-bonus-type',
    );
    expect(res.suppressed.find((t) => t.label === 'Haste duplicate')?.suppressionReason).toBe(
      'duplicate-source',
    );
    expect(res.suppressed.find((t) => t.label === 'Inactive Shield')?.suppressionReason).toBe(
      'inactive',
    );
    expect(res.suppressed.find((t) => t.label === 'Expired Deflection')?.suppressionReason).toBe(
      'expired',
    );
  });

  it('merges RulePackRegistry packs and HouseRulings overrides deterministically', () => {
    const registry = createDefaultRulePackRegistry();
    registry.register({
      id: 'homebrew-grim',
      name: 'Grim Necromancy Pack',
      version: '1.0.0',
      description: 'Tweaks flanking and undead limits',
      houseRulings: {
        flankingAttackBonus: 3,
        customFlags: { grimMode: true },
      },
    });

    const effective = registry.resolveHouseRulings(['pf1e-core', 'homebrew-grim'], {
      allowPhysicalDice: true,
      customFlags: { tablePin: 'A1' },
    });
    expect(effective.diagonalRule).toBe('5-10-5');
    expect(effective.flankingAttackBonus).toBe(3);
    expect(effective.customFlags).toEqual({ grimMode: true, tablePin: 'A1' });
  });

  it('recalculates Dexter live AC & saves when toggling Shield, Mage Armor, and Shaken', () => {
    const bundle = loadDexterBundle();
    const dexter = bundle.primaryActor;

    // Base Dexter: AC 11, touch 11, flat-footed 10; Will +3
    const baseSheet = recomputeCharacterSheet(dexter, {
      items: bundle.items,
      containers: bundle.containers,
    });
    expect(baseSheet.ac.normal).toBe(11);
    expect(baseSheet.ac.touch).toBe(11);
    expect(baseSheet.ac.flatFooted).toBe(10);
    expect(baseSheet.ac.blocksMagicMissile).toBe(false);
    expect(baseSheet.saves.will).toBe(3);

    // Toggle Shield buff ON -> +4 shield AC (normal 15, touch 11, FF 14, blocks Magic Missile)
    const shieldBuff = createBuffFromPreset('shield', { active: true });
    const withShield = recomputeCharacterSheet(dexter, {
      items: bundle.items,
      containers: bundle.containers,
      buffs: [shieldBuff],
    });
    expect(withShield.ac.normal).toBe(15);
    expect(withShield.ac.touch).toBe(11);
    expect(withShield.ac.flatFooted).toBe(14);
    expect(withShield.ac.blocksMagicMissile).toBe(true);

    // Stack Shield + Mage Armor -> +4 shield + +4 armor => AC 19, touch 11, FF 18
    const mageArmor = createBuffFromPreset('mage_armor', { active: true });
    const withBoth = recomputeCharacterSheet(dexter, {
      items: bundle.items,
      containers: bundle.containers,
      buffs: [shieldBuff, mageArmor],
    });
    expect(withBoth.ac.normal).toBe(19);
    expect(withBoth.ac.touch).toBe(11);
    expect(withBoth.ac.flatFooted).toBe(18);

    // Toggle Shaken condition ON -> -2 to attacks, saves, and skills (AC unchanged)
    const shakenDexter: Actor = {
      ...dexter,
      conditions: [{ id: 'c-shaken', name: 'shaken', remainingRounds: 2, source: 'Intimidate' }],
    };
    const shakenSheet = recomputeCharacterSheet(shakenDexter, {
      items: bundle.items,
      containers: bundle.containers,
      buffs: [shieldBuff],
    });
    expect(shakenSheet.ac.normal).toBe(15);
    expect(shakenSheet.saves.will).toBe(1); // 3 - 2
    expect(shakenSheet.saves.fort).toBe(-2); // 0 - 2
    expect(shakenSheet.attacks[0]?.totalAttackBonus).toBe(-2); // 0 - 2
    const diplomacy = shakenSheet.skills.find((s) => s.name === 'Diplomacy');
    expect(diplomacy?.total).toBe(2); // 4 - 2
  });
});

describe('Phase 2: Dexter Nightshade golden rules tests', () => {
  it('computes Cause Fear DC 16 (10 + 1 + 4 INT + 1 Spell Focus Necromancy)', () => {
    const bundle = loadDexterBundle();
    const dexter = bundle.primaryActor;

    const dcRes = computeSpellDc({
      actor: dexter,
      spellLevel: 1,
      school: 'Necromancy',
    });
    expect(dcRes.total).toBe(16);
    expect(dcRes.applied.some((t) => t.sourceId === 'feat:spell-focus:necromancy')).toBe(true);

    const sheet = recomputeCharacterSheet(dexter);
    const causeFear = sheet.spellDcs.find((s) => s.name === 'Cause Fear');
    expect(causeFear?.dc).toBe(16);
    expect(causeFear?.isOppositionSchool).toBe(false);
    expect(causeFear?.slotCost).toBe(1);
  });

  it('resolves Grave Touch (shaken -> frightened escalation and 2/7 uses tracking) + round duration ticking', () => {
    const bundle = loadDexterBundle();
    let dexter = structuredClone(bundle.primaryActor);
    let goblin = makeGoblinActor();

    // First Grave Touch: roll physical 15 -> 15 + 0 = 15 >= Goblin Touch AC 13 -> HIT -> shaken
    const first = resolveGraveTouch({
      caster: dexter,
      target: goblin,
      conditionId: 'cond-gt-1',
      roll: { mode: 'physical', physicalFaces: [15] },
    });
    expect(first.usesBefore).toBe(7);
    expect(first.usesAfter).toBe(6);
    expect(first.touchAttack.hit).toBe(true);
    expect(first.appliedCondition?.name).toBe('shaken');
    expect(first.escalatedToFrightened).toBe(false);

    // Apply state delta after 1st touch
    dexter = {
      ...dexter,
      trackedResources: dexter.trackedResources.map((r) =>
        r.id === first.resourceId ? { ...r, current: first.usesAfter } : r,
      ),
    };
    goblin = { ...goblin, conditions: first.nextTargetConditions };

    // Second Grave Touch on already-shaken Goblin (1 HD <= Dexter level 1) -> escalates to frightened (2/7 uses spent -> 5/7 left)
    const second = resolveGraveTouch({
      caster: dexter,
      target: goblin,
      conditionId: 'cond-gt-2',
      roll: { mode: 'physical', physicalFaces: [16] },
    });
    expect(second.usesBefore).toBe(6);
    expect(second.usesAfter).toBe(5); // 2 of 7 uses consumed!
    expect(second.maxUses).toBe(7);
    expect(second.touchAttack.hit).toBe(true);
    expect(second.appliedCondition?.name).toBe('frightened');
    expect(second.escalatedToFrightened).toBe(true);

    // Round duration ticking expires 1-round frightened condition
    const ticked = tickConditionDurations(second.nextTargetConditions, 1);
    expect(ticked.expired).toHaveLength(1);
    expect(ticked.expired[0]?.name).toBe('frightened');
    expect(ticked.remaining).toHaveLength(0);
  });

  it('enforces opposition school 2-slot rule and Arcane Bond removal concentration check (DC 20 + spell level)', () => {
    const bundle = loadDexterBundle();
    const dexter: Actor = {
      ...bundle.primaryActor,
      spellsPrepared: [
        ...bundle.primaryActor.spellsPrepared,
        {
          id: 'spell-charm-person',
          name: 'Charm Person',
          level: 1,
          school: 'Enchantment',
          saveDc: 15,
          saveText: 'Will negates',
          spellResistance: 'Yes',
          castingTime: '1 standard action',
          range: 'close',
          duration: '1 hour/level',
          castsLeft: 1, // Only 1 slot prepared, but Enchantment is an opposition school requiring 2 slots!
          unlimited: false,
          compendiumSlug: null,
        },
      ],
    };

    // Casting Enchantment opposition spell with only 1 slot fails
    const oppFail = resolveSpellCast({
      caster: dexter,
      spellName: 'Charm Person',
      items: bundle.items,
    });
    expect(oppFail.isOppositionSchool).toBe(true);
    expect(oppFail.slotsRequired).toBe(2);
    expect(oppFail.castSucceeded).toBe(false);
    expect(oppFail.failureReason).toMatch(/2 prepared slots/i);

    // Arcane Bond cannot cast an opposition school (Illusion)
    const bondOppFail = resolveSpellCast({
      caster: dexter,
      spellName: 'Color Spray',
      spellLevel: 1,
      school: 'Illusion',
      useArcaneBond: true,
      items: bundle.items,
    });
    expect(bondOppFail.castSucceeded).toBe(false);
    expect(bondOppFail.failureReason).toMatch(/opposition school/i);

    // Casting Cause Fear WITHOUT wearing Arcane Bond ring triggers Concentration check DC 20 + 1 = 21
    expect(arcaneBondRemovalConcentrationDc(1)).toBe(21);
    expect(arcaneBondRemovalConcentrationDc(3)).toBe(23);

    // Dexter concentration is +5; rolling 15 => total 20 < DC 21 -> FAILS
    const bondMissingFail = resolveSpellCast({
      caster: dexter,
      spellName: 'Cause Fear',
      wearingArcaneBondItem: false,
      roll: { mode: 'physical', physicalFaces: [15] },
    });
    expect(bondMissingFail.arcaneBondConcentrationCheck?.dc).toBe(21);
    expect(bondMissingFail.arcaneBondConcentrationCheck?.rollReceipt?.total).toBe(20);
    expect(bondMissingFail.castSucceeded).toBe(false);

    // Rolling 16 => total 21 >= DC 21 -> SUCCEEDS (and Cause Fear DC is 16)
    const bondMissingPass = resolveSpellCast({
      caster: dexter,
      spellName: 'Cause Fear',
      wearingArcaneBondItem: false,
      roll: { mode: 'physical', physicalFaces: [16] },
    });
    expect(bondMissingPass.arcaneBondConcentrationCheck?.dc).toBe(21);
    expect(bondMissingPass.arcaneBondConcentrationCheck?.succeeded).toBe(true);
    expect(bondMissingPass.castSucceeded).toBe(true);
    expect(bondMissingPass.saveDc).toBe(16);
  });

  it('computes Heavyload Belt (3x capacity) + Bag of Holding I content-weight exemption accurately', () => {
    const bundle = loadDexterBundle();
    const dexter = bundle.primaryActor;
    const boh = bundle.containers.find((c) => c.name.toLowerCase().includes('bag of holding'));
    expect(boh?.ignoresContentWeight).toBe(true);

    // Add 180 lbs of salvaged iron ingots INSIDE Dexter's Bag of Holding I
    const itemsWithHoard = [
      ...bundle.items,
      {
        id: 'item-iron-ingots',
        name: 'Salvaged Iron Ingots',
        ownerActorId: dexter.id,
        containerId: boh?.id ?? null,
        equippedSlot: null,
        quantity: 18,
        charges: null,
        maxCharges: null,
        weightEachLb: 10,
        valueGp: 180,
        identified: true,
        isMagic: false,
        compendiumSlug: null,
        notes: '',
      },
    ];

    const enc = computeEncumbrance({
      actor: dexter,
      items: itemsWithHoard,
      containers: bundle.containers,
    });

    // STR 10 base heavy = 100 lb; Heavyload Belt 3x -> Light 99, Medium 198, Heavy 300
    expect(enc.hasHeavyloadBelt).toBe(true);
    expect(enc.carryMultiplier).toBe(3);
    expect(enc.lightMaxLb).toBe(99);
    expect(enc.mediumMaxLb).toBe(198);
    expect(enc.heavyMaxLb).toBe(300);

    // The 180 lbs inside Bag of Holding I are completely exempt from Dexter's carried weight!
    expect(enc.exemptedContainerWeightLb).toBe(180);
    expect(enc.carriedWeightLb).toBeLessThan(99);
    expect(enc.band).toBe('light');

    const bohSummary = enc.containers.find((c) => c.containerId === boh?.id);
    expect(bohSummary?.contentsWeightLb).toBe(180);
    expect(bohSummary?.effectiveCarriedLb).toBe(15); // Only bag's own 15 lb weight!
    expect(bohSummary?.overCapacity).toBe(false);

    // Unequip Heavyload Belt -> capacity drops 3x back to STR 10 normal (33 / 66 / 100)
    const itemsWithoutBelt = itemsWithHoard.map((i) =>
      /heavyload/i.test(i.name) ? { ...i, equippedSlot: null } : i,
    );
    const encNoBelt = computeEncumbrance({
      actor: dexter,
      items: itemsWithoutBelt,
      containers: bundle.containers,
    });
    expect(encNoBelt.hasHeavyloadBelt).toBe(false);
    expect(encNoBelt.lightMaxLb).toBe(33);
    expect(encNoBelt.heavyMaxLb).toBe(100);
    expect(encNoBelt.band).not.toBe('light');
  });

  it('computes Necromancy Undead HD Control Pool (4 * CL scaled by Undead Master)', () => {
    const bundle = loadDexterBundle();
    const dexter = bundle.primaryActor; // CL 1 + Undead Master feat

    const skeleton1: Actor = {
      ...makeGoblinActor('actor-skel-1'),
      name: 'Human Skeleton 1',
      kind: 'undead',
      ownerActorId: dexter.id,
      level: 1,
    };
    const skeleton2: Actor = {
      ...makeGoblinActor('actor-skel-2'),
      name: 'Ogre Skeleton',
      kind: 'undead',
      ownerActorId: dexter.id,
      level: 4,
    };

    const pool = computeUndeadControlPool({
      caster: dexter,
      controlledUndead: [skeleton1, skeleton2],
    });
    expect(pool.baseCasterLevel).toBe(1);
    expect(pool.hasUndeadMaster).toBe(true);
    expect(pool.effectiveCasterLevel).toBe(5); // CL 1 + 4 from Undead Master
    expect(pool.maxControlPoolHd).toBe(20); // 4 * (1 + 4)
    expect(pool.maxSingleCastAnimateHd).toBe(10); // 2 * (1 + 4)
    expect(pool.usedHd).toBe(5); // 1 + 4 HD
    expect(pool.remainingHd).toBe(15);
    expect(pool.overLimit).toBe(false);

    // Without Undead Master at CL 1: 4 * 1 = 4 HD max -> 5 HD is over limit
    const withoutFeat: Actor = {
      ...dexter,
      feats: dexter.feats.filter((f) => !/undead master/i.test(f)),
    };
    const rawPool = computeUndeadControlPool({
      caster: withoutFeat,
      controlledUndead: [skeleton1, skeleton2],
    });
    expect(rawPool.hasUndeadMaster).toBe(false);
    expect(rawPool.maxControlPoolHd).toBe(4);
    expect(rawPool.overLimit).toBe(true);
  });

  it('produces auditable digital & physical die-face receipts and rejects out-of-range faces', () => {
    // Seeded digital roll is 100% deterministic across repeated calls
    const r1 = rollDiceDigital({
      diceSides: [20],
      modifierTotal: 5,
      targetDc: 16,
      seed: 'dexter-turn-42',
      label: 'Will Save',
    });
    const r2 = rollDiceDigital({
      diceSides: [20],
      modifierTotal: 5,
      targetDc: 16,
      seed: 'dexter-turn-42',
      label: 'Will Save',
    });
    expect(r1).toEqual(r2);

    // Physical roll request + valid face submission
    const req = createPendingRollRequest({
      requestId: 'req-phys-1',
      campaignId: 'camp-dexter-p2',
      actorId: 'actor-dexter-nightshade',
      label: 'Knowledge (arcana)',
      diceSides: [20],
      modifierTotal: 8,
      targetDc: 20,
    });
    const receipt = submitPhysicalRoll(req, [14]);
    expect(receipt.mode).toBe('physical');
    expect(receipt.rawFaces).toEqual([14]);
    expect(receipt.total).toBe(22);
    expect(receipt.meetsTarget).toBe(true);

    // Face-range validation rejects 0, 21, non-integer, and wrong dice count
    expect(() => submitPhysicalRoll(req, [0])).toThrow(/not within 1\.\.20/i);
    expect(() => submitPhysicalRoll(req, [21])).toThrow(/not within 1\.\.20/i);
    expect(() => submitPhysicalRoll(req, [14.5])).toThrow(/not within 1\.\.20/i);
    expect(() => submitPhysicalRoll(req, [10, 12])).toThrow(/count mismatch/i);

    // Check resolvers work with both modes cleanly
    const bundle = loadDexterBundle();
    const saveRes = resolveSavingThrow({
      actor: bundle.primaryActor,
      saveType: 'will',
      dc: 15,
      roll: { mode: 'physical', physicalFaces: [12] },
    });
    expect(saveRes.succeeded).toBe(true); // 12 + 3 = 15 >= 15

    const skillRes = resolveSkillCheck({
      actor: bundle.primaryActor,
      skillName: 'Diplomacy',
      dc: 15,
      roll: { mode: 'physical', physicalFaces: [11] },
    });
    expect(skillRes.succeeded).toBe(true); // 11 + 4 = 15 >= 15

    const concRes = resolveConcentrationCheck({
      actor: bundle.primaryActor,
      dc: 21,
      reason: 'Missing Arcane Bond',
      roll: { mode: 'physical', physicalFaces: [16] },
    });
    expect(concRes.succeeded).toBe(true); // 16 + 5 = 21 >= 21

    const atkRes = resolveAttack({
      attacker: makeGoblinActor(),
      target: bundle.primaryActor,
      flanking: true,
      roll: { mode: 'physical', physicalFaces: [10] },
      damageSeed: 'goblin-dmg-1',
    });
    // Goblin short sword +2 +2 flanking = +4; 10 + 4 = 14 >= Dexter AC 11 -> HIT
    expect(atkRes.attackBreakdown.total).toBe(4);
    expect(atkRes.hit).toBe(true);
    expect(atkRes.totalDamage).toBeGreaterThanOrEqual(1);
  });

  it('escalates fear (shaken -> frightened -> panicked) and fatigue (fatigued -> exhausted)', () => {
    const step1 = applyConditionWithEscalation([], {
      id: 'c1',
      name: 'shaken',
      remainingRounds: 2,
      source: 'Fear 1',
    });
    expect(step1.appliedCondition.name).toBe('shaken');

    const step2 = applyConditionWithEscalation(step1.conditions, {
      id: 'c2',
      name: 'shaken',
      remainingRounds: 2,
      source: 'Fear 2',
    });
    expect(step2.appliedCondition.name).toBe('frightened');
    expect(step2.escalatedFrom).toBe('shaken');

    const step3 = applyConditionWithEscalation(step2.conditions, {
      id: 'c3',
      name: 'shaken',
      remainingRounds: 2,
      source: 'Fear 3',
    });
    expect(step3.appliedCondition.name).toBe('panicked');
    expect(step3.escalatedFrom).toBe('frightened');

    const fat1 = applyConditionWithEscalation([], {
      id: 'f1',
      name: 'fatigued',
      remainingRounds: null,
      source: 'Forced march',
    });
    const fat2 = applyConditionWithEscalation(fat1.conditions, {
      id: 'f2',
      name: 'fatigued',
      remainingRounds: null,
      source: 'Ray of Exhaustion',
    });
    expect(fat2.appliedCondition.name).toBe('exhausted');
  });
});

describe('Phase 2: 2D spatial math & PF1e lighting/vision resolver', () => {
  it('calculates exact PF1e 5-10-5 diagonals and 3D elevationFt distances', () => {
    expect(measureDistanceFt({ x: 0, y: 0 }, { x: 1, y: 1 })).toBe(5);
    expect(measureDistanceFt({ x: 0, y: 0 }, { x: 2, y: 2 })).toBe(15);
    expect(measureDistanceFt({ x: 0, y: 0 }, { x: 3, y: 3 })).toBe(20);
    expect(measureDistanceFt({ x: 0, y: 0 }, { x: 4, y: 4 })).toBe(30);
    // 3 squares east + 2 squares north => 2 diags (15 ft) + 1 straight (5 ft) = 20 ft
    expect(measureDistanceFt({ x: 0, y: 0 }, { x: 3, y: 2 })).toBe(20);
    // Elevation: 20 ft horizontal (4 cells) + 20 ft elevation (4 cells) -> 30 ft
    expect(measureDistanceFt({ x: 0, y: 0, elevationFt: 0 }, { x: 4, y: 0, elevationFt: 20 })).toBe(
      30,
    );
  });

  it('evaluates 2D wall/door LOS, cover, flanking, AoO provocation, and AoE templates', () => {
    const closedWall: WallSegment = {
      id: 'w1',
      type: 'wall',
      x1: 3,
      y1: 0,
      x2: 3,
      y2: 5,
      open: false,
      locked: false,
      secret: false,
      revealed: false,
    };
    const openDoor: WallSegment = {
      id: 'd1',
      type: 'door',
      x1: 3,
      y1: 0,
      x2: 3,
      y2: 5,
      open: true,
      locked: false,
      secret: false,
      revealed: true,
    };

    expect(hasLineOfSight({ x: 1.5, y: 2.5 }, { x: 4.5, y: 2.5 }, [closedWall])).toBe(false);
    expect(hasLineOfSight({ x: 1.5, y: 2.5 }, { x: 4.5, y: 2.5 }, [openDoor])).toBe(true);

    // Partial wall providing cover (blocks some corner rays, leaves others open)
    const halfWall: WallSegment = {
      id: 'w-cover',
      type: 'wall',
      x1: 2,
      y1: 0,
      x2: 2,
      y2: 1.5,
      open: false,
      locked: false,
      secret: false,
      revealed: false,
    };
    const coverRes = evaluateCover({
      from: { x: 0, y: 1 },
      to: { x: 3, y: 1 },
      walls: [halfWall],
    });
    expect(coverRes.hasLineOfSight).toBe(true);
    expect(coverRes.cover).toBe('cover');
    expect(coverRes.acBonus).toBe(4);
    expect(coverRes.reflexBonus).toBe(2);

    // Flanking: attacker at (1,1), target at (2,1), ally at (3,1)
    const flankRes = isFlanking({
      attacker: { id: 't-dex', x: 1, y: 1, sizeSquares: 1, elevationFt: 0 },
      target: { id: 't-gob', x: 2, y: 1, sizeSquares: 1, elevationFt: 0 },
      allies: [{ id: 't-skel', x: 3, y: 1, sizeSquares: 1, elevationFt: 0 }],
    });
    expect(flankRes.flanking).toBe(true);
    expect(flankRes.flankingAllyId).toBe('t-skel');

    // Non-opposite ally at (2,2) does NOT flank with (1,1) against (2,1)
    const noFlank = isFlanking({
      attacker: { id: 't-dex', x: 1, y: 1, sizeSquares: 1, elevationFt: 0 },
      target: { id: 't-gob', x: 2, y: 1, sizeSquares: 1, elevationFt: 0 },
      allies: [{ id: 't-skel', x: 2, y: 2, sizeSquares: 1, elevationFt: 0 }],
    });
    expect(noFlank.flanking).toBe(false);

    // AoO provocation when leaving threatened square (not provoked on 5-ft step)
    const aoo = checkAoOProvoked({
      mover: { id: 't-dex', sizeSquares: 1, elevationFt: 0 },
      from: { x: 1, y: 1 },
      to: { x: 0, y: 1 },
      hostiles: [{ id: 't-gob', x: 2, y: 1, sizeSquares: 1, elevationFt: 0 }],
    });
    expect(aoo.provoked).toBe(true);
    expect(aoo.threateningTokenIds).toEqual(['t-gob']);

    const fiveFtStep = checkAoOProvoked({
      mover: { id: 't-dex', sizeSquares: 1, elevationFt: 0 },
      from: { x: 1, y: 1 },
      to: { x: 0, y: 1 },
      hostiles: [{ id: 't-gob', x: 2, y: 1, sizeSquares: 1, elevationFt: 0 }],
      isFiveFootStep: true,
    });
    expect(fiveFtStep.provoked).toBe(false);

    // 2D AoE burst respects walls
    const burstCells = computeAoeTemplateCells(
      { shape: 'burst', origin: { x: 1, y: 2 }, radiusFt: 15 },
      [closedWall],
    );
    expect(burstCells.length).toBeGreaterThan(0);
    expect(burstCells.every((c) => c.x < 3)).toBe(true);
  });

  it('resolves PF1e Low-Light Vision, Darkvision, and Daylight (lvl 3) vs Darkness (lvl 2)', () => {
    const torch: LightSource = {
      id: 'light-torch',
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

    // At 35 ft (7 cells) in ambient darkness:
    // Normal vision sees DIM (20% miss chance), Low-Light Vision doubles torch radius (40/80 ft) so sees NORMAL!
    const normalAt35 = resolveLightingAtPoint({
      point: { x: 7, y: 0 },
      ambientLight: 'darkness',
      lights: [torch],
      viewer: { visionMode: 'normal', position: { x: 0, y: 0 } },
    });
    expect(normalAt35.effectiveLightLevel).toBe('dim');
    expect(normalAt35.concealed).toBe(true);
    expect(normalAt35.missChancePercent).toBe(20);

    const lowLightAt35 = resolveLightingAtPoint({
      point: { x: 7, y: 0 },
      ambientLight: 'darkness',
      lights: [torch],
      viewer: { visionMode: 'low-light', position: { x: 0, y: 0 } },
    });
    expect(lowLightAt35.effectiveLightLevel).toBe('normal');
    expect(lowLightAt35.concealed).toBe(false);
    expect(lowLightAt35.missChancePercent).toBe(0);

    // Darkness (lvl 2) suppresses mundane Torch and drops normal ambient light down to dim
    const darknessSpell: LightSource = {
      id: 'spell-darkness',
      name: 'Darkness',
      kind: 'darkness-spell',
      spellLevel: 2,
      x: 2,
      y: 0,
      attachedTokenId: null,
      enabled: true,
      innerRadiusFt: 20,
      outerRadiusFt: 20,
      color: '#312e81',
    };
    const inDarkness = resolveLightingAtPoint({
      point: { x: 2, y: 0 },
      ambientLight: 'dim',
      lights: [torch, darknessSpell],
      viewer: { visionMode: 'normal', position: { x: 0, y: 0 } },
    });
    expect(inDarkness.effectiveLightLevel).toBe('darkness');
    expect(inDarkness.visible).toBe(false);
    expect(inDarkness.missChancePercent).toBe(50);

    // Goblin with Darkvision 60 ft sees clearly in Darkness (lvl 2)
    const goblinInDarkness = resolveLightingAtPoint({
      point: { x: 2, y: 0 },
      ambientLight: 'dim',
      lights: [darknessSpell],
      viewer: { visionMode: 'darkvision', darkvisionFt: 60, position: { x: 0, y: 0 } },
    });
    expect(goblinInDarkness.visible).toBe(true);
    expect(goblinInDarkness.concealed).toBe(false);
    expect(goblinInDarkness.missChancePercent).toBe(0);

    // Daylight (lvl 3) overcomes Darkness (lvl 2) -> bright light!
    const daylightSpell: LightSource = {
      id: 'spell-daylight',
      name: 'Daylight',
      kind: 'light-spell',
      spellLevel: 3,
      x: 2,
      y: 0,
      attachedTokenId: null,
      enabled: true,
      innerRadiusFt: 60,
      outerRadiusFt: 120,
      color: '#fef9c3',
    };
    const daylightVsDarkness = resolveLightingAtPoint({
      point: { x: 2, y: 0 },
      ambientLight: 'darkness',
      lights: [darknessSpell, daylightSpell],
      viewer: { visionMode: 'normal', position: { x: 0, y: 0 } },
    });
    expect(daylightVsDarkness.effectiveLightLevel).toBe('bright');
    expect(daylightVsDarkness.winningLightSpellLevel).toBe(3);
    expect(daylightVsDarkness.winningDarknessSpellLevel).toBe(2);
    expect(daylightVsDarkness.visible).toBe(true);
    expect(daylightVsDarkness.concealed).toBe(false);
  });
});

describe('Phase 2: HTML Enricher unit checks (breadcrumbs, spell, bestiary)', () => {
  it('strips d20pfsrd breadcrumbs cleanly and enriches empty-JSON spell & bestiary HTML', () => {
    const cleaned = stripBreadcrumbsAndChrome(
      '<div class="breadcrumbs"><a href="/">Home</a>&nbsp;&gt;Magic</div><p><b>School</b> necromancy [fear]; <b>Level</b> sorcerer/wizard 1</p></div>',
    );
    expect(cleaned.cleanHtml).not.toContain('breadcrumbs');
    expect(cleaned.cleanText).not.toContain('Home >');
    expect(cleaned.cleanText).toContain('School necromancy');

    const spell = parseSpellFromHtml({
      id: 6181,
      slug: 'magic/all-spells/c/cause-fear',
      title: 'Cause Fear',
      category: 'magic',
      subcategory: 'all-spells',
      summary: '',
      contentHtml:
        '<div class="breadcrumbs">Home > Magic</div><p><b>School</b> necromancy [emotion, fear, mind-affecting]; <b>Level</b> bard 1, cleric/oracle 1, sorcerer/wizard 1</p><p><b>Casting Time</b> 1 standard action<br><b>Components</b> V, S</p><p><b>Range</b> close (25 ft. + 5 ft./2 levels)<br><b>Target</b> one living creature with 5 or fewer HD<br><b>Duration</b> 1d4 rounds or 1 round; see text<br><b>Saving Throw</b> Will partial; <b>Spell Resistance</b> yes</p><p class="divider">DESCRIPTION</p><p>The affected creature becomes frightened.</p>',
      structuredJson: '{}',
      sourceBook: 'PRPG Core Rulebook',
      publisher: 'Paizo',
    });
    expect(spell.school).toBe('Necromancy');
    expect(spell.descriptors).toEqual(['emotion', 'fear', 'mind-affecting']);
    expect(spell.classLevels.wizard).toBe(1);
    expect(spell.savingThrow).toBe('Will partial');
    expect(spell.spellResistance).toBe('yes');

    const bestiary = parseBestiaryFromHtml({
      id: 6162,
      slug: 'bestiary/monster-listings/humanoids/goblin',
      title: 'Goblin',
      category: 'bestiary',
      subcategory: 'monster-listings',
      summary: '',
      contentHtml:
        '<div class="statblock"><p class="title">Goblin <span class="level">CR 1/3</span></p><p><b>XP 135</b><br>Goblin warrior 1<br>NE Small humanoid (goblinoid)<br><b>Init</b> +6; <b>Senses</b> darkvision 60 ft.; Perception –1</p><p class="divider">DEFENSE</p><p><b>AC</b> 16, touch 13, flat-footed 14<br><b>hp</b> 6 (1d10+1)<br><b>Fort</b> +3, <b>Ref</b> +2, <b>Will</b> –1</p><p class="divider">OFFENSE</p><p><b>Speed</b> 30 ft.<br><b>Melee</b> short sword +2 (1d4/19–20)<br><b>Ranged</b> short bow +4 (1d4/×3)</p><p class="divider">STATISTICS</p><p><b>Str</b> 11, <b>Dex</b> 15, <b>Con</b> 12, <b>Int</b> 10, <b>Wis</b> 9, <b>Cha</b> 6<br><b>Base Atk</b> +1; <b>CMB</b> +0; <b>CMD</b> 12<br><b>Feats</b> Improved Initiative<br><b>Skills</b> Ride +10, Stealth +10</p></div>',
      structuredJson: '{"kind":"monster","cr":"1/3"}',
      sourceBook: 'Bestiary 1',
      publisher: 'Paizo',
    });
    const actor = bestiaryBlueprintToActor(bestiary, {
      actorId: 'actor-goblin-test',
      campaignId: 'camp-1',
    });
    expect(actor.name).toBe('Goblin');
    expect(actor.size).toBe('Small');
    expect(actor.hpMax).toBe(6);
    expect(actor.ac).toEqual({ normal: 16, touch: 13, flatFooted: 14 });
    expect(actor.visionMode).toBe('darkvision');
    expect(actor.darkvisionFt).toBe(60);
    expect(actor.attacks).toHaveLength(2);
  });
});
