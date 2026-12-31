import {BaseExceptionFilter} from '@nestjs/core';
import {BadRequestException, Catch, NotFoundException, type ArgumentsHost} from '@nestjs/common';

const UNIQUE_VIOLATION = '23505';
const MISSING_REFERENCE = '23503';
const INVALID_DATA = /^22[0-9A-Z]{3}$/;

/** True for Postgres' "duplicate key" error, e.g. to answer 409 when a name or email is taken. */
export const isUniqueViolation = (e: unknown): boolean => (e as {code?: unknown} | null)?.code === UNIQUE_VIOLATION;

function translate(e: unknown): unknown {
  const {name, code} = (e ?? {}) as {name?: string; code?: unknown};
  if (name !== 'PostgresError' || typeof code !== 'string') return e;
  if (INVALID_DATA.test(code)) return new BadRequestException('Something in that request isn’t valid. Check it and try again.');
  if (code === MISSING_REFERENCE) return new NotFoundException('That no longer exists. Someone may have just deleted it.');
  return e;
}

/**
 * Answers 400 when Postgres refuses a malformed value (e.g. a bad uuid) and 404 when a referenced row is gone, instead of 500.
 * Register it with `{provide: APP_FILTER, useClass: DatabaseErrorFilter}`.
 */
@Catch()
export class DatabaseErrorFilter extends BaseExceptionFilter {
  override catch(e: unknown, host: ArgumentsHost): void {
    super.catch(translate(e), host);
  }
}
