import { describe, expect, it } from 'vitest';
import { CORE_AI_GM_TOOLS, detectPrivateLeak } from './index.js';

describe('@aigm/ai-gm skeleton', () => {
  it('registers core read, rules, vtt, and narrative tool descriptors', () => {
    const names = CORE_AI_GM_TOOLS.map((t) => t.name);
    expect(names).toContain('lookup_pf1e_rule');
    expect(names).toContain('move_token');
    expect(names).toContain('whisper_to_actor');
  });

  it('detects gm_only secret leaks in player-facing prose', () => {
    const leaks = detectPrivateLeak(
      'You step into the hall; behind the tapestry sits the Secret Pit Trap.',
      ['Secret Pit Trap', 'Governor Voss burned the letter'],
    );
    expect(leaks).toEqual(['Secret Pit Trap']);
  });
});
