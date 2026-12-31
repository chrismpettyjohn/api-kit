import {afterEach, beforeEach, describe, expect, test} from 'bun:test';
import {ApiError, badgeText, createClient, isStandalone, onNotificationTap, pushSupport} from '../src/client/index.js';
import {REALTIME_CLOSE, type RealtimeEvent} from '../src/contracts/index.js';

const API = 'https://api.test';
const store = new Map<string, string>();
const calls: {url: string; init?: RequestInit}[] = [];
let routes: Record<string, (init?: RequestInit) => Response> = {};
const sockets: FakeSocket[] = [];
const assigned: string[] = [];

class FakeSocket {
  sent: string[] = [];
  onopen?: () => void;
  onmessage?: (e: {data: string}) => void;
  onclose?: (e: {code: number}) => void;
  closed = false;
  constructor(readonly url: string) {
    sockets.push(this);
    queueMicrotask(() => this.onopen?.());
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
  emit(e: RealtimeEvent) {
    this.onmessage?.({data: JSON.stringify(e)});
  }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json'}});
const tick = () => new Promise(r => setTimeout(r, 0));
const me = {id: 'u1', email: 'a@x', displayName: 'A', hasPassword: true};

const g = globalThis as Record<string, unknown>;
const saved = {fetch: g.fetch, WebSocket: g.WebSocket, localStorage: g.localStorage, location: g.location};

beforeEach(() => {
  store.clear();
  calls.length = sockets.length = assigned.length = 0;
  routes = {'GET /auth/me': () => json(me), 'GET /notifications/unread': () => json({count: 3})};
  g.localStorage = {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  };
  g.fetch = async (url: string, init?: RequestInit) => {
    calls.push({url, init});
    const path = url.slice(API.length).split('?')[0];
    const route = routes[`${init?.method ?? 'GET'} ${path}`];
    return route ? route(init) : json({message: 'Not here'}, 404);
  };
  g.WebSocket = FakeSocket;
  g.location = {assign: (u: string) => void assigned.push(u)};
});

afterEach(() => Object.assign(g, saved));

describe('api', () => {
  test('sends the token and JSON body, reads the stored token by prefix', async () => {
    store.set('app.token', 't1');
    routes['POST /things'] = init => json({echo: JSON.parse(String(init?.body))});
    const c = createClient({apiUrl: `${API}/`, storagePrefix: 'app'});
    expect(await c.api('/things', {body: {a: 1}})).toEqual({echo: {a: 1}});
    const call = calls.find(c => c.url === `${API}/things`)!;
    expect(call.init?.method).toBe('POST');
    expect((call.init?.headers as Record<string, string>).Authorization).toBe('Bearer t1');
  });

  test('loads me on start and on sign-in', async () => {
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    expect(c.useAuth.getState()).toEqual({token: null, me: undefined});
    c.setToken('t2');
    expect(store.get('app.token')).toBe('t2');
    await tick();
    expect(c.useAuth.getState().me).toEqual(me);
  });

  test('error messages, and a 401 signs out', async () => {
    store.set('app.token', 't1');
    routes['GET /bad'] = () => json({message: {fieldErrors: {name: ['Required']}}}, 400);
    routes['GET /gone'] = () => json({}, 401);
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    const bad = (await c.api('/bad').catch(e => e)) as ApiError;
    expect(bad).toBeInstanceOf(ApiError);
    expect(bad.status).toBe(400);
    expect(bad.message).toBe('{"name":["Required"]}');
    expect(((await c.api('/missing').catch(e => e)) as ApiError).message).toBe('Not here');
    await c.api('/gone').catch(() => {});
    expect(c.token()).toBeNull();
    expect(store.has('app.token')).toBe(false);
  });
});

describe('realtime', () => {
  test('connects with the token, dispatches, ready reaches everyone, follows sign-out', async () => {
    store.set('app.token', 't1');
    const c = createClient({apiUrl: 'http://api.test', storagePrefix: 'app'});
    c.startRealtime();
    c.startRealtime();
    expect(sockets.map(s => s.url)).toEqual(['ws://api.test/ws']);
    await tick();
    expect(sockets[0].sent).toEqual([JSON.stringify({token: 't1'})]);

    const seen: string[] = [];
    const off = c.onRealtime('status', e => void seen.push(`status:${e.type}`));
    c.onRealtime('other', e => void seen.push(`other:${e.type}`));
    sockets[0].emit({type: 'status'});
    sockets[0].emit({type: 'ready'});
    off();
    sockets[0].emit({type: 'status'});
    expect(seen).toEqual(['status:status', 'status:ready', 'other:ready']);

    c.logout();
    expect(sockets[0].closed).toBe(true);
    expect(sockets).toHaveLength(1);
  });

  test('does not reconnect after the token is refused or expires', async () => {
    store.set('app.token', 't1');
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    c.startRealtime();
    sockets[0].onclose?.({code: REALTIME_CLOSE.expired});
    await new Promise(r => setTimeout(r, 1_100));
    expect(sockets).toHaveLength(1);
  });

  test('nextRealtime resolves on a match or ready, and times out', async () => {
    store.set('app.token', 't1');
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    c.startRealtime();
    const hit = c.nextRealtime('command', e => e.id === 'c1', 10_000);
    sockets[0].emit({type: 'command', id: 'c0'});
    sockets[0].emit({type: 'command', id: 'c1'});
    await hit;
    const start = Date.now();
    await c.nextRealtime('command', () => false, 20);
    expect(Date.now() - start).toBeGreaterThanOrEqual(15);
  });
});

describe('sign-in', () => {
  const body = (i: number) => JSON.parse(String(calls[i]!.init?.body));

  test('signIn, register and resetPassword store the token', async () => {
    routes['POST /auth/login'] = () => json({token: 't1', user: me});
    routes['POST /auth/register'] = () => json({token: 't2', user: me}, 201);
    routes['POST /auth/password/reset'] = () => json({token: 't3', user: me});
    const c = createClient({apiUrl: API, storagePrefix: 'app'});

    expect((await c.signIn({email: 'a@x', password: 'pw'})).token).toBe('t1');
    expect(c.token()).toBe('t1');
    expect(body(0)).toEqual({email: 'a@x', password: 'pw'});
    await c.register({email: 'a@x', displayName: 'A', password: 'long enough pw'});
    expect(store.get('app.token')).toBe('t2');
    await c.resetPassword('tok', 'new password!!');
    expect(c.token()).toBe('t3');
    expect(JSON.parse(String(calls.find(x => x.url.endsWith('/auth/password/reset'))!.init?.body))).toEqual({token: 'tok', password: 'new password!!'});
  });

  test('a failed sign-in rejects with the server message and keeps signed out', async () => {
    routes['POST /auth/login'] = () => json({message: 'Wrong email or password.'}, 401);
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    await expect(c.signIn({email: 'a@x', password: 'pw'})).rejects.toThrow('Wrong email or password.');
    expect(c.token()).toBeNull();
  });

  test('forgotPassword posts the email', async () => {
    routes['POST /auth/password/forgot'] = () => new Response(null, {status: 204});
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    await c.forgotPassword('a@x');
    expect(body(0)).toEqual({email: 'a@x'});
  });

  test('changePassword swaps in the new token', async () => {
    store.set('app.token', 'old');
    routes['POST /auth/password/change'] = () => json({token: 'new', user: me});
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    await c.changePassword({current: 'a', password: 'b'});
    expect(c.token()).toBe('new');
  });
});

describe('push and install outside a browser', () => {
  test('report unsupported and do nothing', async () => {
    expect(pushSupport()).toBe('unsupported');
    expect(isStandalone()).toBe(false);
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    c.start();
    await c.syncPush();
    expect(c.usePush.getState()).toMatchObject({support: 'unsupported', subscribed: false});
    expect(c.useInstallPrompt).toBeFunction();
  });
});

describe('notifications', () => {
  test('unread follows sign-in and realtime pings', async () => {
    const c = createClient({apiUrl: API, storagePrefix: 'app'});
    c.start();
    await tick();
    expect(c.useUnread.getState().count).toBeUndefined();
    c.setToken('t1');
    await tick();
    expect(c.useUnread.getState().count).toBe(3);
    routes['GET /notifications/unread'] = () => json({count: 5});
    sockets[0].emit({type: 'notifications'});
    await tick();
    expect(c.useUnread.getState().count).toBe(5);
    c.logout();
    await tick();
    expect(c.useUnread.getState().count).toBeUndefined();
  });

  test('clearInbox deletes the inbox', async () => {
    routes['DELETE /notifications'] = () => new Response(null, {status: 204});
    await createClient({apiUrl: API, storagePrefix: 'app'}).clearInbox();
    expect(calls.at(-1)).toMatchObject({url: `${API}/notifications`, init: {method: 'DELETE'}});
  });

  test('onNotificationTap routes in-app paths only, until cleaned up', () => {
    const worker = new EventTarget();
    const had = Object.getOwnPropertyDescriptor(navigator, 'serviceWorker');
    Object.defineProperty(navigator, 'serviceWorker', {value: worker, configurable: true});
    try {
      const seen: string[] = [];
      const post = (data: unknown) => worker.dispatchEvent(new MessageEvent('message', {data}));
      const stop = onNotificationTap(to => seen.push(to));
      post({type: 'navigate', url: '/snakes/1'});
      post({type: 'navigate', url: 'https://evil.test'});
      post({type: 'other', url: '/no'});
      post(null);
      stop();
      post({type: 'navigate', url: '/late'});
      expect(seen).toEqual(['/snakes/1']);
    } finally {
      if (had) Object.defineProperty(navigator, 'serviceWorker', had);
      else delete (navigator as {serviceWorker?: unknown}).serviceWorker;
    }
  });

  test('badge text caps at 99+', () => {
    expect(badgeText(7)).toBe('7');
    expect(badgeText(120)).toBe('99+');
  });
});
