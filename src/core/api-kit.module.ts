import {SecretBox} from '../common/crypto.js';
import {TokenService} from '../auth/token.service.js';
import {API_KIT_OPTIONS, type ApiKitOptions} from './options.js';
import {type DynamicModule, Global, Module} from '@nestjs/common';
import {DiscordBotService} from '../discord/discord-bot.service.js';
import {DiscordOAuthService} from '../discord/discord-oauth.service.js';

/**
 * Global core: options, `SecretBox`, `TokenService`, and the Discord OAuth/bot services.
 * Import once in the root module, before the feature modules.
 */
@Global()
@Module({})
export class ApiKitModule {
  static forRoot(options: ApiKitOptions): DynamicModule {
    const providers = [
      {provide: API_KIT_OPTIONS, useValue: options},
      {provide: SecretBox, useFactory: () => new SecretBox(options.encryptionKey)},
      TokenService,
      DiscordOAuthService,
      DiscordBotService,
    ];
    return {module: ApiKitModule, providers, exports: [API_KIT_OPTIONS, SecretBox, TokenService, DiscordOAuthService, DiscordBotService]};
  }
}
