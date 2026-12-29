import { z } from 'zod';

export const GmAutonomyModeSchema = z.enum(['autonomous', 'confirm_mechanics', 'co_gm_copilot']);
export type GmAutonomyMode = z.infer<typeof GmAutonomyModeSchema>;

export const GmRoleIdSchema = z.enum([
  'lead_gm',
  'rules_referee',
  'tactical_combat',
  'npc_companions',
  'relic_guardian',
  'historian',
]);
export type GmRoleId = z.infer<typeof GmRoleIdSchema>;

export interface AiGmToolDescriptor {
  readonly name: string;
  readonly category: 'read' | 'rules' | 'mechanics' | 'vtt' | 'narrative';
  readonly description: string;
  readonly mutatesState: boolean;
}

/**
 * Canonical Phase 4 MCP + Direct-LLM tool catalog skeleton (shared parity contract).
 */
export const CORE_AI_GM_TOOLS: readonly AiGmToolDescriptor[] = [
  {
    name: 'get_live_scene_snapshot',
    category: 'read',
    description: 'Read structured 2D tactical scene state, tokens, lighting, doors, and combat.',
    mutatesState: false,
  },
  {
    name: 'get_pending_player_actions',
    category: 'read',
    description: 'Read queued player voice/chat/map turns from the browser VTT inbox.',
    mutatesState: false,
  },
  {
    name: 'lookup_pf1e_rule',
    category: 'rules',
    description: 'Search the read-only pf1e.sqlite compendium (27,390 rules + Kingdom Building).',
    mutatesState: false,
  },
  {
    name: 'move_token',
    category: 'vtt',
    description: 'Move a token along a legal 2D path respecting walls, closed doors, and speed.',
    mutatesState: true,
  },
  {
    name: 'focus_camera',
    category: 'vtt',
    description: 'Pan and zoom the player or GM VTT camera onto a token or grid cell.',
    mutatesState: false,
  },
  {
    name: 'narrate_public',
    category: 'narrative',
    description: 'Deliver public narration and trigger per-NPC browser TTS playback.',
    mutatesState: true,
  },
  {
    name: 'whisper_to_actor',
    category: 'narrative',
    description: 'Send a strictly actor-scoped private whisper (e.g., Pale Signet telepathy).',
    mutatesState: true,
  },
];

export interface LlmTextRequest {
  readonly tier: 'fast' | 'primary';
  readonly systemPrompt: string;
  readonly userPrompt: string;
}

export interface LlmProviderAdapter {
  readonly providerId: 'gemini' | 'openai' | 'mock';
  generateText(req: LlmTextRequest): Promise<string>;
}

/**
 * Simple deterministic guard carried forward from Daystar to catch accidental leakage
 * of exact GM-only secret markers inside player-visible narration.
 */
export function detectPrivateLeak(publicText: string, secretSnippets: readonly string[]): string[] {
  const haystack = publicText.toLowerCase();
  return secretSnippets
    .map((s) => s.trim())
    .filter((s) => s.length >= 6 && haystack.includes(s.toLowerCase()));
}
