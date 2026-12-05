import {SignJWT, jwtVerify} from 'jose';
import {Inject, Injectable} from '@nestjs/common';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';

const ALG = 'HS256';

@Injectable()
export class TokenService {
  private readonly secret: Uint8Array;
  private readonly ttl: string;

  constructor(@Inject(API_KIT_OPTIONS) opts: ApiKitOptions) {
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

  /** Returns the user id and when the token expires, or throws. */
  async session(token: string): Promise<{userId: string; expiresAt: number}> {
    const {payload} = await jwtVerify(token, this.secret, {algorithms: [ALG], requiredClaims: ['sub', 'iat', 'exp']});
    return {userId: payload.sub!, expiresAt: payload.exp! * 1000};
  }
}
