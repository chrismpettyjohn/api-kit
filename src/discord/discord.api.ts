const API = 'https://discord.com/api/v10';
const TIMEOUT_MS = 15_000;
const MAX_RATE_LIMIT_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 10_000;

export enum DiscordErrorCode {
  UnknownChannel = 10003,
  UnknownMessage = 10008,
  CannotSendToUser = 50007,
  NoMutualGuilds = 50278,
}

export class DiscordError extends Error {
  constructor(
    readonly status: number,
    readonly code: number | undefined,
    message: string,
  ) {
    super(message);
  }

  is(...codes: DiscordErrorCode[]) {
    return this.code !== undefined && codes.includes(this.code);
  }
}

type DiscordBody = {code?: number; error_description?: string; message?: string; retry_after?: number};

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** Discord REST call with timeout and bounded 429 retries. Throws `DiscordError` on failure. */
export async function discordRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`${API}${path}`, {...init, signal: AbortSignal.timeout(TIMEOUT_MS)});
    const json = (await res.json().catch(() => ({}))) as T & DiscordBody;
    if (res.status === 429 && attempt < MAX_RATE_LIMIT_RETRIES) {
      await sleep(Math.min((json.retry_after ?? 1) * 1000, MAX_RETRY_WAIT_MS));
      continue;
    }
    if (!res.ok)
      throw new DiscordError(res.status, json.code, `Discord ${path}: ${res.status} ${json.error_description ?? json.message ?? ''}`.trim());
    return json;
  }
}

export const avatarUrl = (discordId: string | null, avatar: string | null) =>
  discordId && avatar ? `https://cdn.discordapp.com/avatars/${discordId}/${avatar}.png?size=128` : null;
