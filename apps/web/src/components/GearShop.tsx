import type { CurrencyPurse, InventoryItem } from '@aigm/domain';
import { useEffect, useState } from 'react';
import { type CompendiumSearchItem, vttApi } from '../lib/api.js';
import { Modal } from './Modal.js';

async function findGear(term: string) {
  const results = await Promise.all(
    ['equipment', 'magic-items'].map((category) => vttApi.searchCompendium(term, category, 12)),
  );
  const unique = new Map<string, CompendiumSearchItem>();
  for (const row of results.flatMap((r) => r.results))
    unique.set([row.title, row.category, row.sourceBook, row.summary].join('|'), row);
  return [...unique.values()].sort((a, b) => a.title.length - b.title.length);
}

export function ItemLore({ item }: { item: InventoryItem }) {
  const [text, setText] = useState('Looking up description…');
  useEffect(() => {
    if (!item.identified) return;
    let live = true;
    async function load() {
      const spell = /^(?:wand|scroll|potion) of (.+)$/i.exec(item.name)?.[1];
      const term = spell ?? item.name.replace(/^(bag of holding) (?:iv|i{1,3})$/i, '$1');
      const words = (value: string) =>
        value
          .toLowerCase()
          .replace(/['’]/g, '')
          .split(/[^a-z0-9]+/)
          .filter(Boolean)
          .sort()
          .join(' ');
      const slug =
        item.compendiumSlug ||
        (spell
          ? (await vttApi.searchCompendium(term, 'magic')).results
          : await findGear(term)
        ).find((row) => words(row.title) === words(term))?.slug;
      if (!slug) return item.notes ? '' : 'No description recorded for this item.';
      const { rule } = await vttApi.getRule(slug);
      return `${rule.cleanText}\n\n${rule.sourceBook}`;
    }
    load()
      .then((t) => {
        if (live) setText(t);
      })
      .catch(() => {
        if (live) setText('Compendium description unavailable.');
      });
    return () => {
      live = false;
    };
  }, [item.name, item.compendiumSlug, item.identified, item.notes]);
  return (
    <div className="space-y-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-slate-300">
      {item.identified ? (
        <>
          {item.notes && <p className="text-amber-100">{item.notes}</p>}
          <p>{text}</p>
        </>
      ) : (
        'Unidentified item'
      )}
    </div>
  );
}

function stats(row: CompendiumSearchItem) {
  const price = /(?:price|cost)\s*:?\s*([\d,]+(?:\.\d+)?)\s*(gp|sp|cp|pp)\b/i.exec(row.summary);
  const weight = /weight\s*:?\s*([\d,]+(?:\.\d+)?)\s*lb/i.exec(row.summary);
  const unit = price?.[2]?.toLowerCase();
  return {
    price: price?.[1]
      ? String(
          Number(price[1].replaceAll(',', '')) /
            (unit === 'cp' ? 100 : unit === 'sp' ? 10 : unit === 'pp' ? 0.1 : 1),
        )
      : '',
    weight: weight?.[1]?.replaceAll(',', '') ?? '0',
  };
}

export interface Acquisition {
  canAcquire: boolean;
  onAcquire: (item: InventoryItem, buy: boolean) => Promise<boolean>;
}

export function GearShop({
  ownerId,
  owner,
  purse,
  initialBuy,
  close,
  onAcquire,
}: {
  ownerId: string | null;
  owner: string;
  purse: CurrencyPurse;
  initialBuy: boolean;
  close: () => void;
  onAcquire: Acquisition['onAcquire'];
}) {
  const [buy, setBuy] = useState(initialBuy);
  const [term, setTerm] = useState('');
  const [rows, setRows] = useState<CompendiumSearchItem[]>([]);
  const [status, setStatus] = useState('');
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [weight, setWeight] = useState('0');
  const [qty, setQty] = useState('1');
  const [magic, setMagic] = useState(false);
  const [notes, setNotes] = useState('');
  const [slug, setSlug] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const balance = purse.pp * 1000 + purse.gp * 100 + purse.sp * 10 + purse.cp;
  const cost = Math.round(Number(price) * 100) * Number(qty);
  useEffect(() => {
    setRows([]);
    setStatus('');
    if (term.trim().length < 2) return;
    let live = true;
    setStatus('Searching…');
    const timer = setTimeout(() => {
      findGear(term.trim())
        .then((results) => {
          if (live) {
            setRows(results);
            setStatus(results.length ? '' : 'No matches. Enter a custom item below.');
          }
        })
        .catch(() => {
          if (live) setStatus('Catalog unavailable. Enter a custom item below.');
        });
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [term]);

  const item: InventoryItem = {
    id: 'preview',
    ownerActorId: ownerId,
    name: name.trim(),
    valueGp: Number(price),
    weightEachLb: Number(weight),
    quantity: Number(qty),
    isMagic: magic,
    notes,
    compendiumSlug: slug,
    identified: true,
    containerId: null,
    equippedSlot: null,
    charges: null,
    maxCharges: null,
  };
  async function save() {
    setBusy(true);
    setError('');
    try {
      if (await onAcquire({ ...item, id: `gear-${crypto.randomUUID()}` }, buy)) close();
      else setError('Could not save the item. Check the balance and try again.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal title={buy ? 'Buy gear' : 'Add gear'} onDismiss={close} busy={busy}>
      <form
        className="gear-dialog"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy && name.trim()) void save();
        }}
      >
        <div className="flex items-center justify-between">
          <h2>{buy ? 'Buy gear' : 'Add gear'}</h2>
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
        </div>
        <p className="text-slate-300">
          {owner} · {balance / 100} gp available
        </p>
        <fieldset disabled={busy} className="grid min-w-0 gap-3">
          <input
            aria-label="Search equipment and magic items"
            placeholder="Search equipment and magic items…"
            value={term}
            onChange={(e) => setTerm(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault();
            }}
          />
          {status && <p>{status}</p>}
          {rows.length > 0 && (
            <div className="max-h-44 overflow-auto">
              {rows.map((row) => (
                <button
                  type="button"
                  className="flex w-full justify-between gap-2 border-b border-slate-700 p-2 text-left hover:bg-slate-800"
                  key={row.slug}
                  onClick={() => {
                    setName(row.title);
                    setSlug(row.slug);
                    setTerm('');
                    setMagic(row.category === 'magic-items');
                    setWeight(stats(row).weight);
                    setPrice(stats(row).price);
                    setNotes('');
                  }}
                >
                  <span className={row.category === 'magic-items' ? 'text-violet-300' : ''}>
                    {row.category === 'magic-items' ? '✦ ' : ''}
                    {row.title}
                  </span>
                  <span className="shrink-0 text-amber-200">
                    {stats(row).price ? `${stats(row).price} gp` : 'Set price'}
                  </span>
                </button>
              ))}
            </div>
          )}
          <label>
            Item name
            <input
              required
              value={name}
              placeholder="Or enter a custom item"
              onChange={(e) => {
                setName(e.target.value);
                setSlug(null);
              }}
            />
          </label>
          <div className="grid grid-cols-3 gap-2">
            <label>
              Quantity
              <input
                type="number"
                min="1"
                required
                value={qty}
                onChange={(e) => setQty(e.target.value)}
              />
            </label>
            <label>
              GP each
              <input
                type="number"
                required={buy}
                min={buy ? 0.01 : 0}
                step="0.01"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
              />
            </label>
            <label>
              Lb each
              <input
                type="number"
                min="0"
                step="any"
                value={weight}
                onChange={(e) => setWeight(e.target.value)}
              />
            </label>
          </div>
          <label className="flex gap-2 text-violet-200">
            <input type="checkbox" checked={magic} onChange={(e) => setMagic(e.target.checked)} /> ✦
            Magic item
          </label>
          {slug && (
            <details>
              <summary className="cursor-pointer text-sky-200">Compendium description</summary>
              <ItemLore key={slug} item={item} />
            </details>
          )}
          <label>
            Description or notes
            <textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          <label className="flex gap-2">
            <input type="checkbox" checked={buy} onChange={(e) => setBuy(e.target.checked)} />{' '}
            Deduct cost from {owner}
          </label>
          {buy && (
            <p className={cost > balance ? 'text-rose-300' : 'text-amber-200'}>
              {cost > balance
                ? 'Insufficient funds'
                : `Remaining balance · ${(balance - cost) / 100} gp`}
            </p>
          )}
          {error && <p role="alert">{error}</p>}
          <button
            type="submit"
            className="gear-primary"
            disabled={!name.trim() || (buy && (!cost || cost > balance))}
          >
            {buy ? `Buy for ${cost / 100} gp` : 'Add to inventory'}
          </button>
        </fieldset>
      </form>
    </Modal>
  );
}
