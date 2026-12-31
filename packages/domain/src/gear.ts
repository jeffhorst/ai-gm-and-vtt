import { type CurrencyPurse, type InventoryItem, InventoryItemSchema } from './entities.js';
import type { CommandEnvelope } from './events.js';
import type { CampaignState } from './state.js';
import { controlsActor } from './visibility.js';

export const gearCommandPattern =
  /^\/?(coin|pay|give|buy|sell|transfer|equip|unequip|consume|remove|store)(?:\s|$)/i;
const rates = { cp: 1, sp: 10, gp: 100, pp: 1000 };
type Coin = keyof typeof rates;
const coins = Object.keys(rates) as Coin[];

function positive(n: number) {
  if (!Number.isSafeInteger(n) || n <= 0) throw new Error('Expected a positive whole amount.');
  return n;
}

function money(text: string) {
  const match = /^(\d+)(pp|gp|sp|cp)$/i.exec(text);
  if (!match) throw new Error('Use whole coins like 5gp or 12sp.');
  const coin = (match[2] ?? '').toLowerCase() as Coin;
  const count = positive(Number(match[1]));
  return { coin, count, copper: positive(count * rates[coin]) };
}

export function spendCopper(purse: CurrencyPurse, cost: number) {
  let due = positive(cost);
  // Spend smaller denominations first and return change.
  for (const coin of coins) {
    const value = rates[coin];
    const take = Math.min(purse[coin], Math.ceil(due / value));
    purse[coin] -= take;
    due -= take * value;
    if (due <= 0) break;
  }
  if (due > 0) throw new Error('Insufficient funds.');
  purse.gp += Math.floor(-due / 100);
  purse.sp += Math.floor(-due / 10) % 10;
  purse.cp += -due % 10;
}

function findNamed<T extends { id: string; name: string }>(
  values: T[],
  key: string,
  label: string,
  short = false,
): T {
  const id = values.find((v) => v.id === key);
  if (id) return id;
  const name = key.toLowerCase();
  let hits = values.filter((v) => v.name.toLowerCase() === name);
  if (short && !hits.length)
    hits = values.filter((v) => v.name.toLowerCase().startsWith(`${name} `));
  if (hits.length !== 1)
    throw new Error(
      hits.length ? `Ambiguous ${label}. Use an ID.` : `No accessible ${label} named ${key}.`,
    );
  return hits[0] as T;
}

function tokenize(line: string) {
  const tokens: string[] = [];
  const part = /(?:^|\s+)(?:"([^"]+)"|([^"\s]+))/gy;
  while (part.lastIndex < line.length) {
    const match = part.exec(line);
    if (!match) throw new Error('Check quotes and spaces in the gear command.');
    const token = (match[1] ?? match[2] ?? '').trim();
    if (!token) throw new Error('Empty argument.');
    tokens.push(token);
  }
  return tokens;
}

