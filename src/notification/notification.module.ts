import {NotificationService} from './notification.service.js';
import {NotificationController} from './notification.controller.js';
import {type DynamicModule, Global, Module, type ModuleMetadata, type Type} from '@nestjs/common';
import {NOTIFICATION_PROVIDERS, type NotificationProvider} from './notification.provider.js';
import {PUSH_SENDER, WebPushNotificationProvider, defaultPushSender, type PushSender} from './web-push.provider.js';

export interface NotificationModuleOptions {
  /** Extra delivery channels, appended after Web Push. */
  providers?: Type<NotificationProvider>[];
  /** Modules the extra providers depend on. */
  imports?: ModuleMetadata['imports'];
  /** Mount `/notifications` routes. Default true. */
  controller?: boolean;
  /** Replaces the `web-push` library (tests). */
  pushSender?: PushSender;
}

/** Global: exports `NotificationService` so any module can `notify(userId, ...)`. */
@Global()
@Module({})
export class NotificationModule {
  static forRoot(opts: NotificationModuleOptions = {}): DynamicModule {
    const channels: Type<NotificationProvider>[] = [WebPushNotificationProvider, ...(opts.providers ?? [])];
    return {
      module: NotificationModule,
      imports: opts.imports ?? [],
      controllers: opts.controller === false ? [] : [NotificationController],
      providers: [
        {provide: PUSH_SENDER, useValue: opts.pushSender ?? defaultPushSender},
        ...channels,
        {
          provide: NOTIFICATION_PROVIDERS,
          useFactory: (...providers: NotificationProvider[]): NotificationProvider[] => providers,
          inject: channels,
        },
        NotificationService,
      ],
      exports: [NotificationService, WebPushNotificationProvider],
    };
  }
}
