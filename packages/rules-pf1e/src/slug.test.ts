import { expect, it } from 'vitest';
import { slugify } from './slug.js';
it('preserves persisted import ID separators, casing and length limit', () => {
  expect(slugify("  Hero's --- Long Sword +1! ")).toBe('hero-s-long-sword-1');
  expect(slugify('!')).toBe('');
  expect(slugify(`${'A'.repeat(47)} B`)).toBe(`${'a'.repeat(47)}-`);
});