type Edit = (type: string, payload: Record<string, unknown>) => string;
export function runGearLine(
  state: CampaignState,
  issued: CommandEnvelope['issuedBy'],
  line: string,
  id: string,
  edit: Edit,
) {
  const args = tokenize(line.trim());
  function next() {
    const arg = args.shift();
    if (!arg) throw new Error('Missing argument. See Gear commands in Table Chat.');
    return arg;
  }
  const verb = next().toLowerCase().replace(/^\//, '');
  const viewer = {
    ...issued,
    actorIds: issued.actorIds ?? (issued.actorId ? [issued.actorId] : []),
  };
  function owner() {
    const key = next();
    if (key.toLowerCase() === 'party')
      return { id: null, name: 'Party', currency: state.partyTreasury };
    return findNamed(
      Object.values(state.actors).filter(
        (a) => a.visibility === 'party' && controlsActor(state, viewer, a.id),
      ),
      key.toLowerCase() === 'me' && issued.actorId ? issued.actorId : key,
      'character',
      true,
    );
  }
  const source = owner();
  const purse = source.currency;
  const items = Object.values(state.items).filter((i) => i.ownerActorId === source.id);
  function quantity() {
    if (!args.length) return 1;
    const arg = next();
    if (!/^\d+$/.test(arg)) throw new Error('Use a whole quantity.');
    return positive(Number(arg));
  }
  function finish(summary: string) {
    if (args.length) throw new Error('Unexpected arguments. Quote multiword names.');
    return `${source.name} · ${summary}`;
  }
  function exchange(target: CurrencyPurse, text: string, count: number, debit: boolean) {
    const price = money(text);
    const total = positive(price.count * count);
    const copper = positive(price.copper * count);
    if (debit) spendCopper(target, copper);
    else target[price.coin] = positive(target[price.coin] + total);
    return total + price.coin;
  }
  if (verb === 'coin') {
    const amount = next();
    if (!/^[+-]/.test(amount)) throw new Error('Use + or - before the amount.');
    exchange(purse, amount.slice(1), 1, amount.startsWith('-'));
    return finish(
      `${amount} → ${[...coins]
        .reverse()
        .map((c) => purse[c] + c)
        .join(' ')}`,
    );
  }
  if (verb === 'pay') {
    const dest = owner();
    if (dest.id === source.id) throw new Error('Choose a different recipient.');
    const amount = next();
    exchange(purse, amount, 1, true);
    exchange(dest.currency, amount, 1, false);
    return finish(`Paid ${dest.name} ${amount}`);
  }
  if (verb === 'give' || verb === 'buy') {
    const name = next();
    const price = verb === 'buy' ? next() : null;
    const count = args.length && /^\d+$/.test(args[0] ?? '') ? quantity() : 1;
    const fields: Record<string, unknown> = {};
    for (const opt of args.splice(0)) {
      if (opt === 'magic') {
        fields.isMagic = true;
        continue;
      }
      const [key, value, ...extra] = opt.split('=');
      if (
        extra.length ||
        !value ||
        !/^(?:\d+\.?\d*|\.\d+)$/.test(value) ||
        !Number.isFinite(Number(value)) ||
        Number(value) * count > Number.MAX_SAFE_INTEGER
      )
        throw new Error('Use lb=1, gp=5 or charges=3.');
      if (key === 'lb') fields.weightEachLb = Number(value);
      else if (key === 'gp' && !price) fields.valueGp = Number(value);
      else if (key === 'charges') fields.charges = fields.maxCharges = positive(Number(value));
      else throw new Error(`Unknown gear option ${key}`);
    }
    const total = price ? exchange(purse, price, count, true) : null;
    const item = InventoryItemSchema.parse({
      id,
      name,
      ownerActorId: source.id,
      quantity: count,
      ...fields,
      ...(price ? { valueGp: money(price).copper / 100 } : {}),
    });
    const stack = items.find((i) => sameStack(i, item));
    if (stack) stack.quantity = positive(stack.quantity + count);
    else {
      if (state.items[id]) throw new Error('Item ID already exists.');
      state.items[id] = item;
    }
    return finish(
      `${(total ? 'Bought ' : 'Added ') + count} × ${name}${total ? ` for ${total}` : ''}`,
    );
  }
  const dest = verb === 'transfer' ? owner() : source;
  const item = findNamed(items, next(), 'item');
  const itemId = item.id;
  switch (verb) {
    case 'equip':
      if (source.id === null || !item.quantity)
        throw new Error('Equip an available item on a character.');
      return finish(edit('inventory.equip_item', { itemId, equippedSlot: args.shift() ?? 'worn' }));
    case 'unequip':
      return finish(edit('inventory.unequip_item', { itemId }));
    case 'consume': {
      const amount = quantity();
      if (!item.quantity) throw new Error('Empty stack.');
      if (item.charges === null && amount === item.quantity) {
        edit('inventory.remove_item', { itemId, expectedQuantity: item.quantity });
        return finish(`Consumed ${amount} × ${item.name}`);
      }
      if (item.charges === null) {
        if (amount > item.quantity) throw new Error('Not enough items.');
        setGearQuantity(state, item, item.quantity - amount);
        return finish(`Consumed ${amount} × ${item.name}`);
      }
      return finish(edit('inventory.consume_item', { itemId, amount }));
    }
    case 'store':
    case 'transfer': {
      const bag = args.length
        ? findNamed(
            Object.values(state.containers).filter((c) => c.ownerActorId === dest.id),
            next(),
            'container',
          )
        : null;
      const linked = state.containers[itemId.replace('-item-', '-cont-')];
      if (linked && itemId !== linked.id)
        throw new Error('Move the contents separately before removing a linked container.');
      return finish(
        edit('inventory.transfer_item', {
          itemId,
          targetOwnerActorId: dest.id,
          targetContainerId: bag?.id ?? null,
        }),
      );
    }
    case 'sell':
    case 'remove': {
      const price = verb === 'sell' ? next() : null;
      const count = quantity();
      if (count > item.quantity) throw new Error('Not enough items.');
      const total = price ? exchange(purse, price, count, false) : null;
      if (count === item.quantity)
        edit('inventory.remove_item', { itemId, expectedQuantity: item.quantity });
      else setGearQuantity(state, item, item.quantity - count);
      return finish(
        `${(total ? 'Sold ' : 'Removed ') + count} × ${item.name}${total ? ` for ${total}` : ''}`,
      );
    }
    default:
      throw new Error('Unknown gear command.');
  }
}

function sameStack(a: InventoryItem, b: InventoryItem) {
  return (
    a.charges === null &&
    b.charges === null &&
    a.id.startsWith('gear-') &&
    (Object.keys(b) as (keyof InventoryItem)[]).every(
      (k) => k === 'id' || k === 'quantity' || a[k] === b[k],
    )
  );
}

export function setGearQuantity(nextState: CampaignState, item: InventoryItem, quantity: number) {
  const removing = quantity === 0;
  // Hero Lab creates related records with the same owner and item slug.
  const owner = item.ownerActorId ? nextState.actors[item.ownerActorId] : undefined;
  const prefix = `${item.ownerActorId}-item-`;
  if (owner && item.id.startsWith(prefix)) {
    const slug = item.id.slice(prefix.length);
    const tracker = owner.trackedResources.find((r) => r.id === `${owner.id}-res-${slug}`);
    if (tracker && removing) {
      owner.trackedResources = owner.trackedResources.filter((r) => r !== tracker);
    } else if (tracker && item.charges === null && tracker.max === item.quantity) {
      tracker.current = Math.max(0, tracker.current + quantity - item.quantity);
      tracker.max = quantity;
    }
    const bag = nextState.containers[`${owner.id}-cont-${slug}`];
    if (removing && bag?.ownerActorId === owner.id) {
      for (const content of Object.values(nextState.items)) {
        if (content.containerId === bag.id) content.containerId = null;
      }
      for (const child of Object.values(nextState.containers)) {
        if (child.parentContainerId === bag.id) child.parentContainerId = null;
      }
      delete nextState.containers[bag.id];
    }
  }
  if (removing) delete nextState.items[item.id];
  else item.quantity = quantity;
}
