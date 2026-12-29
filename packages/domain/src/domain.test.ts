import { describe, expect, it } from 'vitest';
import {
  ActorSchema,
  ContainerSchema,
  DomainEventSchema,
  Scene2DSchema,
  VisibilityScopeSchema,
} from './index.js';

describe('@aigm/domain schemas', () => {
  it('validates Dexter Nightshade actor and Bag of Holding container contracts', () => {
    const dexter = ActorSchema.parse({
      id: 'actor-dexter',
      campaignId: 'camp-1',
      name: 'Dexter Nightshade',
      kind: 'pc',
      size: 'Medium',
      visionMode: 'normal',
      hpCurrent: 6,
      hpMax: 6,
      abilities: { str: 10, dex: 13, con: 10, int: 18, wis: 12, cha: 16 },
      oppositionSchools: ['Enchantment', 'Illusion'],
      trackedResources: [{ id: 'res-grave', name: 'Grave Touch', current: 7, max: 7 }],
    });

    const bag = ContainerSchema.parse({
      id: 'cont-boh1',
      ownerActorId: dexter.id,
      name: 'Bag of Holding I',
      ignoresContentWeight: true,
      maxWeightLb: 250,
      baseWeightLb: 15,
    });

    expect(dexter.abilities.int).toBe(18);
    expect(bag.ignoresContentWeight).toBe(true);
  });

  it('enforces visibility scope formats and DomainEvent UI attention metadata', () => {
    expect(VisibilityScopeSchema.safeParse('gm_only').success).toBe(true);
    expect(VisibilityScopeSchema.safeParse('party').success).toBe(true);
    expect(VisibilityScopeSchema.safeParse('actor:dexter-1').success).toBe(true);
    expect(VisibilityScopeSchema.safeParse('invalid-scope').success).toBe(false);

    const evt = DomainEventSchema.parse({
      eventId: 'evt-1',
      seq: 1,
      opId: 'op-100',
      campaignId: 'camp-1',
      type: 'quest.updated',
      payload: { questId: 'q-voss' },
      visibility: 'party',
      uiAttention: {
        domains: ['quests', 'atlas'],
        entityId: 'q-voss',
        summary: 'Governor Voss posted a bounty on the river road.',
        severity: 'highlight',
      },
      occurredAt: '2026-12-29T19:00:00.000Z',
    });

    expect(evt.uiAttention?.domains).toContain('quests');
  });

  it('defaults 2D scenes to PF1e 5-10-5 square grid and normal lighting', () => {
    const scene = Scene2DSchema.parse({
      id: 'scene-ambush',
      campaignId: 'camp-1',
      name: 'Roadside Ambush',
      grid: {},
    });

    expect(scene.grid.diagonalRule).toBe('5-10-5');
    expect(scene.grid.feetPerCell).toBe(5);
  });
});
