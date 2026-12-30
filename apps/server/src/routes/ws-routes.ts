import { canViewerSee, projectEventForViewer } from '@aigm/domain';
import { RULESET_ID } from '@aigm/rules-pf1e';
import type { FastifyInstance } from 'fastify';
import type { VttAiService } from '../ai/vtt-ai-service.js';
import type { AuthService } from '../auth/auth-service.js';
import type { CommandEngine } from '../engine/command-engine.js';
import { campaignAccess, resolveRequestUser } from './auth-routes.js';

export function registerWsRoutes(params: {
  app: FastifyInstance;
  auth: AuthService;
  engine: CommandEngine;
  aiService: VttAiService;
  allowSoloFallback: boolean;
}): void {
  const { app, auth, engine, aiService, allowSoloFallback } = params;

  const access = campaignAccess(auth, allowSoloFallback);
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

  app.get<{
    Params: { campaignId: string };
    Querystring: {
      sinceSeq?: string;
      token?: string;
      generation?: string;
      viewAs?: string;
      actorId?: string;
    };
  }>('/ws/campaigns/:campaignId', { websocket: true }, (socket, req) => {
    const campaignId = req.params.campaignId;
    const context = access(req, campaignId, req.query);
    if (!context) {
      if (resolveRequestUser(req, auth, allowSoloFallback)) socket.close(4403, 'Forbidden');
      else socket.close(4401, 'Unauthorized');
      return;
    }
    const { membership, viewer, user } = context;

    const stillAuthorized = () => {
      try {
        const current = access(req, campaignId);
        if (
          current?.user.id !== user.id ||
          JSON.stringify(current.membership) !== JSON.stringify(membership)
        ) {
          socket.close(4403, 'Session or membership changed');
          return false;
        }
        return true;
      } catch {
        socket.close(4409, 'Reload campaign snapshot');
        return false;
      }
    };
    const stream = engine.streamHead(campaignId);
    const sinceSeq = Number(req.query.sinceSeq ?? '0') || 0;
    if (
      req.query.generation &&
      (req.query.generation !== stream.generation || sinceSeq > stream.seq)
    ) {
      socket.close(4409, 'Reload campaign snapshot');
      return;
    }
    function send(frame: unknown) {
      if (socket.readyState !== 1) return false;
      try {
        if (socket.bufferedAmount > 4 * 1024 * 1024) {
          socket.close(4409, 'Reload campaign snapshot');
          return false;
        }
        socket.send(JSON.stringify(frame), (error?: Error) => {
          if (error) socket.terminate();
        });
        return true;
      } catch {
        socket.terminate();
        return false;
      }
    }
    // Preserve the exact projected count without retaining a full stream.
    const pages = () => engine.eventPages(campaignId, sinceSeq, viewer, stream.seq);
    let catchUpCount = 0;
    for (const page of pages()) catchUpCount += page.events.length;
    if (!send({ type: 'ws.connected', campaignId, role: viewer.role, catchUpCount, stream }))
      return;
    // Keep a watermark, not a queue of live payloads, while a client catches up.
    // New commits are read in sequence after the initial range.
    let cursor = sinceSeq;
    let through = stream.seq;
    let catchingUp = cursor < through;
    function pump() {
      if (socket.readyState !== 1) return;
      try {
        if (!stillAuthorized()) return;
        if (socket.bufferedAmount > 512 * 1024) {
          setTimeout(pump, 25).unref();
          return;
        }
        const initial = cursor < stream.seq;
        const page = engine.eventPage(campaignId, cursor, viewer, initial ? stream.seq : through);
        for (const event of page.events) {
          if (!send({ type: 'domain.event', event, catchUp: initial })) return;
        }
        cursor = page.nextSeq;
        catchingUp = cursor < through;
        if (catchingUp) setImmediate(pump);
      } catch {
        socket.close(4409, 'Reload campaign snapshot');
      }
    }

    const unsubscribe = engine.subscribe((evtCampaignId, event) => {
      if (evtCampaignId !== campaignId) return;
      if (catchingUp) {
        through = Math.max(through, event.seq);
        return;
      }
      if (!stillAuthorized()) return;
      try {
        const projected = projectEventForViewer(event, viewer);
        if (projected) send({ type: 'domain.event', event: projected });
      } catch {
        socket.close(4409, 'Reload campaign snapshot');
      }
    });

    const unsubscribeSignals = aiService.subscribeSignals((sigCampaignId, signal) => {
      if (sigCampaignId !== campaignId || !stillAuthorized()) return;
      if (signal.kind === 'tts_speak' && !canViewerSee(signal.visibility, viewer)) {
        return;
      }
      if (signal.kind === 'roll_request' && !canViewerSee(signal.request.visibility, viewer)) {
        return;
      }
      if (socket.readyState === 1) {
        send({ type: 'ws.signal', signal });
      }
    });

    if (catchingUp) pump();
    const check = setInterval(stillAuthorized, 30000);
    check.unref();
    socket.on('close', () => {
      clearInterval(check);
      unsubscribe();
      unsubscribeSignals();
    });
  });
}
