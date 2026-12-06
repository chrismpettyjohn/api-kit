import 'reflect-metadata';
import {fileURLToPath} from 'node:url';
import {pgTable, text, uuid} from 'drizzle-orm/pg-core';
import {afterAll, beforeAll, describe, expect, test} from 'bun:test';
import postgres from 'postgres';
import {z} from 'zod';
import {createBridgeLink} from '@ex-operato/bridge-kit';
import {Controller, HttpCode, Injectable, Module, Post, Res, type OnModuleInit} from '@nestjs/common';
import type {Response} from 'express';
import type {NestExpressApplication} from '@nestjs/platform-express';
import {
  ApiKitModule,
  AuthModule,
  BridgeAuth,
  BridgeBrokerService,
  BridgeModule,
  BridgeService,
  CurrentBridge,
  DatabaseModule,
  Migrator,
  NotificationModule,
  NotificationService,
  REALTIME_CLOSE,
  RealtimeModule,
  RealtimeService,
  SecretBox,
  TokenService,
  createApi,
  fileAgent,
  userColumns,
  type AuthHooks,
  type BridgeRecord,
  type KitTx,
  type NotificationProvider,
  type SignedInUser,
  type UserNotification,
} from '../src/index.js';

const PG_PORT = 55432 + Math.floor(Math.random() * 1000);
const CONTAINER = `api-kit-test-${PG_PORT}`;
const DATABASE_URL = `postgres://kit:kit@127.0.0.1:${PG_PORT}/kit`;
const MIGRATIONS = fileURLToPath(new URL('./fixtures/migrations', import.meta.url));

// --- app-side pieces a consumer would write -------------------------------------------------

const users = pgTable('users', {...userColumns(), extra: text('extra')});
const homes = pgTable('homes', {id: uuid('id').primaryKey().defaultRandom(), ownerId: uuid('owner_id').notNull(), name: text('name').notNull()});
const schema = {users, homes};

const delivered: UserNotification[] = [];
const retracted: string[] = [];

@Injectable()
class MemoryProvider implements NotificationProvider {
  readonly name = 'memory';
  async send(_userId: string, n: UserNotification) {
    delivered.push(n);
    return `ref-${n.id}`;
  }
  async retract(ref: string) {
    retracted.push(ref);
  }
}

@Injectable()
class Hooks implements AuthHooks {
  async onUserCreated(user: SignedInUser, tx: KitTx) {
    await tx.insert(homes).values({ownerId: user.id, name: `${user.displayName}'s Collection`});
  }
}

@Controller('bridge')
class SyncController {
  constructor(private bridges: BridgeService) {}

  @BridgeAuth()
  @Post('sync')
  @HttpCode(200)
  async sync(@CurrentBridge() bridge: BridgeRecord, @Res({passthrough: true}) res: Response) {
    await this.bridges.checkIn(bridge.id, {hostname: 'pi', version: 7});
    await this.bridges.stampAgentVersion(res);
    return {userId: bridge.userId};
  }
}

const bridgeMessages: {bridgeId: string; payload: unknown}[] = [];
const readyBridges: string[] = [];

@Injectable()
class LiveBridge implements OnModuleInit {
  constructor(private broker: BridgeBrokerService) {}
  onModuleInit() {
    this.broker.handle('state', z.object({n: z.number()}), (bridge, payload) => void bridgeMessages.push({bridgeId: bridge.id, payload}));
    this.broker.onReady(bridge => void readyBridges.push(bridge.id));
  }
}

@Module({
  imports: [
    ApiKitModule.forRoot({
      appName: 'TestApp',
      apiUrl: 'http://api.test',
      webUrl: 'http://web.test',
      jwtSecret: 'test-secret-test-secret',
      encryptionKey: 'test-encryption-key',
      discord: {clientId: 'cid', clientSecret: 'csecret', botSecret: undefined},
    }),
    DatabaseModule.forRoot({url: DATABASE_URL, schema, migrator: new Migrator({databaseUrl: DATABASE_URL, dir: MIGRATIONS, lockId: 1})}),
    NotificationModule.forRoot({providers: [MemoryProvider]}),
    AuthModule.forRoot({hooks: Hooks, welcome: {title: 'Welcome', body: 'hi', url: '/'}}),
    BridgeModule.forRoot({
      mode: 'multiple',
      agent: fileAgent(fileURLToPath(new URL('./fixtures/agent.ts', import.meta.url))),
      agentFile: 'agent.ts',
      install: {url: 'https://example.test/install'},
    }),
    RealtimeModule.forRoot(),
  ],
  controllers: [SyncController],
  providers: [LiveBridge],
})
class AppModule {}

