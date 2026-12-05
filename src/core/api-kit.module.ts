import {SecretBox} from '../common/crypto.js';
import {UpgradeRouter} from '../common/upgrade.js';
import {TokenService} from '../auth/token.service.js';
import {API_KIT_OPTIONS, type ApiKitOptions} from './options.js';
import {type DynamicModule, Global, Module} from '@nestjs/common';
import {DiscordBotService} from '../discord/discord-bot.service.js';
import {DiscordOAuthService} from '../discord/discord-oauth.service.js';

/**
 * Global core: options, `SecretBox`, `TokenService`, the Discord OAuth/bot services, and the WebSocket `UpgradeRouter`.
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
      UpgradeRouter,
    ];
    return {module: ApiKitModule, providers, exports: [API_KIT_OPTIONS, SecretBox, TokenService, DiscordOAuthService, DiscordBotService, UpgradeRouter]};
  }
}
