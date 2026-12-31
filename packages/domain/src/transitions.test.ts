import { describe, expect, it } from 'vitest';
import {
  ActorSchema,
  type ViewerContext,
  applyCommandToState,
  createEmptyCampaignState,
  projectCampaignForViewer,
  projectEventForViewer,
} from './index.js';

const NOW = '2026-12-29T19:30:00.000Z';

describe('@aigm/domain pure transitions & visibility projections', () => {
  it('posts a public roll once in Table Chat and excludes private rolls and details', () => {
    let state = createEmptyCampaignState({ id: 'rolls', name: 'Rolls', nowIso: NOW });
    function record(seq: number, overrides: Record<string, unknown> = {}) {
      const result = applyCommandToState({
        state,
        nextSeq: seq,
        eventId: `evt-${seq}`,
        nowIso: NOW,
        command: {
          commandId: `cmd-${seq}`,
          opId: `op-${seq}`,
          campaignId: 'rolls',
          type: 'rules.record_roll',
          issuedBy: { userId: 'gm', role: 'gm', actorId: null },
          issuedAt: NOW,
          payload: {
            label: 'Perception',
            expression: '1d20+3',
            total: 18,
            summary: 'Perception 18 vs DC 15 (Success)',
            details: { private: 'hidden' },
            ...overrides,
          },
        },
      });
      state = result.nextState;
      return result.event;
    }
    const event = record(1);
    expect(state.messages['roll-evt-1']).toMatchObject({
      channelId: 'chan-public',
      body: event.uiAttention?.summary,
      createdAt: NOW,
      senderName: 'Dice roll',
    });
    record(2, { visibility: 'gm_only' });
    record(3, { visibility: 'actor:pc' });
    record(4, { actorId: 'unknown' });
    expect(Object.keys(state.messages)).toHaveLength(1);
    record(5, { mode: 'physical' });
    expect(state.messages['roll-evt-5']?.senderName).toBe('Physical roll');
    expect(JSON.stringify(state.messages)).not.toContain('hidden');
  });
  it('distinguishes direct HP edits from damage and healing', () => {
    let state = createEmptyCampaignState({ id: 'hp', name: 'HP', nowIso: NOW });
    state.actors.pc = ActorSchema.parse({
      id: 'pc',
      campaignId: 'hp',
      name: 'Scout',
      kind: 'pc',
      hpCurrent: 8,
      hpMax: 8,
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
    });
    let seq = 0;
    function update(type: string, payload: Record<string, unknown>) {
      seq++;
      state = applyCommandToState({
        state,
        nextSeq: seq,
        eventId: `evt-${seq}`,
        nowIso: NOW,
        command: {
          commandId: `cmd-${seq}`,
          opId: `op-${seq}`,
          campaignId: 'hp',
          type,
          payload: { actorId: 'pc', ...payload },
          issuedBy: { userId: 'player', role: 'player', actorId: 'pc' },
          issuedAt: NOW,
        },
      }).nextState;
    }
    expect(() =>
      update('actor.set_hp', { actorId: 'other', field: 'hpCurrent', value: 4 }),
    ).toThrow(/Forbidden/);
    expect(() => update('actor.set_hp', { field: 'hpTemp', value: -1 })).toThrow(/negative/);
    expect(() => update('actor.set_hp', { field: 'hpCurrent', value: 9 })).toThrow(/max HP/);
    update('actor.set_hp', { field: 'hpTemp', value: 3 });
    update('actor.set_hp', { field: 'hpCurrent', value: 2 });
    expect(state.actors.pc).toMatchObject({ hpTemp: 3, hpCurrent: 2 });
    update('actor.modify_hp', { delta: -6 });
    expect(state.actors.pc).toMatchObject({ hpTemp: 0, hpCurrent: -1 });
    update('actor.modify_hp', { delta: 15 });
    expect(state.actors.pc).toMatchObject({ hpTemp: 0, hpCurrent: 8 });
  });
  it('edits owned stacks and stash gear, protects other players, and unpacks removed bags', () => {
    let state = createEmptyCampaignState({ id: 'gear', name: 'Gear', nowIso: NOW });
    let seq = 0;
    function run(type: string, payload: Record<string, unknown>, gm = false) {
      seq++;
      state = applyCommandToState({
        state,
        nextSeq: seq,
        eventId: `evt-${seq}`,
        nowIso: NOW,
        command: {
          commandId: `cmd-${seq}`,
          opId: `op-${seq}`,
          campaignId: 'gear',
          type,
          payload,
          issuedBy: { userId: 'u', role: gm ? 'gm' : 'player', actorId: 'pc' },
          issuedAt: NOW,
        },
      }).nextState;
    }
    run(
      'actor.upsert',
      {
        actor: {
          id: 'pc',
          campaignId: 'gear',
          name: 'Scout',
          kind: 'pc',
          currency: { pp: 1, gp: 0, sp: 0, cp: 0 },
          hpCurrent: 8,
          hpMax: 8,
          abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
          trackedResources: [
            { id: 'pc-res-food', name: 'Food', current: 2, max: 2, resetOn: 'consumable' },
          ],
        },
      },
      true,
    );
    run(
      'inventory.upsert_container',
      { container: { id: 'pc-cont-bag', name: 'Bag', ownerActorId: 'pc' } },
      true,
    );
    for (const item of [
      { id: 'pc-item-bag', name: 'Bag', ownerActorId: 'pc', equippedSlot: 'worn' },
      {
        id: 'pc-item-food',
        name: 'Food',
        ownerActorId: 'pc',
        quantity: 2,
        containerId: 'pc-cont-bag',
      },
      { id: 'wand', name: 'Wand', ownerActorId: null, charges: 5 },
      { id: 'other', name: 'Sword', ownerActorId: 'another' },
    ])
      run('inventory.upsert_item', { item }, true);
    const adjust = (itemId: string, delta: number) =>
      run('inventory.adjust_quantity', { itemId, delta });
    const remove = (itemId: string, expectedQuantity: number) =>
      run('inventory.remove_item', { itemId, expectedQuantity });
    expect(() => adjust('other', 1)).toThrow(/Forbidden/);
    expect(() => remove('other', 1)).toThrow(/Forbidden/);
    expect(() => adjust('wand', -1)).toThrow(/last copy/);
    adjust('wand', 1);
    expect(state.items.wand).toMatchObject({ quantity: 2, charges: 5 });
    expect(() => remove('wand', 1)).toThrow(/changed/);
    remove('wand', 2);
    expect(state.items.wand).toBeUndefined();
    adjust('pc-item-food', -1);
    expect(state.actors.pc?.trackedResources[0]).toMatchObject({ current: 1, max: 1 });
    remove('pc-item-bag', 1);
    expect(state.containers['pc-cont-bag']).toBeUndefined();
    expect(state.items['pc-item-food']).toMatchObject({ quantity: 1, containerId: null });
    remove('pc-item-food', 1);
    expect(state.actors.pc?.trackedResources).toHaveLength(0);
    const purchase = (id: string, valueGp: number, gm = true) =>
      run(
        'inventory.purchase_item',
        {
          item: { id, ownerActorId: 'pc', name: 'Silver ring', quantity: 2, valueGp },
        },
        gm,
      );
    expect(() => purchase('ring-a', 1, false)).toThrow(/Forbidden/);
    purchase('ring-a', 1.23);
    expect(state.actors.pc?.currency).toEqual({ pp: 0, gp: 7, sp: 5, cp: 4 });
    expect(state.items['ring-a']?.quantity).toBe(2);
    expect(() => purchase('ring-a', 1)).toThrow(/new/);
    expect(() => purchase('ring-b', 4)).toThrow(/Insufficient/);
    expect(state.items['ring-b']).toBeUndefined();
    purchase('ring-b', 3.77);
    expect(state.actors.pc?.currency).toEqual({ pp: 0, gp: 0, sp: 0, cp: 0 });
    const equip = (itemId: string, equippedSlot: string) =>
      run('inventory.equip_item', { itemId, equippedSlot });
    equip('ring-a', 'ring');
    expect(() => equip('ring-b', 'ring')).toThrow(/Unequip/);
    equip('ring-b', 'ring2');
    const gear = (text: string) => run('inventory.command', { text });
    const before = structuredClone(state);
    for (const bad of [
      '/coin me +1gp\n/buy me Rope 2gp',
      '/coin me -1cp',
      '/give me Rope -2',
      '/coin another +2gp',
      '/transfer me another ring-b',
      '/consume me "Silver ring"',
      '/coin me +999999999999999999pp',
      '/buy me "Broken 5sp',
    ]) {
      expect(() => gear(bad)).toThrow();
      expect(state).toEqual(before);
    }
    gear('/coin me +1pp\n/buy Scout "Silk Rope" 15sp 2 lb=5\n/buy me "Silk Rope" 15sp lb=5');
    expect(state.actors.pc?.currency).toEqual({ pp: 0, gp: 5, sp: 5, cp: 0 });
    const rope = () => Object.values(state.items).find((i) => i.name === 'Silk Rope');
    expect(rope()).toMatchObject({ quantity: 3, weightEachLb: 5 });
    gear('/sell me "Silk Rope" 5sp 2\n/pay me Party 5sp');
    expect(state.partyTreasury.sp).toBe(5);
    gear('/equip me "Silk Rope"\n/unequip me "Silk Rope"\n/transfer me Party "Silk Rope"');
    expect(rope()).toMatchObject({ ownerActorId: null, quantity: 1, equippedSlot: null });
    gear('/remove Party "Silk Rope"');
    expect(rope()).toBeUndefined();
    gear('/give me Wand 1 charges=5\n/consume me Wand 2');
    expect(
      Object.values(state.items).find((i) => i.name === 'Wand' && i.ownerActorId === 'pc')?.charges,
    ).toBe(3);
  });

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
