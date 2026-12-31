import type {Request} from 'express';
import {ZodBody} from '../common/zod.js';
import {AuthService} from './auth.service.js';
import {Public, UserId} from './auth.decorators.js';
import {AUTH_OPTIONS, type AuthModuleOptions} from './auth.hooks.js';
import {Controller, ForbiddenException, Get, HttpCode, Inject, Post, Req} from '@nestjs/common';
import {
  ChangePasswordInput,
  ForgotPasswordInput,
  LoginInput,
  RegisterInput,
  ResetPasswordInput,
  type AuthResponse,
  type Me,
} from '../contracts/auth.js';

const ipOf = (req: Request) => req.ip ?? req.socket.remoteAddress ?? 'unknown';

@Controller('auth')
export class AuthController {
  constructor(
    private auth: AuthService,
    @Inject(AUTH_OPTIONS) private opts: AuthModuleOptions,
  ) {}

  @Public()
  @Post('register')
  register(@ZodBody(RegisterInput) body: RegisterInput, @Req() req: Request): Promise<AuthResponse> {
    if (this.opts.signupDisabled) throw new ForbiddenException('Sign-ups are closed.');
    return this.auth.register(body, ipOf(req));
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  login(@ZodBody(LoginInput) body: LoginInput, @Req() req: Request): Promise<AuthResponse> {
    return this.auth.login(body, ipOf(req));
  }

  @Public()
  @Post('password/forgot')
  @HttpCode(204)
  forgot(@ZodBody(ForgotPasswordInput) body: ForgotPasswordInput, @Req() req: Request): Promise<void> {
    return this.auth.forgot(body.email, ipOf(req));
  }

  @Public()
  @Post('password/reset')
  @HttpCode(200)
  reset(@ZodBody(ResetPasswordInput) body: ResetPasswordInput, @Req() req: Request): Promise<AuthResponse> {
    return this.auth.reset(body, ipOf(req));
  }

  @Post('password/change')
  @HttpCode(200)
  change(@UserId() userId: string, @ZodBody(ChangePasswordInput) body: ChangePasswordInput): Promise<AuthResponse> {
    return this.auth.change(userId, body);
  }

  @Get('me')
  me(@UserId() userId: string): Promise<Me> {
    return this.auth.me(userId);
  }
}
