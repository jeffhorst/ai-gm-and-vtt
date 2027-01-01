import type { DomainEvent, PendingRollRequest } from '@aigm/domain';
import { useEffect } from 'react';
type StreamMessage = {
  type?: string;
  event?: DomainEvent;
  catchUp?: boolean;
  signal?: {
    kind: string;
    x?: number;
    y?: number;
    speaker?: string;
    text?: string;
    profileId?: string;
    speech?: import('@aigm/domain').Speech;
    request?: PendingRollRequest;
  };
};
export type LiveSignal = NonNullable<StreamMessage['signal']>;
export function useCampaignStream({
  campaignId,
  stream,
  previewActor,
  perspective,
  refreshState,
  handleDomainEvent,
  onSignal,
  setWsConnected,
  setErrorBanner,
}: {
  campaignId: string | null;
  stream: { current: { seq: number; generation: string } };
  previewActor: string | null | undefined;
  perspective: 'gm' | 'player';
  refreshState: (id: string) => Promise<unknown>;
  handleDomainEvent: (event: DomainEvent, catchUp?: boolean) => void;
  onSignal: (signal: LiveSignal) => void;
  setWsConnected: (connected: boolean) => void;
  setErrorBanner: (message: string) => void;
}) {
  useEffect(() => {
    if (!campaignId) return;
    const cid = campaignId;
    let stopped = false;
    let socket: WebSocket | undefined;
    let retryTimer: number | undefined;
    let refreshTimer: number | undefined;
    let delay = 300;
    function retry() {
      if (stopped) return;
      setWsConnected(false);
      retryTimer = window.setTimeout(async () => {
        try {
          await refreshState(cid);
          if (!stopped) connect();
        } catch {
          if (!stopped) {
            setErrorBanner('Unable to reconnect. Check your session or reload.');
            retry();
          }
        }
      }, delay);
      delay = Math.min(10000, delay * 2);
    }
    function connect() {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const params = new URLSearchParams({
        sinceSeq: String(stream.current.seq),
        generation: stream.current.generation,
        viewAs: perspective,
      });
      if (previewActor) params.set('actorId', previewActor);
      const ws = new WebSocket(
        `${proto}//${window.location.host}/ws/campaigns/${encodeURIComponent(cid)}?${params}`,
      );
      socket = ws;
      ws.onclose = (ev) => {
        if (stopped) return;
        window.clearTimeout(refreshTimer);
        if (ev.code === 4401 || ev.code === 4403) {
          window.location.reload();
          return;
        }
        retry();
      };
      ws.onmessage = (ev) => {
        if (stopped) return;
        try {
          const msg = JSON.parse(String(ev.data)) as StreamMessage;
          if (msg.type === 'ws.connected') {
            delay = 300;
            setWsConnected(true);
          } else if (msg.type === 'domain.event' && msg.event) {
            handleDomainEvent(msg.event, msg.catchUp);
            window.clearTimeout(refreshTimer);
            refreshTimer = window.setTimeout(() => {
              void refreshState(cid).catch(() => ws.close());
            }, 120);
          } else if (msg.type === 'ws.signal' && msg.signal) {
            onSignal(msg.signal);
          }
        } catch {
          ws.close();
        }
      };
    }
    connect();
    return () => {
      stopped = true;
      window.clearTimeout(refreshTimer);
      window.clearTimeout(retryTimer);
      socket?.close();
    };
  }, [
    campaignId,
    stream,
    previewActor,
    perspective,
    refreshState,
    handleDomainEvent,
    onSignal,
    setWsConnected,
    setErrorBanner,
  ]);
}
