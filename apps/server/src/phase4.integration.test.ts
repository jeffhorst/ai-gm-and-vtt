import { resolve } from 'node:path';
import type { EphemeralVttSignal } from '@aigm/ai-gm';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const TEST_PF1E_DB = resolve(import.meta.dirname, '../../../fixtures/pf1e-test.sqlite');

describe('Phase 4 AI GM Integration: Perception, Tools, Leak Guard, Signals, Inbox & Confirm Mechanics', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      const fn = cleanups.pop();
      if (fn) await fn();
    }
  });

  it('enforces wall blocking, AoOs, PF1e spells/loot/undo, leak guard, Pale Signet isolation, signals, inbox wait & confirm_mechanics', async () => {
    const srv = await buildServer({
      campaignDbPath: ':memory:',
      pf1eDbPath: TEST_PF1E_DB,
      allowSoloFallback: true,
    });
    cleanups.push(async () => srv.close());

    // Capture live ephemeral VTT signals broadcast during tool execution
    const signals: EphemeralVttSignal[] = [];
    const unsubSignals = srv.aiService.subscribeSignals((_cid, sig) => signals.push(sig));
    cleanups.push(async () => unsubSignals());

    // Seed Roadside Ambush demo campaign
    const seedRes = await srv.app.inject({
      method: 'POST',
      url: '/api/campaigns/seed-demo',
      payload: {},
    });
    expect(seedRes.statusCode).toBe(201);
    const { campaignId, dexterActorId } = seedRes.json() as {
      campaignId: string;
      dexterActorId: string;
    };

    const callTool = async (
      toolName: string,
      args: Record<string, unknown> = {},
      autonomyMode: 'autonomous' | 'confirm_mechanics' = 'autonomous',
    ) => {
      const res = await srv.app.inject({
        method: 'POST',
        url: `/api/campaigns/${campaignId}/ai/tools/${toolName}`,
        payload: { args, autonomyMode },
      });
      expect(res.statusCode).toBe(200);
      return (res.json() as { result: Record<string, unknown> }).result;
    };

    // 1. Live 2D Perception Snapshot
    const snapRes = await srv.app.inject({
      method: 'GET',
      url: `/api/campaigns/${campaignId}/ai/snapshot`,
    });
    expect(snapRes.statusCode).toBe(200);
    const { snapshot } = snapRes.json() as {
      snapshot: {
        scene: { id: string; doors: Array<{ id: string; open: boolean; secret: boolean }> };
        tokens: Array<{
          tokenId: string;
          actorId: string;
          label: string;
          gridCol: number;
          gridRow: number;
        }>;
      };
    };
    expect(snapshot.tokens.length).toBeGreaterThanOrEqual(4);
    const marekTok = snapshot.tokens.find((t) => t.actorId === 'actor-bandit-marek');
    const goblinTok = snapshot.tokens.find((t) => t.actorId === 'actor-goblin-raider');
    expect(marekTok).toBeDefined();
    expect(goblinTok).toBeDefined();

    // 2. move_token blocks clipping through the closed tollhouse south door / wall!
    const blockedMove = await callTool('move_token', {
      tokenId: marekTok?.tokenId,
      targetCol: 8,
      targetRow: 7, // across the closed south door / wall
    });
    expect(blockedMove.ok).toBe(false);
    expect(String(blockedMove.summary)).toContain('Blocked');

    // Open the regular tollhouse door -> moving through it now succeeds!
    const frontDoor = snapshot.scene.doors.find((d) => !d.secret);
    expect(frontDoor).toBeDefined();
    const openDoor = await callTool('toggle_door', { wallId: frontDoor?.id, open: true });
    expect(openDoor.ok).toBe(true);

    const legalMove = await callTool('move_token', {
      tokenId: marekTok?.tokenId,
      targetCol: 8,
      targetRow: 7,
    });
    expect(legalMove.ok).toBe(true);

    // 3. PF1e rules lookup + Grave Touch + Spell Cast + Loot + NPC + Quest + 1-click Undo
    const ruleHit = await callTool('get_spell', { queryOrSlug: 'cause fear' });
    expect(ruleHit.ok).toBe(true);
    const kingRule = await callTool('get_kingmaker_rule', { query: 'kingdom' });
    expect(kingRule.ok).toBe(true);

    const castRes = await callTool('resolve_spell_cast', {
      casterId: dexterActorId,
      spellName: 'Cause Fear',
      targetId: 'actor-goblin-raider',
    });
    expect(castRes.ok).toBe(true);

    const graveRes = await callTool('resolve_spell_cast', {
      casterId: dexterActorId,
      spellName: 'Grave Touch',
      targetId: 'actor-goblin-raider',
      isGraveTouch: true,
    });
    expect(graveRes.ok).toBe(true);

    const beforeTrade = srv.aiService.getCampaignState(campaignId);
    const trade = await callTool('manage_gear', {
      text: `/coin ${dexterActorId} +2gp\n/buy ${dexterActorId} "Test rope" 5sp 2 lb=1`,
    });
    expect(trade.ok).toBe(true);
    expect(trade.summary).toContain('Test rope');
    const updated = srv.aiService.getCampaignState(campaignId);
    expect(Object.values(updated.items).find((i) => i.name === 'Test rope')).toMatchObject({
      quantity: 2,
      weightEachLb: 1,
    });
    expect(
      Object.values(updated.messages).filter((m) => m.body.includes('Test rope')),
    ).toHaveLength(1);
    const undoTrade = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/undo`,
      payload: {},
    });
    expect(undoTrade.statusCode).toBe(200);
    const reverted = srv.aiService.getCampaignState(campaignId);
    expect(reverted.actors[dexterActorId]?.currency).toEqual(
      beforeTrade.actors[dexterActorId]?.currency,
    );
    expect(reverted.items).toEqual(beforeTrade.items);
    expect(reverted.messages).toEqual(beforeTrade.messages);
    const lootRes = await callTool('grant_loot', {
      title: 'Bandit Lockbox',
      gp: 35,
      items: [{ name: 'Silver Signet Ring', valueGp: 50, weightEachLb: 0.1 }],
    });
    expect(lootRes.ok).toBe(true);

    const npcRes = await callTool('upsert_npc', {
      id: 'npc-road-warden',
      name: 'Warden Kael',
      attitude: 'friendly',
      voiceProfileId: 'neutral-npc',
      publicSummary: 'Patrol sergeant watching the northern ford.',
    });
    expect(npcRes.ok).toBe(true);
    const npcId = 'npc-road-warden';
    const readNpc = () => {
      const npc = srv.aiService.getCampaignState(campaignId).npcs[npcId];
      if (!npc) throw new Error('Missing NPC');
      return npc;
    };
    expect(readNpc().cast).toMatchObject({
      source: 'auto',
      direction: expect.stringContaining('commands'),
    });
    const direction = 'Use brisk phrases and a warm, resonant tone.';
    await callTool('upsert_npc', {
      id: npcId,
      name: 'Warden Kael',
      openaiVoice: 'verse',
      actingDirection: direction,
    });
    await callTool('upsert_npc', { id: npcId, name: 'Warden Kael', attitude: 'helpful' });
    expect(readNpc().cast).toEqual({ source: 'gm', voice: 'verse', direction });
    await callTool('narrate_public', { speakerNpcId: npcId, text: 'Watch the river.' });
    const posted = Object.values(srv.aiService.getCampaignState(campaignId).messages).find(
      (m) => m.body === 'Watch the river.',
    );
    expect(posted?.speech).toMatchObject({ npcId, cast: readNpc().cast });
    expect(signals).toContainEqual(
      expect.objectContaining({ kind: 'tts_speak', speech: posted?.speech }),
    );
    const manual = {
      source: 'manual',
      voice: 'cedar',
      direction: 'Speak in a clear, gentle tone.',
    };
    const save = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/commands`,
      payload: {
        opId: 'manual-voice',
        type: 'npc.upsert',
        payload: { npc: { ...readNpc(), cast: manual } },
      },
    });
    expect(save.statusCode).toBe(200);
    await callTool('upsert_npc', {
      id: npcId,
      name: 'Warden Kael',
      openaiVoice: 'echo',
      actingDirection: 'Speak quickly.',
    });
    expect(readNpc().cast).toEqual(manual);

    const questRes = await callTool('upsert_quest', {
      id: 'quest-ford-patrol',
      title: 'Report to Warden Kael',
      status: 'started',
      summary: 'Warn the warden about Marek’s ambush.',
    });
    expect(questRes.ok).toBe(true);

    // Undo cleanly reverts the latest AI quest mutation
    const undoRes = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/undo`,
      payload: {},
    });
    expect(undoRes.statusCode).toBe(200);
    const postUndoState = srv.aiService.getCampaignState(campaignId);
    expect(postUndoState.quests['quest-ford-patrol']).toBeUndefined();

    // 4. Private Leak Guard blocks gm_only NPC secret from public narration
    const leaked = await callTool('narrate_public', {
      text: 'Marek boasts that he carries a wax-sealed bounty writ signed by Governor Voss offering 500 gp for Dexter alive or dead.',
    });
    expect(leaked.ok).toBe(false);
    expect(leaked.blockedByLeakGuard).toBe(true);

    // Clean public narration succeeds & emits tts_speak signal
    const cleanNarration = await callTool('narrate_public', {
      speakerNpcId: 'npc-marek',
      text: 'Hold right there, traveler! Drop your coin purse on the cobbles.',
    });
    expect(cleanNarration.ok).toBe(true);
    expect(signals.some((s) => s.kind === 'tts_speak' && s.profileId === 'gruff-brigand')).toBe(
      true,
    );

    // 5. Private Pale Signet whisper stays isolated to Dexter + GM
    const whisperRes = await callTool('whisper_to_actor', {
      actorId: dexterActorId,
      senderName: 'Lord Valerius Nightshade',
      text: 'Strike the goblin first, grandson; let terror spread.',
      voiceProfileId: 'valerius-whisper',
    });
    expect(whisperRes.ok).toBe(true);
    expect(
      signals.some((s) => s.kind === 'tts_speak' && s.visibility === `actor:${dexterActorId}`),
    ).toBe(true);

    // Another player actor cannot see Dexter's Pale Signet whisper
    const bystanderState = srv.engine.getCampaignState(campaignId, {
      userId: 'other-player',
      role: 'player',
      actorIds: ['actor-some-ally'],
    });
    expect(
      Object.values(bystanderState.messages).some((m) =>
        m.body.includes('Strike the goblin first'),
      ),
    ).toBe(false);

    // 6. Ephemeral focus_camera, ping_square, request_player_roll signals
    await callTool('focus_camera', { tokenId: marekTok?.tokenId });
    await callTool('ping_square', { col: 8, row: 7, label: 'Tollhouse Door' });
    await callTool('request_player_roll', {
      actorId: dexterActorId,
      label: 'Dexter: Perception vs Ambush',
      modifierTotal: 1,
      targetDc: 15,
      preferredMode: 'physical',
    });
    expect(signals.some((s) => s.kind === 'camera_focus')).toBe(true);
    expect(signals.some((s) => s.kind === 'square_ping')).toBe(true);
    expect(signals.some((s) => s.kind === 'roll_request')).toBe(true);

    // 7. Direct Mock Orchestrator + Confirm Mechanics pause & approval flow
    const goblinHpBefore =
      srv.aiService.getCampaignState(campaignId).actors['actor-goblin-raider']?.hpCurrent ?? 0;
    const turnRes = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/run-turn`,
      payload: {
        provider: 'mock',
        role: 'tactical_combat',
        autonomyMode: 'confirm_mechanics',
        playerInput: 'Dexter blasts the goblin!',
        mockScript: [
          {
            text: 'Applying 3 damage to Goblin Raider.',
            toolCalls: [
              {
                id: 'tc-1',
                name: 'modify_hp',
                args: { actorId: 'actor-goblin-raider', delta: -3, reason: 'Magic Missile' },
              },
            ],
          },
        ],
      },
    });
    expect(turnRes.statusCode).toBe(200);
    const { turn } = turnRes.json() as { turn: { pendingApprovalIds: string[] } };
    expect(turn.pendingApprovalIds).toHaveLength(1);
    // HP must NOT have changed while paused!
    expect(
      srv.aiService.getCampaignState(campaignId).actors['actor-goblin-raider']?.hpCurrent,
    ).toBe(goblinHpBefore);

    // Approve the paused tool -> HP updates now!
    const approvalId = turn.pendingApprovalIds[0] ?? '';
    for (const payload of [{}, { decision: 'unknown' }]) {
      const invalid = await srv.app.inject({
        method: 'POST',
        url: `/api/campaigns/${campaignId}/ai/approvals/${approvalId}`,
        payload,
      });
      expect(invalid.statusCode).toBe(400);
      expect(
        srv.aiService.getCampaignState(campaignId).actors['actor-goblin-raider']?.hpCurrent,
      ).toBe(goblinHpBefore);
    }
    const approveRes = await srv.app.inject({
      method: 'POST',
      url: `/api/campaigns/${campaignId}/ai/approvals/${approvalId}`,
      payload: { decision: 'approve' },
    });
    expect(approveRes.statusCode).toBe(200);
    expect(
      srv.aiService.getCampaignState(campaignId).actors['actor-goblin-raider']?.hpCurrent,
    ).toBe(goblinHpBefore - 3);

    // 8. Player Turn Inbox wait wakes immediately when a player posts an action
    const waitPromise = srv.aiService.waitForPlayerAction(campaignId, 3000);
    srv.aiService.enqueuePlayerAction(campaignId, {
      kind: 'voice',
      actorId: dexterActorId,
      actorName: 'Dexter Nightshade',
      summary: 'I step behind the overturned cart and ready Cause Fear.',
    });
    const waited = await waitPromise;
    expect(waited.timedOut).toBe(false);
    expect(waited.actions.some((a) => a.summary.includes('overturned cart'))).toBe(true);
  });
});
