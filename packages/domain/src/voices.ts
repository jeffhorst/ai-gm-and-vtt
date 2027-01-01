import { z } from 'zod';
import type { NpcDossier } from './entities.js';

export const OPENAI_VOICES = [
  'alloy',
  'ash',
  'ballad',
  'coral',
  'echo',
  'fable',
  'nova',
  'onyx',
  'sage',
  'shimmer',
  'verse',
  'marin',
  'cedar',
] as const;
export const VoiceCastSchema = z.object({
  voice: z.enum(OPENAI_VOICES),
  direction: z.string().trim().min(1).max(450),
  source: z.enum(['auto', 'gm', 'manual']),
});
export type VoiceCast = z.infer<typeof VoiceCastSchema>;
export const SpeechSchema = z.object({
  profileId: z.string().min(1).max(64),
  npcId: z.string().optional(),
  cast: VoiceCastSchema.optional(),
});
export type Speech = z.infer<typeof SpeechSchema>;

const styles: [RegExp, VoiceCast['voice'][], string][] = [
  [/valerius-whisper/i, ['ash'], 'Use a low, intimate aristocratic whisper with dry wit.'],
  [
    /aristocrat-cold|governor|baron|noble/i,
    ['echo', 'ash'],
    'Speak with clipped precision and restrained authority.',
  ],
  [
    /elder-steward|steward|elder/i,
    ['sage', 'ballad'],
    'Use an older, measured voice with a little warmth.',
  ],
  [
    /gruff-brigand|brigand|outlaw/i,
    ['fable', 'onyx'],
    'Use a rough, low register and short, blunt phrases.',
  ],
  [
    /doctor|surgeon|healer|physician/i,
    ['marin', 'sage'],
    'Speak calmly and precisely, with a reassuring bedside manner.',
  ],
  [
    /guard|warden|sergeant|soldier/i,
    ['cedar', 'echo'],
    'Project clearly, using crisp commands and deliberate pauses.',
  ],
  [
    /merchant|trader|factor|clerk|ferry/i,
    ['coral', 'verse', 'alloy'],
    'Keep a brisk businesslike rhythm, articulating names and prices carefully.',
  ],
  [
    /priest|chaplain|acolyte/i,
    ['ballad', 'sage'],
    'Speak gently with measured pauses and quiet conviction.',
  ],
];
const deliveries = [
  'Use a conversational tone and a relaxed pace.',
  'Speak with bright energy and clear, short phrases.',
  'Use a reflective tone with soft pauses between thoughts.',
  'Speak plainly with dry humor and understated emphasis.',
];
export function castNpc(
  npc: Pick<NpcDossier, 'id' | 'name' | 'voiceProfileId' | 'publicSummary' | 'cast'>,
): VoiceCast {
  if (npc.cast) return npc.cast;
  const role =
    styles.find(([pattern]) => pattern.test(npc.voiceProfileId ?? '')) ??
    styles.find(([pattern]) => pattern.test(npc.name)) ??
    styles.find(([pattern]) => pattern.test(npc.publicSummary.slice(0, 100)));
  let hash = 0;
  for (const ch of npc.id) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
  const voices = role?.[1] ?? OPENAI_VOICES;
  return {
    voice: voices[hash % voices.length] ?? 'alloy',
    direction: role?.[2] ?? deliveries[hash % deliveries.length] ?? 'Speak naturally.',
    source: 'auto',
  };
}
export function npcSpeech(npc: NpcDossier): Speech {
  return { npcId: npc.id, profileId: npc.voiceProfileId || 'neutral-npc', cast: castNpc(npc) };
}
