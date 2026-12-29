import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { monsterBlueprintToActor } from '@aigm/rules-pf1e';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 2 Integration: pf1e.sqlite Sidecar, HTML Enrichers, Codex Tree & Live Rules Engine', () => {
  it('queries fixtures/pf1e-test.sqlite via FTS5 & Codex tree, enriches Cause Fear & Goblin, and runs Dexter combat round', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aigm-p2-'));
    tempDirs.push(dir);
    const repoRoot = resolve(import.meta.dirname, '../../..');
    const pf1eFixturePath = resolve(repoRoot, 'fixtures/pf1e-test.sqlite');

    const server = await buildServer({
      campaignDbPath: join(dir, 'campaign.sqlite'),
      pf1eDbPath: pf1eFixturePath,
    });

    try {
      // 1. Sub-30ms FTS5 search & Codex tree browsing
      const t0 = performance.now();
      const searchRes = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/search?q=cause+fear',
      });
      const elapsedMs = performance.now() - t0;
      expect(searchRes.statusCode).toBe(200);
      expect(elapsedMs).toBeLessThan(200); // generous ceiling for CI cold start; local SQLite is <5ms
      expect(searchRes.json().results[0].slug).toBe('magic/all-spells/c/cause-fear');

      const codexRes = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/codex',
      });
      expect(codexRes.statusCode).toBe(200);
      expect(codexRes.json().nodes.length).toBeGreaterThan(5);

      // 2. Clean rule excerpt strips breadcrumbs cleanly (Conditions, Belt Heavyload, Bag of Holding, Kingdom Building)
      for (const slug of [
        'gamemastering/conditions',
        'gamemastering/other-rules/kingdom-building',
        'magic-items/wondrous-items/wondrous-items/a-b/bag-of-holding',
        'magic-items/wondrous-items/wondrous-items/a-b/belt-heavyload',
      ]) {
        const res = await server.app.inject({
          method: 'GET',
          url: `/api/compendium/rule/${slug}`,
        });
        expect(res.statusCode).toBe(200);
        const body = res.json().rule;
        expect(body.cleanHtml).not.toContain('class="breadcrumbs"');
        expect(body.cleanText.length).toBeGreaterThan(100);
      }

      // Kingdom Building reference search
      const kingdomRes = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/kingdom?q=settlement',
      });
      expect(kingdomRes.statusCode).toBe(200);
      expect(kingdomRes.json().count).toBeGreaterThanOrEqual(1);

      // 3. Deterministic Spell HTML Enricher on Cause Fear (whose structured_json is '{}' in pf1e.sqlite!)
      const spellRes = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/spells/magic/all-spells/c/cause-fear',
      });
      expect(spellRes.statusCode).toBe(200);
      const causeFear = spellRes.json().spell;
      expect(causeFear.school).toBe('necromancy');
      expect(causeFear.classLevels['sorcerer/wizard']).toBe(1);
      expect(causeFear.savingThrow.toLowerCase()).toContain('will');

      // 4. Deterministic Bestiary HTML Enricher on Goblin -> spawn-ready Actor!
      const goblinRes = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/monsters/bestiary/monster-listings/humanoids/goblin',
      });
      expect(goblinRes.statusCode).toBe(200);
      const goblinBp = goblinRes.json().blueprint;
      expect(goblinBp.cr).toBe('1/3');
      expect(goblinBp.size).toBe('Small');
      expect(goblinBp.ac.normal).toBe(16);
      expect(goblinBp.hpMax).toBe(6);
      expect(goblinBp.visionMode).toBe('darkvision');
      expect(goblinBp.darkvisionFt).toBe(60);

      // 5. Full live rules encounter: Import Dexter, spawn Goblin from blueprint, cast Cause Fear, use Grave Touch, submit physical roll, advance combat round!
      await server.app.inject({
        method: 'POST',
        url: '/api/campaigns',
        payload: { id: 'camp-combat', name: 'Phase 2 Combat Test' },
      });

      await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-combat/import/por',
        payload: {
          porBase64: readFileSync(resolve(repoRoot, 'Dexter1.por')).toString('base64'),
          backgroundText: readFileSync(resolve(repoRoot, 'dexter_background.txt'), 'utf8'),
        },
      });

      const goblinActor = monsterBlueprintToActor(goblinBp, {
        campaignId: 'camp-combat',
        actorId: 'actor-goblin-1',
        visibility: 'party',
      });

      await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-combat/commands',
        payload: {
          opId: 'op-spawn-goblin',
          type: 'actor.upsert',
          payload: { actor: goblinActor },
        },
      });

      // Verify live effective sheet + Heavyload Belt encumbrance endpoint
      const effRes = await server.app.inject({
        method: 'GET',
        url: '/api/campaigns/camp-combat/actors/actor-dexter-nightshade/effective',
      });
      expect(effRes.statusCode).toBe(200);
      expect(effRes.json().ac.normal.total).toBe(11);
      expect(effRes.json().encumbrance.lightMaxLb).toBe(99);
      expect(effRes.json().undeadControl.hasUndeadMaster).toBe(true);

      // Cast Cause Fear (DC 16) -> consumes 1st-level prepared slot & applies condition on Goblin
      const castRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-combat/rules/cast-spell',
        payload: {
          opId: 'op-cast-cf',
          casterId: 'actor-dexter-nightshade',
          spellName: 'Cause Fear',
          targetId: 'actor-goblin-1',
          seed: 99,
        },
      });
      expect(castRes.statusCode).toBe(200);
      expect(castRes.json().result.saveDc).toBe(16);

      // Start combat and advance a full round -> verifies round-duration ticking
      await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-combat/commands',
        payload: {
          opId: 'op-combat-start',
          type: 'combat.start',
          payload: {
            combatId: 'comb-1',
            sceneId: 'scene-1',
            combatants: [
              { id: 'c-dex', actorId: 'actor-dexter-nightshade', name: 'Dexter', initiative: 15 },
              { id: 'c-gob', actorId: 'actor-goblin-1', name: 'Goblin', initiative: 10 },
            ],
          },
        },
      });

      // Put a 1-round shaken condition on Goblin, then advance 2 turns (wrapping round 1 -> 2)
      await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-combat/commands',
        payload: {
          opId: 'op-set-1rd',
          type: 'actor.set_conditions',
          payload: {
            actorId: 'actor-goblin-1',
            conditions: [{ id: 'c-shaken', name: 'shaken', remainingRounds: 1, source: 'Test' }],
          },
        },
      });

      await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-combat/commands',
        payload: {
          opId: 'op-turn-1',
          type: 'combat.advance_turn',
          payload: { combatId: 'comb-1' },
        },
      });
      const wrapRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-combat/commands',
        payload: {
          opId: 'op-turn-2',
          type: 'combat.advance_turn',
          payload: { combatId: 'comb-1' },
        },
      });
      expect(wrapRes.json().state.combats['comb-1'].round).toBe(2);
      expect(wrapRes.json().state.actors['actor-goblin-1'].conditions).toHaveLength(0);

      // Physical die-face roll submission
      const physRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-combat/rules/physical-roll',
        payload: {
          opId: 'op-phys-1',
          request: {
            requestId: 'req-phys',
            campaignId: 'camp-combat',
            actorId: 'actor-dexter-nightshade',
            label: 'Knowledge (religion)',
            diceSides: [20],
            modifierTotal: 8,
            targetDc: 18,
            preferredMode: 'physical',
            visibility: 'party',
          },
          reportedFaces: [12],
        },
      });
      expect(physRes.statusCode).toBe(200);
      expect(physRes.json().roll.total).toBe(20);
      expect(physRes.json().success).toBe(true);
    } finally {
      await server.close();
    }
  });
});
