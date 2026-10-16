export interface DiscordOptions {
  clientId: string;
  clientSecret: string;
  /** Bot token used for DMs. When unset, Discord DM notifications are disabled. */
  botSecret?: string;
  /** Path on webUrl Discord redirects back to after OAuth. Default `/auth/callback`. */
  redirectPath?: string;
  /** Embed accent colour for DM notifications. */
  embedColor?: number;
}

export interface ApiKitOptions {
  /** Human-facing product name, e.g. `MySnakes`. Used in default notification copy. */
  appName: string;
  apiUrl: string;
  webUrl: string;
  jwtSecret: string;
  /** JWT lifetime, as accepted by `jose` (e.g. `30d`). Default `30d`. */
  jwtTtl?: string;
  /** Key for AES-GCM secrets at rest (see `SecretBox`). At least 15 characters. */
  encryptionKey: string;
  discord: DiscordOptions;
}

export const API_KIT_OPTIONS = Symbol('API_KIT_OPTIONS');
