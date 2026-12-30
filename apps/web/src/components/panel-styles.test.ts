import { expect, it } from 'vitest';
import { attentionClasses, fieldSurface } from './panel-styles.js';

it('retains the shared field surface and gives highlights priority over unread updates', () => {
  expect(fieldSurface).toBe('rounded border border-slate-700 bg-slate-950');
  expect(attentionClasses(false, false)).toBe('border-slate-800 bg-slate-900/60');
  expect(attentionClasses(false, true)).toBe('border-sky-500/60 bg-slate-900/90');
  for (const updated of [false, true]) {
    expect(attentionClasses(true, updated)).toBe('border-amber-400 bg-amber-950/25 shadow-md');
  }
});
