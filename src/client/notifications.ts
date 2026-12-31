import {create} from 'zustand';
import type {Auth} from './auth.js';
import type {Realtime} from './realtime.js';
import type {NotificationInbox, UnreadCount} from '../contracts/notification.js';

const MAX_BADGE = 99;

/** The app icon's badge (installed apps). Ignored where unsupported. */
function setBadge(n: number) {
  const nav = typeof navigator === 'undefined' ? undefined : (navigator as Navigator & {setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void>});
  void (n > 0 ? nav?.setAppBadge?.(n) : nav?.clearAppBadge?.())?.catch(() => {});
}

/** Closes the OS notifications this app has shown: once the app is open, they've been seen. */
async function clearDelivered() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const reg = await navigator.serviceWorker.getRegistration().catch(() => undefined);
  for (const n of (await reg?.getNotifications().catch(() => [])) ?? []) n.close();
}

export const badgeText = (n: number) => (n > MAX_BADGE ? `${MAX_BADGE}+` : String(n));

export function createNotifications(auth: Auth, realtime: Realtime) {
  /** Unread count; undefined while signed out or not yet loaded. */
  const useUnread = create<{count: number | undefined}>(() => ({count: undefined}));
  const setUnread = (count: number | undefined) => {
    useUnread.setState({count});
    setBadge(count ?? 0);
  };

  async function refetchUnread() {
    const t = auth.token();
    if (!t) return setUnread(undefined);
    const r = await auth.api<UnreadCount>('/notifications/unread').catch(() => undefined);
    if (r && auth.token() === t) setUnread(r.count);
  }

  async function fetchInbox(): Promise<NotificationInbox> {
    const inbox = await auth.api<NotificationInbox>('/notifications');
    setUnread(inbox.unread);
    return inbox;
  }

  const markRead = (id: string) => auth.api(`/notifications/${id}/read`, {method: 'POST'});
  const markAllRead = () => auth.api('/notifications/read', {method: 'POST'});

  /** Deletes the whole inbox. */
  const clearInbox = () => auth.api('/notifications', {method: 'DELETE'});

  let started = false;

  /** Keep the unread count current across sign-in changes and realtime pings. Safe to call more than once. */
  function watchUnread() {
    if (started) return;
    started = true;
    void refetchUnread();
    auth.useAuth.subscribe((s, prev) => s.token !== prev.token && void refetchUnread());
    realtime.onRealtime('notifications', () => auth.token() && void refetchUnread());
    if (typeof document === 'undefined') return;
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      void clearDelivered();
      if (auth.token()) void refetchUnread();
    };
    document.addEventListener('visibilitychange', onVisible);
    onVisible();
  }

  return {useUnread, setUnread, refetchUnread, fetchInbox, markRead, markAllRead, clearInbox, watchUnread};
}
