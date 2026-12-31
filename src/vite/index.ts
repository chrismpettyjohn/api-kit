import {readFile} from 'node:fs/promises';

/** The same build version the API reports, for `createClient({appVersion})`. Re-exported so a Vite config needn't load NestJS. */
export {appVersion} from '../common/app-version.js';

const SW_FILE = new URL('../../sw.js', import.meta.url);

interface DevServer {
  middlewares: {use(path: string, handler: (req: unknown, res: {setHeader(name: string, value: string): unknown; end(body: string): unknown}, next: (e?: unknown) => void) => void): unknown};
}

interface EmitContext {
  emitFile(file: {type: 'asset'; fileName: string; source: string}): unknown;
}

/** Vite plugin that serves the kit's service worker at `/sw.js` in dev and adds it to the build, so it needn't be copied into `public`. */
export function kitServiceWorker() {
  return {
    name: 'api-kit-service-worker',
    configureServer(server: DevServer) {
      server.middlewares.use('/sw.js', (_req, res, next) => {
        readFile(SW_FILE, 'utf8').then(source => {
          res.setHeader('content-type', 'text/javascript');
          res.setHeader('cache-control', 'no-cache');
          res.end(source);
        }, next);
      });
    },
    async generateBundle(this: EmitContext) {
      this.emitFile({type: 'asset', fileName: 'sw.js', source: await readFile(SW_FILE, 'utf8')});
    },
  };
}
