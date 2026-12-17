import {HttpException, HttpStatus} from '@nestjs/common';

/** Fixed-window counter held in memory. Good enough for one API process. */
export class RateLimiter {
  private readonly hits = new Map<string, {count: number; resetAt: number}>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  /** Counts one attempt for each key, and throws 429 once any of them is over the limit. */
  hit(...keys: string[]): void {
    const now = Date.now();
    if (this.hits.size > 10_000) for (const [k, v] of this.hits) if (v.resetAt <= now) this.hits.delete(k);
    let over = false;
    for (const key of keys) {
      const cur = this.hits.get(key);
      const entry = cur && cur.resetAt > now ? cur : {count: 0, resetAt: now + this.windowMs};
      entry.count++;
      this.hits.set(key, entry);
      if (entry.count > this.limit) over = true;
    }
    if (over) throw new HttpException('Too many attempts. Try again in a few minutes.', HttpStatus.TOO_MANY_REQUESTS);
  }

  reset(...keys: string[]): void {
    for (const k of keys) this.hits.delete(k);
  }
}
