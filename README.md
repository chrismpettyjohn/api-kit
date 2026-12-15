# @ex-operato/api-kit

NestJS backend modules for Discord auth, notifications, bridges and Postgres migrations.

```sh
bun add @ex-operato/api-kit @nestjs/common@^11 @nestjs/core@^11 @nestjs/platform-express@^11 drizzle-orm@^0.38 postgres@^3 zod@^3
```

```ts
import {ApiKitModule, AuthModule, DatabaseModule, NotificationModule} from '@ex-operato/api-kit';

@Module({
  imports: [
    ApiKitModule.forRoot(options),
    DatabaseModule.forRoot({url, schema}),
    NotificationModule.forRoot(),
    AuthModule.forRoot(),
  ],
})
export class AppModule {}
```

## Notifications

`NotificationService.notify(userId, ...)` stores the notification in the user's inbox, then delivers it through every provider (Discord DM by default). Set `DISABLE_NOTIFICATIONS=true` to skip delivery, e.g. when running locally: notifications still land in the inbox.

## Live updates

Two separate WebSocket endpoints share the API's port:

- **`/mqtt`: bridges.** `BridgeModule` runs an MQTT broker (bridge-kit's `createBridgeBroker`) that accepts only bridge tokens. Each bridge can reach only its own topics. Register what each channel means, and send to a bridge, with `BridgeBrokerService`:

  ```ts
  @Injectable()
  class Sync implements OnModuleInit {
    constructor(private broker: BridgeBrokerService) {}
    onModuleInit() {
      this.broker.handle('report', Report, (bridge, report) => this.record(bridge.userId, report)); // zod-checked
      this.broker.onReady(bridge => this.broker.send(bridge.id, 'config', this.configFor(bridge.userId)));
    }
  }
  ```

  Deleting or replacing a bridge closes its connection. A connected bridge counts as online.

- **`/ws`: browsers.** `RealtimeModule.forRoot()` pushes data-free "something changed" events to signed-in browsers: `realtime.notify(userId, {type: 'status'})`. The browser sends `{"token": "<jwt>"}` first, then only listens, and refetches over HTTP. Only `webUrl`'s origin is accepted, and the socket closes when the token expires (code 4402) or is refused (4401). With it loaded, notifications send `{type: 'notifications'}` on their own.

Behind a reverse proxy, forward WebSocket upgrades for both paths.

## Browser client

`@ex-operato/api-kit/client` is the browser half: sign-in, authed fetch, realtime events, the notification inbox and version reloads. It needs `react@^19.2` and `zustand@^5` (optional peers, only for this entry) and never loads NestJS.

```ts
// lib/client.ts
import {createClient} from '@ex-operato/api-kit/client';

export const client = createClient({
  apiUrl: import.meta.env.VITE_API_URL,
  storagePrefix: 'myapp', // localStorage keys: myapp.token, myapp.oauthState, ...
  appVersion: import.meta.env.PROD ? import.meta.env.VITE_APP_VERSION : undefined,
});
export const {api, useAuth, logout, useRealtime, startSignIn, finishSignIn, useUnread} = client;

// index.tsx
client.start(); // realtime socket, unread count, version reloads
```

- **`api(path, {method?, body?})`** sends the token and JSON, throws `ApiError` (with `status` and the server's message) on non-2xx, and signs out on a 401. `useAuth` holds `{token, me}`; `me` loads from `/auth/me` after every sign-in.
- **Sign-in:** `startSignIn()` sends the browser to Discord. On the callback route, `finishSignIn(searchParams)` checks `state`, trades the code for a token and signs in, or rejects with a message to show. `reconnectDiscord()` re-runs sign-in at most every 10 minutes.
- **Realtime:** `useRealtime(type, listener)` or `onRealtime(type, listener)`. `ready` reaches every listener after each (re)connect. `nextRealtime(type, match, ms)` waits for one event. The socket follows sign-in changes, reconnects with backoff, and stops after a refused or expired token.
- **Notifications:** `useUnread`, `refetchUnread`, `fetchInbox`, `markRead`, `markAllRead`, `badgeText`.
- **Version reloads:** when `appVersion` is set, the page reloads (once per server version) after the API reports another build, at a moment the user won't lose work.
