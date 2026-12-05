import type {ZodSchema} from 'zod';
import {BridgeService} from './bridge.service.js';
import type {BridgeRecord} from '../db/schema.js';
import {UpgradeRouter} from '../common/upgrade.js';
import {errorMessage} from '../contracts/error.js';
import {BridgeMessageRejected, createBridgeBroker, type BridgeBroker} from '@ex-operato/bridge-kit/server';
import {Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown, type OnModuleInit} from '@nestjs/common';

export {BridgeMessageRejected} from '@ex-operato/bridge-kit/server';

const TOUCH_MS = 60_000;

type MessageHandler = (bridge: BridgeRecord, payload: unknown) => Promise<void> | void;
type BridgeHandler = (bridge: BridgeRecord) => Promise<void> | void;

/**
 * The live link to bridges: an MQTT broker at `/mqtt` on the API's own port (see bridge-kit's
 * `createBridgeBroker`). Bridges sign in with their bridge token. Register what to do with each channel
 * in `onModuleInit`; send to a bridge with {@link send}.
 */
@Injectable()
export class BridgeBrokerService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('BridgeBroker');
  private broker?: BridgeBroker;
  private handlers = new Map<string, MessageHandler>();
  private readyHandlers: BridgeHandler[] = [];
  private disconnectHandlers: BridgeHandler[] = [];
  private touchTimer?: ReturnType<typeof setInterval>;

  constructor(
    private bridges: BridgeService,
    private upgrades: UpgradeRouter,
  ) {}

  /**
   * Handles messages bridges publish on `channel`. With a schema, a payload that doesn't parse is dropped.
   * The bridge's publish succeeds once the handler resolves; if it throws, the bridge reconnects and resends.
   */
  handle<T>(channel: string, schema: ZodSchema<T> | null, handler: (bridge: BridgeRecord, payload: T) => Promise<void> | void) {
    if (this.handlers.has(channel)) throw new Error(`A handler for bridge channel "${channel}" is already registered`);
    this.handlers.set(channel, (bridge, payload) => {
      if (!schema) return handler(bridge, payload as T);
      const parsed = schema.safeParse(payload);
      if (!parsed.success) throw new BridgeMessageRejected(parsed.error.issues.map(i => `${i.path.join('.')}: ${i.message}`).join('; '));
      return handler(bridge, parsed.data);
    });
  }

  /** Runs whenever a bridge (re)connects and can receive: send it what it needs to catch up. */
  onReady(handler: BridgeHandler) {
    this.readyHandlers.push(handler);
  }

  /** Runs when a bridge's last connection closes. */
  onDisconnect(handler: BridgeHandler) {
    this.disconnectHandlers.push(handler);
  }

  /** Sends to a bridge. Resolves false if it isn't connected. */
  async send(bridgeId: string, channel: string, payload: unknown): Promise<boolean> {
    return (await this.broker?.send(bridgeId, channel, payload)) ?? false;
  }

  isConnected(bridgeId: string): boolean {
    return this.bridges.connected.has(bridgeId);
  }

  async onModuleInit() {
    this.broker = await createBridgeBroker<BridgeRecord>({
      authenticate: async (token, hello) => {
        const bridge = await this.bridges.byToken(token);
        if (!bridge) return null;
        await this.bridges.checkIn(bridge.id, hello);
        this.bridges.connected.add(bridge.id);
        return {...bridge, hostname: hello.hostname ?? null, version: hello.version ?? null};
      },
      onMessage: async (bridge, channel, payload) => {
        const handler = this.handlers.get(channel);
        if (!handler) throw new BridgeMessageRejected(`Unknown channel "${channel}"`);
        await handler(bridge, payload);
      },
      onReady: async bridge => {
        this.log.log(`Bridge ${bridge.id} connected${bridge.hostname ? ` from ${bridge.hostname}` : ''}`);
        for (const h of this.readyHandlers) await h(bridge);
      },
      onDisconnect: bridge => {
        this.bridges.connected.delete(bridge.id);
        this.log.log(`Bridge ${bridge.id} disconnected`);
        void this.bridges.touch([bridge.id]).catch(() => {});
        for (const h of this.disconnectHandlers) void Promise.resolve(h(bridge)).catch(e => this.log.warn(errorMessage(e)));
      },
      agentVersion: () => this.bridges.agentVersion(),
      log: message => this.log.log(message),
    });
    this.bridges.disconnect = id => this.broker?.disconnect(id);
  }

  onApplicationBootstrap() {
    const broker = this.broker!;
    this.upgrades.register(broker.path, (req, socket, head) => broker.handleUpgrade(req, socket, head));
    this.touchTimer = setInterval(() => void this.bridges.touch([...this.bridges.connected]).catch(e => this.log.warn(errorMessage(e))), TOUCH_MS);
  }

  async onApplicationShutdown() {
    clearInterval(this.touchTimer);
    await this.broker?.close();
  }
}
