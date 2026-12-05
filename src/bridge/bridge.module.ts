import {BridgeGuard} from './bridge.guard.js';
import {BridgeService} from './bridge.service.js';
import {BridgeBrokerService} from './bridge.broker.js';
import {bridgeControllers} from './bridge.controllers.js';
import {type DynamicModule, Global, Module} from '@nestjs/common';
import {BRIDGE_OPTIONS, type BridgeModuleOptions} from './bridge.options.js';

/**
 * Bridge registry: token issue/revoke, install commands, token auth (`@BridgeAuth()`), check-ins,
 * agent download, and the live link: an MQTT broker at `/mqtt` (`BridgeBrokerService`). What each
 * channel means is app-specific: register handlers with `BridgeBrokerService.handle`.
 */
@Global()
@Module({})
export class BridgeModule {
  static forRoot(opts: BridgeModuleOptions): DynamicModule {
    return {
      module: BridgeModule,
      controllers: bridgeControllers(opts),
      providers: [{provide: BRIDGE_OPTIONS, useValue: opts}, BridgeService, BridgeGuard, BridgeBrokerService],
      exports: [BridgeService, BridgeGuard, BridgeBrokerService],
    };
  }
}
