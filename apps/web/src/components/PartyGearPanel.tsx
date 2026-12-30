import type { Actor, Container, CurrencyPurse, InventoryItem, LootDrop } from '@aigm/domain';
import { computeEncumbrance } from '@aigm/rules-pf1e';
import { useMemo, useState } from 'react';
import { Modal } from './Modal.js';

interface PartyGearPanelProps {
  readonly actors: readonly Actor[];
  readonly containers: readonly Container[];
  readonly items: readonly InventoryItem[];
  readonly lootDrops: readonly LootDrop[];
  readonly partyTreasury: CurrencyPurse;
  readonly updatedEntityIds: ReadonlySet<string>;
  readonly onEquipItem: (itemId: string, slot: string) => void;
  readonly onUnequipItem: (itemId: string) => void;
  readonly onTransferItem: (
    itemId: string,
    targetOwnerActorId: string | null,
    targetContainerId: string | null,
  ) => void;
  readonly onConsumeItem: (itemId: string) => void;
  readonly onAdjustQuantity: (itemId: string, delta: 1 | -1) => Promise<boolean>;
  readonly onRemoveItem: (itemId: string, expectedQuantity: number) => Promise<boolean>;
  readonly onClaimLootItem: (
    dropId: string,
    itemId: string,
    targetOwnerActorId: string | null,
    targetContainerId: string | null,
  ) => void;
  readonly onClaimLootCurrency: (dropId: string, targetActorId: string | null) => void;
  readonly onIdentifyLootItem: (actorId: string, item: InventoryItem) => void;
  readonly onAcknowledge: (entityId: string) => void;
}

function formatCoins(purse: CurrencyPurse): string {
  const parts: string[] = [];
  if (purse.pp > 0) parts.push(`${purse.pp} pp`);
  if (purse.gp > 0) parts.push(`${purse.gp} gp`);
  if (purse.sp > 0) parts.push(`${purse.sp} sp`);
  if (purse.cp > 0) parts.push(`${purse.cp} cp`);
  return parts.length > 0 ? parts.join(', ') : '0 gp';
}

