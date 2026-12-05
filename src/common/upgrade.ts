import type {Duplex} from 'node:stream';
import {HttpAdapterHost} from '@nestjs/core';
import type {IncomingMessage, Server} from 'node:http';
import {Injectable, type OnApplicationBootstrap} from '@nestjs/common';

export type UpgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

/**
 * Routes WebSocket upgrades on the API's HTTP server by path (`/mqtt` for bridges, `/ws` for browsers).
 * Upgrades for any other path are refused.
 */
@Injectable()
export class UpgradeRouter implements OnApplicationBootstrap {
  private routes = new Map<string, UpgradeHandler>();
  private attached = false;

  constructor(private adapterHost: HttpAdapterHost) {}

  register(path: string, handler: UpgradeHandler) {
    if (this.routes.has(path)) throw new Error(`An upgrade handler for ${path} is already registered`);
    this.routes.set(path, handler);
  }

  onApplicationBootstrap() {
    if (this.attached) return;
    const server = this.adapterHost.httpAdapter?.getHttpServer() as Server | undefined;
    if (!server) return;
    this.attached = true;
    server.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      const path = (req.url ?? '').split('?')[0]!;
      const handler = this.routes.get(path);
      if (!handler) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      handler(req, socket, head);
    });
  }
}