// --- Discord stub -------------------------------------------------------------------------

let discordUser = {id: 'd1', username: 'alice', global_name: 'Alice', avatar: 'av', email: 'Alice@Example.com', verified: true};
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith('/oauth2/token')) return Response.json({access_token: 'at', scope: 'identify email applications.commands'});
  if (url.endsWith('/users/@me')) return Response.json(discordUser);
  return realFetch(input, init);
}) as typeof fetch;

// --- harness ------------------------------------------------------------------------------

let app: NestExpressApplication;
const sql = postgres(DATABASE_URL, {max: 1, onnotice: () => {}});
let base: string;

const until = async (check: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await Bun.sleep(10);
  }
};

const sh = (...cmd: string[]) => Bun.spawnSync(cmd, {stdout: 'pipe', stderr: 'pipe'});
const api = (path: string, init: RequestInit & {token?: string} = {}) =>
  realFetch(`${base}${path}`, {
    ...init,
    headers: {'content-type': 'application/json', ...(init.token && {authorization: `Bearer ${init.token}`}), ...init.headers},
  });

beforeAll(async () => {
  const run = sh('docker', 'run', '-d', '--rm', '--name', CONTAINER, '-e', 'POSTGRES_USER=kit', '-e', 'POSTGRES_PASSWORD=kit', '-e', 'POSTGRES_DB=kit', '-p', `127.0.0.1:${PG_PORT}:5432`, 'postgres:17-alpine');
  if (run.exitCode !== 0) throw new Error(run.stderr.toString());
  for (let i = 0; i < 60; i++) {
    if (sh('docker', 'exec', CONTAINER, 'pg_isready', '-U', 'kit', '-d', 'kit', '-h', '127.0.0.1').exitCode === 0) break;
    await Bun.sleep(500);
  }
  await Bun.sleep(500);
  app = await createApi(AppModule, {host: '127.0.0.1', port: 0, webUrl: 'http://web.test', appVersion: 'abc123'});
  await app.listen(0, '127.0.0.1');
  base = await app.getUrl();
}, 60_000);

afterAll(async () => {
  await sql.end();
  await app?.close();
  sh('docker', 'rm', '-f', CONTAINER);
});

// --- tests --------------------------------------------------------------------------------

describe('bootstrap', () => {
  test('version header and /version', async () => {
    const r = await api('/version');
    expect(r.status).toBe(204);
    expect(r.headers.get('x-app-version')).toBe('abc123');
  });
});

