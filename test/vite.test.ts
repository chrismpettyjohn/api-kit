import {readFileSync} from 'node:fs';
import {expect, test} from 'bun:test';
import {kitServiceWorker} from '../src/vite/index.js';

const source = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');

test('emits sw.js into the build', async () => {
  const files: unknown[] = [];
  await kitServiceWorker().generateBundle.call({emitFile: f => files.push(f)});
  expect(files).toEqual([{type: 'asset', fileName: 'sw.js', source}]);
});

test('serves sw.js in dev, uncached', async () => {
  const headers: Record<string, string> = {};
  const body = await new Promise(done => {
    kitServiceWorker().configureServer({
      middlewares: {use: (path, handle) => (expect(path).toBe('/sw.js'), handle({}, {setHeader: (k, v) => (headers[k] = v), end: done}, done))},
    });
  });
  expect(body).toBe(source);
  expect(headers).toEqual({'content-type': 'text/javascript', 'cache-control': 'no-cache'});
});
