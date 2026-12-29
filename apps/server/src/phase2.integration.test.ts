import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createPendingRollRequest } from '@aigm/rules-pf1e';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const REPO_ROOT = resolve(import.meta.dirname, '../../..');
const FIXTURE_PF1E_DB = resolve(REPO_ROOT, 'fixtures/pf1e-test.sqlite');
const FULL_PF1E_DB = resolve(REPO_ROOT, 'data/pf1e.sqlite');

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 2 Integration: pf1e.sqlite Sidecar Adapter, HTML Enricher & CommandEngine Rules', () => {
  it('mounts fixtures/pf1e-test.sqlite read-only, parses Cause Fear/Goblin/Skeleton/Bandit/Horse, strips breadcrumbs, and responds in <30ms', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aigm-p2-comp-'));
    tempDirs.push(dir);
    const mtimeBefore = statSync(FIXTURE_PF1E_DB).mtimeMs;

    const server = await buildServer({
      campaignDbPath: join(dir, 'campaign.sqlite'),
      pf1eDbPath: FIXTURE_PF1E_DB,
    });

    try {
      // Health check confirms Phase 2 + mounted fixture sidecar
      const health = await server.app.inject({ method: 'GET', url: '/api/health' });
      expect(health.statusCode).toBe(200);
      expect(health.json().phase).toBe(2);
      expect(health.json().pf1eDb.mounted).toBe(true);
      expect(health.json().pf1eDb.rulesCount).toBe(25);

      // 1. Cause Fear (empty structured_json in pf1e.sqlite!) -> Necromancy / Wiz 1 / Will partial
      const cfRes = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/rule/magic/all-spells/c/cause-fear',
      });
      expect(cfRes.statusCode).toBe(200);
      const cfBody = cfRes.json();
      expect(cfBody.elapsedMs).toBeLessThan(30);
      expect(cfBody.rule.cleanHtml).not.toContain('breadcrumbs');
      expect(cfBody.rule.parsed.kind).toBe('spell');
      expect(cfBody.rule.parsed.school).toBe('Necromancy');
      expect(cfBody.rule.parsed.classLevels.wizard).toBe(1);
      expect(cfBody.rule.parsed.savingThrow).toMatch(/Will partial/i);
      expect(cfBody.rule.parsed.structuredSource).toBe('html-enriched');

      // Second read hits compendium_parsed_cache cleanly
      const cfCached = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/rule/magic/all-spells/c/cause-fear',
      });
      expect(cfCached.statusCode).toBe(200);
      expect(cfCached.json().rule.parsed.school).toBe('Necromancy');

      // 2. Goblin blueprint -> spawn-ready Bestiary Actor
      const gobRes = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/monsters/goblin/blueprint',
      });
      expect(gobRes.statusCode).toBe(200);
      const gobBody = gobRes.json();
      expect(gobBody.elapsedMs).toBeLessThan(30);
      expect(gobBody.blueprint.name).toBe('Goblin');
      expect(gobBody.blueprint.cr).toBe('1/3');
      expect(gobBody.blueprint.size).toBe('Small');
      expect(gobBody.blueprint.visionMode).toBe('darkvision');
      expect(gobBody.blueprint.darkvisionFt).toBe(60);
      expect(gobBody.blueprint.ac.normal).toBe(16);
      expect(gobBody.blueprint.ac.touch).toBe(13);
      expect(gobBody.blueprint.ac.flatFooted).toBe(14);
      expect(gobBody.blueprint.hpMax).toBe(6);
      expect(gobBody.blueprint.attacks.length).toBeGreaterThanOrEqual(2);
      expect(gobBody.actorTemplate.hpMax).toBe(6);
      expect(gobBody.actorTemplate.size).toBe('Small');

      // 3. Skeleton, Human Bandit, and Horse, Light blueprints all parse cleanly
      for (const monSlug of ['skeleton-medium', 'bandit-human-warrior-2', 'horse']) {
        const monRes = await server.app.inject({
          method: 'GET',
          url: `/api/compendium/monsters/${monSlug}/blueprint`,
        });
        expect(monRes.statusCode).toBe(200);
        expect(monRes.json().blueprint.hpMax).toBeGreaterThan(0);
        expect(monRes.json().actorTemplate.ac.normal).toBeGreaterThanOrEqual(10);
      }

      // 4. Belt, Heavyload, Bag of Holding, Conditions, and Kingdom Building retrieve cleanly <30ms with breadcrumbs stripped
      const checks = [
        {
          slug: 'magic-items/wondrous-items/wondrous-items/a-b/belt-heavyload',
          expectedTitle: 'Belt, Heavyload',
        },
        {
          slug: 'magic-items/wondrous-items/wondrous-items/a-b/bag-of-holding',
          expectedTitle: 'Bag of Holding',
        },
        {
          slug: 'gamemastering/conditions',
          expectedTitle: 'Conditions',
        },
        {
          slug: 'gamemastering/other-rules/kingdom-building',
          expectedTitle: 'Kingdom Building',
        },
      ];

      for (const item of checks) {
        // Warm + measured retrieval check
        const res = await server.app.inject({
          method: 'GET',
          url: `/api/compendium/rule/${item.slug}`,
        });
        expect(res.statusCode).toBe(200);
        const body = res.json();
        expect(body.rule.title).toBe(item.expectedTitle);
        expect(body.rule.cleanHtml).not.toContain('class="breadcrumbs"');
        expect(body.rule.cleanText).not.toContain('Home >');
        // Cached retrieval strictly <30ms
        const fastRes = await server.app.inject({
          method: 'GET',
          url: `/api/compendium/rule/${item.slug}`,
        });
        expect(fastRes.json().elapsedMs).toBeLessThan(30);
      }

      // 5. FTS5 search & Codex tree navigation
      const searchRes = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/search?q=heavyload',
      });
      expect(searchRes.statusCode).toBe(200);
      expect(searchRes.json().elapsedMs).toBeLessThan(30);
      expect(
        searchRes.json().results.some((r: { title: string }) => r.title === 'Belt, Heavyload'),
      ).toBe(true);

      const codexRoot = await server.app.inject({
        method: 'GET',
        url: '/api/compendium/codex',
      });
      expect(codexRoot.statusCode).toBe(200);
      expect(codexRoot.json().nodes.some((n: { nodePath: string }) => n.nodePath === 'magic')).toBe(
        true,
      );

      // 6. Custom overlay entry in campaign.sqlite shadows sidecar without ever mutating pf1e.sqlite
      const customPut = await server.app.inject({
        method: 'PUT',
        url: '/api/compendium/custom',
        payload: {
          slug: 'magic/all-spells/c/pale-signet-whisper',
          title: 'Pale Signet Whisper',
          category: 'magic',
          subcategory: 'all-spells',
          contentHtml:
            '<p><b>School</b> necromancy; <b>Level</b> sorcerer/wizard 1</p><p><b>Casting Time</b> 1 swift action<br><b>Components</b> V</p><p><b>Range</b> personal<br><b>Duration</b> 1 minute</p><p class="divider">DESCRIPTION</p><p>Lord Valerius grants dark counsel.</p>',
        },
      });
      expect(customPut.statusCode).toBe(200);
      expect(customPut.json().rule.isCustom).toBe(true);
      expect(customPut.json().rule.parsed.school).toBe('Necromancy');

      // Verify fixture file was never modified (read-only guarantee)
      expect(statSync(FIXTURE_PF1E_DB).mtimeMs).toBe(mtimeBefore);
    } finally {
      await server.close();
    }
  });

  it('wires deterministic PF1e check, attack, spell cast, Grave Touch, physical roll, and round-tick commands into CommandEngine', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aigm-p2-cmd-'));
    tempDirs.push(dir);

    const server = await buildServer({
      campaignDbPath: join(dir, 'campaign.sqlite'),
      pf1eDbPath: FIXTURE_PF1E_DB,
    });

    try {
      // Create campaign and import Dexter Nightshade
      const createRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns',
        payload: { id: 'camp-p2-play', name: 'Ashes of Nightshade' },
      });
      expect(createRes.statusCode).toBe(201);

      const porBase64 = readFileSync(resolve(REPO_ROOT, 'Dexter1.por')).toString('base64');
      const backgroundText = readFileSync(resolve(REPO_ROOT, 'dexter_background.txt'), 'utf8');
      const impRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/import/por',
        payload: { porBase64, backgroundText },
      });
      expect(impRes.statusCode).toBe(201);
      const dexterId: string = impRes.json().primaryActorId;

      // Spawn a Goblin directly from the Compendium Blueprint!
      const gobBp = server.compendium.getMonsterBlueprint('goblin');
      expect(gobBp).not.toBeNull();
      const goblinActor = {
        ...gobBp?.actorTemplate,
        id: 'actor-goblin-scout',
        campaignId: 'camp-p2-play',
        visibility: 'party' as const,
      };
      const spawnGoblin = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/commands',
        payload: {
          opId: 'op-spawn-goblin',
          type: 'actor.upsert',
          payload: { actor: goblinActor },
        },
      });
      expect(spawnGoblin.statusCode).toBe(200);

      // 1. Live Character Sheet endpoint for Dexter
      const sheetRes = await server.app.inject({
        method: 'GET',
        url: `/api/campaigns/camp-p2-play/actors/${dexterId}/sheet`,
      });
      expect(sheetRes.statusCode).toBe(200);
      const sheet = sheetRes.json().sheet;
      expect(sheet.ac.normal).toBe(11);
      expect(sheet.encumbrance.hasHeavyloadBelt).toBe(true);
      expect(sheet.undeadControl.maxControlPoolHd).toBe(20);
      expect(sheet.spellDcs.find((s: { name: string }) => s.name === 'Cause Fear')?.dc).toBe(16);

      // 2. Dispatch rules.cast_spell (Cause Fear -> DC 16, decrements prepared castsLeft 1 -> 0)
      const castRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/commands',
        payload: {
          opId: 'op-cast-cause-fear',
          type: 'rules.cast_spell',
          payload: {
            casterId: dexterId,
            spellName: 'Cause Fear',
          },
        },
      });
      expect(castRes.statusCode).toBe(200);
      const castBody = castRes.json();
      expect(castBody.event.payload.castSucceeded).toBe(true);
      expect(castBody.event.payload.saveDc).toBe(16);
      const cfAfter = castBody.state.actors[dexterId].spellsPrepared.find(
        (s: { name: string }) => s.name === 'Cause Fear',
      );
      expect(cfAfter.castsLeft).toBe(0);

      // 3. Dispatch rules.grave_touch twice -> shaken -> frightened, uses 7 -> 6 -> 5
      const gt1 = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/commands',
        payload: {
          opId: 'op-gt-1',
          type: 'rules.grave_touch',
          payload: {
            casterId: dexterId,
            targetId: 'actor-goblin-scout',
            rollMode: 'physical',
            physicalFaces: [15],
          },
        },
      });
      expect(gt1.statusCode).toBe(200);
      expect(gt1.json().event.payload.appliedCondition.name).toBe('shaken');
      expect(gt1.json().event.payload.usesAfter).toBe(6);

      const gt2 = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/commands',
        payload: {
          opId: 'op-gt-2',
          type: 'rules.grave_touch',
          payload: {
            casterId: dexterId,
            targetId: 'actor-goblin-scout',
            rollMode: 'physical',
            physicalFaces: [16],
          },
        },
      });
      expect(gt2.statusCode).toBe(200);
      expect(gt2.json().event.payload.appliedCondition.name).toBe('frightened');
      expect(gt2.json().event.payload.escalatedToFrightened).toBe(true);
      expect(gt2.json().event.payload.usesAfter).toBe(5);
      expect(gt2.json().state.actors['actor-goblin-scout'].conditions[0].name).toBe('frightened');

      // 4. Dispatch rules.resolve_attack (Dexter Dagger vs Goblin, physical 18 -> hit & HP reduced)
      const atkRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/commands',
        payload: {
          opId: 'op-atk-1',
          type: 'rules.resolve_attack',
          payload: {
            attackerId: dexterId,
            targetId: 'actor-goblin-scout',
            attackName: 'Dagger',
            rollMode: 'physical',
            physicalFaces: [18],
            damageSeed: 'dagger-hit-1',
            applyDamage: true,
          },
        },
      });
      expect(atkRes.statusCode).toBe(200);
      expect(atkRes.json().event.payload.hit).toBe(true);
      expect(atkRes.json().event.payload.totalDamage).toBeGreaterThanOrEqual(1);
      expect(atkRes.json().state.actors['actor-goblin-scout'].hpCurrent).toBeLessThan(6);

      // 5. Dispatch rules.resolve_check (Goblin Will save vs DC 16)
      const saveRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/commands',
        payload: {
          opId: 'op-save-1',
          type: 'rules.resolve_check',
          payload: {
            actorId: 'actor-goblin-scout',
            checkKind: 'save',
            saveType: 'will',
            dc: 16,
            seed: 'goblin-will-seed',
          },
        },
      });
      expect(saveRes.statusCode).toBe(200);
      expect(saveRes.json().event.payload.rollReceipt.mode).toBe('digital');
      expect(saveRes.json().event.payload.breakdown.total).toBe(-3); // Goblin Will -1 and frightened -2

      // 6. Dispatch rules.submit_physical_roll
      const pendingReq = createPendingRollRequest({
        requestId: 'req-table-1',
        campaignId: 'camp-p2-play',
        actorId: dexterId,
        label: 'Spellcraft check',
        diceSides: [20],
        modifierTotal: 8,
        targetDc: 18,
      });
      const physRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/commands',
        payload: {
          opId: 'op-phys-roll-1',
          type: 'rules.submit_physical_roll',
          payload: {
            request: pendingReq,
            rawFaces: [12],
          },
        },
      });
      expect(physRes.statusCode).toBe(200);
      expect(physRes.json().event.payload.receipt.total).toBe(20);
      expect(physRes.json().event.payload.receipt.meetsTarget).toBe(true);

      // 7. Dispatch rules.tick_round -> expires Goblin's 1-round frightened condition!
      const tickRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-p2-play/commands',
        payload: {
          opId: 'op-tick-round-1',
          type: 'rules.tick_round',
          payload: { rounds: 1 },
        },
      });
      expect(tickRes.statusCode).toBe(200);
      expect(tickRes.json().event.payload.expiredConditions).toHaveLength(1);
      expect(tickRes.json().event.payload.expiredConditions[0].conditionName).toBe('frightened');
      expect(tickRes.json().state.actors['actor-goblin-scout'].conditions).toHaveLength(0);
    } finally {
      await server.close();
    }
  });

  // Optional full-DB smoke test when data/pf1e.sqlite (245 MB) is present locally
  it.skipIf(!existsSync(FULL_PF1E_DB))(
    'smoke tests full 245 MB data/pf1e.sqlite sidecar (27,390 rules, 53,401 codex nodes, <30ms lookup)',
    async () => {
      const dir = mkdtempSync(join(tmpdir(), 'aigm-p2-fulldb-'));
      tempDirs.push(dir);
      const server = await buildServer({
        campaignDbPath: join(dir, 'campaign.sqlite'),
        pf1eDbPath: FULL_PF1E_DB,
      });
      try {
        const health = await server.app.inject({ method: 'GET', url: '/api/health' });
        expect(health.json().pf1eDb.rulesCount).toBe(27390);
        expect(health.json().pf1eDb.codexNodesCount).toBe(53401);

        const searchRes = await server.app.inject({
          method: 'GET',
          url: '/api/compendium/search?q=cause+fear&limit=10',
        });
        expect(searchRes.statusCode).toBe(200);
        expect(searchRes.json().elapsedMs).toBeLessThan(30);
        expect(
          searchRes
            .json()
            .results.some((r: { slug: string }) => r.slug === 'magic/all-spells/c/cause-fear'),
        ).toBe(true);
      } finally {
        await server.close();
      }
    },
  );
});
