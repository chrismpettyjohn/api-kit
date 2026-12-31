import {DB, type KitDb} from '../db/database.module.js';
import {errorMessage} from '../contracts/error.js';
import {notificationDeliveries, notifications} from '../db/schema.js';
import {and, count, desc, eq, inArray, isNull, sql, type SQLWrapper} from 'drizzle-orm';
import {RealtimeService} from '../realtime/realtime.service.js';
import {Inject, Injectable, Logger, NotFoundException, Optional} from '@nestjs/common';
import {NOTIFICATION_PROVIDERS, type NotificationProvider} from './notification.provider.js';
import type {AppNotification, NotificationInbox, UnreadCount, UserNotification} from '../contracts/notification.js';

const INBOX_LIMIT = 100;

const cols = {
  id: notifications.id,
  title: notifications.title,
  body: notifications.body,
  url: notifications.url,
  readAt: notifications.readAt,
  createdAt: notifications.createdAt,
};
type Delivery = Pick<typeof notificationDeliveries.$inferSelect, 'provider' | 'ref'>;
type Row = Pick<typeof notifications.$inferSelect, keyof typeof cols>;

const toNotification = (r: Row): UserNotification => ({
  id: r.id,
  title: r.title,
  body: r.body,
  url: r.url,
  readAt: r.readAt?.toISOString() ?? null,
  createdAt: r.createdAt.toISOString(),
});

/** `DISABLE_NOTIFICATIONS=true` keeps notifications in the inbox but skips every delivery provider (e.g. Web Push). */
const deliveryDisabled = () => process.env.DISABLE_NOTIFICATIONS === 'true';

const ownedBy = (userId: string) => eq(notifications.userId, userId);
const unreadFor = (userId: string) => and(ownedBy(userId), isNull(notifications.readAt));

@Injectable()
export class NotificationService {
  private readonly log = new Logger(NotificationService.name);
  private readonly byName: Map<string, NotificationProvider>;

  constructor(
    @Inject(DB) private db: KitDb,
    @Inject(NOTIFICATION_PROVIDERS) private providers: NotificationProvider[],
    @Optional() private realtime?: RealtimeService,
  ) {
    this.byName = new Map(providers.map(p => [p.name, p]));
    if (deliveryDisabled()) this.log.warn('DISABLE_NOTIFICATIONS=true: notifications go to the inbox only');
  }

  /** Stores the notification in the inbox, then fans out to every provider unless `DISABLE_NOTIFICATIONS=true`. Provider failures are logged, never thrown. */
  async notify(userId: string, input: AppNotification): Promise<UserNotification> {
    const [row] = await this.db
      .insert(notifications)
      .values({userId, title: input.title, body: input.body, url: input.url ?? null})
      .returning(cols);
    const notification = toNotification(row!);
    this.changed(userId);
    if (deliveryDisabled()) return notification;
    await Promise.all(this.providers.map(p => this.deliver(p, userId, notification)));
    return notification;
  }

  async inbox(userId: string): Promise<NotificationInbox> {
    const [items, unread] = await Promise.all([
      this.db.select(cols).from(notifications).where(ownedBy(userId)).orderBy(desc(notifications.createdAt)).limit(INBOX_LIMIT),
      this.unreadCount(userId),
    ]);
    return {items: items.map(toNotification), unread: unread.count};
  }

  async unreadCount(userId: string): Promise<UnreadCount> {
    const [row] = await this.db.select({count: count()}).from(notifications).where(unreadFor(userId));
    return {count: row?.count ?? 0};
  }

  async markRead(userId: string, id: string): Promise<void> {
    const [found] = await this.db
      .update(notifications)
      .set({readAt: sql`coalesce(${notifications.readAt}, now())`})
      .where(and(ownedBy(userId), eq(notifications.id, id)))
      .returning({id: notifications.id});
    if (!found) throw new NotFoundException('Notification not found');
    this.changed(userId);
    void this.retract([id]);
  }

  async markAllRead(userId: string): Promise<void> {
    const read = await this.db.update(notifications).set({readAt: new Date()}).where(unreadFor(userId)).returning({id: notifications.id});
    if (read.length) this.changed(userId);
    void this.retract(read.map(r => r.id));
  }

  /** Deletes the user's whole inbox, and withdraws anything still showing. */
  async clear(userId: string): Promise<void> {
    const mine = this.db.select({id: notifications.id}).from(notifications).where(ownedBy(userId));
    const deliveries = await this.takeDeliveries(mine);
    await this.db.delete(notifications).where(ownedBy(userId));
    this.changed(userId);
    void this.withdraw(deliveries);
  }

  private changed(userId: string) {
    this.realtime?.notify(userId, {type: 'notifications'});
  }

  private async deliver(provider: NotificationProvider, userId: string, n: UserNotification) {
    try {
      const ref = await provider.send(userId, n);
      if (ref) await this.db.insert(notificationDeliveries).values({notificationId: n.id, provider: provider.name, ref});
    } catch (e) {
      this.log.error(`${provider.name} delivery failed for ${userId}: ${errorMessage(e)}`);
    }
  }

  private async retract(notificationIds: string[]) {
    if (!notificationIds.length) return;
    await this.withdraw(await this.takeDeliveries(notificationIds));
  }

  private takeDeliveries(notificationIds: string[] | SQLWrapper): Promise<Delivery[]> {
    return this.db
      .delete(notificationDeliveries)
      .where(inArray(notificationDeliveries.notificationId, notificationIds))
      .returning({provider: notificationDeliveries.provider, ref: notificationDeliveries.ref});
  }

  private async withdraw(deliveries: Delivery[]) {
    for (const d of deliveries) {
      await this.byName
        .get(d.provider)
        ?.retract?.(d.ref)
        .catch((e: unknown) => this.log.warn(`${d.provider} retract failed: ${errorMessage(e)}`));
    }
  }
}
