/** Path browsers open the realtime WebSocket on. */
export const REALTIME_PATH = '/ws';

/** Close codes the server uses. A browser should not reconnect with the same token after `unauthorized` or `expired`. */
export const REALTIME_CLOSE = {unauthorized: 4401, replaced: 4000, expired: 4402} as const;

/**
 * Something changed: refetch what `type` names. Events carry no data, only what is needed to pick
 * what to refetch (e.g. a home id). `ready` arrives once after signing in.
 */
export interface RealtimeEvent {
  type: string;
  [key: string]: string | number | boolean | null;
}

/** The one message a browser sends: its sign-in token, first thing after opening the socket. */
export interface RealtimeHello {
  token: string;
}
