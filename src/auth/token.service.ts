import {eq} from 'drizzle-orm';
import {SignJWT, jwtVerify} from 'jose';
import {bearerToken} from '../common/bearer.js';
import {users} from '../db/schema.js';
import {DB, type KitDb} from '../db/database.module.js';
import {Inject, Injectable, Optional} from '@nestjs/common';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';

const ALG = 'HS256';

@Injectable()
export class TokenService {
  private readonly secret: Uint8Array;
  private readonly ttl: string;

  constructor(
    @Inject(API_KIT_OPTIONS) opts: ApiKitOptions,
    @Optional() @Inject(DB) private db?: KitDb,
  ) {
    this.secret = new TextEncoder().encode(opts.jwtSecret);
    this.ttl = opts.jwtTtl ?? '30d';
  }

  issue(userId: string): Promise<string> {
    return new SignJWT({}).setProtectedHeader({alg: ALG}).setSubject(userId).setIssuedAt().setExpirationTime(this.ttl).sign(this.secret);
  }

  /** Returns the user id, or throws. */
  async verify(token: string): Promise<string> {
    return (await this.session(token)).userId;
  }

  /** The session behind an `Authorization` header, or undefined when it's missing or not valid. For guards and public routes. */
  async sessionFrom(authorization: unknown): Promise<Awaited<ReturnType<this['session']>> | undefined> {
    const token = bearerToken(authorization);
    if (!token) return undefined;
    return this.session(token).catch(() => undefined) as Promise<Awaited<ReturnType<this['session']>> | undefined>;
  }

  /**
   * Returns the user id and when the token expires, or throws. With a database, also refuses tokens
   * for deleted users and tokens issued before the user's last password change.
   */
  async session(token: string): Promise<{userId: string; expiresAt: number}> {
    const {payload} = await jwtVerify(token, this.secret, {algorithms: [ALG], requiredClaims: ['sub', 'iat', 'exp']});
    const userId = payload.sub!;
    if (this.db) {
      const [u] = await this.db.select({validAfter: users.tokensValidAfter}).from(users).where(eq(users.id, userId));
      if (!u) throw new Error('No such user');
      if (u.validAfter && payload.iat! < Math.floor(u.validAfter.getTime() / 1000)) throw new Error('Token revoked');
    }
    return {userId, expiresAt: payload.exp! * 1000};
  }
}
