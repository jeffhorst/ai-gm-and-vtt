import { createHash } from 'node:crypto';
import { OPENAI_VOICES } from '@aigm/domain';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';

interface NeuralVoicePreset {
  readonly id: string;
  readonly geminiVoice: string;
  readonly openaiVoice: string;
  readonly direction: string;
}

const DEFAULT_PRESET: NeuralVoicePreset = {
  id: 'gm-narrator',
  geminiVoice: 'Charon',
  openaiVoice: 'onyx',
  direction:
    'Narrate in a rich, measured, atmospheric dark-fantasy audiobook voice with clear diction and subtle dramatic pacing',
};

const VOICE_PRESETS: Readonly<Record<string, NeuralVoicePreset>> = {
  'gm-narrator': DEFAULT_PRESET,
  'valerius-whisper': {
    id: 'valerius-whisper',
    geminiVoice: 'Enceladus',
    openaiVoice: 'ash',
    direction:
      'Speak in a cold, aristocratic, eerily intimate telepathic whisper with refined condescension',
  },
  'aristocrat-cold': {
    id: 'aristocrat-cold',
    geminiVoice: 'Orus',
    openaiVoice: 'echo',
    direction: 'Speak with icy noble authority, clipped cadence, and quiet disdain',
  },
  'elder-steward': {
    id: 'elder-steward',
    geminiVoice: 'Algenib',
    openaiVoice: 'sage',
    direction: 'Speak as an aged, weathered, deeply loyal family steward with quiet gravity',
  },
  'gruff-brigand': {
    id: 'gruff-brigand',
    geminiVoice: 'Fenrir',
    openaiVoice: 'fable',
    direction: 'Speak in a gruff, gravelly, menacing outlaw voice',
  },
  'neutral-npc': {
    id: 'neutral-npc',
    geminiVoice: 'Aoede',
    openaiVoice: 'alloy',
    direction: 'Speak naturally and expressively as a character in a fantasy world',
  },
};

const SpeakRequestSchema = z.object({
  text: z.string().trim().min(1).max(2400),
  profileId: z.string().trim().max(64).default('gm-narrator'),
  provider: z.enum(['gemini', 'openai']).default('gemini'),
  actingDirection: z.string().trim().min(1).max(450).optional(),
  voiceOverride: z.string().trim().max(64).optional(),
});

interface CachedAudio {
  readonly mimeType: string;
  readonly buffer: Buffer;
}

const MAX_CACHE_ENTRIES = 64;
const audioCache = new Map<string, CachedAudio>();

function cacheGet(key: string): CachedAudio | undefined {
  const hit = audioCache.get(key);
  if (!hit) return undefined;
  audioCache.delete(key);
  audioCache.set(key, hit);
  return hit;
}

function cacheSet(key: string, value: CachedAudio): void {
  if (audioCache.has(key)) audioCache.delete(key);
  audioCache.set(key, value);
  while (audioCache.size > MAX_CACHE_ENTRIES) {
    const oldest = audioCache.keys().next().value;
    if (oldest) audioCache.delete(oldest);
    else break;
  }
}

export function sanitizeSpeechText(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[*_~#>]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1800);
}

/**
 * Wraps raw signed 16-bit little-endian mono PCM (returned by Gemini TTS) in a standard 44-byte WAV header.
 */
export function pcm16ToWav(pcm: Buffer, sampleRate = 24000, channels = 1): Buffer {
  const bitsPerSample = 16;
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); // PCM
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

function parseSampleRate(mimeType: string | undefined): number {
  if (!mimeType) return 24000;
  const match = /rate=(\d+)/i.exec(mimeType);
  const parsed = match?.[1] ? Number(match[1]) : 24000;
  return Number.isFinite(parsed) && parsed >= 8000 && parsed <= 96000 ? parsed : 24000;
}

async function synthesizeGemini(params: {
  apiKey: string;
  text: string;
  voiceName: string;
  direction: string;
  signal: AbortSignal;
}): Promise<CachedAudio> {
  const model = process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(params.apiKey)}`;
  const prompt = `${params.direction}:\n${params.text}`;

  const res = await fetch(url, {
    method: 'POST',
    signal: params.signal,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        responseModalities: ['AUDIO'],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: {
              voiceName: params.voiceName,
            },
          },
        },
      },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini TTS error (HTTP ${res.status}): ${errText.slice(0, 180)}`);
  }

  const json = (await res.json()) as {
    candidates?: Array<{
      content?: {
        parts?: Array<{
          inlineData?: { mimeType?: string; data?: string };
        }>;
      };
    }>;
  };

  const inline = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data)?.inlineData;
  if (!inline?.data) {
    throw new Error('Gemini TTS returned no audio payload.');
  }

  const raw = Buffer.from(inline.data, 'base64');
  const mime = inline.mimeType ?? 'audio/L16;codec=pcm;rate=24000';
  if (mime.toLowerCase().includes('pcm') || mime.toLowerCase().includes('l16')) {
    return {
      mimeType: 'audio/wav',
      buffer: pcm16ToWav(raw, parseSampleRate(mime)),
    };
  }
  return { mimeType: mime, buffer: raw };
}

