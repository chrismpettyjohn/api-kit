import {SecretBox} from '../common/crypto.js';
import {UpgradeRouter} from '../common/upgrade.js';
import {MailService} from '../email/mail.service.js';
import {TokenService} from '../auth/token.service.js';
import {API_KIT_OPTIONS, type ApiKitOptions} from './options.js';
import {type DynamicModule, Global, Module} from '@nestjs/common';

/**
 * Global core: options, `SecretBox`, `TokenService`, `MailService`, and the WebSocket `UpgradeRouter`.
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
      MailService,
      UpgradeRouter,
    ];
    return {module: ApiKitModule, providers, exports: [API_KIT_OPTIONS, SecretBox, TokenService, MailService, UpgradeRouter]};
  }
}
