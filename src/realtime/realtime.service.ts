import {WebSocketServer, type WebSocket} from 'ws';
import type {IncomingMessage} from 'node:http';
import {UpgradeRouter} from '../common/upgrade.js';
import {TokenService} from '../auth/token.service.js';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';
import {REALTIME_PATH, type RealtimeEvent} from '../contracts/realtime.js';
import {Inject, Injectable, Logger, type OnApplicationBootstrap, type OnApplicationShutdown} from '@nestjs/common';

export const REALTIME_OPTIONS = Symbol('REALTIME_OPTIONS');

export interface RealtimeModuleOptions {
  /** Most open sockets per user; opening another closes the oldest. Default 20. */
  maxSocketsPerUser?: number;
  /** Extra browser origins allowed besides `webUrl`. */
  origins?: string[];
}

const HELLO_TIMEOUT_MS = 10_000;
const PING_MS = 30_000;
const MAX_MESSAGE_BYTES = 4096;
const MAX_TIMER_MS = 2 ** 31 - 1;
/** Close codes the browser can act on. */
export const REALTIME_CLOSE = {unauthorized: 4401, replaced: 4000, expired: 4402} as const;

interface Socket {
  ws: WebSocket;
  userId: string;
  alive: boolean;
  expiry: ReturnType<typeof setTimeout>;
}

/**
 * Pushes "something changed" events to signed-in browsers over a WebSocket at `/ws`. It is one-way:
 * the browser sends its token once, then only listens, and refetches over HTTP when told to. Events carry
 * no data, so the HTTP routes and their guards stay the only way to read anything.
 */
@Injectable()
export class RealtimeService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly log = new Logger('Realtime');
  private readonly wss = new WebSocketServer({noServer: true, maxPayload: MAX_MESSAGE_BYTES});
  private readonly byUser = new Map<string, Socket[]>();
  private readonly origins: Set<string>;
  private pingTimer?: ReturnType<typeof setInterval>;

  constructor(
    private tokens: TokenService,
    private upgrades: UpgradeRouter,
    @Inject(API_KIT_OPTIONS) kit: ApiKitOptions,
    @Inject(REALTIME_OPTIONS) private opts: RealtimeModuleOptions,
  ) {
    this.origins = new Set([kit.webUrl, ...(opts.origins ?? [])].map(u => new URL(u).origin));
  }

  /** Tells every open socket of these users that `event.type` changed. */
  notify(userIds: string | Iterable<string>, event: RealtimeEvent): void {
    const data = JSON.stringify(event);
    for (const id of typeof userIds === 'string' ? [userIds] : new Set(userIds)) {
      for (const s of this.byUser.get(id) ?? []) if (s.ws.readyState === s.ws.OPEN) s.ws.send(data);
    }
  }

  /** Number of open, signed-in sockets (for tests and health checks). */
  get socketCount(): number {
    let n = 0;
    for (const list of this.byUser.values()) n += list.length;
    return n;
  }

  onApplicationBootstrap() {
    this.upgrades.register(REALTIME_PATH, (req, socket, head) => {
      if (!this.allowedOrigin(req)) {
        socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
        return;
      }
      this.wss.handleUpgrade(req, socket, head, ws => this.accept(ws));
    });
    this.pingTimer = setInterval(() => this.ping(), PING_MS);
  }

  onApplicationShutdown() {
    clearInterval(this.pingTimer);
    for (const list of this.byUser.values()) for (const s of list) s.ws.terminate();
    this.byUser.clear();
    this.wss.close();
  }

  private allowedOrigin(req: IncomingMessage): boolean {
    const origin = req.headers.origin;
    return typeof origin === 'string' && this.origins.has(origin);
  }

  private accept(ws: WebSocket) {
    const timeout = setTimeout(() => ws.close(REALTIME_CLOSE.unauthorized, 'No token'), HELLO_TIMEOUT_MS);
    ws.once('message', async data => {
      clearTimeout(timeout);
      let session: {userId: string; expiresAt: number};
      try {
        const hello = JSON.parse(String(data)) as {token?: unknown};
        if (typeof hello.token !== 'string') throw new Error('No token');
        session = await this.tokens.session(hello.token);
      } catch {
        ws.close(REALTIME_CLOSE.unauthorized, 'Unauthorized');
        return;
      }
      if (ws.readyState !== ws.OPEN) return;
      this.register(ws, session.userId, session.expiresAt);
    });
    ws.on('error', () => ws.terminate());
  }

  private register(ws: WebSocket, userId: string, expiresAt: number) {
    const expiry = setTimeout(() => ws.close(REALTIME_CLOSE.expired, 'Token expired'), Math.min(Math.max(expiresAt - Date.now(), 0), MAX_TIMER_MS));
    const socket: Socket = {ws, userId, alive: true, expiry};
    const list = this.byUser.get(userId) ?? [];
    list.push(socket);
    this.byUser.set(userId, list);
    const max = this.opts.maxSocketsPerUser ?? 20;
    while (list.length > max) list.shift()!.ws.close(REALTIME_CLOSE.replaced, 'Too many connections');

    ws.on('pong', () => (socket.alive = true));
    ws.on('message', () => {});
    ws.on('close', () => {
      clearTimeout(expiry);
      const rest = (this.byUser.get(userId) ?? []).filter(s => s !== socket);
      if (rest.length) this.byUser.set(userId, rest);
      else this.byUser.delete(userId);
    });
    ws.send(JSON.stringify({type: 'ready'} satisfies RealtimeEvent));
  }

  private ping() {
    for (const list of this.byUser.values()) {
      for (const s of list) {
        if (!s.alive) {
          s.ws.terminate();
          continue;
        }
        s.alive = false;
        try {
          s.ws.ping();
        } catch (e) {
          this.log.debug(`ping failed: ${String(e)}`);
          s.ws.terminate();
        }
      }
    }
  }
}
