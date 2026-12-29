import { PF1E_LIGHT_PRESETS } from '@aigm/rules-pf1e';
import { describe, expect, it } from 'vitest';

describe('@aigm/web Phase 0 shell', () => {
  it('consumes pure PF1e domain presets cleanly without server imports', () => {
    expect(PF1E_LIGHT_PRESETS.length).toBeGreaterThanOrEqual(8);
  });
});
