import {eq} from 'drizzle-orm';
import {users} from '../db/schema.js';
import {TokenService} from './token.service.js';
import {errorMessage} from '../contracts/error.js';
import {avatarUrl} from '../discord/discord.api.js';
import type {AuthResponse, Me} from '../contracts/auth.js';
import {DB, type KitDb, type KitTx} from '../db/database.module.js';
import {NotificationService} from '../notification/notification.service.js';
import {DiscordOAuthService, type DiscordGrant} from '../discord/discord-oauth.service.js';
import {AUTH_HOOKS, AUTH_OPTIONS, type AuthHooks, type AuthModuleOptions, type SignedInUser} from './auth.hooks.js';
import {
  BadGatewayException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';

const userCols = {
  id: users.id,
  discordId: users.discordId,
  username: users.username,
  email: users.email,
  displayName: users.displayName,
  avatar: users.avatar,
  discordAppInstalled: users.discordAppInstalled,
};
type Profile = Omit<SignedInUser, 'id' | 'discordId'> & {discordId: string};

const EMAIL_TAKEN = 'That email is already linked to a different Discord account.';
const isUniqueViolation = (e: unknown) => (e as {code?: string})?.code === '23505';

export const toMe = (u: SignedInUser): Me => ({
  id: u.id,
  username: u.username,
  email: u.email,
  displayName: u.displayName,
  avatarUrl: avatarUrl(u.discordId, u.avatar),
  discordAppInstalled: u.discordAppInstalled,
});

function toProfile({profile: d, appInstalled}: DiscordGrant): Profile {
  if (!d.email || !d.verified) throw new ForbiddenException('Your Discord account needs a verified email address to sign in.');
  return {
    discordId: d.id,
    username: d.username,
    email: d.email.toLowerCase(),
    displayName: d.global_name || d.username,
    avatar: d.avatar,
    discordAppInstalled: appInstalled,
  };
}

@Injectable()
export class AuthService {
  private readonly log = new Logger(AuthService.name);

  constructor(
    @Inject(DB) private db: KitDb,
    private tokens: TokenService,
    private discord: DiscordOAuthService,
    @Inject(AUTH_OPTIONS) private opts: AuthModuleOptions,
    @Optional() @Inject(AUTH_HOOKS) private hooks?: AuthHooks,
    @Optional() private notifications?: NotificationService,
  ) {}

  async discordLogin(code: string): Promise<AuthResponse> {
    const profile = toProfile(await this.redeem(code));
    const {user, created, newlyInstalled} = await this.upsert(profile).catch((e: unknown) => {
      throw isUniqueViolation(e) ? new ConflictException(EMAIL_TAKEN) : e;
    });
    if (newlyInstalled && this.opts.welcome && this.notifications) void this.notifications.notify(user.id, this.opts.welcome);
    await this.hooks?.onSignIn?.(user, {created, appNewlyInstalled: newlyInstalled});
    return {token: await this.tokens.issue(user.id), user: toMe(user)};
  }

  async me(userId: string): Promise<Me> {
    const [u] = await this.db.select(userCols).from(users).where(eq(users.id, userId));
    if (!u) throw new UnauthorizedException();
    return toMe(u);
  }

  private async redeem(code: string): Promise<DiscordGrant> {
    try {
      return await this.discord.redeem(code);
    } catch (e) {
      this.log.warn(`Discord sign-in failed: ${errorMessage(e)}`);
      throw new BadGatewayException('Discord sign-in failed. Please try again.');
    }
  }

  private upsert(profile: Profile) {
    return this.db.transaction(async tx => {
      const existing = await this.findExisting(tx, profile);
      if (existing) {
        const [user] = await tx.update(users).set(profile).where(eq(users.id, existing.id)).returning(userCols);
        return {user: user!, created: false, newlyInstalled: profile.discordAppInstalled && !existing.discordAppInstalled};
      }
      const [user] = await tx.insert(users).values(profile).returning(userCols);
      await this.hooks?.onUserCreated?.(user!, tx);
      return {user: user!, created: true, newlyInstalled: profile.discordAppInstalled};
    });
  }

  private async findExisting(tx: KitTx, profile: Profile) {
    const cols = {id: users.id, discordId: users.discordId, discordAppInstalled: users.discordAppInstalled};
    const [byDiscord] = await tx.select(cols).from(users).where(eq(users.discordId, profile.discordId));
    if (byDiscord) return byDiscord;
    const [byEmail] = await tx.select(cols).from(users).where(eq(users.email, profile.email));
    if (byEmail?.discordId) throw new ConflictException(EMAIL_TAKEN);
    return byEmail;
  }
}
