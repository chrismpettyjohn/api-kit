import {type DynamicModule, Global, Module} from '@nestjs/common';
import {REALTIME_OPTIONS, RealtimeService, type RealtimeModuleOptions} from './realtime.service.js';

/**
 * Global: live "something changed" pings to browsers over `/ws` (`RealtimeService.notify`).
 * Notifications ping `{type: 'notifications'}` on their own when this module is loaded.
 */
@Global()
@Module({})
export class RealtimeModule {
  static forRoot(opts: RealtimeModuleOptions = {}): DynamicModule {
    return {
      module: RealtimeModule,
      providers: [{provide: REALTIME_OPTIONS, useValue: opts}, RealtimeService],
      exports: [RealtimeService],
    };
  }
}
