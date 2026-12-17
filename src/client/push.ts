import {create} from 'zustand';
import type {Auth} from './auth.js';
import {isIos, isStandalone} from './install.js';
import type {PushSettings} from '../contracts/notification.js';

/**
 * - `ok`: push works here; see `subscribed` for whether it's on.
 * - `needs-install`: iOS/iPadOS only allows push from the home-screen app.
 * - `denied`: the user blocked notifications for this site or app.
 * - `unsupported`: this browser has no Web Push.
 */
export type PushSupport = 'ok' | 'needs-install' | 'denied' | 'unsupported';

export interface PushState {
  support: PushSupport;
  /** Whether this device gets push for the signed-in user. Undefined until checked. */
  subscribed: boolean | undefined;
  /** Whether the server has push set up. Undefined until checked. */
  available: boolean | undefined;
}

function hasPush(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export function pushSupport(): PushSupport {
  if (!hasPush()) return isIos() && !isStandalone() ? 'needs-install' : 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  return 'ok';
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const b64 = base64url.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(base64url.length / 4) * 4, '=');
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && a.byteLength === b.byteLength && new Uint8Array(a).every((x, i) => x === b[i]);

export function createPush(auth: Auth, serviceWorkerPath: string | false) {
  const usePush = create<PushState>(() => ({support: 'unsupported', subscribed: undefined, available: undefined}));
  let settings: Promise<PushSettings> | undefined;

  const getSettings = () => {
    settings ??= auth.api<PushSettings>('/notifications/push').catch(e => {
      settings = undefined;
      throw e;
    });
    return settings;
  };

  async function registration(): Promise<ServiceWorkerRegistration | undefined> {
    if (!hasPush()) return undefined;
    return (await navigator.serviceWorker.getRegistration()) ?? undefined;
  }

  async function save(sub: PushSubscription) {
    const json = sub.toJSON();
    await auth.api('/notifications/push/subscription', {
      method: 'PUT',
      body: {endpoint: json.endpoint, keys: json.keys, userAgent: navigator.userAgent.slice(0, 512)},
    });
  }

  /** Subscribes (or reuses the subscription, if it was made with the same key) and tells the server. Needs permission. */
  async function subscribeAndSave(): Promise<boolean> {
    const s = await getSettings();
    usePush.setState({available: s.available});
    if (!s.available || !s.publicKey) return false;
    const key = keyBytes(s.publicKey);
    const reg = await navigator.serviceWorker.ready;
    let sub = await reg.pushManager.getSubscription();
    if (sub && !sameKey(sub.options.applicationServerKey, key)) {
      await sub.unsubscribe();
      sub = null;
    }
    sub ??= await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key});
    await save(sub);
    return true;
  }

  async function refresh() {
    if (auth.token() && usePush.getState().available === undefined)
      void getSettings()
        .then(s => usePush.setState({available: s.available}))
        .catch(() => {});
    const support = pushSupport();
    const sub = support === 'ok' ? await (await registration())?.pushManager.getSubscription() : null;
    usePush.setState({support, subscribed: support === 'ok' && !!sub && Notification.permission === 'granted'});
  }

  /** Turn on push for this device. Call it straight from a tap: iOS only shows the prompt for one. Rejects with a message to show. */
  async function enablePush(): Promise<void> {
    if (pushSupport() !== 'ok') return refresh();
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return refresh();
    try {
      if (!(await subscribeAndSave())) throw new Error('Notifications aren’t set up on this server yet.');
    } finally {
      await refresh();
    }
  }

  /** Turn off push for this device. */
  async function disablePush(): Promise<void> {
    const sub = await (await registration())?.pushManager.getSubscription();
    if (sub) {
      await auth.api('/notifications/push/subscription', {method: 'DELETE', body: {endpoint: sub.endpoint}}).catch(() => {});
      await sub.unsubscribe();
    }
    await refresh();
  }

  /** Re-sends this device's subscription so a renewed one keeps working. Quiet: never prompts or throws. */
  async function syncPush(): Promise<void> {
    try {
      if (auth.token() && pushSupport() === 'ok' && Notification.permission === 'granted') await subscribeAndSave();
    } catch {}
    await refresh().catch(() => {});
  }

  /** Stops push on this device when signing out, so the next user of the device doesn't get the last one's alerts. */
  async function forgetDevice(): Promise<void> {
    const sub = await (await registration().catch(() => undefined))?.pushManager.getSubscription();
    await sub?.unsubscribe().catch(() => {});
    usePush.setState({subscribed: false});
  }

  let started = false;

  /** Registers the service worker, then keeps the subscription in step with sign-in. Safe to call more than once. */
  function watchPush() {
    if (started || typeof window === 'undefined') return;
    started = true;
    const ready =
      serviceWorkerPath && 'serviceWorker' in navigator
        ? navigator.serviceWorker.register(serviceWorkerPath).catch(() => undefined)
        : Promise.resolve(undefined);
    void ready.then(syncPush);
    auth.useAuth.subscribe((s, prev) => {
      if (s.token === prev.token) return;
      settings = undefined;
      usePush.setState({available: undefined});
      void (s.token ? syncPush() : forgetDevice());
    });
  }

  return {usePush, pushSupport, enablePush, disablePush, syncPush, watchPush};
}

export type Push = ReturnType<typeof createPush>;
