import { describe, expect, it } from 'vitest';
import {
  AI_GM_TOOL_CATALOG,
  CORE_AI_GM_TOOLS,
  GM_ROLE_PLAYBOOKS,
  buildSystemPromptForRole,
  detectPrivateLeak,
} from './index.js';

describe('@aigm/ai-gm Phase 4 playbooks, catalog & leak guard', () => {
  it('registers the complete 40-tool catalog across read, rules, mechanics, vtt, and narrative', () => {
    expect(CORE_AI_GM_TOOLS).toBe(AI_GM_TOOL_CATALOG);
    expect(AI_GM_TOOL_CATALOG.length).toBeGreaterThanOrEqual(40);
    const names = new Set(AI_GM_TOOL_CATALOG.map((t) => t.name));
    for (const required of [
      'get_live_scene_snapshot',
      'get_pending_player_actions',
      'lookup_pf1e_rule',
      'get_spell',
      'get_monster',
      'get_condition',
      'get_kingmaker_rule',
      'request_player_roll',
      'resolve_spell_cast',
      'move_token',
      'focus_camera',
      'ping_square',
      'narrate_public',
      'whisper_to_actor',
      'grant_loot',
      'upsert_quest',
      'upsert_npc',
    ]) {
      expect(names.has(required)).toBe(true);
    }
  });

  it('provides all 6 modular GM role playbooks with anti-hallucination directives', () => {
    expect(Object.keys(GM_ROLE_PLAYBOOKS)).toHaveLength(6);
    const prompt = buildSystemPromptForRole('relic_guardian');
    expect(prompt).toContain('whisper_to_actor');
    expect(prompt).toContain('Single Source of Truth');
  });

  it('detects gm_only secret leaks in player-facing prose case-insensitively', () => {
    const leaks = detectPrivateLeak(
      'You step into the hall; behind the tapestry sits the secret pit trap.',
      ['Secret Pit Trap', 'Governor Voss burned the letter'],
    );
    expect(leaks).toEqual(['Secret Pit Trap']);
  });
});
