import type { Actor, Container, CurrencyPurse, InventoryItem, LootDrop } from '@aigm/domain';
import { computeEncumbrance } from '@aigm/rules-pf1e';
import { useMemo, useState } from 'react';
import { Modal } from './Modal.js';

import { type Acquisition, GearShop, ItemLore } from './GearShop.js';
import './gear.css';

const slots: Record<string, [string, string]> = {
  weapon: ['Main hand', 'M3 21l6-6m-4-2 6 6m-4-6L17 3l4-1-1 5-10 10Z'],
  shield: ['Off hand', 'M12 2 3 6v5q0 7 9 11 9-4 9-11V6Z M12 3v18'],
  armor: ['Armor', 'M8 3q4 7 8 0l5 3-3 6v8H6v-8L3 6Z M6 14h12'],
  body: ['Body', 'M8 3q4 5 8 0l6 4-3 5-3-2 2 11H6l2-11-3 2-3-5Z'],
  head: ['Head', 'M3 15V9a9 7 0 0 1 18 0v6l-5 5v-8H8v8ZM3 10h18'],
  headband: ['Headband', 'M2 8h7l3-3 3 3h7v7h-7l-3 3-3-3H2ZM9 12l3-4 3 4-3 4Z'],
  eyes: ['Eyes', 'M2 12Q12-3 22 12 12 27 2 12ZM8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0'],
  neck: ['Neck', 'M3 3q0 10 9 11 9-1 9-11M12 14l4 4-4 4-4-4Z'],
  shoulders: ['Shoulders', 'M8 3h8l4 4 2 11-5 3-5-12-5 12-5-3L4 7Z M7 6h10'],
  chest: ['Chest', 'M7 3l5 10 5-10 4 4-3 4v10H6V11L3 7Z M12 13v8'],
  wrists: ['Wrists', 'M4 4h16l-2 16H6ZM5 8h14M6 16h12'],
  hands: ['Hands', 'M6 19l-4-8 2-2 4 4V4h3v6-8h3v8-6h3v7-4h3v9l-3 5H8Z'],
  ring: ['Ring 1', 'M7 8a8 8 0 1 0 10 0M7 5l2-3h6l2 3-5 6Z'],
  ring2: ['Ring 2', 'M7 8a8 8 0 1 0 10 0M7 5l2-3h6l2 3-5 6Z'],
  belt: ['Belt', 'M2 8h20v8H2ZM8 6h8v12H8ZM12 12h4'],
  feet: ['Feet', 'M5 3h9v10l7 3v5H4ZM5 7h9M5 18h15'],
};

interface PartyGearPanelProps extends Acquisition {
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
  const [collapsedContainers, setCollapsedContainers] = useState<Record<string, boolean>>({});
  const [removing, setRemoving] = useState<InventoryItem | null>(null);
  const [pending, setPending] = useState<string | null>(null);

  function toggleContainer(containerId: string) {
    setCollapsedContainers((prev) => ({ ...prev, [containerId]: !prev[containerId] }));
  }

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

  const looseItems = ownerItems.filter((i) => i.containerId === null);
  const unclaimedDrops = lootDrops.filter((d) => !d.claimed);

  const [shop, setShop] = useState<'buy' | 'add' | null>(null);
  const [detailId, setDetailId] = useState('');
  const [picker, setPicker] = useState('');
  const detail = items.find((i) => i.id === detailId);
  const carried = items.filter((i) => activeOwner && i.ownerActorId === activeOwner.id);
  const worn = carried.filter((i) => i.equippedSlot);
  const empty = Object.keys(slots).filter((key) => !worn.some((i) => i.equippedSlot === key));
  const [showEmpty, setShowEmpty] = useState(false);
  const label = (key: string) => slots[key]?.[0] ?? key;
  const slotTile = (key: string, item?: InventoryItem) => (
    <button
      type="button"
      key={item?.id ?? key}
      title={`${label(key)} · ${item?.name ?? 'Choose an item'}`}
      className={`gear-slot ${!item ? 'empty' : item.isMagic ? 'magic' : ''}`}
      onClick={() => (item ? setDetailId(item.id) : setPicker(key))}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
        strokeLinecap="round"
      >
        <path d={slots[key]?.[1] ?? 'M12 2 3 12l9 10 9-10Z'} />
      </svg>
      <span className="min-w-0">
        <span className="gear-caption block">{label(key)}</span>
        <span className="block truncate">
          {item ? (item.isMagic ? '✦ ' : '') + item.name : '+ Equip'}
        </span>
      </span>
    </button>
  );

