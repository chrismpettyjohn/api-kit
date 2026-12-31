# @ex-operato/api-kit

NestJS backend modules for email and password sign-in, notifications with native Web Push, bridges and Postgres migrations. Plus the browser client and a service worker for installed web apps.

Upgrading from 0.x? See [Migrating from 0.x](#migrating-from-0x).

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

## Environment

`kitOptionsFromEnv(process.env, 'MyApp')` reads:

| Variable | |
| --- | --- |
| `API_URL`, `WEB_URL`, `JWT_SECRET`, `ENCRYPTION_KEY` | Required, as before. |
| `EMAIL_ADDRESS` | Required. Sender address for password emails, e.g. `no-reply@myapp.dev`. Also the Web Push contact. |
| `EMAIL_NAME` | Sender name shown in inboxes. Defaults to the app name. Quote it if it has spaces. |
| `RESEND_API_KEY` | Sends email through [Resend](https://resend.com). Without it, emails (and their links) are logged instead: fine for local dev. |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Web Push key pair; both or neither. Make them once with `bunx api-kit-vapid` (see below). Without them, push reports unavailable. |
| `DISABLE_NOTIFICATIONS` | `true` keeps the inbox but delivers nothing. |

### VAPID keys

Web Push signs every push with a key pair (VAPID). The public key goes to the browser when a device subscribes; the push service (Apple's, Google's, Mozilla's) then accepts pushes for that subscription only if they're signed with the matching private key. The private key never leaves the API: keep it secret, like `JWT_SECRET`.

Make them once per app and environment:

```sh
bunx api-kit-vapid                 # prints the two lines
bunx api-kit-vapid --write .env    # adds them to an env file
```

Keep them for good. Subscriptions are tied to the public key, so new keys cut off every device until it turns notifications on again; `--write` refuses to replace existing keys without `--force`.

## Sign-in

`AuthModule.forRoot({hooks?, imports?, welcome?, signupDisabled?, controller?})` adds a global JWT guard (opt out per route with `@Public()`) and these routes:

| Route | |
| --- | --- |
| `POST /auth/register {email, displayName, password}` | Creates the user, runs `hooks.onUserCreated` in the same transaction, sends `welcome`. 409 if the email is taken, 403 with `signupDisabled`. |
| `POST /auth/login {email, password}` | One generic 401 for any failure, including accounts with no password yet. |
| `POST /auth/password/forgot {email}` | Always 204. Emails `${webUrl}/reset-password?token=...`, valid for an hour, if the account exists. |
| `POST /auth/password/reset {token, password}` | Sets the password, marks the email verified, signs out other sessions, signs in. |
| `POST /auth/password/change {current, password}` | Signed in. Signs out other sessions and returns a new token. |
| `GET /auth/me` | `{id, email, displayName, hasPassword}` |

Emails are stored lowercased. Passwords are 10–200 characters, hashed with scrypt. Login, register, forgot and reset are rate limited in memory, per IP and per account.

In your own guards, `TokenService.sessionFrom(req.headers.authorization)` gives the session, or undefined when the header is missing or not valid.

## Notifications

`NotificationService.notify(userId, {title, body, url?})` stores the notification in the user's inbox, then delivers it through every provider. The built-in one is Web Push: a native OS notification on each device the user turned it on for. Add your own channels with `NotificationModule.forRoot({providers: [...]})`; a provider's `retract` is optional.

| Route | |
| --- | --- |
| `GET /notifications`, `GET /notifications/unread` | Inbox and unread count. |
| `POST /notifications/read`, `POST /notifications/:id/read` | Mark read. |
| `DELETE /notifications` | Empties the inbox (`NotificationService.clear(userId)`). |
| `POST /notifications/test` | Sends a test notification. |
| `GET /notifications/push` | `{available, publicKey}` |
| `PUT /notifications/push/subscription {endpoint, keys, userAgent?}` | Saves this device's subscription (it moves to whoever signed in last). |
| `DELETE /notifications/push/subscription {endpoint}` | |

Pushes go out with urgency `high` and a 24-hour TTL. Subscriptions the push service reports gone (404/410) are deleted.

**What Web Push can and can't do.** Notifications show on the lock screen and as banners, and set the app icon's badge. On iPhone and iPad (iOS/iPadOS 16.4+) push only works from the app added to the home screen, and the permission prompt must follow a tap. Web Push can't send Critical Alerts or break through Silent or Focus. iOS shows every push, so a delivered notification can't be withdrawn; the client closes them when the app opens instead.

## Database

- **Migrations:** wire `Migrator` to one CLI file with `await runMigrationCli(migrator)`, then run it with `up`, `revert` or `create <name>`. `runMigrationCli(migrator, undefined, {afterUp})` runs extra setup after `up`.
- **Errors:** `{provide: APP_FILTER, useClass: DatabaseErrorFilter}` answers 400 for values Postgres can't parse and 404 for a missing referenced row, instead of 500. `isUniqueViolation(e)` spots a duplicate key, e.g. to answer 409.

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

`@ex-operato/api-kit/client` is the browser half: sign-in, authed fetch, realtime events, the notification inbox, Web Push, install prompts and version reloads. It needs `react@^19.2` and `zustand@^5` (optional peers, only for this entry) and never loads NestJS.

```ts
// lib/client.ts
import {createClient} from '@ex-operato/api-kit/client';

export const client = createClient({
  apiUrl: import.meta.env.VITE_API_URL,
  storagePrefix: 'myapp', // localStorage keys: myapp.token, ...
  appVersion: import.meta.env.PROD ? import.meta.env.VITE_APP_VERSION : undefined,
  // serviceWorker: '/sw.js' (default), or false to skip push
});
export const {api, useAuth, logout, useRealtime, signIn, register, useUnread, usePush, enablePush} = client;

// index.tsx
client.start(); // realtime socket, unread count and badge, service worker and push, version reloads
```

- **`api(path, {method?, body?})`** sends the token and JSON, throws `ApiError` (with `status` and the server's message) on non-2xx, and signs out on a 401. `useAuth` holds `{token, me}`; `me` loads from `/auth/me` after every sign-in.
- **Sign-in:** `signIn({email, password})`, `register({email, displayName, password})`, `forgotPassword(email)`, `resetPassword(token, password)` and `changePassword({current, password})`. Each signs in on success, or rejects with an `ApiError` whose message is ready to show. Your web app needs a `/reset-password` route that reads `?token=`.
- **Push:** `pushSupport()` is `'ok'`, `'needs-install'` (iOS outside the home-screen app), `'denied'` or `'unsupported'`. Call `enablePush()` straight from a tap; `disablePush()` turns it off for this device. `usePush` holds `{support, subscribed, available}`. On start and after every sign-in the subscription is re-sent, so a renewed one keeps working; signing out unsubscribes the device.
- **Installing:** `isStandalone()` tells the installed app from a browser tab. `installPlatform()` is `'ios-safari'`, `'ios-other'` (in-app browsers), `'android'`, `'desktop-chromium'`, `'desktop-safari'` or `'unsupported'`. `useInstallPrompt()` gives `{canPrompt, installed, promptInstall}` for Chromium's install prompt. `useStandalone()` is `isStandalone()` as a hook.
- **Realtime:** `useRealtime(type, listener)` or `onRealtime(type, listener)`. `ready` reaches every listener after each (re)connect. `nextRealtime(type, match, ms)` waits for one event. The socket follows sign-in changes, reconnects with backoff, and stops after a refused or expired token.
- **Notifications:** `useUnread`, `refetchUnread`, `fetchInbox`, `markRead`, `markAllRead`, `clearInbox`, `badgeText`. `onNotificationTap(navigate)` routes a notification tapped while the app is open; it returns a cleanup. The unread count also sets the app icon's badge, and opening the app closes notifications already shown.
- **Version reloads:** when `appVersion` is set, the page reloads (once per server version) after the API reports another build, at a moment the user won't lose work.

## Service worker

Push needs a service worker at your web app's root. With Vite, add the kit's plugin, which serves it in dev and adds it to the build:

```ts
import {kitServiceWorker} from '@ex-operato/api-kit/vite';

export default defineConfig({plugins: [react(), kitServiceWorker()]});
```

`appVersion` is exported from `@ex-operato/api-kit/vite` too, so the web build can stamp the same version the API reports without loading NestJS.

Without Vite, copy the worker into your public folder, e.g. with a `postinstall` script:

```sh
cp node_modules/@ex-operato/api-kit/sw.js public/sw.js
```

It shows each push (icon `/icon-192.png`, badge `/badge-96.png`), sets the app badge, and on tap focuses the open app and posts `{type: 'navigate', url}` to it (route it with `onNotificationTap`), or opens a new window at `url`. It doesn't cache anything, so deploys and version reloads work as before. Your web app also needs a manifest with `"display": "standalone"` to be installable.

## Migrating from 0.x

1.0 removes Discord: sign-in is by email and password, and Discord DMs are replaced by Web Push.

1. **Database.** Add one migration:

   ```ts
   import {migrateKitToV1, revertKitFromV1, type Sql} from '@ex-operato/api-kit';
   export const up = (sql: Sql) => migrateKitToV1(sql);
   export const down = (sql: Sql) => revertKitFromV1(sql);
   ```

   It drops the Discord columns (`discord_id`, `username`, `avatar`, `discord_app_installed`, `discord_dm_enabled`, `discord_dm_blocked`), adds `password_hash`, `email_verified_at` and `tokens_valid_after`, lowercases emails, and creates `password_tokens` and `push_subscriptions`. Users keep their ids and data. Down restores the columns empty.
2. **Environment.** Remove `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` and `DISCORD_BOT_SECRET`. Add `EMAIL_ADDRESS`, `EMAIL_NAME`, `RESEND_API_KEY` and `VAPID_*` (see [Environment](#environment)). Drop `embedColor` from `kitOptionsFromEnv`.
3. **API code.** `NotificationModule.forRoot()` no longer takes `discordDm`. `DiscordOAuthService`, `DiscordBotService`, `DiscordDmNotificationProvider` and `avatarUrl` are gone. `SignedInUser` and `Me` lose `discordId`, `username`, `avatar`/`avatarUrl` and `discordAppInstalled`; `Me` gains `hasPassword`. `onSignIn`'s event is now `{created}`, and `welcome` is sent on registration.
4. **Web app.** Replace the Discord button and `/auth/callback` page with sign-in, register, forgot-password and `/reset-password` pages, using `signIn`, `register`, `forgotPassword` and `resetPassword`. Remove `startSignIn`, `finishSignIn` and `reconnectDiscord`. Add `public/sw.js`, a web manifest and icons, and a button that calls `enablePush()`.
5. **Users.** Existing users have no password. Tell them to use **Forgot password** with the email their Discord account used: the link sets their first password and signs them in to their existing account. Registering again with that email is refused, so nobody else can claim it.
