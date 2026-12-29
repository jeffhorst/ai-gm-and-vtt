import {
  type PendingRollRequest,
  PendingRollRequestSchema,
  type RollMode,
  type VisibilityScope,
} from '@aigm/domain';

export interface DiceRollReceipt {
  readonly mode: RollMode;
  readonly label: string;
  readonly seed: string | null;
  readonly diceSides: readonly number[];
  readonly rawFaces: readonly number[];
  readonly diceTotal: number;
  readonly modifierTotal: number;
  readonly total: number;
  readonly targetDc: number | null;
  readonly meetsTarget: boolean | null;
  readonly natural20: boolean;
  readonly natural1: boolean;
  readonly requestId?: string;
}

export interface ParsedDiceFormula {
  readonly count: number;
  readonly sides: number;
  readonly modifier: number;
  readonly diceSides: readonly number[];
}

/**
 * Browser-safe FNV-1a 32-bit hash for converting deterministic string seeds into PRNG state.
 */
function hashSeed32(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministic Mulberry32 PRNG (100% browser-safe, auditable, reproducible from seed).
 */
export function createSeededRng(seed: string): () => number {
  let state = hashSeed32(seed) || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Parses standard PF1e dice formulas like "1d20+5", "2d6-1", "1d4", "d8+2", or flat "4".
 */
export function parseDiceFormula(formula: string): ParsedDiceFormula {
  const cleaned = formula.replace(/\s+/g, '').replace(/[\u2012\u2013\u2212]/g, '-');
  const flatMatch = cleaned.match(/^([+-]?\d+)$/);
  if (flatMatch?.[1]) {
    return {
      count: 0,
      sides: 0,
      modifier: Number.parseInt(flatMatch[1], 10),
      diceSides: [],
    };
  }

  const diceMatch = cleaned.match(/^(\d*)d(\d+)([+-]\d+)?$/i);
  if (!diceMatch) {
    throw new Error(`Invalid dice formula: "${formula}"`);
  }
  const count = diceMatch[1] ? Number.parseInt(diceMatch[1], 10) : 1;
  const sides = Number.parseInt(diceMatch[2] ?? '0', 10);
  const modifier = diceMatch[3] ? Number.parseInt(diceMatch[3], 10) : 0;

  if (count < 1 || count > 100 || sides < 2 || sides > 1000) {
    throw new Error(`Dice formula out of safe bounds: "${formula}"`);
  }

  return {
    count,
    sides,
    modifier,
    diceSides: Array.from({ length: count }, () => sides),
  };
}

/**
 * Rolls dice deterministically using an auditable string seed.
 */
export function rollDiceDigital(params: {
  readonly diceSides: readonly number[];
  readonly modifierTotal?: number;
  readonly targetDc?: number | null;
  readonly seed: string;
  readonly label?: string;
}): DiceRollReceipt {
  const rng = createSeededRng(params.seed);
  const rawFaces: number[] = [];
  let diceTotal = 0;

  for (const sides of params.diceSides) {
    if (!Number.isInteger(sides) || sides < 2) {
      throw new Error(`Invalid die sides: ${sides}`);
    }
    const face = Math.floor(rng() * sides) + 1;
    rawFaces.push(face);
    diceTotal += face;
  }

  const modifierTotal = params.modifierTotal ?? 0;
  const total = diceTotal + modifierTotal;
  const targetDc = params.targetDc ?? null;
  const isSingleD20 = params.diceSides.length === 1 && params.diceSides[0] === 20;

  return {
    mode: 'digital',
    label: params.label ?? 'Digital Roll',
    seed: params.seed,
    diceSides: [...params.diceSides],
    rawFaces,
    diceTotal,
    modifierTotal,
    total,
    targetDc,
    meetsTarget: targetDc !== null ? total >= targetDc : null,
    natural20: isSingleD20 && rawFaces[0] === 20,
    natural1: isSingleD20 && rawFaces[0] === 1,
  };
}

/**
 * Rolls a dice formula string (e.g. "1d4+1") using a deterministic seed.
 */
export function rollFormulaDigital(params: {
  readonly formula: string;
  readonly extraModifier?: number;
  readonly seed: string;
  readonly label?: string;
}): DiceRollReceipt {
  const parsed = parseDiceFormula(params.formula);
  return rollDiceDigital({
    diceSides: parsed.diceSides,
    modifierTotal: parsed.modifier + (params.extraModifier ?? 0),
    seed: params.seed,
    label: params.label ?? params.formula,
  });
}

/**
 * Creates a validated PendingRollRequest for physical tabletop die-face reporting.
 */
export function createPendingRollRequest(params: {
  readonly requestId: string;
  readonly campaignId: string;
  readonly actorId: string;
  readonly label: string;
  readonly diceSides: readonly number[];
  readonly modifierTotal: number;
  readonly targetDc?: number | null;
  readonly preferredMode?: RollMode;
  readonly visibility?: VisibilityScope;
}): PendingRollRequest {
  return PendingRollRequestSchema.parse({
    requestId: params.requestId,
    campaignId: params.campaignId,
    actorId: params.actorId,
    label: params.label,
    diceSides: [...params.diceSides],
    modifierTotal: params.modifierTotal,
    targetDc: params.targetDc ?? null,
    preferredMode: params.preferredMode ?? 'physical',
    visibility: params.visibility ?? 'party',
  });
}

/**
 * Validates raw physical die faces reported by the player against PendingRollRequest
 * and produces an auditable DiceRollReceipt.
 */
export function submitPhysicalRoll(
  request: PendingRollRequest,
  rawFaces: readonly number[],
): DiceRollReceipt {
  const validatedReq = PendingRollRequestSchema.parse(request);

  if (rawFaces.length !== validatedReq.diceSides.length) {
    throw new Error(
      `Physical roll face count mismatch: expected ${validatedReq.diceSides.length} dice, received ${rawFaces.length}.`,
    );
  }

  let diceTotal = 0;
  for (let i = 0; i < rawFaces.length; i += 1) {
    const face = rawFaces[i];
    const sides = validatedReq.diceSides[i];
    if (
      face === undefined ||
      sides === undefined ||
      !Number.isInteger(face) ||
      face < 1 ||
      face > sides
    ) {
      throw new Error(
        `Invalid physical die face at index ${i}: ${String(face)} is not within 1..${String(sides)}.`,
      );
    }
    diceTotal += face;
  }

  const total = diceTotal + validatedReq.modifierTotal;
  const isSingleD20 = validatedReq.diceSides.length === 1 && validatedReq.diceSides[0] === 20;

  return {
    mode: 'physical',
    label: validatedReq.label,
    seed: null,
    diceSides: [...validatedReq.diceSides],
    rawFaces: [...rawFaces],
    diceTotal,
    modifierTotal: validatedReq.modifierTotal,
    total,
    targetDc: validatedReq.targetDc,
    meetsTarget: validatedReq.targetDc !== null ? total >= validatedReq.targetDc : null,
    natural20: isSingleD20 && rawFaces[0] === 20,
    natural1: isSingleD20 && rawFaces[0] === 1,
    requestId: validatedReq.requestId,
  };
}
