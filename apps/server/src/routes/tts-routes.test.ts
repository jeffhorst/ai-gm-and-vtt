import Fastify from 'fastify';
import { expect, it, vi } from 'vitest';
import { registerTtsRoutes } from './tts-routes.js';

it('distinguishes a configured key from exhausted credits without exposing provider messages', async () => {
  const app = Fastify();
  try {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json(
          {
            error: { code: 'credit_balance_exhausted', message: 'private provider details' },
          },
          { status: 429 },
        ),
      ),
    );
    registerTtsRoutes(app);
    expect((await app.inject('/api/tts/status')).json().openaiAvailable).toBe(true);
    const result = await app.inject({
      method: 'POST',
      url: '/api/tts/speak',
      payload: { provider: 'openai', text: 'Testing the narrator.' },
    });
    expect(result.statusCode).toBe(502);
    expect(result.json().error).toContain('API credits exhausted');
    expect(result.body).not.toContain('private provider details');
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app.close();
  }
});

it('forwards voice and direction, separating cache entries for different performances', async () => {
  const app = Fastify();
  try {
    vi.stubEnv('OPENAI_API_KEY', 'test-key');
    const speak = vi.fn(async () => new Response('sample'));
    vi.stubGlobal('fetch', speak);
    registerTtsRoutes(app);
    const request = (voiceOverride: string, actingDirection: string) =>
      app.inject({
        method: 'POST',
        url: '/api/tts/speak',
        payload: {
          text: 'Our boat leaves soon.',
          provider: 'openai',
          voiceOverride,
          actingDirection,
        },
      });
    expect((await request('cedar', 'Whisper')).statusCode).toBe(200);
    expect(speak).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: expect.stringContaining('"instructions":"Whisper"') }),
    );
    expect(speak).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ body: expect.stringContaining('"voice":"cedar"') }),
    );
    expect((await request('cedar', 'Whisper')).headers['x-tts-cache']).toBe('hit');
    await request('cedar', 'Shout');
    await request('nova', 'Shout');
    expect((await request('invalid', 'Shout')).statusCode).toBe(400);
    expect(speak).toHaveBeenCalledTimes(3);
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    await app.close();
  }
});
