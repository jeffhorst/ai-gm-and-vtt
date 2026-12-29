import {
  GeometrySchema,
  type ModuleAsset,
  type ModulePackage,
  ModulePackageSchema,
} from '@aigm/domain';
import { z } from 'zod';

export const ForgeOptionsSchema = z
  .object({
    seed: z.string().trim().min(1).max(60),
    premise: z.enum(['dispute', 'rescue', 'mystery']).default('dispute'),
    theme: z.enum(['marsh', 'mountain', 'forest']).default('marsh'),
    mode: z.enum(['campaign', 'battlemap']).default('campaign'),
    level: z.number().int().min(1).max(20).default(3),
    partySize: z.number().int().min(1).max(8).default(4),
    rooms: z.number().int().min(3).max(6).default(5),
  })
  .strict();

function randomSource(seed: string) {
  let n = 2166136261;
  for (const ch of seed) n = Math.imul(n ^ ch.charCodeAt(0), 16777619);
  return (limit: number) => {
    n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
    return Math.floor((n / 4294967296) * limit);
  };
}

// PF1e Core Rulebook, Gamemastering, tables 12-1 and 12-2.
// At the low end use fractional CR steps when adjusted APL falls below one.
export function encounterBudget(level: number, size: number, offset: number) {
  const apl = level + (size >= 6 ? 1 : size <= 3 ? -1 : 0);
  const rating = apl + offset;
  if (rating < 1) return rating === 0 ? { cr: '1/2', xp: 200 } : { cr: '1/3', xp: 135 };
  return { cr: String(rating), xp: (rating % 2 ? 400 : 600) * 2 ** Math.floor((rating - 1) / 2) };
}

const themes = {
  marsh: {
    terrain: 'swamp',
    site: 'Sluice House',
    place: 'Fen',
    resource: 'fresh water',
    floor: '#375957',
    passage: '#284144',
    danger: 'Floodwater climbs the stair. Turn both wheels before the escape tunnel fills.',
  },
  mountain: {
    terrain: 'mountain',
    site: 'Signal Vault',
    place: 'Crag',
    resource: 'winter fuel',
    floor: '#585066',
    passage: '#383348',
    danger:
      'The hoist slips one notch each round. Brace it or lose the only bridge across the shaft.',
  },
  forest: {
    terrain: 'forest',
    site: 'Glass Nursery',
    place: 'Weald',
    resource: 'fever bark',
    floor: '#465b42',
    passage: '#2c4138',
    danger:
      'Pollen pours through the vents. Close the shutters or carry the sleepers into clean air.',
  },
};

