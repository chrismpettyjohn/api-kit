import {Logger} from '@nestjs/common';
import type {NextFunction, Request, Response} from 'express';

const logger = new Logger('HTTP');

/** Logs one line per request. The query string is dropped so tokens in it never reach logs. */
export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = performance.now();
  res.on('finish', () => {
    const ms = (performance.now() - start).toFixed(1);
    const line = `${req.method} ${req.originalUrl.split('?')[0]} ${res.statusCode} ${ms}ms - ${req.ip}`;
    if (res.statusCode >= 500) logger.error(line);
    else if (res.statusCode >= 400) logger.warn(line);
    else logger.log(line);
  });
  next();
}