  const renderItemRow = (item: InventoryItem) => {
    const updated = updatedEntityIds.has(item.id);
    return (
      <div
        key={item.id}
        className={`gear-row ${item.isMagic ? 'magic ' : ''}${updated ? 'updated' : ''}`}
        onMouseEnter={() => updated && onAcknowledge(item.id)}
      >
        <button
          type="button"
          onClick={() => setDetailId(item.id)}
          title={`${item.name} · View details`}
          className="min-w-0 flex-1 px-1 text-left"
        >
          <span className="block truncate font-medium">
            {item.isMagic && <span aria-label="Magic item">✦ </span>}
            {item.name}
          </span>
          <span className="block truncate text-[10px] text-slate-400">
            {item.equippedSlot && `${label(item.equippedSlot)} · `}
            {Number((item.weightEachLb * item.quantity).toFixed(3))} lb
            {item.charges !== null && ` · ${item.charges} charges`}
            {!item.identified && ' · Unidentified'}
            {updated && ' · Updated'}
          </span>
        </button>
        <button
          type="button"
          className="step"
          aria-label={`Decrease ${item.name}`}
          disabled={pending !== null || !item.quantity}
          onClick={() => void changeQuantity(item, -1)}
        >
          −
        </button>
        <output aria-label={`Quantity of ${item.name}`} className="min-w-5 text-center font-mono">
          {item.quantity}
        </output>
        <button
          type="button"
          className="step"
          aria-label={`Increase ${item.name}`}
          disabled={pending !== null}
          onClick={() => void changeQuantity(item, 1)}
        >
          +
        </button>
        <button
          type="button"
          className="h-7 w-6 text-slate-400"
          aria-label={`Manage ${item.name}`}
          onClick={() => setDetailId(item.id)}
        >
          •••
        </button>
      </div>
    );
  };
  return (
    <div className="flex flex-col gap-2.5 text-xs">
      {shop && (
        <GearShop
          owner={activeOwner?.name ?? 'Party stash'}
          ownerId={activeOwner?.id ?? null}
          purse={activeOwner?.currency ?? partyTreasury}
          initialBuy={shop === 'buy'}
          onAcquire={props.onAcquire}
          close={() => setShop(null)}
        />
      )}
      {picker && (
        <Modal title={`Equip · ${label(picker)}`} onDismiss={() => setPicker('')}>
          <div className="gear-dialog">
            <div className="flex justify-between">
              <h2>{label(picker)}</h2>
              <button type="button" onClick={() => setPicker('')}>
                Cancel
              </button>
            </div>
            <p>Choose an item to equip</p>
            {carried
              .filter((i) => !i.equippedSlot && i.quantity > 0)
              .map((i) => (
                <button
                  type="button"
                  key={i.id}
                  className={`gear-secondary text-left ${i.isMagic ? '!text-violet-200' : ''}`}
                  onClick={() => {
                    onEquipItem(i.id, picker);
                    setPicker('');
                  }}
                >
                  {i.isMagic ? '✦ ' : ''}
                  {i.name}
                </button>
              ))}
            {!carried.some((i) => !i.equippedSlot && i.quantity > 0) && (
              <p>No unequipped gear available.</p>
            )}
          </div>
        </Modal>
      )}
      {detail && (
        <Modal title={detail.name} onDismiss={() => setDetailId('')}>
          <div className="gear-dialog">
            <div className="flex items-start justify-between gap-2">
              <h2 className={detail.isMagic ? 'text-violet-200' : ''}>
                {detail.isMagic ? '✦ ' : ''}
                {detail.name}
              </h2>
              <button type="button" onClick={() => setDetailId('')}>
                Close
              </button>
            </div>
            <div className="flex flex-wrap gap-2 text-amber-200">
              {detail.isMagic && <span className="text-violet-300">Magic item ·</span>} Qty{' '}
              {detail.quantity} · {detail.weightEachLb} lb each · {detail.valueGp} gp each
              {detail.charges !== null && (
                <span>
                  {' '}
                  · {detail.charges}
                  {detail.maxCharges ? `/${detail.maxCharges}` : ''} charges
                </span>
              )}
            </div>
            {detail.ownerActorId && (
              <label>
                Equipment slot
                <select
                  value={detail.equippedSlot ?? ''}
                  onChange={(e) => {
                    if (e.target.value) onEquipItem(detail.id, e.target.value);
                    else onUnequipItem(detail.id);
                  }}
                >
                  <option value="">Unequipped</option>
                  {detail.equippedSlot && !slots[detail.equippedSlot] && (
                    <option value={detail.equippedSlot}>{detail.equippedSlot}</option>
                  )}
                  {Object.keys(slots).map((key) => {
                    const other = worn.find((i) => i.id !== detail.id && i.equippedSlot === key);
                    return (
                      <option key={key} value={key} disabled={!!other}>
                        {label(key)}
                        {other ? ` · ${other.name}` : ''}
                      </option>
                    );
                  })}
                </select>
              </label>
            )}
            <label>
              Move to
              <select
                aria-label={`Move ${detail.name}`}
                value={`${detail.ownerActorId ?? 'stash'}::${detail.containerId ?? ''}`}
                onChange={(e) => {
                  const dest = destinationOptions.find((d) => d.key === e.target.value);
                  if (dest) {
                    onTransferItem(detail.id, dest.ownerId, dest.containerId);
                    setDetailId('');
                  }
                }}
              >
                {destinationOptions.map((d) => (
                  <option key={d.key} value={d.key}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-center gap-2">
              {detail.equippedSlot && (
                <button
                  type="button"
                  className="gear-secondary"
                  onClick={() => onUnequipItem(detail.id)}
                >
                  Unequip
                </button>
              )}
              {(detail.charges !== null || /potion|scroll|ration|alchemist/i.test(detail.name)) && (
                <button
                  type="button"
                  className="gear-primary"
                  onClick={() => {
                    onConsumeItem(detail.id);
                    setDetailId('');
                  }}
                >
                  Use
                </button>
              )}
              <button
                type="button"
                className="ml-auto p-2 text-rose-300"
                aria-label={`Remove ${detail.name}`}
                onClick={() => {
                  setDetailId('');
                  setRemoving(detail);
                }}
              >
                Remove
              </button>
            </div>
            <div className="gear-caption border-t border-slate-700 pt-3">Description</div>
            <ItemLore key={detail.id} item={detail} />
          </div>
        </Modal>
      )}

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

      {props.canAcquire && (
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="gear-primary" onClick={() => setShop('buy')}>
            Buy gear
          </button>
          <button type="button" className="gear-secondary" onClick={() => setShop('add')}>
            + Add item
          </button>
        </div>
      )}
      {activeOwner && (
        <section aria-label="Equipment slots">
          <div className="mb-1 flex items-center justify-between">
            <h3 className="gear-caption">Equipment slots · {worn.length} equipped</h3>
            {!!worn.length && (
              <button
                type="button"
                className="p-1 text-[11px] text-sky-300"
                aria-expanded={showEmpty}
                onClick={() => setShowEmpty(!showEmpty)}
              >
                {showEmpty ? 'Hide empty' : `Show empty (${empty.length})`}
              </button>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1">
            {worn.map((i) => slotTile(i.equippedSlot ?? 'worn', i))}
            {(showEmpty || !worn.length) && empty.map((key) => slotTile(key))}
          </div>
        </section>
      )}
      {/* Item Search */}
      <input
        type="text"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Filter gear, potions, wands..."
        className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 placeholder:text-slate-500"
      />

      {/* Containers */}
      {ownerContainers.map((cont) => {
        const contItems = ownerItems.filter((i) => i.containerId === cont.id);
        const insideWeight = contItems.reduce((s, i) => s + i.weightEachLb * i.quantity, 0);
        const isSearching = search.trim().length > 0;
        const collapsed =
          Boolean(collapsedContainers[cont.id]) && !(isSearching && contItems.length > 0);
        return (
          <div
            key={cont.id}
            className="flex flex-col gap-1.5 rounded-lg border border-slate-800 bg-slate-900/50 p-2"
          >
            <button
              type="button"
              aria-expanded={!collapsed}
              onClick={() => toggleContainer(cont.id)}
              className="flex w-full cursor-pointer items-center justify-between gap-2 text-left transition hover:opacity-90"
            >
              <span className="min-w-0 truncate font-semibold text-sky-200">
                {cont.name}
                <span className="ml-1.5 font-normal text-[10px] text-slate-400">
                  ({contItems.length})
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-slate-400">
                {insideWeight.toFixed(1)} lb inside
                {cont.ignoresContentWeight ? ' (0 lb carried!)' : ''}
              </span>
            </button>
            {!collapsed &&
              (contItems.length === 0 ? (
                <div className="text-[10px] italic text-slate-500">Empty container</div>
              ) : (
                contItems.map(renderItemRow)
              ))}
          </div>
        );
      })}

      {/* Loose Carried / Stash Items */}
      <div className="flex flex-col gap-1">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
          {activeOwner ? `Inventory (${looseItems.length})` : `Stash Items (${looseItems.length})`}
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
