import webpush from 'web-push';
import {and, count, eq, isNull} from 'drizzle-orm';
import {DB, type KitDb} from '../db/database.module.js';
import {Inject, Injectable, Logger} from '@nestjs/common';
import {errorMessage} from '../contracts/error.js';
import type {NotificationProvider} from './notification.provider.js';
import {notifications, pushSubscriptions} from '../db/schema.js';
import {API_KIT_OPTIONS, type ApiKitOptions} from '../core/options.js';
import type {PushPayload, PushSettings, PushSubscriptionInput, UserNotification} from '../contracts/notification.js';

const TTL_SECONDS = 24 * 60 * 60;
/** The push service says the subscription is gone for good. */
const GONE = new Set([404, 410]);

/** The bits of `web-push` the provider calls; swappable in tests. */
export interface PushSender {
  sendNotification(
    sub: {endpoint: string; keys: {p256dh: string; auth: string}},
    payload: string,
    opts: webpush.RequestOptions,
  ): Promise<{statusCode: number}>;
}

export const PUSH_SENDER = Symbol('PUSH_SENDER');
export const defaultPushSender: PushSender = webpush;

/** Delivers notifications as native OS notifications through Web Push, to every device the user turned them on for. */
@Injectable()
export class WebPushNotificationProvider implements NotificationProvider {
  readonly name = 'webpush';
  private readonly log = new Logger('WebPush');

  constructor(
    @Inject(DB) private db: KitDb,
    @Inject(API_KIT_OPTIONS) private opts: ApiKitOptions,
    @Inject(PUSH_SENDER) private sender: PushSender,
  ) {}

  get available(): boolean {
    return !!this.opts.webPush;
  }

  settings(): PushSettings {
    return {available: this.available, publicKey: this.opts.webPush?.publicKey ?? null};
  }

  /** Saves this browser's subscription for the user. An endpoint belongs to one browser, so it moves to whoever signed in last. */
  async subscribe(userId: string, input: PushSubscriptionInput): Promise<void> {
    const row = {userId, endpoint: input.endpoint, p256dh: input.keys.p256dh, auth: input.keys.auth, userAgent: input.userAgent ?? null};
    await this.db
      .insert(pushSubscriptions)
      .values(row)
      .onConflictDoUpdate({target: pushSubscriptions.endpoint, set: {userId, p256dh: row.p256dh, auth: row.auth, userAgent: row.userAgent}});
  }

  async unsubscribe(userId: string, endpoint: string): Promise<void> {
    await this.db.delete(pushSubscriptions).where(and(eq(pushSubscriptions.userId, userId), eq(pushSubscriptions.endpoint, endpoint)));
  }

  async send(userId: string, n: UserNotification): Promise<undefined> {
    const vapid = this.opts.webPush;
    if (!vapid) return undefined;
    const subs = await this.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
    if (!subs.length) return undefined;
    const [unread] = await this.db
      .select({count: count()})
      .from(notifications)
      .where(and(eq(notifications.userId, userId), isNull(notifications.readAt)));
    const payload: PushPayload = {id: n.id, title: n.title, body: n.body, url: n.url ?? '/notifications', unread: unread?.count ?? 0};
    const body = JSON.stringify(payload);
    const options: webpush.RequestOptions = {
      TTL: TTL_SECONDS,
      urgency: 'high',
      vapidDetails: {subject: vapid.subject ?? `mailto:${this.opts.email.address}`, publicKey: vapid.publicKey, privateKey: vapid.privateKey},
    };
    await Promise.all(
      subs.map(async s => {
        try {
          await this.sender.sendNotification({endpoint: s.endpoint, keys: {p256dh: s.p256dh, auth: s.auth}}, body, options);
          await this.db.update(pushSubscriptions).set({lastSuccessAt: new Date()}).where(eq(pushSubscriptions.id, s.id));
        } catch (e) {
          const status = (e as {statusCode?: number}).statusCode;
          if (status && GONE.has(status)) {
            await this.db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
            return;
          }
          this.log.warn(`push to ${new URL(s.endpoint).host} for ${userId} failed: ${errorMessage(e)}`);
        }
      }),
    );
    // iOS needs every push to show a notification, so there is nothing to retract later.
    return undefined;
  }
}
