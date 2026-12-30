import { describe, expect, it } from 'vitest';
import {
  ActorSchema,
  FeatureChangeSchema,
  applyCommandToState,
  createEmptyCampaignState,
} from './index.js';

const nowIso = '2026-12-30T00:00:00.000Z';
function fixture() {
  let state = createEmptyCampaignState({ id: 'features', name: 'Features', nowIso });
  state.actors.pc = ActorSchema.parse({
    id: 'pc',
    campaignId: 'features',
    kind: 'pc',
    name: 'Wizard',
    hpCurrent: 6,
    hpMax: 6,
    abilities: { str: 12, dex: 14, con: 10, int: 20, wis: 12, cha: 16 },
    classAbilities: [{ name: 'Bond' }],
    specialAbilities: ['Bond', 'Belt'],
  });
  let seq = 0;
  return (section: string, original: string | null, name: string | null, actorId = 'pc') => {
    const entry = name ? { name, description: 'Custom', level: 3 } : null;
    const payload = FeatureChangeSchema.parse({ section, original, entry, actorId });
    seq++;
    state = applyCommandToState({
      state,
      nextSeq: seq,
      eventId: `event-${seq}`,
      nowIso,
      command: {
        campaignId: 'features',
        commandId: `cmd-${seq}`,
        opId: `op-${seq}`,
        type: 'actor.change_feature',
        payload,
        issuedBy: { userId: 'player', role: 'player', actorId: 'pc' },
        issuedAt: nowIso,
      },
    }).nextState;
    return ActorSchema.parse(state.actors.pc);
  };
}

describe('character features', () => {
  it.each(['feat', 'trait', 'racial', 'class', 'special'] as const)(
    'adds, renames and removes a %s',
    (section) => {
      const edit = fixture();
      edit(section, null, 'New');
      expect(() => edit(section, null, 'new')).toThrow(/already exists/);
      const updated = edit(section, 'New', 'Revised');
      if (section === 'feat' || section === 'trait') {
        expect(updated[`${section}s`]).toEqual(['Revised']);
        expect(updated[`${section}Levels`]).toEqual({ Revised: 3 });
        expect(updated[`${section}Descriptions`]).toEqual({ Revised: 'Custom' });
      } else {
        const key =
          section === 'special'
            ? 'specialAbilityDetails'
            : section === 'class'
              ? 'classAbilities'
              : 'racialAbilities';
        expect(updated[key]).toContainEqual({ name: 'Revised', description: 'Custom', level: 3 });
      }
      const removed = edit(section, 'Revised', null);
      expect(JSON.stringify(removed)).not.toContain('Revised');
      expect(removed.specialAbilities).toEqual(['Bond', 'Belt']);
    },
  );
  it('updates imported mirrors and keeps removed race defaults hidden', () => {
    const edit = fixture();
    expect(edit('class', 'Bond', 'Ring').specialAbilities).toEqual(['Ring', 'Belt']);
    expect(edit('class', 'Ring', null).specialAbilities).toEqual(['Belt']);
    expect(edit('racial', 'Skilled', null).excludedRacialAbilities).toContain('skilled');
    expect(edit('racial', null, 'Skilled').excludedRacialAbilities).not.toContain('skilled');
  });
  it('rejects edits outside the player’s control', () => {
    expect(() => fixture()('feat', null, 'New', 'other')).toThrow(/Forbidden/);
  });
});
