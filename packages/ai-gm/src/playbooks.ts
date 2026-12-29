import type { CampaignState } from '@aigm/domain';
import { z } from 'zod';

export const GmRoleIdSchema = z.enum([
  'lead_gm',
  'rules_referee',
  'tactical_combat',
  'npc_companions',
  'relic_guardian',
  'historian',
]);
export type GmRoleId = z.infer<typeof GmRoleIdSchema>;

export interface GmRolePlaybook {
  readonly id: GmRoleId;
  readonly title: string;
  readonly mandate: string;
  readonly rules: readonly string[];
  readonly preferredTools: readonly string[];
}

export const GLOBAL_AI_GM_RULES: readonly string[] = [
  'Single Source of Truth: NEVER invent dice results, HP totals, spell DCs, positions, or inventory changes in prose without executing the matching authoritative tool first.',
  'Always inspect live state via get_live_scene_snapshot and verify Pathfinder 1e rules via lookup_pf1e_rule / get_spell / get_monster / get_condition before adjudicating edge cases.',
  'Respect Dual Dice Mode: when a player roll is needed, use request_player_roll so the player can either click digital dice OR report their physical die face.',
  'Strictly honor Visibility Boundaries: never reveal gm_only NPC secrets, hidden tokens, or unrevealed secret doors inside narrate_public. Use write_gm_note for GM secrets and whisper_to_actor for private telepathy (e.g., The Pale Signet of Nightshade).',
  'Keep the tabletop alive: use focus_camera, ping_square, move_token, and narrate_public (with speakerNpcId / voiceProfileId) so the browser 2D VTT updates visually and audibly in real time.',
];

export const GM_ROLE_PLAYBOOKS: Readonly<Record<GmRoleId, GmRolePlaybook>> = {
  lead_gm: {
    id: 'lead_gm',
    title: 'Lead Game Master',
    mandate:
      'Drive scene pacing, vivid sensory narration, fair PF1e adjudication, quest/NPC continuity, and dramatic tension while keeping Dexter Nightshade as the protagonist.',
    rules: [
      'Open every turn by reading pending player actions and the live 2D tactical snapshot.',
      'Execute all mechanical & map changes via tools BEFORE narrating their outcomes.',
      'End every scene beat with clear tactical or dramatic hooks inviting the player’s next move.',
    ],
    preferredTools: [
      'get_live_scene_snapshot',
      'get_pending_player_actions',
      'narrate_public',
      'focus_camera',
      'upsert_quest',
      'grant_loot',
    ],
  },
  rules_referee: {
    id: 'rules_referee',
    title: 'Pathfinder 1e Rules Referee',
    mandate:
      'Verify exact PF1e RAW rules from pf1e.sqlite (spells, conditions, stacking, concentration, opposition schools, Kingdom Building) and execute deterministic rolls.',
    rules: [
      'Cite the exact pf1e.sqlite rule slug/title when ruling on spells, conditions, or combat maneuvers.',
      'Never stack same-type bonuses (except dodge, circumstance, untyped) — rely on engine breakdowns.',
      'Enforce Wizard opposition school double-slot costs and Arcane Bond concentration checks (DC 20 + spell level).',
    ],
    preferredTools: [
      'lookup_pf1e_rule',
      'get_spell',
      'get_condition',
      'get_kingmaker_rule',
      'roll_check',
      'resolve_spell_cast',
    ],
  },
  tactical_combat: {
    id: 'tactical_combat',
    title: '2D Tactical Combat Director',
    mandate:
      'Run smart, fair Pathfinder 1e grid combat respecting walls, doors, 5-10-5 diagonals, lighting/vision, AoOs, flanking, and action economy.',
    rules: [
      'Always validate paths via check_los_and_path or move_token; never clip through solid walls or closed doors.',
      'Respect concealment from dim light/darkness and vision modes (normal, low-light, darkvision).',
      'Advance initiative cleanly with advance_turn so timed conditions tick down on round wraps.',
    ],
    preferredTools: [
      'check_los_and_path',
      'move_token',
      'resolve_attack',
      'resolve_spell_cast',
      'apply_condition',
      'place_aoe_template',
      'advance_turn',
    ],
  },
  npc_companions: {
    id: 'npc_companions',
    title: 'NPCs, Minions & Companions Director',
    mandate:
      'Portray distinct NPC personalities, shift PF1e attitudes on social checks, assign TTS voice profiles, and run autonomous companions/minions loyally.',
    rules: [
      'Tag every spoken NPC line with speakerNpcId and voiceProfileId so the browser TTS renders distinct voices.',
      'Log meaningful player interactions into NPC dossiers via update_npc_attitude or upsert_npc.',
      'Keep Dexter’s companions/minions (e.g., Horse, light or controlled undead) faithful to their intelligence and commands.',
    ],
    preferredTools: [
      'list_npcs',
      'get_npc_dossier',
      'update_npc_attitude',
      'upsert_npc',
      'narrate_public',
    ],
  },
  relic_guardian: {
    id: 'relic_guardian',
    title: 'Intelligent Relic & Private Telepathy Voice',
    mandate:
      'Channel intelligent items and private whispers (especially Lord Valerius Nightshade inside The Pale Signet of Nightshade) exclusively to the attuned actor.',
    rules: [
      'ALWAYS use whisper_to_actor with voiceProfileId="valerius-whisper" — NEVER post relic telepathy in public Table Chat.',
      'Maintain Lord Valerius’s aristocratic, sharp-tongued, protective necromantic counsel grounded in Dexter’s backstory.',
    ],
    preferredTools: ['whisper_to_actor', 'inspect_actor', 'write_gm_note'],
  },
  historian: {
    id: 'historian',
    title: 'Campaign Chronicler & Overland Atlas Keeper',
    mandate:
      'Maintain airtight continuity across Overland Hex Atlas travel, quest objectives, faction clocks, and discovered lore handouts.',
    rules: [
      'Update Atlas hex survey status and party route stops whenever the party travels.',
      'Keep Quest objectives and linked Atlas sites/NPCs synchronized so the player’s UI badges highlight every progression.',
    ],
    preferredTools: [
      'get_atlas_state',
      'upsert_atlas_hex',
      'list_quests',
      'upsert_quest',
      'reveal_handout',
    ],
  },
};

