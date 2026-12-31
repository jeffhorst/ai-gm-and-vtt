import { describe, expect, it } from 'vitest';
import { illustrations } from './atlas-crops.js';
import { illustrate, landmark } from './atlas-symbols.js';

describe('fantasy map symbols', () => {
  it('keeps five distinct frames per subject inside the art sheets', () => {
    const frames = new Set<string>();
    expect(Object.keys(illustrations).length).toBeGreaterThanOrEqual(26);
    for (const { sheet, crops } of Object.values(illustrations)) {
      expect(crops.length).toBeGreaterThanOrEqual(5);
      for (const [x, y, w, h] of crops) {
        expect(x + w).toBeLessThanOrEqual(1254);
        expect(y + h).toBeLessThanOrEqual(1254);
        expect(Math.min(w, h)).toBeGreaterThan(30);
        const frame = `${sheet}:${x}:${y}`;
        expect(frames.has(frame)).toBe(false);
        frames.add(frame);
      }
    }
  });
  it('uses every silhouette before repeating across a stand, even across zero', () => {
    const stand = Array.from({ length: 6 }, (_, i) => ({
      mark: 'oak' as const,
      x: i * 28 - 60,
      y: 0,
      w: 32,
    }));
    const result = illustrate(stand).map((s) => s.choice);
    expect(new Set(result.slice(0, 5)).size).toBe(5);
    expect(result[5]).toBe(result[0]);
    expect(illustrate(stand).map((s) => s.choice)).toEqual(result);
  });
  it('reserves constructed landmarks for known sites', () => {
    for (const name of ['Watchtower', 'Bridge', 'Windmill', 'Shrine']) {
      const hex = { id: 'test', q: 0, r: 0, terrain: 'Plains', icon: 'passage' as const, name };
      expect(landmark(hex)).toBe(name.toLowerCase());
      expect(landmark({ ...hex, scenery: true })).toBeUndefined();
    }
  });
});
