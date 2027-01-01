import {
  ActorSchema,
  CampaignStateSchema,
  InventoryItemSchema,
  applyCommandToState,
  createEmptyCampaignState,
} from '@aigm/domain';
import { expect, it } from 'vitest';
import { buildLiveSceneSnapshot } from './perception.js';
import { wealthByLevel } from './wealth.js';

const nowIso = '2026-01-01T00:00:00Z';
function campaign() {
  let state = createEmptyCampaignState({ id: 'test', name: 'Test', nowIso });
  const pc = (id: string) =>
    ActorSchema.parse({
      id,
      campaignId: 'test',
      name: id,
      kind: 'pc',
      level: 3,
      hpCurrent: 8,
      hpMax: 8,
      currency: { pp: 15, gp: 1 },
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    });
  state.actors.a = pc('a');
  state.items.kit = InventoryItemSchema.parse({
    id: 'kit',
    name: 'Kit',
    ownerActorId: 'a',
    valueGp: 2500,
    quantity: 2,
  });
  function run(type: string, payload: Record<string, unknown>) {
    const nextSeq = state.campaign.revision + 1;
    const id = `step-${nextSeq}`;
    state = applyCommandToState({
      state,
      nextSeq,
      eventId: id,
      nowIso,
      command: {
        commandId: id,
        opId: id,
        campaignId: 'test',
        type,
        payload,
        issuedBy: { userId: 'gm', role: 'gm', actorId: null },
        issuedAt: nowIso,
      },
    }).nextState;
    return state;
  }
  return { state, pc, run };
}

it('separates pending loot, opening assets and claimed shared money through save and level changes', () => {
  const { run } = campaign();
  const pending = run('loot.create_drop', {
    drop: {
      id: 'drop',
      campaignId: 'test',
      title: 'Treasure',
      currency: { gp: 50 },
      items: [{ id: 'gem', name: 'Gem', quantity: 2, valueGp: 250, ownerActorId: null }],
      createdAt: nowIso,
    },
  });
  expect(wealthByLevel(pending)).toMatchObject({
    unclaimedPartyGp: 550,
    characters: [{ earnedGp: 0 }],
  });
  run('loot.claim_currency', { dropId: 'drop', targetActorId: null });
  const state = CampaignStateSchema.parse(
    run('loot.claim_item', {
      dropId: 'drop',
      itemId: 'gem',
      targetOwnerActorId: 'a',
      targetContainerId: null,
    }),
  );
  const actor = state.actors.a;
  if (!actor) throw Error('PC missing');
  actor.currency = { pp: 10, gp: 53, sp: 22, cp: 2 };
  expect(buildLiveSceneSnapshot({ state }).wealthByLevel).toMatchObject({
    unclaimedPartyGp: 0,
    characters: [{ earnedGp: 554.22, shortfallGp: 2445.78 }],
  });
  expect(buildLiveSceneSnapshot({ state, includeGmSecrets: false }).wealthByLevel).toBeUndefined();
  actor.level = 4;
  expect(wealthByLevel(state).characters[0]?.shortfallGp).toBe(5445.78);
});

it('counts purchases once and divides shared copper once across PCs of different levels', () => {
  const { run, pc } = campaign();
  run('inventory.purchase_item', {
    item: { id: 'p', ownerActorId: 'a', name: 'Potion', valueGp: 50 },
  });
  run('actor.upsert', { actor: { ...pc('b'), level: 1 } });
  const state = run('inventory.purchase_item', {
    item: { id: 'q', ownerActorId: 'b', name: 'Rope', valueGp: 1 },
  });
  state.partyTreasury.cp = 101;
  expect(wealthByLevel(state).characters).toMatchObject([
    { earnedGp: 0.5, targetGp: 3000 },
    { earnedGp: 0.51, targetGp: null },
  ]);
});
