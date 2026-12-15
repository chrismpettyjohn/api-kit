import {storage} from './storage.js';
import type {Auth} from './auth.js';
import type {AuthResponse, DiscordAuthUrl} from '../contracts/auth.js';

const RECONNECT_COOLDOWN_MS = 10 * 60_000;

export function createSignIn(auth: Auth, prefix: string) {
  const stateKey = `${prefix}.oauthState`;
  const reconnectKey = `${prefix}.discordReconnectAt`;

  /** Send the browser to Discord. Never resolves: the page is leaving. */
  async function startSignIn(): Promise<never> {
    const state = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
    storage.set(stateKey, state);
    const {url} = await auth.api<DiscordAuthUrl>(`/auth/discord/url?state=${state}`);
    location.assign(url);
    return new Promise<never>(() => {});
  }

  /**
   * Finish the redirect back from Discord: check `state`, trade `code` for a token and sign in.
   * Rejects with a message fit to show the user.
   */
  async function finishSignIn(params: URLSearchParams): Promise<AuthResponse> {
    const expected = storage.get(stateKey);
    storage.set(stateKey, null);
    const error = params.get('error');
    if (error) throw new Error(error === 'access_denied' ? 'Discord sign-in was cancelled.' : 'Discord sign-in failed.');
    const code = params.get('code');
    const state = params.get('state');
    if (!code || !state || state !== expected) throw new Error('Sign-in expired. Please try again.');
    const r = await auth.api<AuthResponse>('/auth/discord', {body: {code}});
    auth.setToken(r.token);
    return r;
  }

  /** Re-run sign-in (e.g. to install the Discord app), at most once per cooldown. */
  function reconnectDiscord() {
    const last = Number(storage.get(reconnectKey) ?? 0);
    if (Date.now() - last < RECONNECT_COOLDOWN_MS) return;
    storage.set(reconnectKey, String(Date.now()));
    void startSignIn().catch(() => {});
  }

  return {startSignIn, finishSignIn, reconnectDiscord};
}
