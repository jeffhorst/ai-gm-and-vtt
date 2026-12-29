import { readStatBlock } from '@aigm/domain';
import { expect, it } from 'vitest';
import { extractText, pageText } from './module-text.js';

it('keeps source pages, room keys, PF1e stats, and unclassified prose in reading order', () => {
  const assets = extractText('test.md', [
    'Chapter 1: Gate\nA1. Yard (CR 2)\nCloudy\nRead aloud: Hello\nNPC: Piper\nGoblin CR 1/3\nAC 16\nhp 6',
    'Treasure: 5 gp\nHandout: Map\nEncounter: Chase',
    'Unmarked prose',
  ]);
  expect(assets.map((a) => a.kind)).toEqual([
    'chapter',
    'room',
    'read-aloud',
    'npc',
    'statblock',
    'loot',
    'handout',
    'encounter',
    'notes',
  ]);
  expect(assets[5]).toMatchObject({
    page: 2,
    source: 'test.md',
    room: 'A1. Yard (CR 2)',
    chapter: 'Chapter 1: Gate',
  });
  expect(readStatBlock(assets[4]?.text ?? '')).toEqual({ cr: '1/3', hp: 6, ac: 16 });
  expect(assets[8]?.text).toBe('Unmarked prose');
});
it('joins text fragments while preserving baseline and column breaks', () => {
  const part = (str: string, x: number, y: number) => ({
    str,
    transform: [1, 0, 0, 1, x, y],
    width: 10,
    height: 10,
    hasEOL: false,
  });
  expect(
    pageText([
      part('AC', 1, 50),
      part('17', 14, 50),
      part('hp', 1, 38),
      part('8', 14, 38),
      part('Treasure', 300, 38),
    ]),
  ).toBe('AC 17\nhp 8\nTreasure');
});
