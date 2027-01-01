import { JournalEntrySchema, createEmptyCampaignState } from '@aigm/domain';
import { describe, expect, it } from 'vitest';
import {
  ADVENTURE_GUIDANCE,
  AI_GM_TOOL_CATALOG,
  CORE_AI_GM_TOOLS,
  GM_ROLE_PLAYBOOKS,
  buildLiveSceneSnapshot,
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
    for (const role of Object.values(GM_ROLE_PLAYBOOKS)) {
      const prompt = buildSystemPromptForRole(role.id);
      for (const rule of ADVENTURE_GUIDANCE) expect(prompt).toContain(rule);
      expect(prompt).toContain('Fast-forward routine');
      expect(prompt).toContain('let NPCs finish their own work offscreen');
      expect(prompt).toContain('tangible rewards for significant combat and noncombat successes');
      expect(prompt).toContain('Never pile on penalties');
      expect(prompt).toContain('Review advancement');
      expect(prompt).not.toContain('Dexter');
    }
    expect(Object.keys(GM_ROLE_PLAYBOOKS)).toHaveLength(6);
    const prompt = buildSystemPromptForRole('relic_guardian');
    expect(prompt).toContain('whisper_to_actor');
    expect(prompt).toContain('Single Source of Truth');
  });

  it('combines shared guidance and private campaign reminders only for the GM', () => {
    const nowIso = '2026-01-01T00:00:00Z';
    const state = createEmptyCampaignState({ id: 'other', name: 'Other', nowIso });
    const guidance = buildLiveSceneSnapshot({ state }).standingInstructions?.join(' ');
    expect(guidance).toContain('Summarize routine steps in one pass');
    expect(guidance).toContain('Deliver earned rewards promptly without another errand');
    expect(guidance).toContain('separately from starting gear, routine wages and level gains');
    expect(guidance).toContain('including unclaimed loot');
    for (const visibility of ['gm_only', 'party']) {
      state.journals[visibility] = JournalEntrySchema.parse({
        id: visibility,
        campaignId: 'other',
        title: 'Standing GM Reminder — Advancement',
        visibility,
        content: visibility,
        updatedAt: nowIso,
      });
    }
    expect(buildLiveSceneSnapshot({ state }).standingInstructions).toEqual([
      ...ADVENTURE_GUIDANCE,
      'gm_only',
    ]);
    expect(
      buildLiveSceneSnapshot({ state, includeGmSecrets: false }).standingInstructions,
    ).toBeUndefined();
  });

  it('detects gm_only secret leaks in player-facing prose case-insensitively', () => {
    const leaks = detectPrivateLeak(
      'You step into the hall; behind the tapestry sits the secret pit trap.',
      ['Secret Pit Trap', 'Governor Voss burned the letter'],
    );
    expect(leaks).toEqual(['Secret Pit Trap']);
  });
});
