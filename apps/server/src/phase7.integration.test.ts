import { expect, it } from 'vitest';
import { evaluateGm } from './evaluations.js';

it('passes every isolated AI GM scenario', async () => {
  const report = await evaluateGm();
  expect(report.total).toBeGreaterThanOrEqual(6);
  expect(report.results.filter((r) => !r.passed)).toEqual([]);
  expect(report.score).toBe(1);
}, 30000);
