import {readFile} from 'node:fs/promises';
import {sha256Hex} from '../common/crypto.js';

/** The script a bridge downloads to self-update, plus a content hash used as its version. */
export interface AgentSource {
  contentType: string;
  source(): Promise<string>;
  version(): Promise<string>;
}

const versionOf = (source: () => Promise<string>) => async () => sha256Hex(await source()).slice(0, 12);

/** Serves a file as-is (re-read every time, so edits are picked up). */
export function fileAgent(path: string, contentType = 'text/plain'): AgentSource {
  const source = () => readFile(path, 'utf8');
  return {contentType, source, version: versionOf(source)};
}

/** Bundles an entry point with `Bun.build` once and caches the result. Requires the Bun runtime. */
export function bundledAgent(entry: string, contentType = 'text/javascript'): AgentSource {
  let cached: Promise<string> | undefined;
  const build = async () => {
    if (typeof Bun === 'undefined') throw new Error('bundledAgent requires the Bun runtime');
    const out = await Bun.build({entrypoints: [entry], target: 'bun', minify: false});
    if (!out.success || !out.outputs[0]) throw new Error(`Bridge bundle failed: ${out.logs.map(l => l.message).join('; ')}`);
    return out.outputs[0].text();
  };
  const source = () => {
    cached ??= build().catch(e => {
      cached = undefined;
      throw e;
    });
    return cached;
  };
  return {contentType, source, version: versionOf(source)};
}
