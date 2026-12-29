import { canViewerSee, projectEventForViewer } from '@aigm/domain';
import { RULESET_ID } from '@aigm/rules-pf1e';
import type { FastifyInstance } from 'fastify';
import type { VttAiService } from '../ai/vtt-ai-service.js';
import type { AuthService } from '../auth/auth-service.js';
import type { CommandEngine } from '../engine/command-engine.js';
import { resolveRequestUser } from './auth-routes.js';

export function registerWsRoutes(params: {
  app: FastifyInstance;
  auth: AuthService;
  engine: CommandEngine;
  aiService: VttAiService;
  allowSoloFallback: boolean;
}): void {
  const { app, auth, engine, aiService, allowSoloFallback } = params;

  app.get('/ws', { websocket: true }, (socket) => {
    socket.send(
      JSON.stringify({
        type: 'server.hello',
        ruleset: RULESET_ID,
        timestamp: new Date().toISOString(),
      }),
    );

    socket.on('message', (raw: Buffer | ArrayBuffer | Buffer[]) => {
      if (raw.toString() === 'ping') {
        socket.send(JSON.stringify({ type: 'pong', timestamp: new Date().toISOString() }));
      }
    });
  });

  app.get<{ Params: { campaignId: string }; Querystring: { sinceSeq?: string; token?: string } }>(
    '/ws/campaigns/:campaignId',
    { websocket: true },
    (socket, req) => {
      const campaignId = req.params.campaignId;
      const user = resolveRequestUser(req, auth, allowSoloFallback);
      if (!user) {
        socket.close(4401, 'Unauthorized');
        return;
      }

      const viewer = auth.getViewerContext(campaignId, user.id);
      if (!viewer) {
        socket.close(4403, 'Forbidden');
        return;
      }

      const sinceSeq = Number(req.query.sinceSeq ?? '0') || 0;
      const catchUp = engine.getEventsSince(campaignId, sinceSeq, viewer);

      socket.send(
        JSON.stringify({
          type: 'ws.connected',
          campaignId,
          role: viewer.role,
          catchUpCount: catchUp.length,
        }),
      );

      for (const evt of catchUp) {
        socket.send(JSON.stringify({ type: 'domain.event', event: evt }));
      }

      const unsubscribe = engine.subscribe((evtCampaignId, event) => {
        if (evtCampaignId !== campaignId) return;
        const projected = projectEventForViewer(event, viewer);
        if (!projected) return;
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'domain.event', event: projected }));
        }
      });

      const unsubscribeSignals = aiService.subscribeSignals((sigCampaignId, signal) => {
        if (sigCampaignId !== campaignId) return;
        if (signal.kind === 'tts_speak' && !canViewerSee(signal.visibility, viewer)) {
          return;
        }
        if (signal.kind === 'roll_request' && !canViewerSee(signal.request.visibility, viewer)) {
          return;
        }
        if (socket.readyState === 1) {
          socket.send(JSON.stringify({ type: 'ws.signal', signal }));
        }
      });

      socket.on('close', () => {
        unsubscribe();
        unsubscribeSignals();
      });
    },
  );
}
