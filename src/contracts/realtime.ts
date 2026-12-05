/** Path browsers open the realtime WebSocket on. */
export const REALTIME_PATH = '/ws';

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
