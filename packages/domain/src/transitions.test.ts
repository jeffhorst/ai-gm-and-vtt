import { describe, expect, it } from 'vitest';
import {
  type ViewerContext,
  applyCommandToState,
  createEmptyCampaignState,
  projectCampaignForViewer,
  projectEventForViewer,
} from './index.js';

const NOW = '2026-12-29T19:30:00.000Z';

describe('@aigm/domain pure transitions & visibility projections', () => {
  it('masks unrevealed secret doors as normal walls and strips hidden tokens, combat entries, gmSecrets, and private whispers', () => {
    let state = createEmptyCampaignState({ id: 'camp-1', name: 'Test', nowIso: NOW });
    const gmIssued = { userId: 'u-gm', role: 'gm' as const, actorId: null };

    const apply = (seq: number, type: string, payload: Record<string, unknown>) => {
      const res = applyCommandToState({
        state,
        command: {
          commandId: `cmd-${seq}`,
          opId: `op-${seq}`,
          campaignId: 'camp-1',
          type,
          payload,
          issuedBy: gmIssued,
          issuedAt: NOW,
        },
        nextSeq: seq,
        eventId: `evt-${seq}`,
        nowIso: NOW,
      });
      state = res.nextState;
      return res.event;
    };

    apply(1, 'scene.upsert', {
      activate: true,
      scene: {
        id: 'scene-1',
        campaignId: 'camp-1',
        name: 'Crypt',
        grid: {},
        walls: [
          {
            id: 'secret-door-1',
            type: 'door',
            x1: 0,
            y1: 0,
            x2: 70,
            y2: 0,
            open: false,
            secret: true,
            revealed: false,
          },
        ],
      },
    });

    apply(2, 'token.spawn', {
      token: {
        id: 'tok-hidden',
        sceneId: 'scene-1',
        actorId: 'actor-ambusher',
        label: 'Hidden Assassin',
        x: 140,
        y: 140,
        visibility: 'gm_only',
      },
    });

    apply(3, 'npc.upsert', {
      npc: {
        id: 'npc-voss',
        campaignId: 'camp-1',
        name: 'Governor Voss',
        attitude: 'hostile',
        publicSummary: 'Provincial governor.',
        gmSecrets: 'Burned the proof of innocence.',
        visibility: 'party',
      },
    });

    apply(4, 'combat.start', {
      combatId: 'comb-1',
      sceneId: 'scene-1',
      combatants: [
        { id: 'c1', actorId: 'actor-dexter', name: 'Dexter', initiative: 14, visibility: 'party' },
        {
          id: 'c2',
          actorId: 'actor-ambusher',
          name: 'Hidden Assassin',
          initiative: 20,
          visibility: 'gm_only',
        },
      ],
    });

    apply(5, 'channel.create', {
      channel: {
        id: 'chan-signet',
        campaignId: 'camp-1',
        name: 'The Pale Signet',
        kind: 'relic',
        visibility: 'actor:actor-dexter',
      },
    });

    const whisperEvent = apply(6, 'message.post', {
      messageId: 'msg-valerius',
      channelId: 'chan-signet',
      senderName: 'Lord Valerius',
      body: 'Do not trust the innkeeper, grandson.',
    });

    const dexterViewer: ViewerContext = {
      userId: 'u-dexter',
      role: 'player',
      actorIds: ['actor-dexter'],
    };
    const otherViewer: ViewerContext = {
      userId: 'u-other',
      role: 'player',
      actorIds: ['actor-other'],
    };
    const gmViewer: ViewerContext = { userId: 'u-gm', role: 'gm', actorIds: [] };

    const dexterState = projectCampaignForViewer(state, dexterViewer);
    const otherState = projectCampaignForViewer(state, otherViewer);
    const gmState = projectCampaignForViewer(state, gmViewer);

    // Secret door disguised as wall for players, visible to GM
    expect(dexterState.scenes['scene-1']?.walls[0]).toMatchObject({
      type: 'wall',
      secret: false,
      revealed: false,
    });
    expect(gmState.scenes['scene-1']?.walls[0]).toMatchObject({
      type: 'door',
      secret: true,
      revealed: false,
    });

    // Hidden token & hidden combatant stripped from players
    expect(dexterState.tokens['tok-hidden']).toBeUndefined();
    expect(dexterState.combats['comb-1']?.combatants.map((c) => c.name)).toEqual(['Dexter']);
    expect(gmState.combats['comb-1']?.combatants.map((c) => c.name)).toEqual([
      'Hidden Assassin',
      'Dexter',
    ]);

    // NPC gmSecrets stripped for players
    expect(dexterState.npcs['npc-voss']?.gmSecrets).toBe('');
    expect(gmState.npcs['npc-voss']?.gmSecrets).toContain('Burned');

    // Private Pale Signet whisper visible ONLY to Dexter + GM, never to otherPlayer
    expect(dexterState.messages['msg-valerius']?.body).toContain('innkeeper');
    expect(otherState.channels['chan-signet']).toBeUndefined();
    expect(otherState.messages['msg-valerius']).toBeUndefined();
    expect(projectEventForViewer(whisperEvent, dexterViewer)).not.toBeNull();
    expect(projectEventForViewer(whisperEvent, otherViewer)).toBeNull();
    expect(projectEventForViewer(whisperEvent, gmViewer)).not.toBeNull();
  });
});
