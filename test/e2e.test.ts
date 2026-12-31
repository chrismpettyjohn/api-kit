import 'reflect-metadata';
import {fileURLToPath} from 'node:url';
import {pgTable, text, uuid} from 'drizzle-orm/pg-core';
import {afterAll, beforeAll, describe, expect, test} from 'bun:test';
import postgres from 'postgres';
import {z} from 'zod';
import {createBridgeLink} from '@ex-operato/bridge-kit';
import {APP_FILTER} from '@nestjs/core';
import {Controller, Get, HttpCode, Injectable, Module, Post, Res, type OnModuleInit} from '@nestjs/common';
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
  DatabaseErrorFilter,
  DatabaseModule,
  isUniqueViolation,
  sameSecret,
  runMigrationCli,
  AUTH_OPTIONS,
  type AuthModuleOptions,
  Migrator,
  migrateKitToV1,
  revertKitFromV1,
  createKitTables,
  hashPassword,
  verifyPassword,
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
  type PushSender,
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

const pushed: {endpoint: string; payload: Record<string, unknown>; urgency?: string}[] = [];
/** Endpoints the fake push service answers with this status. */
const pushStatus = new Map<string, number>();
const pushSender: PushSender = {
  async sendNotification(sub, payload, opts) {
    const status = pushStatus.get(sub.endpoint);
    if (status) throw Object.assign(new Error(`status ${status}`), {statusCode: status});
    pushed.push({endpoint: sub.endpoint, payload: JSON.parse(payload), urgency: opts.urgency});
    return {statusCode: 201};
  },
};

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

@Controller('errors')
class ErrorController {
  @Get('bad-uuid')
  async badUuid() {
    await sql`select 'nope'::uuid`;
  }
  @Get('other')
  async other() {
    await sql`select * from no_such_table`;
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
      email: {address: 'no-reply@test.dev', resendApiKey: 're_test'},
      webPush: {publicKey: 'BPub', privateKey: 'priv'},
    }),
    DatabaseModule.forRoot({url: DATABASE_URL, schema, migrator: new Migrator({databaseUrl: DATABASE_URL, dir: MIGRATIONS, lockId: 1})}),
    NotificationModule.forRoot({providers: [MemoryProvider], pushSender}),
    AuthModule.forRoot({hooks: Hooks, welcome: {title: 'Welcome', body: 'hi', url: '/'}}),
    BridgeModule.forRoot({
      mode: 'multiple',
      agent: fileAgent(fileURLToPath(new URL('./fixtures/agent.ts', import.meta.url))),
      agentFile: 'agent.ts',
      install: {url: 'https://example.test/install'},
    }),
    RealtimeModule.forRoot(),
  ],
  controllers: [SyncController, ErrorController],
  providers: [LiveBridge, {provide: APP_FILTER, useClass: DatabaseErrorFilter}],
})
class AppModule {}

// --- Resend stub --------------------------------------------------------------------------

const emails: {to: string[]; subject: string; text: string}[] = [];
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (String(input) === 'https://api.resend.com/emails') {
    emails.push(JSON.parse(String(init!.body)));
    return Response.json({id: 'em_1'});
  }
  return realFetch(input, init);
}) as typeof fetch;

