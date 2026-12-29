export interface GridDetectionResult {
  readonly cellSizePx: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly confidence: number;
}

/**
 * Auto-detects square grid size and pixel offsets on uploaded 2D battlemaps using
 * horizontal/vertical gradient projection autocorrelation (ported cleanly from jeffhorst/vtt).
 */
export function detectSquareGridFromImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  minCell = 24,
  maxCell = 160,
): GridDetectionResult {
  if (width < minCell * 2 || height < minCell * 2) {
    return { cellSizePx: 70, offsetX: 0, offsetY: 0, confidence: 0 };
  }

  // Compute grayscale luminance
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const r = data[i * 4] ?? 0;
    const g = data[i * 4 + 1] ?? 0;
    const b = data[i * 4 + 2] ?? 0;
    gray[i] = 0.299 * r + 0.587 * g + 0.114 * b;
  }

  // Project vertical edges along X and horizontal edges along Y
  const colProfile = new Float32Array(width);
  const rowProfile = new Float32Array(height);

  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const idx = y * width + x;
      const gx = Math.abs((gray[idx + 1] ?? 0) - (gray[idx - 1] ?? 0));
      const gy = Math.abs((gray[idx + width] ?? 0) - (gray[idx - width] ?? 0));
      colProfile[x] = (colProfile[x] ?? 0) + gx;
      rowProfile[y] = (rowProfile[y] ?? 0) + gy;
    }
  }

  const normalize = (arr: Float32Array) => {
    let mean = 0;
    for (let i = 0; i < arr.length; i += 1) mean += arr[i] ?? 0;
    mean /= Math.max(1, arr.length);
    for (let i = 0; i < arr.length; i += 1) arr[i] = Math.max(0, (arr[i] ?? 0) - mean);
  };
  normalize(colProfile);
  normalize(rowProfile);

  const autocorrScore = (profile: Float32Array, lag: number): number => {
    let sum = 0;
    const limit = profile.length - lag;
    if (limit <= 0) return 0;
    for (let i = 0; i < limit; i += 1) {
      sum += (profile[i] ?? 0) * (profile[i + lag] ?? 0);
    }
    return sum / limit;
  };

  const upper = Math.min(maxCell, Math.floor(Math.min(width, height) / 3));
  let bestCell = 70;
  let bestScore = -1;
  let avgScore = 0;
  let count = 0;

  for (let cell = minCell; cell <= upper; cell += 1) {
    const s = autocorrScore(colProfile, cell) + autocorrScore(rowProfile, cell);
    avgScore += s;
    count += 1;
    if (s > bestScore) {
      bestScore = s;
      bestCell = cell;
    }
  }

  avgScore /= Math.max(1, count);

  const bestPhase = (profile: Float32Array, period: number): number => {
    let bestOffset = 0;
    let maxEnergy = -1;
    for (let off = 0; off < period; off += 1) {
      let energy = 0;
      for (let i = off; i < profile.length; i += period) {
        energy += profile[i] ?? 0;
      }
      if (energy > maxEnergy) {
        maxEnergy = energy;
        bestOffset = off;
      }
    }
    return bestOffset;
  };

  const offsetX = bestPhase(colProfile, bestCell);
  const offsetY = bestPhase(rowProfile, bestCell);
  const ratio = avgScore > 0 ? bestScore / avgScore : 0;
  const confidence = Math.max(0, Math.min(1, (ratio - 1) / 3));

  return {
    cellSizePx: bestCell,
    offsetX,
    offsetY,
    confidence: Number(confidence.toFixed(2)),
  };
}
