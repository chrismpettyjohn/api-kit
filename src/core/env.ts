import type {ApiKitOptions} from './options.js';

type Env = Record<string, string | undefined>;

export function requiredEnv(name: string, env: Env = process.env): string {
  const v = env[name];
  if (!v) throw new Error(`Missing required env var ${name}`);
  return v;
}

export interface KitEnvDefaults {
  port: number;
  webUrl: string;
}

export interface KitEnv {
  isProduction: boolean;
  port: number;
  host: string;
  apiUrl: string;
  webUrl: string;
  bridgePath: string | undefined;
  databaseUrl: string;
  jwtSecret: string;
  encryptionKey: string;
  email: {address: string; name: string | undefined; resendApiKey: string | undefined};
  webPush: {publicKey: string; privateKey: string} | undefined;
}

const trimSlash = (s: string) => s.replace(/\/$/, '');

/**
 * Reads the standard env shared by every app built on the kit:
 * NODE_ENV, PORT, API_URL, WEB_URL, BRIDGE_PATH, POSTGRES_*, JWT_SECRET,
 * POSTGRES_ENCRYPTION_KEY, EMAIL_ADDRESS, EMAIL_NAME, RESEND_API_KEY, VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY.
 */
export function readKitEnv(defaults: KitEnvDefaults, env: Env = process.env): KitEnv {
  const isProduction = env.NODE_ENV === 'production';
  const port = Number(env.PORT ?? defaults.port);
  const user = requiredEnv('POSTGRES_USER', env);
  const pass = requiredEnv('POSTGRES_PASS', env);
  const name = requiredEnv('POSTGRES_NAME', env);
  const jwtSecret = requiredEnv('JWT_SECRET', env);
  const encryptionKey = requiredEnv('POSTGRES_ENCRYPTION_KEY', env);

  if (encryptionKey.length < 15) throw new Error('POSTGRES_ENCRYPTION_KEY must be at least 15 characters');
  if (isProduction && [jwtSecret, encryptionKey].some(v => v.startsWith('change-me'))) {
    throw new Error('JWT_SECRET and POSTGRES_ENCRYPTION_KEY must be changed from the .env.example placeholders in production');
  }

  return {
    isProduction,
    port,
    host: isProduction ? '0.0.0.0' : '127.0.0.1',
    apiUrl: trimSlash(env.API_URL ?? `http://localhost:${port}`),
    webUrl: trimSlash(env.WEB_URL ?? defaults.webUrl),
    bridgePath: env.BRIDGE_PATH?.replace(/\/$/, '') || undefined,
    databaseUrl: `postgres://${encodeURIComponent(user)}:${encodeURIComponent(pass)}@${env.POSTGRES_HOST ?? 'localhost'}:${env.POSTGRES_PORT ?? '5432'}/${encodeURIComponent(name)}`,
    jwtSecret,
    encryptionKey,
    email: {address: requiredEnv('EMAIL_ADDRESS', env), name: env.EMAIL_NAME || undefined, resendApiKey: env.RESEND_API_KEY || undefined},
    webPush: readWebPush(env),
  };
}

function readWebPush(env: Env): KitEnv['webPush'] {
  const publicKey = env.VAPID_PUBLIC_KEY;
  const privateKey = env.VAPID_PRIVATE_KEY;
  if (!publicKey && !privateKey) return undefined;
  if (!publicKey || !privateKey) throw new Error('Set both VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY, or neither');
  return {publicKey, privateKey};
}

export function kitOptionsFromEnv(env: KitEnv, appName: string, extra: Partial<ApiKitOptions> = {}): ApiKitOptions {
  return {
    appName,
    apiUrl: env.apiUrl,
    webUrl: env.webUrl,
    jwtSecret: env.jwtSecret,
    encryptionKey: env.encryptionKey,
    email: {...env.email, name: env.email.name ?? appName},
    webPush: env.webPush,
    ...extra,
  };
}
