import {users, passwordTokens} from '../db/schema.js';
import {TokenService} from './token.service.js';
import {RateLimiter} from './rate-limit.js';
import {MailService} from '../email/mail.service.js';
import {errorMessage} from '../contracts/error.js';
import {and, eq, gt, isNull} from 'drizzle-orm';
import {randomToken, sha256Hex} from '../common/crypto.js';
import {DB, type KitDb} from '../db/database.module.js';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';
import {burnPasswordCheck, hashPassword, verifyPassword} from './password.util.js';
import {NotificationService} from '../notification/notification.service.js';
import {AUTH_HOOKS, AUTH_OPTIONS, type AuthHooks, type AuthModuleOptions, type SignedInUser} from './auth.hooks.js';
import {BadRequestException, ConflictException, Inject, Injectable, Logger, Optional, UnauthorizedException} from '@nestjs/common';
import type {AuthResponse, ChangePasswordInput, LoginInput, Me, RegisterInput, ResetPasswordInput} from '../contracts/auth.js';

const RESET_TTL_MS = 60 * 60_000;
const WINDOW_MS = 15 * 60_000;
/** Per account (or signed-in user), and per IP: a shared household or office IP gets more room. */
const PER_ACCOUNT = 10;
const PER_IP = 50;

export const RESET_PATH = '/reset-password';
export const BAD_LOGIN = 'Wrong email or password.';
const EMAIL_TAKEN = 'An account with this email already exists. Use "Forgot password" to set a password for it.';
const BAD_RESET = 'This link has expired or was already used. Ask for a new one.';

const userCols = {id: users.id, email: users.email, displayName: users.displayName, passwordHash: users.passwordHash};
type UserRow = {id: string; email: string; displayName: string; passwordHash: string | null};

const isUniqueViolation = (e: unknown) => (e as {code?: string})?.code === '23505';
const signedIn = ({id, email, displayName}: UserRow): SignedInUser => ({id, email, displayName});

export const toMe = (u: UserRow): Me => ({id: u.id, email: u.email, displayName: u.displayName, hasPassword: !!u.passwordHash});

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);
  private readonly perAccount = new RateLimiter(PER_ACCOUNT, WINDOW_MS);
  private readonly perIp = new RateLimiter(PER_IP, WINDOW_MS);

  constructor(
    @Inject(DB) private db: KitDb,
    private tokens: TokenService,
    private mail: MailService,
    @Inject(API_KIT_OPTIONS) private kit: ApiKitOptions,
    @Inject(AUTH_OPTIONS) private opts: AuthModuleOptions,
    @Optional() @Inject(AUTH_HOOKS) private hooks?: AuthHooks,
    @Optional() private notifications?: NotificationService,
  ) {}

  async register(input: RegisterInput, ip: string): Promise<AuthResponse> {
    this.perIp.hit(ip);
    const passwordHash = await hashPassword(input.password);
    const user = await this.db
      .transaction(async tx => {
        const [u] = await tx.insert(users).values({email: input.email, displayName: input.displayName, passwordHash}).returning(userCols);
        await this.hooks?.onUserCreated?.(signedIn(u!), tx);
        return u!;
      })
      .catch((e: unknown) => {
        throw isUniqueViolation(e) ? new ConflictException(EMAIL_TAKEN) : e;
      });
    if (this.opts.welcome && this.notifications) void this.notifications.notify(user.id, this.opts.welcome);
    return this.signIn(user, true);
  }

  async login(input: LoginInput, ip: string): Promise<AuthResponse> {
    this.perIp.hit(ip);
    this.perAccount.hit(input.email);
    const [user] = await this.db.select(userCols).from(users).where(eq(users.email, input.email));
    if (!user?.passwordHash) {
      await burnPasswordCheck(input.password);
      throw new UnauthorizedException(BAD_LOGIN);
    }
    if (!(await verifyPassword(input.password, user.passwordHash))) throw new UnauthorizedException(BAD_LOGIN);
    this.perAccount.reset(input.email);
    return this.signIn(user, false);
  }

  /** Emails a set-password link if the account exists. Says nothing either way, so emails can't be probed. */
  async forgot(email: string, ip: string): Promise<void> {
    this.perIp.hit(ip);
    this.perAccount.hit(email);
    const [user] = await this.db.select({id: users.id, email: users.email}).from(users).where(eq(users.email, email));
    if (!user) return;
    const token = randomToken(32);
    await this.db.insert(passwordTokens).values({userId: user.id, tokenHash: sha256Hex(token), expiresAt: new Date(Date.now() + RESET_TTL_MS)});
    const link = new URL(`${RESET_PATH}?token=${encodeURIComponent(token)}`, this.kit.webUrl).href;
    try {
      await this.mail.send(this.mail.passwordEmail(user.email, link));
    } catch (e) {
      this.log.error(`password email to ${user.id} failed: ${errorMessage(e)}`);
    }
  }

  async reset(input: ResetPasswordInput, ip: string): Promise<AuthResponse> {
    this.perIp.hit(ip);
    const passwordHash = await hashPassword(input.password);
    const user = await this.db.transaction(async tx => {
      const [t] = await tx
        .update(passwordTokens)
        .set({usedAt: new Date()})
        .where(and(eq(passwordTokens.tokenHash, sha256Hex(input.token)), isNull(passwordTokens.usedAt), gt(passwordTokens.expiresAt, new Date())))
        .returning({userId: passwordTokens.userId});
      if (!t) throw new BadRequestException(BAD_RESET);
      await tx.delete(passwordTokens).where(eq(passwordTokens.userId, t.userId));
      const [u] = await tx
        .update(users)
        .set({passwordHash, emailVerifiedAt: new Date(), tokensValidAfter: new Date()})
        .where(eq(users.id, t.userId))
        .returning(userCols);
      return u!;
    });
    return this.signIn(user, false);
  }

  /** Changes the password and signs out every other session; returns a fresh token for this one. */
  async change(userId: string, input: ChangePasswordInput): Promise<AuthResponse> {
    this.perAccount.hit(userId);
    const [user] = await this.db.select(userCols).from(users).where(eq(users.id, userId));
    if (!user) throw new UnauthorizedException();
    if (!user.passwordHash || !(await verifyPassword(input.current, user.passwordHash))) throw new BadRequestException('Your current password is wrong.');
    const [updated] = await this.db
      .update(users)
      .set({passwordHash: await hashPassword(input.password), tokensValidAfter: new Date()})
      .where(eq(users.id, userId))
      .returning(userCols);
    return {token: await this.tokens.issue(userId), user: toMe(updated!)};
  }

  async me(userId: string): Promise<Me> {
    const [u] = await this.db.select(userCols).from(users).where(eq(users.id, userId));
    if (!u) throw new UnauthorizedException();
    return toMe(u);
  }

  private async signIn(user: UserRow, created: boolean): Promise<AuthResponse> {
    await this.hooks?.onSignIn?.(signedIn(user), {created});
    return {token: await this.tokens.issue(user.id), user: toMe(user)};
  }
}
