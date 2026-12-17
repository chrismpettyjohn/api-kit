import {APP_GUARD} from '@nestjs/core';
import {AuthGuard} from './auth.guard.js';
import {AuthService} from './auth.service.js';
import {AuthController} from './auth.controller.js';
import {AUTH_HOOKS, AUTH_OPTIONS, type AuthHooks, type AuthModuleOptions} from './auth.hooks.js';
import {type DynamicModule, Module, type ModuleMetadata, type Provider, type Type} from '@nestjs/common';

export interface AuthModuleConfig extends AuthModuleOptions {
  hooks?: Type<AuthHooks>;
  /** Modules the hooks class depends on. */
  imports?: ModuleMetadata['imports'];
  /** Mount `/auth` routes. Default true. */
  controller?: boolean;
}

/** Email and password sign-in, `/auth/*` routes, and the global JWT guard. */
@Module({})
export class AuthModule {
  static forRoot(config: AuthModuleConfig = {}): DynamicModule {
    const {hooks, imports, controller, ...options} = config;
    const providers: Provider[] = [
      {provide: AUTH_OPTIONS, useValue: options},
      AuthService,
      {provide: APP_GUARD, useClass: AuthGuard},
      ...(hooks ? [{provide: AUTH_HOOKS, useClass: hooks}] : []),
    ];
    return {
      module: AuthModule,
      imports: imports ?? [],
      controllers: controller === false ? [] : [AuthController],
      providers,
      exports: [AuthService],
    };
  }
}