function layout(random: (limit: number) => number, count: number, palette: typeof themes.marsh) {
  const unit = 48;
  const rooms = Array.from({ length: count }, (_, i) => ({
    x: 5 + (i % 3) * 10,
    y: 5 + Math.floor(i / 3) * 10,
    rx: 2 + random(2),
    ry: 2 + random(2),
  }));
  const floors: { x: number; y: number; w: number; h: number; color: string }[] = [];
  const cells = new Set<string>();
  function carve(x: number, y: number, w: number, h: number, color: string) {
    floors.push({ x: x * unit, y: y * unit, w: w * unit, h: h * unit, color });
    for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) cells.add(`${i},${j}`);
  }
  const walls: {
    id: string;
    type: 'wall' | 'door';
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  }[] = [];
  function edge(x: number, y: number, dx: number, dy: number, type: 'door' | 'wall' = 'wall') {
    walls.push({
      id: `edge-${walls.length}`,
      type,
      x1: x * unit,
      y1: y * unit,
      x2: (x + dx) * unit,
      y2: (y + dy) * unit,
    });
  }
  for (const [i, b] of rooms.entries()) {
    carve(b.x - b.rx, b.y - b.ry, 2 * b.rx + 1, 2 * b.ry + 1, palette.floor);
    if (!i) continue;
    // Every chamber connects to an earlier neighbor. No isolated components.
    const above = i >= 3 && (i % 3 === 0 || random(2) === 0);
    const a = rooms[i - (above ? 3 : 1)];
    if (!a) throw new Error('Missing adjacent chamber');
    if (above) {
      const top = a.y + a.ry + 1;
      carve(b.x, top, 1, b.y - b.ry - top, palette.passage);
      edge(b.x, top, 1, 0, 'door');
    } else {
      const left = a.x + a.rx + 1;
      carve(left, b.y, b.x - b.rx - left, 1, palette.passage);
      edge(left, b.y, 0, 1, 'door');
    }
  }
  // Trace exposed cell edges only, leaving corridor joins open for movement and LOS.
  for (const key of cells) {
    const [x = 0, y = 0] = key.split(',').map(Number);
    if (!cells.has(`${x - 1},${y}`)) edge(x, y, 0, 1);
    if (!cells.has(`${x + 1},${y}`)) edge(x + 1, y, 0, 1);
    if (!cells.has(`${x},${y - 1}`)) edge(x, y, 1, 0);
    if (!cells.has(`${x},${y + 1}`)) edge(x, y + 1, 1, 0);
  }
  return GeometrySchema.parse({
    widthPx: 31 * unit,
    heightPx: (count > 3 ? 21 : 11) * unit,
    grid: { cellSizePx: unit, offsetX: 0, offsetY: 0, opacity: 0.13 },
    walls,
    floors,
    lights: rooms.map((room, i) => ({
      id: `lamp-${i}`,
      name: 'Lantern',
      kind: 'mundane',
      x: (room.x + 0.5) * unit,
      y: (room.y + 0.5) * unit,
      innerRadiusFt: 10,
      outerRadiusFt: 20,
    })),
  });
}

