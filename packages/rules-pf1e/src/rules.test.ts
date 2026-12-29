import { describe, expect, it } from 'vitest';
import { PF1E_LIGHT_PRESETS, RULESET_ID, abilityModifier } from './index.js';

describe('@aigm/rules-pf1e skeleton', () => {
  it('computes PF1e ability modifiers accurately including odd and low scores', () => {
    expect(RULESET_ID).toBe('pf1e');
    expect(abilityModifier(18)).toBe(4);
    expect(abilityModifier(13)).toBe(1);
    expect(abilityModifier(10)).toBe(0);
    expect(abilityModifier(9)).toBe(-1);
    expect(abilityModifier(7)).toBe(-2);
  });

  it('includes PF1e mundane, light-spell, and darkness-spell presets', () => {
    expect(PF1E_LIGHT_PRESETS.some((p) => p.name === 'Daylight' && p.spellLevel === 3)).toBe(true);
    expect(PF1E_LIGHT_PRESETS.some((p) => p.kind === 'darkness-spell')).toBe(true);
  });
});
