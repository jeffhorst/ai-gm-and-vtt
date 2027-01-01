import type { CurrencyPurse } from './entities.js';
import type { CampaignState } from './state.js';

// Character imports and equipment setup can span several commands before play.
export const wealthTriggers = [
  'rules.record_roll',
  'combat.start',
  'inventory.command',
  'inventory.purchase_item',
  'loot.create_drop',
  'loot.claim_item',
  'loot.claim_currency',
  'actor.consume_spell_slot',
];

export function purseCp(purse: CurrencyPurse) {
  return purse.pp * 1000 + purse.gp * 100 + purse.sp * 10 + purse.cp;
}

export function captureOpeningWealth(state: CampaignState, opening = state) {
  state.wealthBaseline ??= { coinsCp: {}, quantities: {} };
  const baseline = state.wealthBaseline;
  const newOwners = new Set<string | null>();
  if (baseline.treasuryCp === undefined) {
    baseline.treasuryCp = purseCp(opening.partyTreasury);
    newOwners.add(null);
  }
  for (const actor of Object.values(opening.actors)) {
    if (actor.kind !== 'pc' || baseline.coinsCp[actor.id] !== undefined) continue;
    newOwners.add(actor.id);
    for (const follower of Object.values(opening.actors)) {
      if (follower.ownerActorId === actor.id && follower.kind !== 'pc') newOwners.add(follower.id);
    }
  }
  for (const id of newOwners) {
    const actor = id === null ? undefined : opening.actors[id];
    if (actor) baseline.coinsCp[actor.id] = purseCp(actor.currency);
  }
  if (!newOwners.size) return;
  for (const item of Object.values(opening.items)) {
    if (newOwners.has(item.ownerActorId)) baseline.quantities[item.id] ??= item.quantity;
  }
}
