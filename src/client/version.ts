import {storage} from './storage.js';
import {APP_VERSION_HEADER, VERSION_PATH} from '../contracts/version.js';

const FRESH_RESUME_MS = 5_000;

/**
 * Reload when the API reports a build other than `version`: at once if the tab has only just come back
 * into view, else the next time it is hidden or shown. Reloads at most once per server version.
 */
export function createVersionWatch(apiUrl: string, reloadedForKey: string, version: string | undefined) {
  const enabled = !!version;
  let visibleSince = Date.now();
  let pending = false;

  function checkVersion(res: Response) {
    if (!enabled) return;
    const server = res.headers.get(APP_VERSION_HEADER);
    if (!server || server === version || storage.get(reloadedForKey) === server) return;
    storage.set(reloadedForKey, server);
    if (document.visibilityState === 'visible' && Date.now() - visibleSince < FRESH_RESUME_MS) location.reload();
    else pending = true;
  }

  let started = false;

  function watchVersion() {
    if (!enabled || started) return;
    started = true;
    document.addEventListener('visibilitychange', () => {
      if (pending) return location.reload();
      if (document.visibilityState !== 'visible') return;
      visibleSince = Date.now();
      fetch(`${apiUrl}${VERSION_PATH}`, {cache: 'no-store'})
        .then(checkVersion)
        .catch(() => {});
    });
  }

  return {checkVersion, watchVersion};
}
