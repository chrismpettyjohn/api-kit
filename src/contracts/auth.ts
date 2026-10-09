import {z} from 'zod';

export const DiscordAuthUrlInput = z.object({state: z.string().regex(/^[\w-]{16,128}$/)});
export type DiscordAuthUrlInput = z.infer<typeof DiscordAuthUrlInput>;

export interface DiscordAuthUrl {
  url: string;
}

export const DiscordLoginInput = z.object({code: z.string().min(1).max(200)});
export type DiscordLoginInput = z.infer<typeof DiscordLoginInput>;

export interface User {
  id: string;
  username: string | null;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface Me extends User {
  discordAppInstalled: boolean;
}

export interface AuthResponse {
  token: string;
  user: Me;
}
