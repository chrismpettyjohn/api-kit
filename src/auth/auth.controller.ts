import {AuthService} from './auth.service.js';
import {ZodBody, ZodQuery} from '../common/zod.js';
import {Public, UserId} from './auth.decorators.js';
import {Controller, Get, Post} from '@nestjs/common';
import {DiscordOAuthService} from '../discord/discord-oauth.service.js';
import {DiscordAuthUrlInput, DiscordLoginInput, type AuthResponse, type DiscordAuthUrl, type Me} from '../contracts/auth.js';

@Controller('auth')
export class AuthController {
  constructor(
    private auth: AuthService,
    private discord: DiscordOAuthService,
  ) {}

  @Public()
  @Get('discord/url')
  discordUrl(@ZodQuery(DiscordAuthUrlInput) query: DiscordAuthUrlInput): DiscordAuthUrl {
    return {url: this.discord.authorizeUrl(query.state)};
  }

  @Public()
  @Post('discord')
  discordLogin(@ZodBody(DiscordLoginInput) body: DiscordLoginInput): Promise<AuthResponse> {
    return this.auth.discordLogin(body.code);
  }

  @Get('me')
  me(@UserId() userId: string): Promise<Me> {
    return this.auth.me(userId);
  }
}
