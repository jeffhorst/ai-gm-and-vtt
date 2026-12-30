import { randomUUID } from 'node:crypto';
import type { AiGmBackendPort } from '@aigm/ai-gm';
import { monsterBlueprintToActor } from '@aigm/rules-pf1e';
import type { Pf1eCompendiumService } from '../compendium/pf1e-compendium-service.js';
import type { CommandEngine } from '../engine/command-engine.js';

type SpawnInput = Parameters<AiGmBackendPort['spawnCompendiumMonster']>[1];

export function spawnMonster(
  engine: CommandEngine,
  compendium: Pf1eCompendiumService,
  campaignId: string,
  userId: string,
  params: SpawnInput,
  opId: string,
  origin: 'table' | 'ai',
) {
  return engine.atomic(() => {
    const bp = compendium.getParsedMonsterBlueprint(params.compendiumSlug);
    if (!bp)
      throw Object.assign(new Error(`Monster not found: ${params.compendiumSlug}`), {
        statusCode: 404,
      });
    const suffix = randomUUID();
    const actorId = `actor-m-${suffix}`;
    const tokenId = `tok-m-${suffix}`;
    const visibility = params.visibility ?? 'party';
    const actor = {
      ...monsterBlueprintToActor(bp, { campaignId, actorId, visibility }),
      name: params.label ?? bp.name,
    };
    const common = {
      campaignId,
      issuedBy: { userId, role: 'gm' as const, actorId: null },
      issuedAt: new Date().toISOString(),
    };
    engine.dispatch(
      {
        ...common,
        commandId: randomUUID(),
        opId: `${opId}:actor`,
        type: 'actor.upsert',
        payload: { actor },
      },
      origin,
    );
    const { event } = engine.dispatch(
      {
        ...common,
        commandId: randomUUID(),
        opId,
        type: 'token.spawn',
        payload: {
          token: {
            id: tokenId,
            sceneId: params.sceneId,
            actorId,
            label: actor.name,
            x: params.x,
            y: params.y,
            elevationFt: 0,
            sizeSquares: actor.size === 'Large' ? 2 : actor.size === 'Huge' ? 3 : 1,
            rotationDeg: 0,
            playerControl: false,
            visibility,
          },
        },
      },
      origin,
    );
    return { actorId, tokenId, event };
  });
}
