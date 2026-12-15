import express from 'express';
import {NestFactory} from '@nestjs/core';
import {requestLogger} from './request-logger.js';
import {APP_VERSION_HEADER, VERSION_PATH} from '../contracts/version.js';
import {Logger, type Type} from '@nestjs/common';
import type {NextFunction, Request, Response} from 'express';
import type {NestExpressApplication} from '@nestjs/platform-express';

export interface BootstrapOptions {
  host: string;
  port: number;
  /** CORS origin. */
  webUrl: string;
  /** When set, every response carries `x-app-version` and `GET /version` answers 204. */
  appVersion?: string;
  /** Route prefixes whose bodies are kept as raw text (e.g. `/webhook` for signature checks). */
  textBodyRoutes?: string[];
  textBodyLimit?: string;
  jsonLimit?: string;
  /** Extra setup before listen (more middleware, global pipes, ...). */
  configure?: (app: NestExpressApplication) => void | Promise<void>;
}

export async function createApi(module: Type<unknown>, opts: BootstrapOptions): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(module, {bodyParser: false});
  const version = opts.appVersion;
  app.enableCors({origin: opts.webUrl, exposedHeaders: version ? [APP_VERSION_HEADER] : []});
  if (version) {
    app.use((_req: Request, res: Response, next: NextFunction) => {
      res.setHeader(APP_VERSION_HEADER, version);
      next();
    });
    app.use(VERSION_PATH, (_req: Request, res: Response) => void res.status(204).end());
  }
  app.use(requestLogger);
  for (const route of opts.textBodyRoutes ?? []) app.use(route, express.text({type: () => true, limit: opts.textBodyLimit ?? '256kb'}));
  app.use(express.json({limit: opts.jsonLimit ?? '1mb'}));
  app.enableShutdownHooks();
  await opts.configure?.(app);
  return app;
}

/** Creates the app with the shared middleware stack and starts listening. */
export async function bootstrapApi(module: Type<unknown>, opts: BootstrapOptions): Promise<NestExpressApplication> {
  const app = await createApi(module, opts);
  await app.listen(opts.port, opts.host);
  new Logger('Bootstrap').log(`API listening on ${opts.host}:${opts.port}`);
  return app;
}
