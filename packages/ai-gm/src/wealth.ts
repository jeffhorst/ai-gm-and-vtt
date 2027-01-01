import { type CampaignState, type InventoryItem, purseCp } from '@aigm/domain';

// PF1e Core Rulebook, Table 12–4, Character Wealth by Level. Level 1 uses class funds.
const targets: Record<number, number> = {
  2: 1000,
  3: 3000,
  4: 6000,
  5: 10500,
  6: 16000,
  7: 23500,
  8: 33000,
  9: 46000,
  10: 62000,
  11: 82000,
  12: 108000,
  13: 140000,
  14: 185000,
  15: 240000,
  16: 315000,
  17: 410000,
  18: 530000,
  19: 685000,
  20: 880000,
};

function valueCp(item: InventoryItem, excluded = 0) {
  return Math.round(item.valueGp * 100 * Math.max(0, item.quantity - excluded));
}

export function wealthByLevel(state: CampaignState) {
  const start = state.wealthBaseline;
  const actors = Object.values(state.actors);
  const pcs = actors.filter((a) => a.kind === 'pc').sort((a, b) => a.id.localeCompare(b.id));
  const balances = new Map<string | null, number>();
  balances.set(
    null,
    purseCp(state.partyTreasury) - (start?.treasuryCp ?? purseCp(state.partyTreasury)),
  );
  for (const actor of actors) {
    const opening = start?.coinsCp[actor.id];
    balances.set(
      actor.id,
      purseCp(actor.currency) - (opening ?? (actor.kind === 'pc' ? purseCp(actor.currency) : 0)),
    );
  }
  for (const item of Object.values(state.items)) {
    const owner = item.ownerActorId;
    balances.set(owner, (balances.get(owner) ?? 0) + valueCp(item, start?.quantities[item.id]));
  }
  const shared = balances.get(null) ?? 0;
  const pending = Object.values(state.lootDrops)
    .filter((d) => !d.claimed && d.visibility === 'party')
    .reduce((sum, d) => sum + purseCp(d.currency) + d.items.reduce((n, i) => n + valueCp(i), 0), 0);
  return {
    sharedGp: shared / 100,
    unclaimedPartyGp: pending / 100,
    characters: pcs.map((pc, index) => {
      const targetGp = targets[pc.level] ?? null;
      const personal = actors
        .filter((a) => a.id === pc.id || (a.kind !== 'pc' && a.ownerActorId === pc.id))
        .reduce((sum, a) => sum + (balances.get(a.id) ?? 0), 0);
      // Split for planning only, distributing odd copper once without moving funds.
      const share =
        Math.floor((shared * (index + 1)) / pcs.length) - Math.floor((shared * index) / pcs.length);
      const ready = !start?.needsReview && start?.coinsCp[pc.id] !== undefined;
      const earned = personal + share;
      return {
        actorId: pc.id,
        level: pc.level,
        targetGp,
        baseline: start?.needsReview
          ? 'review restored opening assets'
          : ready
            ? 'recorded'
            : 'setup',
        sharedPortionGp: share / 100,
        earnedGp: ready ? earned / 100 : null,
        shortfallGp: ready && targetGp !== null ? Math.max(0, targetGp * 100 - earned) / 100 : null,
      };
    }),
  };
}
