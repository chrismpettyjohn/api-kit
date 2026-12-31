/**
 * Calls `navigate` with the in-app path when a notification is tapped while the app is open (see `sw.js`).
 * Returns a cleanup function, so it can be an effect: `useEffect(() => onNotificationTap(navigate), [navigate])`.
 */
export function onNotificationTap(navigate: (to: string) => void): () => void {
  const sw = typeof navigator === 'undefined' ? undefined : (navigator.serviceWorker as ServiceWorkerContainer | undefined);
  const onMessage = (e: MessageEvent<{type?: string; url?: string} | null>) => {
    if (e.data?.type === 'navigate' && e.data.url?.startsWith('/')) navigate(e.data.url);
  };
  sw?.addEventListener('message', onMessage);
  return () => sw?.removeEventListener('message', onMessage);
}
