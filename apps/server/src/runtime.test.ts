import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { databasePaths, runtimePorts } from './runtime.js';
it('uses explicit paths, the installed sidecar, then the bundled fixture', () => {
  const root = mkdtempSync(resolve(tmpdir(), 'vtt-paths-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  expect(databasePaths(root, {})).toEqual({
    campaignDbPath: resolve(root, 'data/campaign.sqlite'),
    pf1eDbPath: resolve(root, 'fixtures/pf1e-test.sqlite'),
  });
  mkdirSync(resolve(root, 'data'));
  const sidecar = resolve(root, 'data/pf1e.sqlite');
  writeFileSync(sidecar, '');
  expect(databasePaths(root, {}).pf1eDbPath).toBe(sidecar);
  expect(
    databasePaths(root, { CAMPAIGN_DB_PATH: ':memory:', PF1E_DB_PATH: 'custom.sqlite' }),
  ).toEqual({ campaignDbPath: ':memory:', pf1eDbPath: 'custom.sqlite' });
});
it('aligns API and web port defaults and rejects invalid bindings', () => {
  expect(runtimePorts({})).toEqual({ api: 3001, web: 5173 });
  expect(runtimePorts({ PORT: '4000', WEB_PORT: '5100' })).toEqual({ api: 4000, web: 5100 });
  for (const invalid of ['-1', 'NaN', '65536', '2.3'])
    expect(() => runtimePorts({ PORT: invalid })).toThrow('PORT');
});