export function PartyGearPanel(props: PartyGearPanelProps) {
  const {
    actors,
    containers,
    items,
    lootDrops,
    partyTreasury,
    updatedEntityIds,
    onEquipItem,
    onUnequipItem,
    onTransferItem,
    onConsumeItem,
    onClaimLootItem,
    onClaimLootCurrency,
    onIdentifyLootItem,
    onAcknowledge,
  } = props;

  const partyActors = useMemo(
    () => actors.filter((a) => ['pc', 'companion', 'minion', 'undead'].includes(a.kind)),
    [actors],
  );
  const primaryPc = partyActors.find((a) => a.kind === 'pc') ?? partyActors[0] ?? null;

  const [selectedOwnerId, setSelectedOwnerId] = useState<string>(primaryPc?.id ?? 'PARTY_STASH');
  const [search, setSearch] = useState('');
  const [removing, setRemoving] = useState<InventoryItem | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  async function changeQuantity(item: InventoryItem, delta: 1 | -1) {
    if (delta === -1 && item.quantity === 1) {
      setRemoving(item);
      return;
    }
    setPending(item.id);
    try {
      await props.onAdjustQuantity(item.id, delta);
    } finally {
      setPending(null);
    }
  }

  async function removeStack() {
    if (!removing) return;
    setPending(removing.id);
    try {
      await props.onRemoveItem(removing.id, removing.quantity);
    } finally {
      setRemoving(null);
      setPending(null);
    }
  }

  const effectiveOwnerId =
    selectedOwnerId === 'PARTY_STASH' || partyActors.some((a) => a.id === selectedOwnerId)
      ? selectedOwnerId
      : (primaryPc?.id ?? 'PARTY_STASH');

  const activeOwner =
    effectiveOwnerId === 'PARTY_STASH'
      ? null
      : (partyActors.find((a) => a.id === effectiveOwnerId) ?? null);

  const activeEncumbrance = useMemo(
    () => (activeOwner ? computeEncumbrance({ actor: activeOwner, containers, items }) : null),
    [activeOwner, containers, items],
  );

  // Build destination choices for Transfer / Loot Claim dropdowns
  const destinationOptions = useMemo(() => {
    const opts: Array<{
      label: string;
      ownerId: string | null;
      containerId: string | null;
      key: string;
    }> = [{ label: 'Shared Party Stash', ownerId: null, containerId: null, key: 'stash::' }];
    for (const a of partyActors) {
      opts.push({
        label: `${a.name} (Carried)`,
        ownerId: a.id,
        containerId: null,
        key: `${a.id}::`,
      });
      const actorContainers = containers.filter((c) => c.ownerActorId === a.id);
      for (const c of actorContainers) {
        opts.push({
          label: `${a.name} → ${c.name}${c.ignoresContentWeight ? ' [0 lb]' : ''}`,
          ownerId: a.id,
          containerId: c.id,
          key: `${a.id}::${c.id}`,
        });
      }
    }
    return opts;
  }, [partyActors, containers]);

  const ownerItems = useMemo(() => {
    const targetOwner = effectiveOwnerId === 'PARTY_STASH' ? null : effectiveOwnerId;
    return items.filter((item) => {
      if (item.ownerActorId !== targetOwner) return false;
      if (search.trim() && !item.name.toLowerCase().includes(search.trim().toLowerCase())) {
        return false;
      }
      return true;
    });
  }, [items, effectiveOwnerId, search]);

  const ownerContainers = useMemo(() => {
    const targetOwner = effectiveOwnerId === 'PARTY_STASH' ? null : effectiveOwnerId;
    return containers.filter((c) => c.ownerActorId === targetOwner);
  }, [containers, effectiveOwnerId]);

  const equippedItems = ownerItems.filter((i) => i.equippedSlot !== null);
  const looseItems = ownerItems.filter((i) => i.equippedSlot === null && i.containerId === null);
  const unclaimedDrops = lootDrops.filter((d) => !d.claimed);

  const renderItemRow = (item: InventoryItem) => {
    const isUpdated = updatedEntityIds.has(item.id);
    const currentDestKey = `${item.ownerActorId ?? 'stash'}::${item.containerId ?? ''}`;
    const isConsumable =
      item.charges !== null ||
      item.name.toLowerCase().includes('potion') ||
      item.name.toLowerCase().includes('scroll') ||
      item.name.toLowerCase().includes('ration') ||
      item.name.toLowerCase().includes('alchemist');

    return (
      <div
        key={item.id}
        onMouseEnter={() => isUpdated && onAcknowledge(item.id)}
        className={`flex flex-col gap-1.5 rounded-md border p-2 ${
          isUpdated ? 'border-sky-500/60 bg-sky-950/20' : 'border-slate-800/80 bg-slate-950/60'
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate font-medium text-slate-100">
              {item.name}
              {item.charges !== null && (
                <span className="ml-1 rounded bg-purple-900/60 px-1 py-0.5 text-[10px] text-purple-200">
                  {item.charges}
                  {item.maxCharges ? `/${item.maxCharges}` : ''} chg
                </span>
              )}
              {isUpdated && (
                <span className="ml-1 rounded bg-sky-500/20 px-1 py-0.5 text-[9px] font-bold text-sky-300">
                  UPDATED
                </span>
              )}
            </div>
            <div className="text-[10px] text-slate-400">
              {(item.weightEachLb * item.quantity).toFixed(1)} lb
              {item.valueGp > 0 ? ` • ${item.valueGp} gp` : ''}
              {item.equippedSlot ? ` • Equipped (${item.equippedSlot})` : ''}
              {!item.identified && ' • Unidentified'}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {item.equippedSlot ? (
              <button
                type="button"
                onClick={() => onUnequipItem(item.id)}
                className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-slate-700"
              >
                Unequip
              </button>
            ) : (
              item.ownerActorId && (
                <button
                  type="button"
                  onClick={() => onEquipItem(item.id, 'worn')}
                  className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-amber-200 hover:bg-slate-700"
                >
                  Equip
                </button>
              )
            )}
            {isConsumable && (
              <button
                type="button"
                onClick={() => onConsumeItem(item.id)}
                className="rounded bg-purple-900/60 px-1.5 py-0.5 text-[10px] text-purple-200 hover:bg-purple-800"
              >
                Use
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 text-[11px]">
          <span className="mr-1 text-slate-400">Qty</span>
          <button
            type="button"
            aria-label={`Decrease ${item.name}`}
            disabled={pending !== null || item.quantity === 0}
            onClick={() => void changeQuantity(item, -1)}
            className="size-7 rounded bg-slate-800 text-base text-slate-100 hover:bg-slate-700 disabled:opacity-40"
          >
            −
          </button>
          <output
            aria-label={`Quantity of ${item.name}`}
            className="min-w-6 text-center font-mono text-xs text-amber-200"
          >
            {item.quantity}
          </output>
          <button
            type="button"
            aria-label={`Increase ${item.name}`}
            disabled={pending !== null}
            onClick={() => void changeQuantity(item, 1)}
            className="size-7 rounded bg-slate-800 text-base text-slate-100 hover:bg-slate-700 disabled:opacity-40"
          >
            +
          </button>
          <button
            type="button"
            aria-label={`Remove ${item.name}`}
            disabled={pending !== null}
            onClick={() => setRemoving(item)}
            className="ml-auto rounded px-2 py-1.5 text-rose-300 hover:bg-rose-950 disabled:opacity-40"
          >
            Remove
          </button>
        </div>

        {/* 1-Click Transfer Selector */}
        <div className="flex items-center gap-1.5 text-[10px]">
          <span className="text-slate-500">Move to:</span>
          <select
            aria-label={`Move ${item.name}`}
            value={currentDestKey}
            onChange={(e) => {
              const found = destinationOptions.find((o) => o.key === e.target.value);
              if (found) {
                onTransferItem(item.id, found.ownerId, found.containerId);
              }
            }}
            className="min-w-0 flex-1 rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-200"
          >
            {destinationOptions.map((opt) => (
              <option key={opt.key} value={opt.key}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-2.5 text-xs">
      {/* Unclaimed Encounter Loot Drawer */}
      {removing && (
        <Modal title="Remove gear" busy={pending !== null} onDismiss={() => setRemoving(null)}>
          <div className="mx-auto max-w-sm rounded-xl border border-slate-700 bg-slate-900 p-4 text-sm text-slate-100 shadow-xl">
            <h2 className="font-semibold">
              Remove {removing.name}
              {removing.quantity > 1 ? ` ×${removing.quantity}` : ''}?
            </h2>
            <p className="mt-2 text-xs text-slate-300">
              This removes the entire entry{removing.equippedSlot ? ' and unequips it' : ''}. Any
              contents stay with their owner.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                disabled={pending !== null}
                className="rounded bg-slate-700 px-3 py-1.5"
                onClick={() => setRemoving(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={pending !== null}
                className="rounded bg-rose-700 px-3 py-1.5"
                onClick={() => void removeStack()}
              >
                Remove
              </button>
            </div>
          </div>
        </Modal>
      )}
      {unclaimedDrops.length > 0 && (
        <div className="rounded-lg border border-amber-500/50 bg-amber-950/20 p-2.5">
          <div className="mb-1.5 flex items-center justify-between">
            <span className="font-bold text-amber-300">
              Encounter Loot ({unclaimedDrops.length})
            </span>
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-bold text-amber-200">
              CLAIMABLE
            </span>
          </div>

          {unclaimedDrops.map((drop) => (
            <div
              key={drop.id}
              onMouseEnter={() => onAcknowledge(drop.id)}
              className="mt-1.5 flex flex-col gap-1.5 rounded border border-amber-500/30 bg-slate-950/70 p-2"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-100">{drop.title}</span>
                {(drop.currency.pp > 0 ||
                  drop.currency.gp > 0 ||
                  drop.currency.sp > 0 ||
                  drop.currency.cp > 0) && (
                  <button
                    type="button"
                    onClick={() => onClaimLootCurrency(drop.id, null)}
                    className="rounded bg-amber-500/80 px-2 py-0.5 text-[10px] font-bold text-slate-950 hover:bg-amber-400"
                  >
                    Claim {formatCoins(drop.currency)}
                  </button>
                )}
              </div>

              {drop.items.map((lootItem) => (
                <div
                  key={lootItem.id}
                  className="flex flex-wrap items-center justify-between gap-1 rounded bg-slate-900/90 px-2 py-1"
                >
                  <div>
                    <div className="font-medium text-slate-100">
                      {lootItem.identified ? lootItem.name : 'Unidentified Magic Item'}
                      {lootItem.quantity > 1 ? ` ×${lootItem.quantity}` : ''}
                    </div>
                    <div className="text-[10px] text-slate-400">
                      {lootItem.identified ? `${lootItem.valueGp} gp` : 'Needs Spellcraft check'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    {!lootItem.identified && primaryPc && (
                      <button
                        type="button"
                        onClick={() => onIdentifyLootItem(primaryPc.id, lootItem)}
                        className="rounded bg-purple-700/80 px-1.5 py-0.5 text-[10px] text-purple-100 hover:bg-purple-600"
                      >
                        Identify
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onClaimLootItem(drop.id, lootItem.id, primaryPc?.id ?? null, null)
                      }
                      className="rounded bg-emerald-600/80 px-1.5 py-0.5 text-[10px] font-semibold text-white hover:bg-emerald-500"
                    >
                      Claim → {primaryPc ? primaryPc.name.split(' ')[0] : 'Stash'}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {/* Owner Switcher + Treasury Bar */}
      <div className="flex flex-wrap gap-1">
        {partyActors.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => setSelectedOwnerId(a.id)}
            className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
              effectiveOwnerId === a.id
                ? 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-400/60'
                : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {a.name.split(',')[0]}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setSelectedOwnerId('PARTY_STASH')}
          className={`rounded-md px-2 py-1 text-[11px] font-medium transition ${
            effectiveOwnerId === 'PARTY_STASH'
              ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/60'
              : 'bg-slate-800/80 text-slate-300 hover:bg-slate-800'
          }`}
        >
          Party Stash
        </button>
      </div>

      {/* Purse & Encumbrance Bar */}
      <div className="rounded-lg border border-slate-800 bg-slate-900/80 p-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-slate-400">
            {activeOwner ? `${activeOwner.name} Purse:` : 'Shared Party Treasury:'}
          </span>
          <span className="font-mono font-semibold text-amber-300">
            {formatCoins(activeOwner ? activeOwner.currency : partyTreasury)}
          </span>
        </div>

        {activeEncumbrance && (
          <div className="mt-1.5">
            <div className="flex items-center justify-between text-[10px] text-slate-300">
              <span>
                Carried: <strong>{activeEncumbrance.carriedWeightLb} lb</strong> / Light{' '}
                {activeEncumbrance.lightMaxLb} / Heavy {activeEncumbrance.heavyMaxLb} lb
              </span>
              <span className="uppercase text-emerald-300">{activeEncumbrance.loadCategory}</span>
            </div>
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full transition-all ${
                  activeEncumbrance.loadCategory === 'light'
                    ? 'bg-emerald-500'
                    : activeEncumbrance.loadCategory === 'medium'
                      ? 'bg-amber-500'
                      : 'bg-rose-500'
                }`}
                style={{
                  width: `${Math.min(
                    100,
                    (activeEncumbrance.carriedWeightLb /
                      Math.max(1, activeEncumbrance.heavyMaxLb)) *
                      100,
                  )}%`,
                }}
              />
            </div>
            {activeEncumbrance.ignoredContainerWeightLb > 0 && (
              <div className="mt-1 text-[10px] text-sky-300">
                Bag of Holding ignoring {activeEncumbrance.ignoredContainerWeightLb} lb of contents
              </div>
            )}
          </div>
        )}
      </div>

      {/* Item Search */}
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Filter gear, potions, wands..."
        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500"
      />

      {/* Equipped Gear */}
      {equippedItems.length > 0 && (
        <div className="flex flex-col gap-1">
          <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-300">
            Equipped ({equippedItems.length})
          </div>
          {equippedItems.map(renderItemRow)}
        </div>
      )}

      {/* Containers */}
      {ownerContainers.map((cont) => {
        const contItems = ownerItems.filter((i) => i.containerId === cont.id);
        const insideWeight = contItems.reduce((s, i) => s + i.weightEachLb * i.quantity, 0);
        return (
          <div
            key={cont.id}
            className="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-900/50 p-2"
          >
            <div className="flex items-center justify-between">
              <span className="font-semibold text-sky-200">{cont.name}</span>
              <span className="text-[10px] text-slate-400">
                {insideWeight.toFixed(1)} lb inside
                {cont.ignoresContentWeight ? ' (0 lb carried!)' : ''}
              </span>
            </div>
            {contItems.length === 0 ? (
              <div className="text-[10px] italic text-slate-500">Empty container</div>
            ) : (
              contItems.map(renderItemRow)
            )}
          </div>
        );
      })}

      {/* Loose Carried / Stash Items */}
      <div className="flex flex-col gap-1">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
          {activeOwner
            ? `Loose Carried (${looseItems.length})`
            : `Stash Items (${looseItems.length})`}
        </div>
        {looseItems.length === 0 ? (
          <p className="text-[11px] italic text-slate-500">No items here.</p>
        ) : (
          looseItems.map(renderItemRow)
        )}
      </div>
    </div>
  );
}
