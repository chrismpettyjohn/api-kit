import {create} from 'zustand';
import {useSyncExternalStore} from 'react';

export type InstallPlatform = 'ios-safari' | 'ios-other' | 'android' | 'desktop-chromium' | 'desktop-safari' | 'unsupported';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'}>;
}

const IN_APP_BROWSER = /FBAN|FBAV|Instagram|GSA\/|Line\/|LinkedInApp|Twitter|MicroMessenger|Snapchat/i;

/** True when running as an installed app (home screen, dock or app window), not a browser tab. */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & {standalone?: boolean};
  return nav.standalone === true || ['standalone', 'fullscreen', 'minimal-ui'].some(m => window.matchMedia?.(`(display-mode: ${m})`).matches);
}

function watchStandalone(onChange: () => void): () => void {
  const media = window.matchMedia('(display-mode: standalone)');
  media.addEventListener('change', onChange);
  return () => media.removeEventListener('change', onChange);
}

/** `isStandalone()` as a hook: re-renders when the page moves into or out of the installed app. */
export const useStandalone = (): boolean => useSyncExternalStore(watchStandalone, isStandalone, () => false);

export function isIos(): boolean {
  const ua = navigator.userAgent;
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** Which "install this app" steps fit this browser. */
export function installPlatform(): InstallPlatform {
  const ua = navigator.userAgent;
  if (isIos()) return IN_APP_BROWSER.test(ua) ? 'ios-other' : 'ios-safari';
  if (/Android/i.test(ua)) return IN_APP_BROWSER.test(ua) || /Firefox/i.test(ua) ? 'unsupported' : 'android';
  if (/Firefox/i.test(ua)) return 'unsupported';
  if (/Chrome|Chromium|Edg\//.test(ua)) return 'desktop-chromium';
  if (/Safari/.test(ua) && /Macintosh/.test(ua)) return 'desktop-safari';
  return 'unsupported';
}

export interface InstallState {
  /** The browser's own install prompt, once it offers one (Chromium only). */
  event: BeforeInstallPromptEvent | null;
  installed: boolean;
}

export function createInstall() {
  const useInstall = create<InstallState>(() => ({event: null, installed: false}));
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeinstallprompt', e => {
      e.preventDefault();
      useInstall.setState({event: e as BeforeInstallPromptEvent});
    });
    window.addEventListener('appinstalled', () => useInstall.setState({event: null, installed: true}));
  }

  /** Shows the browser's install prompt. Must run from a tap. */
  async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
    const e = useInstall.getState().event;
    if (!e) return 'unavailable';
    await e.prompt();
    const {outcome} = await e.userChoice;
    useInstall.setState({event: null, installed: outcome === 'accepted'});
    return outcome;
  }

  /** `{canPrompt, installed, promptInstall}` for an install button. */
  function useInstallPrompt() {
    const canPrompt = useInstall(s => !!s.event);
    const installed = useInstall(s => s.installed);
    return {canPrompt, installed, promptInstall};
  }

  return {useInstallPrompt, promptInstall};
}