const resetLink = () => emails.at(-1)!.text.match(/https?:\/\/\S+reset-password\?token=\S+/)![0];
const resetToken = () => new URL(resetLink()).searchParams.get('token')!;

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

  const json = (body: unknown) => ({method: 'POST', body: JSON.stringify(body)});
  const alice = {email: 'Alice@Example.com', displayName: 'Alice', password: 'correct horse battery'};

  test('guard rejects missing / bad token', async () => {
    expect((await api('/auth/me')).status).toBe(401);
    expect((await api('/auth/me', {token: 'nope'})).status).toBe(401);
  });

  test('register validates input', async () => {
    expect((await api('/auth/register', json({...alice, password: 'short'}))).status).toBe(400);
    expect((await api('/auth/register', json({...alice, email: 'nope'}))).status).toBe(400);
  });

  test('register creates user, runs hook, sends welcome', async () => {
    const r = await api('/auth/register', json(alice));
    expect(r.status).toBe(201);
    const body = (await r.json()) as {token: string; user: Record<string, unknown>};
    token = body.token;
    expect(body.user).toMatchObject({email: 'alice@example.com', displayName: 'Alice', hasPassword: true});
    await Bun.sleep(50);
    expect(delivered.map(d => d.title)).toEqual(['Welcome']);
    const [row] = await sql<{password_hash: string}[]>`select password_hash from users`;
    expect(row!.password_hash).toStartWith('scrypt$');
    expect(row!.password_hash).not.toContain(alice.password);
  });

  test('hook ran inside sign-up', async () => {
    const rows = await sql<{name: string}[]>`select name from homes`;
    expect(rows.map(r => r.name)).toEqual(["Alice's Collection"]);
  });

  test('same email again is a 409, whatever its case', async () => {
    expect((await api('/auth/register', json({...alice, email: 'ALICE@example.com'}))).status).toBe(409);
  });

  test('login, and one generic 401 for every failure', async () => {
    const ok = await api('/auth/login', json({email: 'alice@EXAMPLE.com', password: alice.password}));
    expect(ok.status).toBe(200);
    const wrong = await api('/auth/login', json({email: alice.email, password: 'wrong password!!'}));
    const nobody = await api('/auth/login', json({email: 'nobody@example.com', password: 'wrong password!!'}));
    expect(wrong.status).toBe(401);
    expect(nobody.status).toBe(401);
    expect(await wrong.text()).toBe(await nobody.text());
  });

  test('a user with no password (moved from 0.x) gets the same 401, then sets one by email', async () => {
    await sql`insert into users (email, display_name) values ('bob@example.com', 'Bob')`;
    expect((await api('/auth/login', json({email: 'bob@example.com', password: 'anything at all'}))).status).toBe(401);

    expect((await api('/auth/password/forgot', json({email: 'nobody@example.com'}))).status).toBe(204);
    expect(emails).toHaveLength(0);
    expect((await api('/auth/password/forgot', json({email: 'Bob@example.com'}))).status).toBe(204);
    expect(emails).toHaveLength(1);
    expect(emails[0]!.to).toEqual(['bob@example.com']);
    expect(resetLink()).toStartWith('http://web.test/reset-password?token=');

    const r = await api('/auth/password/reset', json({token: resetToken(), password: 'bobs new password'}));
    expect(r.status).toBe(200);
    expect(((await r.json()) as {user: {hasPassword: boolean}}).user.hasPassword).toBe(true);
    expect((await api('/auth/password/reset', json({token: resetToken(), password: 'bobs other password'}))).status).toBe(400);
    expect((await api('/auth/login', json({email: 'bob@example.com', password: 'bobs new password'}))).status).toBe(200);
  });

  test('an expired reset link is refused', async () => {
    await api('/auth/password/forgot', json({email: 'bob@example.com'}));
    await sql`update password_tokens set expires_at = now() - interval '1 minute'`;
    expect((await api('/auth/password/reset', json({token: resetToken(), password: 'bobs third password'}))).status).toBe(400);
  });

  test('changing the password signs out other sessions', async () => {
    const other = ((await (await api('/auth/login', json(alice))).json()) as {token: string}).token;
    await Bun.sleep(1100);
    expect((await api('/auth/password/change', {...json({current: 'not my password', password: 'a brand new password'}), token})).status).toBe(400);
    const r = await api('/auth/password/change', {...json({current: alice.password, password: 'a brand new password'}), token});
    expect(r.status).toBe(200);
    const fresh = ((await r.json()) as {token: string}).token;
    expect((await api('/auth/me', {token: other})).status).toBe(401);
    expect((await api('/auth/me', {token})).status).toBe(401);
    expect((await api('/auth/me', {token: fresh})).status).toBe(200);
    token = fresh;
    alice.password = 'a brand new password';
  });

  test('me', async () => {
    const r = await api('/auth/me', {token});
    expect(r.status).toBe(200);
    expect(await r.json()).toMatchObject({email: 'alice@example.com', displayName: 'Alice', hasPassword: true});
  });

  test('sessionFrom reads an Authorization header, or gives undefined', async () => {
    const tokens = app.get(TokenService);
    expect((await tokens.sessionFrom(`Bearer ${token}`))?.userId).toBe(await tokens.verify(token));
    expect(await tokens.sessionFrom('Bearer nope')).toBeUndefined();
    expect(await tokens.sessionFrom(undefined)).toBeUndefined();
  });

  test('signupDisabled refuses registration', async () => {
    const opts = app.get<AuthModuleOptions>(AUTH_OPTIONS, {strict: false});
    opts.signupDisabled = true;
    try {
      const res = await api('/auth/register', json({email: 'late@example.com', displayName: 'Late', password: 'correct horse battery'}));
      expect(res.status).toBe(403);
      expect(await sql`select 1 from users where email = 'late@example.com'`).toHaveLength(0);
    } finally {
      opts.signupDisabled = false;
    }
  });

  test('login is rate limited', async () => {
    const tries = [];
    for (let i = 0; i < 11; i++) tries.push((await api('/auth/login', json({email: 'carol@example.com', password: 'wrong password!!'}))).status);
    expect(tries.slice(0, 10).every(s => s === 401)).toBe(true);
    expect(tries[10]).toBe(429);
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

    test('clear empties only this inbox and retracts what was delivered', async () => {
      const userId = await app.get(TokenService).verify(token);
      const [other] = await sql`select id from users where id <> ${userId} limit 1`;
      const kept = await app.get(NotificationService).notify(other!.id, {title: 'Theirs', body: 'x'});
      const gone = await app.get(NotificationService).notify(userId, {title: 'Mine', body: 'x'});
      expect((await api('/notifications', {method: 'DELETE', token})).status).toBe(204);
      expect(await (await api('/notifications', {token})).json()).toEqual({items: [], unread: 0});
      expect(await sql`select 1 from notifications where id = ${kept.id}`).toHaveLength(1);
      await until(() => retracted.includes(`ref-${gone.id}`));
      expect(retracted).not.toContain(`ref-${kept.id}`);
    });

    test('push: settings, subscribe, deliver, drop gone endpoints, unsubscribe', async () => {
      expect(await (await api('/notifications/push', {token})).json()).toEqual({available: true, publicKey: 'BPub'});
      const sub = (endpoint: string) => ({endpoint, keys: {p256dh: 'p', auth: 'a'}, userAgent: 'test'});
      const put = (body: unknown) => api('/notifications/push/subscription', {method: 'PUT', body: JSON.stringify(body), token});
      expect((await put(sub('http://insecure.test/x'))).status).toBe(400);
      expect((await put(sub('https://push.test/phone'))).status).toBe(204);
      expect((await put(sub('https://push.test/phone'))).status).toBe(204);
      expect((await put(sub('https://push.test/old-laptop'))).status).toBe(204);
      pushStatus.set('https://push.test/old-laptop', 410);

      const userId = await app.get(TokenService).verify(token);
      pushed.length = 0;
      await app.get(NotificationService).notify(userId, {title: 'Door', body: 'Front door opened', url: '/history'});
      expect(pushed).toHaveLength(1);
      expect(pushed[0]).toMatchObject({endpoint: 'https://push.test/phone', urgency: 'high', payload: {title: 'Door', body: 'Front door opened', url: '/history'}});
      expect(pushed[0]!.payload.unread).toBeGreaterThan(0);
      const rows = await sql<{endpoint: string; last_success_at: Date | null}[]>`select endpoint, last_success_at from push_subscriptions`;
      expect(rows.map(r => r.endpoint)).toEqual(['https://push.test/phone']);
      expect(rows[0]!.last_success_at).not.toBeNull();

      const del = await api('/notifications/push/subscription', {method: 'DELETE', body: JSON.stringify({endpoint: 'https://push.test/phone'}), token});
      expect(del.status).toBe(204);
      expect(await sql`select 1 from push_subscriptions`).toHaveLength(0);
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

    test('refuses a token for a user that no longer exists', async () => {
      const ws = open();
      const ghost = await app.get(TokenService).issue(crypto.randomUUID());
      ws.addEventListener('open', () => ws.send(JSON.stringify({token: ghost})));
      expect(await closed(ws)).toBe(REALTIME_CLOSE.unauthorized);
    });

    test('refuses a bad token', async () => {
      const ws = open();
      ws.addEventListener('open', () => ws.send(JSON.stringify({token: 'nope'})));
      expect(await closed(ws)).toBe(REALTIME_CLOSE.unauthorized);
    });

    test('pings the user when notifications change, and nobody else', async () => {
      const userId = await app.get(TokenService).verify(token);
      const [stranger] = await sql<{id: string}[]>`insert into users (email, display_name) values ('erin@example.com', 'Erin') returning id`;
      const other = await app.get(TokenService).issue(stranger!.id);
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
  test('DatabaseErrorFilter: bad values are 400, other database errors stay 500', async () => {
    const auth = await app.get(TokenService).issue((await sql`select id from users limit 1`)[0]!.id);
    expect((await api('/errors/bad-uuid', {token: auth})).status).toBe(400);
    expect((await api('/errors/other', {token: auth})).status).toBe(500);
  });

  test('isUniqueViolation', async () => {
    const taken = await sql`insert into users (email, display_name) select email, display_name from users limit 1`.catch((e: unknown) => e);
    expect(isUniqueViolation(taken)).toBe(true);
    expect(isUniqueViolation(new Error('x'))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });

  test('sameSecret', () => {
    expect(sameSecret('abc', 'abc')).toBe(true);
    expect(sameSecret('abc', 'abd')).toBe(false);
    expect(sameSecret('abc', 'abcd')).toBe(false);
  });

  test('password hashes verify and differ per call', async () => {
    const a = await hashPassword('hunter2 hunter2');
    expect(a).not.toBe(await hashPassword('hunter2 hunter2'));
    expect(await verifyPassword('hunter2 hunter2', a)).toBe(true);
    expect(await verifyPassword('hunter3 hunter3', a)).toBe(false);
    expect(await verifyPassword('x', 'garbage')).toBe(false);
  });

  test('migrateKitToV1 moves a 0.x database over, and reverts', async () => {
    const admin = postgres(DATABASE_URL, {max: 1, onnotice: () => {}});
    await admin.unsafe('CREATE DATABASE kit_old');
    await admin.end();
    const old = postgres(DATABASE_URL.replace(/\/kit$/, '/kit_old'), {max: 1, onnotice: () => {}});
    try {
      await old.begin(async tx => {
        await createKitTables(tx);
        await revertKitFromV1(tx);
      });
      const [u] = await old<{id: string}[]>`insert into users (email, display_name, discord_id, username) values ('Dave@Example.com', 'Dave', 'd9', 'dave') returning id`;
      const [n] = await old<{id: string}[]>`insert into notifications (user_id, title, body) values (${u!.id}, 't', 'b') returning id`;
      await old`insert into notification_deliveries (notification_id, provider, ref) values (${n!.id}, 'discord', 'm1'), (${n!.id}, 'sms', 's1')`;

      await old.begin(tx => migrateKitToV1(tx));
      const [row] = await old<Record<string, unknown>[]>`select * from users`;
      expect(row).toMatchObject({email: 'dave@example.com', display_name: 'Dave', password_hash: null});
      expect(row!.email_verified_at).not.toBeNull();
      expect(Object.keys(row!)).not.toContain('discord_id');
      expect((await old<{provider: string}[]>`select provider from notification_deliveries`).map(r => r.provider)).toEqual(['sms']);
      await old`insert into push_subscriptions (user_id, endpoint, p256dh, auth) values (${u!.id}, 'https://push.test/d', 'p', 'a')`;

      await old.begin(tx => revertKitFromV1(tx));
      const [back] = await old<Record<string, unknown>[]>`select * from users`;
      expect(back).toMatchObject({email: 'dave@example.com', discord_id: null});
    } finally {
      await old.end();
    }
  });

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
    let after = 0;
    await runMigrationCli(m, ['up'], {afterUp: async () => void after++});
    expect(after).toBe(1);
  });
});
