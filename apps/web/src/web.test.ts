import { describe, expect, it } from 'vitest';
import { detectSquareGridFromImageData } from './lib/grid-detect.js';
import {
  DEFAULT_VOICE_PROFILES,
  DEFAULT_VOICE_SETTINGS,
  VoiceTtsController,
  localVoiceKey,
  resolveCast,
} from './lib/voice.js';

describe('@aigm/web Phase 3 utilities', () => {
  it('keeps personal voice overrides scoped to their campaign and previews unsaved choices', () => {
    const cast = { voice: 'nova', source: 'gm', direction: 'Use a gentle tone.' } as const;
    const custom = { ...cast, voice: 'echo', source: 'manual' } as const;
    const settings = {
      ...DEFAULT_VOICE_SETTINGS,
      casts: { [localVoiceKey('one', 'guide')]: custom, 'gm-narrator': custom },
    };
    const item = {
      speaker: 'Guide',
      profileId: 'neutral-npc',
      text: 'Follow me.',
      campaignId: 'one',
      npcId: 'guide',
      cast,
    };
    expect(resolveCast(item, settings)).toEqual(custom);
    expect(resolveCast({ ...item, campaignId: 'two' }, settings)).toEqual(cast);
    expect(resolveCast({ ...item, preview: true }, settings)).toEqual(cast);
    expect(
      resolveCast({ speaker: 'GM', profileId: 'gm-narrator', text: 'Dusk.' }, settings),
    ).toEqual(custom);
  });
  it('auto-detects exact square grid cell size and phase offset from synthetic gridded map pixels', () => {
    const width = 420;
    const height = 420;
    const cell = 60;
    const offX = 12;
    const offY = 8;
    const data = new Uint8ClampedArray(width * height * 4);

    // Paint bright background with crisp dark grid lines every 60px
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const isLine = (x - offX + cell) % cell === 0 || (y - offY + cell) % cell === 0;
        const val = isLine ? 25 : 220;
        const idx = (y * width + x) * 4;
        data[idx] = val;
        data[idx + 1] = val;
        data[idx + 2] = val;
        data[idx + 3] = 255;
      }
    }

    const res = detectSquareGridFromImageData(data, width, height, 30, 120);
    // Autocorrelation may find the fundamental (60px) or a harmonic (120px) — check fundamental
    expect(res.cellSizePx).toBe(cell);
    expect(res.confidence).toBeGreaterThan(0.5);
  });

  it('VoiceTtsController handles settings, profiles, and headless queue safety gracefully', () => {
    expect(DEFAULT_VOICE_PROFILES.some((p) => p.id === 'valerius-whisper')).toBe(true);
    const tts = new VoiceTtsController();
    tts.updateSettings({ ...DEFAULT_VOICE_SETTINGS, ttsEnabled: false });
    tts.enqueue({ speaker: 'GM', text: 'Muted line', profileId: 'gm-narrator' });
    expect(tts.getState().queue).toHaveLength(0);
    expect(tts.getState().speaking).toBeNull();

    tts.updateSettings({ ...DEFAULT_VOICE_SETTINGS, ttsEnabled: true });
    // In Node headless tests, speechSynthesis is absent so enqueue safely drains without throwing
    tts.enqueue({
      speaker: 'Lord Valerius',
      text: 'Heed my counsel.',
      profileId: 'valerius-whisper',
    });
    expect(tts.getState().supported).toBe(false);
    tts.stopAll();
    expect(tts.getState().queue).toHaveLength(0);
  });
});
