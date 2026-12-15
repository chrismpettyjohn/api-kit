import {useEffect, useEffectEvent} from 'react';
import type {Auth} from './auth.js';
import {REALTIME_CLOSE, REALTIME_PATH, type RealtimeEvent} from '../contracts/realtime.js';

export type RealtimeListener = (event: RealtimeEvent) => void;

const RETRY_MIN_MS = 1_000;
const RETRY_MAX_MS = 30_000;
const FINAL_CLOSES: number[] = [REALTIME_CLOSE.unauthorized, REALTIME_CLOSE.expired];

export function createRealtime(apiUrl: string, auth: Auth) {
  const listeners = new Map<string, Set<RealtimeListener>>();
  const url = `${apiUrl.replace(/\/+$/, '').replace(/^http/i, 'ws')}${REALTIME_PATH}`;

  /** `ready` (sent after every (re)connect) goes to every listener: anything may have changed while offline. */
  function dispatch(event: RealtimeEvent) {
    const targets = event.type === 'ready' ? [...listeners.values()].flatMap(s => [...s]) : [...(listeners.get(event.type) ?? [])];
    for (const l of new Set(targets)) l(event);
  }

  function connect(jwt: string): () => void {
    let ws: WebSocket | undefined;
    let retryMs = RETRY_MIN_MS;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    const open = () => {
      ws = new WebSocket(url);
      ws.onopen = () => ws?.send(JSON.stringify({token: jwt}));
      ws.onmessage = e => {
        retryMs = RETRY_MIN_MS;
        try {
          dispatch(JSON.parse(String(e.data)) as RealtimeEvent);
        } catch {}
      };
      ws.onclose = e => {
        if (stopped || FINAL_CLOSES.includes(e.code)) return;
        retry = setTimeout(open, retryMs);
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
      };
    };
    open();
    return () => {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
    };
  }

  let started = false;

  /** Keep a socket open while signed in, following token changes. Safe to call more than once. */
  function startRealtime() {
    if (started) return;
    started = true;
    let stop: (() => void) | undefined;
    const follow = (jwt: string | null) => {
      stop?.();
      stop = jwt ? connect(jwt) : undefined;
    };
    follow(auth.token());
    auth.useAuth.subscribe((s, prev) => s.token !== prev.token && follow(s.token));
  }

  function onRealtime(type: string, listener: RealtimeListener): () => void {
    let set = listeners.get(type);
    if (!set) listeners.set(type, (set = new Set()));
    set.add(listener);
    return () => void set.delete(listener);
  }

  /** Subscribe for the component's lifetime; `listener` always sees the latest props. */
  function useRealtime(type: string, listener: RealtimeListener) {
    const onEvent = useEffectEvent(listener);
    useEffect(() => onRealtime(type, e => onEvent(e)), [type]);
  }

  /** Resolves on the first `type` event that matches, on `ready`, or after `ms`, whichever comes first. */
  function nextRealtime(type: string, match: (e: RealtimeEvent) => boolean, ms: number): Promise<void> {
    return new Promise(resolve => {
      const done = () => {
        off();
        clearTimeout(timer);
        resolve();
      };
      const off = onRealtime(type, e => (e.type === 'ready' || match(e)) && done());
      const timer = setTimeout(done, ms);
    });
  }

  return {startRealtime, onRealtime, useRealtime, nextRealtime};
}

export type Realtime = ReturnType<typeof createRealtime>;