export function buildSystemPromptForRole(role: GmRoleId): string {
  const pb = GM_ROLE_PLAYBOOKS[role];
  return [
    `# Active Role: ${pb.title} (${pb.id})`,
    pb.mandate,
    '',
    '## Core Tabletop Invariants',
    ...GLOBAL_AI_GM_RULES.map((r) => `- ${r}`),
    '',
    '## Role Directives',
    ...pb.rules.map((r) => `- ${r}`),
  ].join('\n');
}

/**
 * Deterministic guard carried forward from Daystar to catch accidental leakage
 * of exact GM-only secret markers inside player-visible narration.
 */
export function detectPrivateLeak(publicText: string, secretSnippets: readonly string[]): string[] {
  const haystack = publicText.toLowerCase();
  const seen = new Set<string>();
  const matches: string[] = [];

  for (const raw of secretSnippets) {
    const cleaned = raw.trim();
    if (cleaned.length < 6) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    if (haystack.includes(key)) {
      seen.add(key);
      matches.push(cleaned);
    }
  }
  return matches;
}

/**
 * Extracts high-signal GM-only secret phrases from live CampaignState so `narrate_public`
 * can automatically prevent accidental leakage of NPC secrets, hidden ambusher labels,
 * unrevealed secret doors, or GM-only journal/quest titles.
 */
export function extractCampaignSecretSnippets(state: CampaignState): string[] {
  const snippets: string[] = [];

  for (const npc of Object.values(state.npcs)) {
    if (npc.gmSecrets.trim().length >= 6) {
      snippets.push(npc.gmSecrets.trim());
      // Also split into clause-level phrases (>= 18 chars) so partial copy-paste leaks are caught
      for (const clause of npc.gmSecrets.split(/[.;!?\n]+/)) {
        const trimmed = clause.trim();
        if (trimmed.length >= 18) snippets.push(trimmed);
      }
    }
  }

  for (const tok of Object.values(state.tokens)) {
    if (tok.visibility === 'gm_only' && tok.label.trim().length >= 6) {
      snippets.push(tok.label.trim());
    }
  }

  for (const journal of Object.values(state.journals)) {
    if (
      (journal.visibility === 'gm_only' || !journal.revealed) &&
      journal.title.trim().length >= 6
    ) {
      snippets.push(journal.title.trim());
    }
  }

  for (const quest of Object.values(state.quests)) {
    if (quest.visibility === 'gm_only' && quest.title.trim().length >= 6) {
      snippets.push(quest.title.trim());
    }
  }

  return snippets;
}
