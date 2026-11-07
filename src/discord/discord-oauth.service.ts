import {discordRequest} from './discord.api.js';
import {Inject, Injectable} from '@nestjs/common';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';

const AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
const USER_INSTALL = '1';
const APP_SCOPE = 'applications.commands';
const SCOPES = ['identify', 'email', APP_SCOPE];

interface TokenResponse {
  access_token: string;
  scope: string;
}

export interface DiscordProfile {
  id: string;
  username: string;
  global_name: string | null;
  avatar: string | null;
  email?: string | null;
  verified?: boolean;
}

export interface DiscordGrant {
  profile: DiscordProfile;
  /** True when the user also installed the app (needed for DMs). */
  appInstalled: boolean;
}

@Injectable()
export class DiscordOAuthService {
  private readonly clientId: string;
  private readonly basicAuth: string;
  private readonly redirectUri: string;

  constructor(@Inject(API_KIT_OPTIONS) opts: ApiKitOptions) {
    this.clientId = opts.discord.clientId;
    this.basicAuth = `Basic ${Buffer.from(`${opts.discord.clientId}:${opts.discord.clientSecret}`).toString('base64')}`;
    this.redirectUri = `${opts.webUrl.replace(/\/$/, '')}${opts.discord.redirectPath ?? '/auth/callback'}`;
  }

  authorizeUrl(state: string): string {
    const q = new URLSearchParams({
      client_id: this.clientId,
      response_type: 'code',
      integration_type: USER_INSTALL,
      redirect_uri: this.redirectUri,
      scope: SCOPES.join(' '),
      state,
      prompt: 'none',
    });
    return `${AUTHORIZE_URL}?${q}`;
  }

  async redeem(code: string): Promise<DiscordGrant> {
    const tokens = await this.exchangeCode(code);
    const profile = await discordRequest<DiscordProfile>('/users/@me', {headers: {Authorization: `Bearer ${tokens.access_token}`}});
    return {profile, appInstalled: tokens.scope.split(' ').includes(APP_SCOPE)};
  }

  private exchangeCode(code: string): Promise<TokenResponse> {
    return discordRequest('/oauth2/token', {
      method: 'POST',
      headers: {'Content-Type': 'application/x-www-form-urlencoded', Authorization: this.basicAuth},
      body: new URLSearchParams({grant_type: 'authorization_code', code, redirect_uri: this.redirectUri}),
    });
  }
}
