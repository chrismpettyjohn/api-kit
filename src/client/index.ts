import {createAuth} from './auth.js';
import {createSignIn} from './signin.js';
import {createRealtime} from './realtime.js';
import {createVersionWatch} from './version.js';
import {createNotifications} from './notifications.js';

export {ApiError, type ApiInit, type AuthState} from './auth.js';
export {badgeText} from './notifications.js';
export {storage} from './storage.js';
export type {RealtimeListener} from './realtime.js';

export interface ClientOptions {
  /** API origin, e.g. `https://api.example.com`. No trailing slash needed. */
  apiUrl: string;
  /** Prefix for this app's localStorage keys, e.g. `snake` gives `snake.token`. */
  storagePrefix: string;
  /** This build's version. When set, the page reloads once the API reports a different one. */
  appVersion?: string;
}

/**
 * The browser half of api-kit: sign-in, authed fetch, realtime events, notifications and version reloads.
 * Call once per app, at module scope, and export what the app uses.
 */
export function createClient(opts: ClientOptions) {
  const apiUrl = opts.apiUrl.replace(/\/+$/, '');
  const prefix = opts.storagePrefix;
  const version = createVersionWatch(apiUrl, `${prefix}.reloadedFor`, opts.appVersion);
  const auth = createAuth(apiUrl, `${prefix}.token`, version.checkVersion);
  const realtime = createRealtime(apiUrl, auth);
  const notifications = createNotifications(auth, realtime);
  const signIn = createSignIn(auth, prefix);

  /** Start the background work: realtime socket, unread count, version reloads. */
  function start() {
    version.watchVersion();
    realtime.startRealtime();
    notifications.watchUnread();
  }

  return {...auth, ...realtime, ...notifications, ...signIn, start};
}

export type Client = ReturnType<typeof createClient>;
