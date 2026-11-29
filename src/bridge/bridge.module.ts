import {BridgeGuard} from './bridge.guard.js';
import {BridgeService} from './bridge.service.js';
import {bridgeControllers} from './bridge.controllers.js';
import {type DynamicModule, Global, Module} from '@nestjs/common';
import {BRIDGE_OPTIONS, type BridgeModuleOptions} from './bridge.options.js';

/**
 * Bridge registry: token issue/revoke, install commands, token auth (`@BridgeAuth()`), check-ins,
 * and agent download. The sync endpoint itself is app-specific: write it with
 * `@BridgeAuth()` + `@CurrentBridge()` and call `checkIn` + `stampAgentVersion`.
 */
@Global()
@Module({})
export class BridgeModule {
  static forRoot(opts: BridgeModuleOptions): DynamicModule {
    return {
      module: BridgeModule,
      controllers: bridgeControllers(opts),
      providers: [{provide: BRIDGE_OPTIONS, useValue: opts}, BridgeService, BridgeGuard],
      exports: [BridgeService, BridgeGuard],
    };
  }
}