async function synthesizeOpenAi(params: {
  apiKey: string;
  text: string;
  voiceName: string;
  direction: string;
  signal: AbortSignal;
}): Promise<CachedAudio> {
  const baseUrl = (process.env.OPENAI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
  const model = process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts';
  const res = await fetch(`${baseUrl}/audio/speech`, {
    method: 'POST',
    signal: params.signal,
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${params.apiKey}`,
    },
    body: JSON.stringify({
      model,
      voice: params.voiceName,
      input: params.text,
      instructions: params.direction,
      response_format: 'mp3',
    }),
  });

  if (!res.ok) {
    // Provider error messages can echo credentials. Expose only a diagnostic code.
    const body = (await res.json().catch(() => null)) as { error?: { code?: string } } | null;
    const code = body?.error?.code;
    if (code === 'credit_balance_exhausted') {
      throw new Error('OpenAI API credits exhausted. Check your API billing balance.');
    }
    if (res.status === 401) throw new Error('OpenAI rejected the API key.');
    throw new Error(`OpenAI TTS error (HTTP ${res.status})`);
  }

  const arr = await res.arrayBuffer();
  return { mimeType: 'audio/mpeg', buffer: Buffer.from(arr) };
}

export function registerTtsRoutes(app: FastifyInstance): void {
  app.get('/api/tts/status', async () => {
    return {
      geminiAvailable: Boolean(process.env.GEMINI_API_KEY?.trim()),
      openaiAvailable: Boolean(process.env.OPENAI_API_KEY?.trim()),
      geminiModel: process.env.GEMINI_TTS_MODEL || 'gemini-2.5-flash-preview-tts',
      profiles: Object.values(VOICE_PRESETS).map((p) => ({
        id: p.id,
        geminiVoice: p.geminiVoice,
        openaiVoice: p.openaiVoice,
      })),
    };
  });

  app.post('/api/tts/speak', async (req, reply) => {
    const parsed = SpeakRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: parsed.error.flatten() });
    }

    const cleanText = sanitizeSpeechText(parsed.data.text);
    if (!cleanText) {
      return reply.code(400).send({ error: 'Text contains no speakable content.' });
    }

    const preset = VOICE_PRESETS[parsed.data.profileId] ?? DEFAULT_PRESET;
    const { provider } = parsed.data;
    const voiceName =
      parsed.data.voiceOverride ||
      (provider === 'gemini' ? preset.geminiVoice : preset.openaiVoice);

    if (provider === 'openai' && !OPENAI_VOICES.some((v) => v === voiceName))
      return reply.code(400).send({ error: 'Unknown OpenAI voice.' });
    const direction =
      provider === 'openai' ? (parsed.data.actingDirection ?? preset.direction) : preset.direction;
    const cacheKey = createHash('sha256')
      .update(JSON.stringify([provider, voiceName, direction, cleanText]))
      .digest('hex');

    const cached = cacheGet(cacheKey);
    if (cached) {
      return reply
        .header('x-tts-cache', 'hit')
        .header('cache-control', 'private, max-age=300')
        .type(cached.mimeType)
        .send(cached.buffer);
    }

    const signal = AbortSignal.timeout(45000);
    try {
      let audio: CachedAudio;
      if (provider === 'gemini') {
        const apiKey = process.env.GEMINI_API_KEY?.trim();
        if (!apiKey) {
          return reply
            .code(503)
            .send({ error: 'GEMINI_API_KEY is not configured on the VTT server.' });
        }
        audio = await synthesizeGemini({
          apiKey,
          text: cleanText,
          voiceName,
          direction: preset.direction,
          signal,
        });
      } else {
        const apiKey = process.env.OPENAI_API_KEY?.trim();
        if (!apiKey) {
          return reply
            .code(503)
            .send({ error: 'OPENAI_API_KEY is not configured on the VTT server.' });
        }
        audio = await synthesizeOpenAi({
          apiKey,
          text: cleanText,
          voiceName,
          direction,
          signal,
        });
      }

      cacheSet(cacheKey, audio);
      return reply
        .header('x-tts-cache', 'miss')
        .header('cache-control', 'private, max-age=300')
        .type(audio.mimeType)
        .send(audio.buffer);
    } catch (err) {
      return reply.code(502).send({
        error: err instanceof Error ? err.message : 'TTS synthesis failed.',
      });
    }
  });
}
