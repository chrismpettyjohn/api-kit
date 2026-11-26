import type {Request} from 'express';
import {BridgeService} from './bridge.service.js';
import {bearerToken} from '../common/bearer.js';
import type {BridgeRecord} from '../db/schema.js';
import {Public} from '../auth/auth.decorators.js';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
  UseGuards,
  applyDecorators,
  createParamDecorator,
} from '@nestjs/common';

interface BridgeRequest extends Request {
  bridge?: BridgeRecord;
}

/** Authenticates a bridge by its bearer token and attaches it to the request. */
@Injectable()
export class BridgeGuard implements CanActivate {
  constructor(private bridges: BridgeService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<BridgeRequest>();
    const token = bearerToken(req.headers.authorization);
    if (!token) throw new UnauthorizedException('Missing bridge token');
    req.bridge = await this.bridges.byToken(token);
    if (!req.bridge) throw new UnauthorizedException('Unknown bridge');
    return true;
  }
}

/** Marks a route as bridge-authenticated (bridge token instead of a user JWT). */
export const BridgeAuth = () => applyDecorators(Public(), UseGuards(BridgeGuard));

/** The authenticated bridge, on a `@BridgeAuth()` route. */
export const CurrentBridge = createParamDecorator((_: unknown, ctx: ExecutionContext): BridgeRecord => {
  const {bridge} = ctx.switchToHttp().getRequest<BridgeRequest>();
  if (!bridge) throw new UnauthorizedException();
  return bridge;
});
