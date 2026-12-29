import type { PendingRollRequest, RollMode } from '@aigm/domain';

export type RngFn = () => number;

/**
 * Deterministic seeded PRNG (Mulberry32) so every rules test and replay is 100% repeatable.
 */
export function createSeededRng(seed: number): RngFn {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface DieRollDetail {
  readonly sides: number;
  readonly face: number;
}

export interface AuditableRollResult {
  readonly mode: RollMode;
  readonly expression: string;
  readonly dice: readonly DieRollDetail[];
  readonly modifierTotal: number;
  readonly total: number;
  readonly naturalTwenty: boolean;
  readonly naturalOne: boolean;
}

export function rollDie(sides: number, rng: RngFn = Math.random): number {
  if (!Number.isInteger(sides) || sides < 2) {
    throw new Error(`Invalid die sides: ${sides}`);
  }
  return Math.floor(rng() * sides) + 1;
}

/**
 * Parses and rolls standard PF1e dice expressions (e.g., "1d20+8", "2d6-1", "1d4").
 */
export function rollExpression(
  expression: string,
  rng: RngFn = Math.random,
  extraModifier = 0,
): AuditableRollResult {
  const compact = expression.replace(/\s+/g, '');
  const tokenRegex = /([+-]?)(\d+d\d+|\d+)/gi;
  const dice: DieRollDetail[] = [];
  let flatMod = extraModifier;
  let matchedLength = 0;

  let m = tokenRegex.exec(compact);
  while (m !== null) {
    matchedLength += m[0].length;
    const sign = m[1] === '-' ? -1 : 1;
    const token = m[2] ?? '';

    if (token.toLowerCase().includes('d')) {
      const [countStr, sidesStr] = token.toLowerCase().split('d');
      const count = Number.parseInt(countStr ?? '1', 10);
      const sides = Number.parseInt(sidesStr ?? '20', 10);
      if (count < 1 || count > 100 || sides < 2 || sides > 1000) {
        throw new Error(`Dice term out of bounds: ${token}`);
      }
      for (let i = 0; i < count; i += 1) {
        const face = rollDie(sides, rng) * sign;
        dice.push({ sides, face });
      }
    } else {
      flatMod += Number.parseInt(token, 10) * sign;
    }
    m = tokenRegex.exec(compact);
  }

  if (matchedLength !== compact.length || compact.length === 0) {
    throw new Error(`Invalid dice expression: "${expression}"`);
  }

  const diceSum = dice.reduce((acc, d) => acc + d.face, 0);
  const firstD20 = dice.length === 1 && dice[0]?.sides === 20 ? dice[0].face : null;

  return {
    mode: 'digital',
    expression,
    dice,
    modifierTotal: flatMod,
    total: diceSum + flatMod,
    naturalTwenty: firstD20 === 20,
    naturalOne: firstD20 === 1,
  };
}

/**
 * Validates and resolves a player's reported physical die faces against a PendingRollRequest,
 * producing the exact same AuditableRollResult shape as a digital roll.
 */
export function resolvePhysicalRoll(
  request: PendingRollRequest,
  reportedFaces: readonly number[],
): AuditableRollResult {
  if (reportedFaces.length !== request.diceSides.length) {
    throw new Error(
      `Expected ${request.diceSides.length} physical die face(s), received ${reportedFaces.length}.`,
    );
  }

  const dice: DieRollDetail[] = [];
  for (let i = 0; i < request.diceSides.length; i += 1) {
    const sides = request.diceSides[i];
    const face = reportedFaces[i];
    if (sides === undefined || face === undefined) {
      throw new Error('Missing die face data.');
    }
    if (!Number.isInteger(face) || face < 1 || face > sides) {
      throw new Error(`Physical die face ${face} is out of valid range 1..${sides}.`);
    }
    dice.push({ sides, face });
  }

  const diceSum = dice.reduce((acc, d) => acc + d.face, 0);
  const firstD20 = dice.length === 1 && dice[0]?.sides === 20 ? dice[0].face : null;
  const expr = `${request.diceSides.map((s) => `1d${s}`).join('+')}${request.modifierTotal >= 0 ? `+${request.modifierTotal}` : request.modifierTotal}`;

  return {
    mode: 'physical',
    expression: expr,
    dice,
    modifierTotal: request.modifierTotal,
    total: diceSum + request.modifierTotal,
    naturalTwenty: firstD20 === 20,
    naturalOne: firstD20 === 1,
  };
}
