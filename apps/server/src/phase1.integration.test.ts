import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from './app.js';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 1 Integration: SQLite CommandEngine, Party Gear, .por Import, WebSockets & Security', () => {
  it('imports Dexter1.por + avatar + background, transfers gear/containers, honors opId idempotency, Undo/Redo, blueprints, and export/restore', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aigm-p1-'));
    tempDirs.push(dir);
    const repoRoot = resolve(import.meta.dirname, '../../..');

    const server = await buildServer({
      campaignDbPath: join(dir, 'campaign.sqlite'),
      pf1eDbPath: join(dir, 'missing-pf1e.sqlite'),
    });

    try {
      // 1. Create campaign as Solo GM
      const createRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns',
        payload: { id: 'camp-ashes', name: 'The Ashes of House Nightshade' },
      });
      expect(createRes.statusCode).toBe(201);

      // 2. Import Dexter1.por + dexter_avatar.jpg + dexter_background.txt
      const porBytes = readFileSync(resolve(repoRoot, 'Dexter1.por'));
      const avatarBytes = readFileSync(resolve(repoRoot, 'dexter_avatar.jpg'));
      const backgroundText = readFileSync(resolve(repoRoot, 'dexter_background.txt'), 'utf8');

      const importRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/import/por',
        payload: {
          porBase64: porBytes.toString('base64'),
          avatarBase64: avatarBytes.toString('base64'),
          avatarMimeType: 'image/jpeg',
          avatarFilename: 'dexter_avatar.jpg',
          backgroundText,
        },
      });
      expect(importRes.statusCode).toBe(201);
      const importBody = importRes.json();
      expect(importBody.primaryActorId).toBe('actor-dexter-nightshade');
      expect(importBody.minionIds).toHaveLength(1);
      expect(importBody.avatarAssetId).toBeTruthy();

      // Verify avatar binary is stored & served cleanly
      const assetRes = await server.app.inject({
        method: 'GET',
        url: `/api/assets/${importBody.avatarAssetId}`,
      });
      expect(assetRes.statusCode).toBe(200);
      expect(assetRes.headers['content-type']).toContain('image/jpeg');
      expect(assetRes.rawPayload.byteLength).toBe(avatarBytes.byteLength);

      const stateAfterImport = importBody.state;
      const dexter = stateAfterImport.actors['actor-dexter-nightshade'];
      expect(dexter.hpMax).toBe(6);
      expect(dexter.ac).toEqual({ normal: 11, touch: 11, flatFooted: 10 });
      expect(dexter.abilities.int).toBe(18);

      // 3. Container & Party Stash transfers + Loot Drop claim
      const bohId = Object.keys(stateAfterImport.containers).find((id) =>
        id.includes('bag-of-holding'),
      );
      const bandolierId = Object.keys(stateAfterImport.containers).find((id) =>
        id.includes('bandolier'),
      );
      const potionId = Object.keys(stateAfterImport.items).find((id) =>
        id.includes('potion-of-cure-light-wounds'),
      );
      if (!bohId || !bandolierId || !potionId) {
        throw new Error('Expected Dexter containers and potion to be imported.');
      }

      const transfer1 = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/commands',
        payload: {
          opId: 'op-move-potion-boh',
          type: 'inventory.transfer_item',
          payload: {
            itemId: potionId,
            targetOwnerActorId: dexter.id,
            targetContainerId: bohId,
          },
        },
      });
      expect(transfer1.statusCode).toBe(200);
      expect(transfer1.json().event.uiAttention.domains).toContain('party_gear');
      expect(transfer1.json().state.items[potionId].containerId).toBe(bohId);

      // Retry exact same opId -> must be idempotent replay without advancing revision
      const revBeforeReplay = transfer1.json().revision;
      const replay = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/commands',
        payload: {
          opId: 'op-move-potion-boh',
          type: 'inventory.transfer_item',
          payload: {
            itemId: potionId,
            targetOwnerActorId: dexter.id,
            targetContainerId: bohId,
          },
        },
      });
      expect(replay.statusCode).toBe(200);
      expect(replay.json().idempotentReplay).toBe(true);
      expect(replay.json().revision).toBe(revBeforeReplay);

      // Move potion from Bag of Holding I -> Bandolier -> Party Stash
      const transfer2 = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/commands',
        payload: {
          opId: 'op-move-potion-bandolier',
          type: 'inventory.transfer_item',
          payload: {
            itemId: potionId,
            targetOwnerActorId: dexter.id,
            targetContainerId: bandolierId,
          },
        },
      });
      expect(transfer2.json().state.items[potionId].containerId).toBe(bandolierId);

      const transfer3 = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/commands',
        payload: {
          opId: 'op-move-potion-party-stash',
          type: 'inventory.transfer_item',
          payload: {
            itemId: potionId,
            targetOwnerActorId: null,
            targetContainerId: null,
          },
        },
      });
      expect(transfer3.json().state.items[potionId].ownerActorId).toBeNull();

      // 4. Undo & Redo verify exact state restoration
      const undoRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/undo',
      });
      expect(undoRes.statusCode).toBe(200);
      expect(undoRes.json().state.items[potionId].ownerActorId).toBe(dexter.id);
      expect(undoRes.json().state.items[potionId].containerId).toBe(bandolierId);

      const redoRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/redo',
      });
      expect(redoRes.statusCode).toBe(200);
      expect(redoRes.json().state.items[potionId].ownerActorId).toBeNull();

      // 5. Atlas Hex, Quest, NPC Attitude & Encounter Blueprint save/apply
      const hexRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/commands',
        payload: {
          opId: 'op-hex-1',
          type: 'atlas.upsert_hex',
          payload: {
            movePartyHere: true,
            position: 'Smoking gates of Nightshade Hall',
            hex: {
              id: 'hex-nightshade',
              campaignId: 'camp-ashes',
              name: 'Nightshade Hall Ruins',
              q: 0,
              r: 0,
              terrain: 'Hills',
              icon: 'ruin',
              surveyed: true,
            },
          },
        },
      });
      expect(hexRes.json().event.uiAttention.domains).toContain('atlas');

      const questRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/commands',
        payload: {
          opId: 'op-quest-1',
          type: 'quest.upsert',
          payload: {
            quest: {
              id: 'quest-voss',
              campaignId: 'camp-ashes',
              title: 'The Architectural Ruin of Governor Voss',
              status: 'started',
              linkedSiteId: 'hex-nightshade',
              linkedNpcIds: ['npc-governor-hadrian-voss'],
            },
          },
        },
      });
      expect(questRes.json().event.uiAttention.domains).toEqual(['quests', 'atlas']);

      await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/commands',
        payload: {
          opId: 'op-bp-save',
          type: 'blueprint.save',
          payload: {
            blueprint: {
              id: 'bp-ambush',
              campaignId: 'camp-ashes',
              name: 'Roadside Ambush',
              grid: { feetPerCell: 5, diagonalRule: '5-10-5' },
              ambientLight: 'dim',
              walls: [{ id: 'w1', type: 'wall', x1: 0, y1: 0, x2: 140, y2: 0 }],
              lights: [
                {
                  id: 'l-campfire',
                  name: 'Campfire',
                  kind: 'mundane',
                  spellLevel: 0,
                  x: 210,
                  y: 210,
                  innerRadiusFt: 20,
                  outerRadiusFt: 40,
                  color: '#ffb347',
                },
              ],
              tokenSeeds: [
                {
                  label: 'Dexter Nightshade',
                  actorId: dexter.id,
                  x: 140,
                  y: 140,
                  visibility: 'party',
                },
              ],
            },
          },
        },
      });

      const applyBp = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-ashes/commands',
        payload: {
          opId: 'op-bp-apply',
          type: 'blueprint.apply',
          payload: {
            blueprintId: 'bp-ambush',
            sceneId: 'scene-ambush-1',
            sceneName: 'River Road Ambush',
            activate: true,
          },
        },
      });
      expect(applyBp.statusCode).toBe(200);
      expect(applyBp.json().state.campaign.activeSceneId).toBe('scene-ambush-1');
      expect(applyBp.json().state.scenes['scene-ambush-1'].lights).toHaveLength(1);

      // 6. Export JSON, Restore as new campaign, and SQLite online backup
      const exportRes = await server.app.inject({
        method: 'GET',
        url: '/api/campaigns/camp-ashes/export',
      });
      expect(exportRes.statusCode).toBe(200);
      const exportBundle = exportRes.json();
      expect(exportBundle.format).toBe('aigm.campaign.export.v1');

      const restoreRes = await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/restore',
        payload: { bundle: exportBundle, newCampaignId: 'camp-restored' },
      });
      expect(restoreRes.statusCode).toBe(201);
      expect(restoreRes.json().state.actors['actor-dexter-nightshade'].hpMax).toBe(6);

      const backupPath = join(dir, 'backup.sqlite');
      await server.engine.backupSqlite(backupPath);
      expect(existsSync(backupPath)).toBe(true);
      const backupCheck = new Database(backupPath, { readonly: true });
      const actorRow = backupCheck
        .prepare("SELECT name FROM actors WHERE campaign_id = 'camp-ashes' AND kind = 'pc'")
        .get() as { name: string };
      expect(actorRow.name).toBe('Dexter Nightshade');
      backupCheck.close();
    } finally {
      await server.close();
    }
  });

  it('enforces LAN player roles & visibility isolation across both REST and live WebSockets', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'aigm-ws-'));
    tempDirs.push(dir);
    const repoRoot = resolve(import.meta.dirname, '../../..');

    const server = await buildServer({
      campaignDbPath: join(dir, 'campaign.sqlite'),
      pf1eDbPath: join(dir, 'missing-pf1e.sqlite'),
      allowSoloFallback: false,
      gmPassword: 'synthetic-only-password',
    });

    try {
      const address = await server.app.listen({ host: '127.0.0.1', port: 0 });
      const wsBase = address.replace('http://', 'ws://');

      // Login as GM + register 2 LAN players
      const gmLogin = server.auth.login('gm', 'synthetic-only-password');
      const dexUser = server.auth.registerUser({
        username: 'dexter_player',
        displayName: 'Jeff (Dexter)',
        password: 'secret-password',
      });
      const otherUser = server.auth.registerUser({
        username: 'lan_friend',
        displayName: 'LAN Friend',
        password: 'secret-password',
      });
      const dexLogin = server.auth.login('dexter_player', 'secret-password');
      const otherLogin = server.auth.login('lan_friend', 'secret-password');
      if (!gmLogin || !dexLogin || !otherLogin) {
        throw new Error('Expected test logins to succeed.');
      }

      // Create campaign & import Dexter
      server.engine.createCampaign({
        id: 'camp-lan',
        name: 'LAN Table',
        ownerUserId: gmLogin.user.id,
      });
      const porBytes = readFileSync(resolve(repoRoot, 'Dexter1.por'));
      const bgText = readFileSync(resolve(repoRoot, 'dexter_background.txt'), 'utf8');

      await server.app.inject({
        method: 'POST',
        url: '/api/campaigns/camp-lan/import/por',
        headers: { authorization: `Bearer ${gmLogin.token}` },
        payload: {
          porBase64: porBytes.toString('base64'),
          backgroundText: bgText,
        },
      });

      server.auth.setCampaignMember({
        campaignId: 'camp-lan',
        userId: dexUser.id,
        role: 'player',
        actorIds: ['actor-dexter-nightshade'],
      });
      server.auth.setCampaignMember({
        campaignId: 'camp-lan',
        userId: otherUser.id,
        role: 'player',
        actorIds: ['actor-other-pc'],
      });

      // Connect both LAN players over real WebSockets
      const dexEvents: Array<Record<string, unknown>> = [];
      const otherEvents: Array<Record<string, unknown>> = [];

      const connectWs = (token: string, bucket: Array<Record<string, unknown>>) =>
        new Promise<WebSocket>((resolveWs, rejectWs) => {
          const ws = new WebSocket(`${wsBase}/ws/campaigns/camp-lan?sinceSeq=9999&token=${token}`);
          ws.addEventListener('message', (ev) => {
            const parsed = JSON.parse(String(ev.data)) as Record<string, unknown>;
            bucket.push(parsed);
            if (parsed.type === 'ws.connected') resolveWs(ws);
          });
          ws.addEventListener('error', (err) => rejectWs(err));
        });

      const dexWs = await connectWs(dexLogin.token, dexEvents);
      const otherWs = await connectWs(otherLogin.token, otherEvents);

      try {
        const gmState = server.engine.getCampaignState('camp-lan', {
          userId: gmLogin.user.id,
          role: 'gm',
          actorIds: [],
        });
        const signetChannel = Object.values(gmState.channels).find((c) => c.kind === 'relic');
        if (!signetChannel) {
          throw new Error('Expected Pale Signet relic channel.');
        }
        const signetChannelId = signetChannel.id;

        // 1. GM sends private Pale Signet whisper to Dexter
        await server.app.inject({
          method: 'POST',
          url: '/api/campaigns/camp-lan/commands',
          headers: { authorization: `Bearer ${gmLogin.token}` },
          payload: {
            opId: 'op-valerius-whisper',
            type: 'message.post',
            payload: {
              messageId: 'msg-signet-1',
              channelId: signetChannelId,
              senderName: 'Lord Valerius Nightshade',
              body: 'Mortality is weakness, Dexter. Claim their spellbook.',
            },
          },
        });

        // 2. GM sends public message
        await server.app.inject({
          method: 'POST',
          url: '/api/campaigns/camp-lan/commands',
          headers: { authorization: `Bearer ${gmLogin.token}` },
          payload: {
            opId: 'op-public-1',
            type: 'message.post',
            payload: {
              messageId: 'msg-pub-1',
              channelId: 'chan-public',
              senderName: 'GM',
              body: 'Cold rain begins to fall over the river road.',
            },
          },
        });

        // Allow WebSocket frames to flush
        await new Promise((r) => setTimeout(r, 80));

        const dexDomainEvents = dexEvents
          .filter((m) => m.type === 'domain.event')
          .map((m) => (m.event as Record<string, unknown>).opId);
        const otherDomainEvents = otherEvents
          .filter((m) => m.type === 'domain.event')
          .map((m) => (m.event as Record<string, unknown>).opId);

        expect(dexDomainEvents).toContain('op-valerius-whisper');
        expect(dexDomainEvents).toContain('op-public-1');
        expect(otherDomainEvents).not.toContain('op-valerius-whisper');
        expect(otherDomainEvents).toContain('op-public-1');

        // 3. Other player attempting to post to Dexter's private channel or execute GM command gets 403
        const forbiddenPost = await server.app.inject({
          method: 'POST',
          url: '/api/campaigns/camp-lan/commands',
          headers: { authorization: `Bearer ${otherLogin.token}` },
          payload: {
            opId: 'op-snoop',
            type: 'message.post',
            payload: {
              messageId: 'msg-snoop',
              channelId: signetChannelId,
              senderName: 'Snooper',
              body: 'Hello?',
            },
          },
        });
        expect(forbiddenPost.statusCode).toBe(403);

        const forbiddenGmCmd = await server.app.inject({
          method: 'POST',
          url: '/api/campaigns/camp-lan/commands',
          headers: { authorization: `Bearer ${otherLogin.token}` },
          payload: {
            opId: 'op-cheat-hp',
            type: 'actor.modify_hp',
            payload: { actorId: 'actor-dexter-nightshade', delta: 99 },
          },
        });
        expect(forbiddenGmCmd.statusCode).toBe(403);
      } finally {
        dexWs.close();
        otherWs.close();
      }
    } finally {
      await server.close();
    }
  });
});
