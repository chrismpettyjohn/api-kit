export interface EmailOptions {
  /** Sender address, e.g. `no-reply@example.com`. Also the default Web Push contact. */
  address: string;
  /** Sender name shown in inboxes. Defaults to `appName`. */
  name?: string;
  /** Resend API key. When unset, emails are logged instead of sent (local dev). */
  resendApiKey?: string;
}

export interface WebPushOptions {
  /** VAPID key pair, from `bunx api-kit-vapid`. */
  publicKey: string;
  privateKey: string;
  /** Contact for push services: a `mailto:` or `https:` URL. Defaults to `mailto:` the email address. */
  subject?: string;
}

export interface ApiKitOptions {
  /** Human-facing product name, e.g. `MySnakes`. Used in default notification and email copy. */
  appName: string;
  apiUrl: string;
  webUrl: string;
  jwtSecret: string;
  /** JWT lifetime, as accepted by `jose` (e.g. `30d`). Default `30d`. */
  jwtTtl?: string;
  /** Key for AES-GCM secrets at rest (see `SecretBox`). At least 15 characters. */
  encryptionKey: string;
  /** Password reset emails. */
  email: EmailOptions;
  /** Web Push. When unset, push reports `available: false` and delivers nothing. */
  webPush?: WebPushOptions;
}

export const API_KIT_OPTIONS = Symbol('API_KIT_OPTIONS');
