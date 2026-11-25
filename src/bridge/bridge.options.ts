import type {AgentSource} from './agent-source.js';

export interface BridgeModuleOptions {
  /**
   * `single`: one bridge per user, routes `GET|POST|DELETE /bridge` (creating replaces the old one).
   * `multiple`: many per user, routes `GET|POST /bridges`, `DELETE /bridges/:id`.
   */
  mode: 'single' | 'multiple';
  agent: AgentSource;
  /** File name the agent is served at: `GET /bridge/<agentFile>`. */
  agentFile: string;
  install: {
    /** Base URL holding `install.sh` and `install.ps1` (e.g. a raw GitHub URL). */
    url: string;
    /** Local checkout of the bridge package; when set, install commands run the local scripts. */
    localPath?: string;
  };
  /** A bridge counts as online if seen within this window. Default 2 minutes. */
  onlineWindowMs?: number;
  /** Dev aid: treat every bridge as online. */
  alwaysOnline?: boolean;
}

export const BRIDGE_OPTIONS = Symbol('BRIDGE_OPTIONS');