describe('auth', () => {
  let token: string;

  test('discord url is public and carries client id + redirect', async () => {
    const r = await api('/auth/discord/url?state=abcdefghijklmnop1234');
    expect(r.status).toBe(200);
    const {url} = (await r.json()) as {url: string};
    expect(url).toContain('client_id=cid');
    expect(url).toContain(encodeURIComponent('http://web.test/auth/callback'));
  });

  test('rejects bad query', async () => {
    expect((await api('/auth/discord/url?state=x')).status).toBe(400);
  });

  test('guard rejects missing / bad token', async () => {
    expect((await api('/auth/me')).status).toBe(401);
    expect((await api('/auth/me', {token: 'nope'})).status).toBe(401);
  });

  test('discord login creates user, runs hook, sends welcome once', async () => {
    const r = await api('/auth/discord', {method: 'POST', body: JSON.stringify({code: 'c'})});
    expect(r.status).toBe(201);
    const body = (await r.json()) as {token: string; user: {email: string; displayName: string; discordAppInstalled: boolean; avatarUrl: string}};
    token = body.token;
    expect(body.user.email).toBe('alice@example.com');
    expect(body.user.discordAppInstalled).toBe(true);
    expect(body.user.avatarUrl).toContain('/avatars/d1/av.png');

    await Bun.sleep(50);
    expect(delivered.map(d => d.title)).toEqual(['Welcome']);

    await api('/auth/discord', {method: 'POST', body: JSON.stringify({code: 'c'})});
    await Bun.sleep(50);
    expect(delivered.length).toBe(1);
  });

  test('hook ran inside sign-up', async () => {
    const rows = await sql<{name: string}[]>`select name from homes`;
    expect(rows.map(r => r.name)).toEqual(["Alice's Collection"]);
  });

  test('me', async () => {
    const r = await api('/auth/me', {token});
    expect(r.status).toBe(200);
    expect(((await r.json()) as {displayName: string}).displayName).toBe('Alice');
  });

  test('email owned by another discord account is a 409', async () => {
    discordUser = {...discordUser, id: 'd2'};
    const r = await api('/auth/discord', {method: 'POST', body: JSON.stringify({code: 'c'})});
    expect(r.status).toBe(409);
    discordUser = {...discordUser, id: 'd1'};
  });

  test('unverified email is a 403', async () => {
    discordUser = {...discordUser, verified: false};
    expect((await api('/auth/discord', {method: 'POST', body: JSON.stringify({code: 'c'})})).status).toBe(403);
    discordUser = {...discordUser, verified: true};
  });

  describe('notifications', () => {
    test('inbox, unread, mark read retracts deliveries', async () => {
      const userId = await app.get(TokenService).verify(token);
      await app.get(NotificationService).notify(userId, {title: 'A', body: 'a'});
      const inbox = (await (await api('/notifications', {token})).json()) as {items: {id: string; title: string}[]; unread: number};
      expect(inbox.unread).toBe(2);
      expect(inbox.items[0]!.title).toBe('A');

      expect((await api(`/notifications/${inbox.items[0]!.id}/read`, {method: 'POST', token})).status).toBe(204);
      await Bun.sleep(50);
      expect(retracted).toEqual([`ref-${inbox.items[0]!.id}`]);
      expect(((await (await api('/notifications/unread', {token})).json()) as {count: number}).count).toBe(1);

      expect((await api('/notifications/read', {method: 'POST', token})).status).toBe(204);
      expect(((await (await api('/notifications/unread', {token})).json()) as {count: number}).count).toBe(0);
      expect((await api(`/notifications/${crypto.randomUUID()}/read`, {method: 'POST', token})).status).toBe(404);
    });

    test('test notification uses app name', async () => {
      expect((await api('/notifications/test', {method: 'POST', token})).status).toBe(204);
      expect(delivered.at(-1)!.title).toBe('TestApp');
    });

    test('DISABLE_NOTIFICATIONS keeps the inbox but skips delivery', async () => {
      const userId = await app.get(TokenService).verify(token);
      const before = delivered.length;
      process.env.DISABLE_NOTIFICATIONS = 'true';
      try {
        await app.get(NotificationService).notify(userId, {title: 'Quiet', body: 'q'});
      } finally {
        delete process.env.DISABLE_NOTIFICATIONS;
      }
      expect(delivered.length).toBe(before);
      const inbox = (await (await api('/notifications', {token})).json()) as {items: {title: string}[]};
      expect(inbox.items[0]!.title).toBe('Quiet');
    });

    test('discord DM settings when bot disabled', async () => {
      const s = await (await api('/notifications/discord', {token})).json();
      expect(s).toEqual({available: false, enabled: true, needsSignIn: false, blocked: false});
      expect((await api('/notifications/discord', {method: 'POST', token})).status).toBe(400);
    });
  });

  describe('bridges', () => {
    test('create, sync with token, list, agent, delete', async () => {
      const created = (await (await api('/bridges', {method: 'POST', token})).json()) as {bridge: {id: string}; install: {unix: string}};
      expect(created.install.unix).toStartWith('curl -fsSL https://example.test/install/install.sh | sh -s -- ');
      const bridgeToken = created.install.unix.match(/'([^']+)'$/)![1]!;

      expect((await api('/bridge/sync', {method: 'POST', token: 'wrong'})).status).toBe(401);
      expect((await api('/bridge/sync', {method: 'POST'})).status).toBe(401);
      const s = await api('/bridge/sync', {method: 'POST', token: bridgeToken});
      expect(s.status).toBe(200);
      expect(s.headers.get('x-bridge-version')).toMatch(/^[0-9a-f]{12}$/);

      const list = (await (await api('/bridges', {token})).json()) as {hostname: string; version: number; online: boolean}[];
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({hostname: 'pi', version: 7, online: true});

      const agent = await api('/bridge/agent.ts');
      expect(agent.status).toBe(200);
      expect(await agent.text()).toContain('agent v1');

      expect((await api(`/bridges/${created.bridge.id}`, {method: 'DELETE', token})).status).toBe(200);
      expect((await api(`/bridges/${created.bridge.id}`, {method: 'DELETE', token})).status).toBe(404);
    });

    test('live link: connect, publish, send, revoke', async () => {
      const created = (await (await api('/bridges', {method: 'POST', token})).json()) as {bridge: {id: string}; install: {unix: string}};
      const bridgeToken = created.install.unix.match(/'([^']+)'$/)![1]!;
      const id = created.bridge.id;
      let version: string | null = null;
      const link = createBridgeLink({
        url: `${base.replace(/^http/, 'ws')}/mqtt`,
        token: bridgeToken,
        hello: {hostname: 'box', version: 9},
        log: () => {},
        onBridgeVersion: v => (version = v),
      });
      try {
        await until(() => link.connected && readyBridges.includes(id) && version !== null);
        expect(version as string | null).toMatch(/^[0-9a-f]{12}$/);
        const listed = (await (await api('/bridges', {token})).json()) as {id: string; hostname: string; version: number; online: boolean}[];
        expect(listed.find(b => b.id === id)).toMatchObject({hostname: 'box', version: 9, online: true});

        expect(await link.publish('state', {n: 1})).toBe(true);
        expect(bridgeMessages.at(-1)).toEqual({bridgeId: id, payload: {n: 1}});
        expect(await link.publish('state', {n: 'bad'})).toBe(true);
        expect(await link.publish('nope', {})).toBe(true);
        expect(bridgeMessages).toHaveLength(1);

        const got: unknown[] = [];
        link.on('config', p => void got.push(p));
        expect(await app.get(BridgeBrokerService).send(id, 'config', {a: 1})).toBe(true);
        await until(() => got.length === 1);
        expect(got).toEqual([{a: 1}]);

        expect((await api(`/bridges/${id}`, {method: 'DELETE', token})).status).toBe(200);
        await until(() => !link.connected && !app.get(BridgeBrokerService).isConnected(id));
        await until(() => link.tokenRejected, 10_000);
      } finally {
        await link.close();
      }
    }, 15_000);
  });

  describe('realtime', () => {
    const wsUrl = () => `${base.replace(/^http/, 'ws')}/ws`;
    const open = (origin = 'http://web.test') => new WebSocket(wsUrl(), {headers: {origin}} as never);
    const events = (ws: WebSocket) => {
      const list: Record<string, unknown>[] = [];
      ws.addEventListener('message', e => list.push(JSON.parse(String(e.data))));
      return list;
    };
    const closed = (ws: WebSocket) => new Promise<number>(r => ws.addEventListener('close', e => r(e.code)));

    test('refuses other origins', async () => {
      const ws = open('http://evil.test');
      expect(await closed(ws)).not.toBe(1000);
      expect(app.get(RealtimeService).socketCount).toBe(0);
    });

    test('refuses a bad token', async () => {
      const ws = open();
      ws.addEventListener('open', () => ws.send(JSON.stringify({token: 'nope'})));
      expect(await closed(ws)).toBe(REALTIME_CLOSE.unauthorized);
    });

    test('pings the user when notifications change, and nobody else', async () => {
      const userId = await app.get(TokenService).verify(token);
      const other = await app.get(TokenService).issue(crypto.randomUUID());
      const mine = open();
      const theirs = open();
      const got = events(mine);
      const gotOther = events(theirs);
      mine.addEventListener('open', () => mine.send(JSON.stringify({token})));
      theirs.addEventListener('open', () => theirs.send(JSON.stringify({token: other})));
      await until(() => got.length === 1 && gotOther.length === 1);
      expect(got).toEqual([{type: 'ready'}]);

      await app.get(NotificationService).notify(userId, {title: 'Live', body: 'x'});
      await until(() => got.length === 2);
      expect(got[1]).toEqual({type: 'notifications'});
      await Bun.sleep(50);
      expect(gotOther).toHaveLength(1);

      app.get(RealtimeService).notify([userId], {type: 'status', homeId: 'h1'});
      await until(() => got.length === 3);
      expect(got[2]).toEqual({type: 'status', homeId: 'h1'});
      mine.close();
      theirs.close();
      await until(() => app.get(RealtimeService).socketCount === 0);
    });

    test('unknown upgrade paths are refused', async () => {
      const ws = new WebSocket(`${base.replace(/^http/, 'ws')}/nope`);
      expect(await closed(ws)).not.toBe(1000);
    });
  });
});

describe('utilities', () => {
  test('SecretBox round-trips', async () => {
    const box = app.get(SecretBox);
    const blob = await box.encrypt('hunter2');
    expect(blob).not.toContain('hunter2');
    expect(await box.decrypt(blob)).toBe('hunter2');
  });

  test('migrator revert and re-apply', async () => {
    const m = new Migrator({databaseUrl: DATABASE_URL, dir: MIGRATIONS, lockId: 1});
    await app.close();
    expect(await m.revertLast()).toBe('0000_init');
    expect(await m.up()).toEqual(['0000_init']);
    expect(await m.up()).toEqual([]);
  });
});
