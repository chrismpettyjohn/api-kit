import {execFileSync} from 'node:child_process';

const DEFAULT_PATHS = ['apps/web', 'packages/shared', 'bun.lock'];

/** Short git hash of the last commit touching the web client, so the API can tell clients when to reload. */
export function appVersion(root: string, override?: string, paths: string[] = DEFAULT_PATHS): string | undefined {
  if (override) return override;
  try {
    return execFileSync('git', ['log', '-1', '--format=%h', '--', ...paths], {cwd: root, encoding: 'utf8'}).trim() || undefined;
  } catch {
    return undefined;
  }
}
