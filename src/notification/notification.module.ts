import {NotificationService} from './notification.service.js';
import {NotificationController} from './notification.controller.js';
import {DiscordDmNotificationProvider} from './discord-dm.provider.js';
import {type DynamicModule, Global, Module, type ModuleMetadata, type Type} from '@nestjs/common';
import {NOTIFICATION_PROVIDERS, type NotificationProvider} from './notification.provider.js';

export interface NotificationModuleOptions {
  /** Extra delivery channels, appended after Discord DM. */
  providers?: Type<NotificationProvider>[];
  /** Modules the extra providers depend on. */
  imports?: ModuleMetadata['imports'];
  /** Include the Discord DM channel. Default true. */
  discordDm?: boolean;
  /** Mount `/notifications` routes. Default true. */
  controller?: boolean;
}

/** Global: exports `NotificationService` so any module can `notify(userId, ...)`. */
@Global()
@Module({})
export class NotificationModule {
  static forRoot(opts: NotificationModuleOptions = {}): DynamicModule {
    const channels: Type<NotificationProvider>[] = [...(opts.discordDm === false ? [] : [DiscordDmNotificationProvider]), ...(opts.providers ?? [])];
    return {
      module: NotificationModule,
      imports: opts.imports ?? [],
      controllers: opts.controller === false ? [] : [NotificationController],
      providers: [
        DiscordDmNotificationProvider,
        ...(opts.providers ?? []),
        {
          provide: NOTIFICATION_PROVIDERS,
          useFactory: (...providers: NotificationProvider[]): NotificationProvider[] => providers,
          inject: channels,
        },
        NotificationService,
      ],
      exports: [NotificationService, DiscordDmNotificationProvider],
    };
  }
}
