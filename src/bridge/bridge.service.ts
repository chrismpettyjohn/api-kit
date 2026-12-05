import {and, eq, inArray} from 'drizzle-orm';
import type {Response} from 'express';
import {bridges, type BridgeRecord} from '../db/schema.js';
import {DB, type KitDb} from '../db/database.module.js';
import {randomToken, sha256Hex} from '../common/crypto.js';
import {BRIDGE_OPTIONS, type BridgeModuleOptions} from './bridge.options.js';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';
import {Inject, Injectable, NotFoundException} from '@nestjs/common';
import type {Bridge, CreatedBridge} from '../contracts/bridge.js';

const DEFAULT_ONLINE_MS = 2 * 60_000;

export const toBridge = (b: BridgeRecord): Bridge => ({
  id: b.id,
  hostname: b.hostname,
  version: b.version,
  createdAt: b.createdAt.toISOString(),
  lastSeenAt: b.lastSeenAt?.toISOString() ?? null,
});

@Injectable()
export class BridgeService {
  /** Ids of bridges with a live MQTT connection, kept by `BridgeBrokerService`. */
  readonly connected = new Set<string>();
  /** Closes a bridge's live connection; set by `BridgeBrokerService`. */
  disconnect: (bridgeId: string) => void = () => {};

  constructor(
    @Inject(DB) private db: KitDb,
    @Inject(BRIDGE_OPTIONS) private opts: BridgeModuleOptions,
    @Inject(API_KIT_OPTIONS) private kit: ApiKitOptions,
  ) {}

  async list(userId: string): Promise<BridgeRecord[]> {
    return this.db.select().from(bridges).where(eq(bridges.userId, userId)).orderBy(bridges.createdAt);
  }

  /** The user's bridge (the newest one, in `multiple` mode). */
  async get(userId: string): Promise<BridgeRecord | undefined> {
    const all = await this.list(userId);
    return all.at(-1);
  }

  /** Issues a token and install commands. In `single` mode any existing bridge is replaced. */
  async create(userId: string): Promise<CreatedBridge> {
    const token = randomToken(32);
    const {b, replaced} = await this.db.transaction(async tx => {
      const replaced =
        this.opts.mode === 'single' ? await tx.delete(bridges).where(eq(bridges.userId, userId)).returning({id: bridges.id}) : [];
      const [row] = await tx
        .insert(bridges)
        .values({userId, tokenHash: sha256Hex(token)})
        .returning();
      return {b: row!, replaced};
    });
    for (const r of replaced) this.disconnect(r.id);
    return {bridge: toBridge(b), install: this.installCommands(`'${this.kit.apiUrl.replace(/\/$/, '')}' '${token}'`)};
  }

  /** Removes one bridge, or (no id) all of the user's bridges. */
  async remove(userId: string, id?: string): Promise<void> {
    const gone = await this.db
      .delete(bridges)
      .where(id ? and(eq(bridges.id, id), eq(bridges.userId, userId)) : eq(bridges.userId, userId))
      .returning({id: bridges.id});
    if (!gone.length) throw new NotFoundException(id ? 'Bridge not found' : 'No bridge installed');
    for (const g of gone) this.disconnect(g.id);
  }

  async byToken(token: string): Promise<BridgeRecord | undefined> {
    const [b] = await this.db
      .select()
      .from(bridges)
      .where(eq(bridges.tokenHash, sha256Hex(token)));
    return b;
  }

  async checkIn(id: string, seen: {hostname?: string; version?: number}): Promise<void> {
    await this.db
      .update(bridges)
      .set({lastSeenAt: new Date(), hostname: seen.hostname ?? null, version: seen.version ?? null})
      .where(eq(bridges.id, id));
  }

  /** Connected now, or seen within the online window (which rides out a brief reconnect). */
  isOnline(b: Pick<BridgeRecord, 'id' | 'lastSeenAt'>, now = Date.now()): boolean {
    if (this.opts.alwaysOnline || this.connected.has(b.id)) return true;
    return !!b.lastSeenAt && now - b.lastSeenAt.getTime() < (this.opts.onlineWindowMs ?? DEFAULT_ONLINE_MS);
  }

  /** Marks bridges as seen now. */
  async touch(ids: string[]): Promise<void> {
    if (ids.length) await this.db.update(bridges).set({lastSeenAt: new Date()}).where(inArray(bridges.id, ids));
  }

  agentVersion(): Promise<string> {
    return this.opts.agent.version();
  }

  /** Sets `x-bridge-version` so an agent on the older HTTP sync knows when to self-update. */
  async stampAgentVersion(res: Response): Promise<void> {
    res.setHeader('x-bridge-version', await this.agentVersion());
  }

  private installCommands(args: string) {
    const {url, localPath} = this.opts.install;
    if (localPath) return {unix: `sh '${localPath}/install/install.sh' ${args}`, windows: `& '${localPath}/install/install.ps1' ${args}`};
    const base = url.replace(/\/$/, '');
    return {
      unix: `curl -fsSL ${base}/install.sh | sh -s -- ${args}`,
      windows: `& ([scriptblock]::Create((irm ${base}/install.ps1))) ${args}`,
    };
  }
}