export function forgeModule(input: z.input<typeof ForgeOptionsSchema>): ModulePackage {
  const { seed, theme, premise, mode, level, partySize, rooms } = ForgeOptionsSchema.parse(input);
  const random = randomSource(seed);
  function pick<T>(list: T[]): T {
    const value = list[random(list.length)];
    if (value === undefined) throw new Error('Empty choice');
    return value;
  }
  const region = themes[theme];
  const name =
    pick(['Alder', 'Hush', 'Nettle', 'Sable', 'Thorn', 'Vale', 'Lark', 'Briar']) +
    region.place.toLowerCase();
  const vault = `${name} ${region.site}`;
  const source = `Forge / ${seed} / ${theme} / ${premise} / ${rooms} rooms / L${level} × ${partySize}`;
  const assets: ModuleAsset[] = [];
  function add(
    kind: ModuleAsset['kind'],
    title: string,
    text: string,
    extras: Partial<ModuleAsset> = {},
  ) {
    assets.push({ source, kind, title, text, page: assets.length + 1, ...extras });
  }
  const geometry = layout(randomSource(seed), rooms, region);
  add(
    'battlemap',
    vault,
    `${rooms} chambers. Enter at the northwest landing. Each square spans five feet.`,
    { geometry },
  );
  const broker = `${pick(['Ysra', 'Juno', 'Oren', 'Tamsin'])} ${pick(['Finch', 'Vale', 'Ash', 'Rill'])}`;
  const warden = `${pick(['Keir', 'Ivo', 'Nessa', 'Edda'])} ${pick(['Marsh', 'West', 'Stone', 'Reed'])}`;
  const guild = `${pick(['Copper', 'Ivory', 'Brass', 'Salt'])} Factors`;
  const watch = `${name} Wardens`;
  const token = pick(['a split brass seal', 'a blue glass key', 'a knotted silver cord']);
  const twist = pick([
    'the relief wagons are carrying weapons',
    'the missing convoy is hiding refugees',
    'the census includes a village that vanished ten years ago',
  ]);
  const rescue = premise === 'rescue';
  const mystery = premise === 'mystery';
  const suspect = pick([broker, warden]);
  const lost = pick([
    'a crew of apprentice surveyors',
    'three families from the ferry',
    'the night watch and their prisoners',
  ]);
  const deadline = pick([
    'the next change of guard',
    'the arrival of the tax barge',
    'the last bell of the evening',
  ]);
  const mission = rescue
    ? 'Bring them home'
    : mystery
      ? 'The phantom shipment'
      : 'Who owns the reserve?';
  if (mode === 'campaign') {
    if (rescue) {
      add(
        'chapter',
        `I · Voices under ${name}`,
        `A signal taps through the pipes after midnight. The register lists ${lost} as safely evacuated. A child recognizes her own family’s distress code. At ${deadline} the ${region.site} will be sealed.`,
      );
      add(
        'faction',
        guild,
        'Seal the lower galleries. Advance for each failed attempt to quiet the alarm.',
      );
      add('faction', watch, 'Force the gates. Advance whenever a survivor calls for help.');
      add(
        'npc',
        broker,
        'The contractor signed a false evacuation order. Can be persuaded to lend climbing gear in exchange for the original ledger.',
      );
      add('npc', warden, `Rescue captain. Has a hand pump but needs ${token} to open the intake.`);
      add(
        'quest',
        mission,
        `Reach ${vault} before ${deadline}. Locate the tapping at the archive wall and lead the trapped group back through the winch hall.`,
      );
    } else if (mystery) {
      add(
        'chapter',
        'I · The empty convoy',
        `At ${name}, each wagon arrives empty yet bears an intact seal. Someone has charged the town twice for ${region.resource}. Secretly, ${suspect} diverted the cargo because ${twist}.`,
      );
      add(
        'faction',
        guild,
        'Destroy the duplicates. Advance when an investigation becomes public.',
      );
      add('faction', watch, 'Arrest the drivers. Advance when a witness leaves town.');
      add(
        'npc',
        broker,
        `Guild auditor. ${suspect === broker ? 'Forged the second seal and hid the mold at the kiln.' : 'Kept a copy of the delivery docket and will trade it for protection.'}`,
      );
      add(
        'npc',
        warden,
        `Watch captain. ${suspect === warden ? 'Moved the convoy on a counterfeit night pass.' : 'Recorded the wheel tracks at the ford before sunrise.'}`,
      );
      add(
        'quest',
        mission,
        `Compare the kiln records with the ledger in ${vault}. Identify the person who authorized both payments before the drivers are sentenced.`,
      );
    } else {
      add(
        'chapter',
        `I · A debt in ${name}`,
        `The last reserve of ${region.resource} is locked in the ${region.site}. ${guild} claim it as collateral. ${watch} demand it before the next storm. Both need outsiders to break the deadlock.`,
      );
      add(
        'faction',
        guild,
        `Seize the ${region.site} and ration ${region.resource} to paying households. Advance when a relief delay becomes public.`,
      );
      add('faction', watch, 'Open the stores by force. Advance when a family is turned away.');
      add(
        'npc',
        broker,
        `Negotiator for the ${guild}. Offers safe passage for the ledger. Secretly knows ${twist}.`,
      );
      add(
        'npc',
        warden,
        `Captain of the ${watch}. Will accept a joint inventory if shown ${token}. Refuses to abandon the sentries.`,
      );
      add(
        'quest',
        'Who owns the reserve?',
        `Reach ${vault}, recover the ledger and decide who controls the stores. A joint inventory averts a siege but exposes both leaders.`,
      );
    }
    const sites = [
      `${name} Market`,
      'Broken Ferry',
      'Widow’s Cairn',
      vault,
      'Old Kiln',
      'Pilgrim Ford',
      'Crow Camp',
    ];
    const coords = [
      [0, 0],
      [1, 0],
      [1, -1],
      [0, -1],
      [-1, 0],
      [-1, 1],
      [0, 1],
    ];
    const rotation = random(6);
    for (const [i, site] of sites.entries()) {
      const [q = 0, r = 0] = coords[i === 0 ? 0 : 1 + ((i - 1 + rotation) % 6)] ?? [];
      const terrain = i === 0 ? 'road' : pick([region.terrain, region.terrain, 'plains', 'hills']);
      const clues = [
        `Meet ${broker} at the last open stall.`,
        `A ferryman will trade ${token} for a rescue.`,
        `A grave marker bears the mark of the ${guild}.`,
        `The ${watch} have sealed the entrance.`,
        'The kiln contains fresh copies of the ledger.',
        'A flooded crossing conceals a supply cache.',
        `${warden} is treating an injured scout here.`,
      ];
      add('hex', site, clues[i] ?? site, {
        hex: { q, r, terrain, icon: i === 0 ? 'town' : i === 3 ? 'fort' : 'passage' },
      });
    }
    add(
      'handout',
      'A torn receipt',
      `Received at ${name}: one sealed consignment of ${region.resource}. Count twice. Trust neither signature.`,
    );
    add(
      'chapter',
      rescue ? 'II · A narrowing path' : mystery ? 'II · Two seals' : 'II · The locked stores',
      rescue
        ? 'Three short taps mark the hidden access panel. A copied ledger lists every person still below.'
        : mystery
          ? `The archive copy bears the private countersign of ${suspect}. The kiln record confirms the date.`
          : `Three obstacles guard the ledger. Reveal that ${twist} when the party reaches the archive.`,
    );
    add(
      'read-aloud',
      'At the threshold',
      'Two sets of bootprints end at the same door. A lantern behind the grille swings slowly, though the air is still.',
    );
  }
  const chamberNames = ['Landing', 'Winch hall', 'Archive', 'Cistern', 'Barracks', 'Chapel'];
  for (let i = 0; i < rooms; i++) {
    const room = `A${i + 1}. ${chamberNames[i]}`;
    const detail = [
      'Two sentries argue over a forged rotation order.',
      region.danger,
      rescue
        ? 'A tapping sound comes from behind the shelves.'
        : 'A locked ledger case bears two different seals.',
      'A drain leads to a hidden cache.',
      'A feverish messenger grips an unsigned order.',
      'A bell rope reaches through the ceiling.',
    ][i];
    add('room', room, `Row ${Math.floor(i / 3) + 1}, column ${(i % 3) + 1}. ${detail}`, { room });
    if (mode === 'campaign' && i < 3) {
      const budget = encounterBudget(level, partySize, i - 1);
      const goal = [
        `Win the sentries over with ${token} or slip past their patrol.`,
        region.danger,
        rescue
          ? `Hold the access panel open while ${warden} leads the survivors through. The guards have orders to seal it.`
          : mystery
            ? `Present two independent clues to expose ${suspect}. An unsupported accusation starts a fight over the ledger.`
            : `Confront ${broker} and ${warden} with the ledger. If talks fail, the guards attempt to take it intact.`,
      ][i];
      add(
        'encounter',
        `${room} · CR ${budget.cr}`,
        `${goal} Target budget ${budget.xp} XP for ${partySize} level-${level} characters. Award once for bypass or victory.`,
        { room, budget },
      );
    }
  }
  if (mode === 'campaign') {
    add(
      'chapter',
      'III · The reckoning',
      rescue
        ? `If the survivors return, they testify against ${broker}. If the galleries close first, the only way in is to bargain with the ${guild} for a digging crew.`
        : mystery
          ? `With both records, the drivers go free and ${suspect} flees toward the ford. Without proof, an innocent driver takes the blame and the next convoy disappears.`
          : `If the ${guild} take control, prices rise and the watch deserts. If the ${watch} seize the stores, the trade route closes. Joint control keeps the route open. Whoever holds the ledger must answer for the missing cargo.`,
    );
    add(
      'loot',
      'The quartermaster’s box',
      'A marked silver cup, a healer’s kit and two flasks of lamp oil. The mark identifies the original owners.',
    );
  }
  return ModulePackageSchema.parse({
    title:
      mode === 'campaign'
        ? rescue
          ? `Below ${name}`
          : mystery
            ? `The Ghosts of ${name}`
            : `The Reserve of ${name}`
        : vault,
    kind: 'generated',
    version: 1,
    ruleset: 'pf1e',
    assets,
  });
}
