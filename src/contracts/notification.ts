import {z} from 'zod';

export interface AppNotification {
  title: string;
  body: string;
  url?: string | null;
}

export interface UserNotification extends AppNotification {
  id: string;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationInbox {
  items: UserNotification[];
  unread: number;
}

export interface UnreadCount {
  count: number;
}

/** Whether this server can send Web Push, and the VAPID key browsers subscribe with. */
export interface PushSettings {
  available: boolean;
  publicKey: string | null;
}

export const PushSubscriptionInput = z.object({
  endpoint: z.string().url().startsWith('https://').max(2048),
  keys: z.object({p256dh: z.string().min(1).max(256), auth: z.string().min(1).max(256)}),
  userAgent: z.string().max(512).optional(),
});
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionInput>;

export const PushUnsubscribeInput = z.object({endpoint: z.string().max(2048)});
export type PushUnsubscribeInput = z.infer<typeof PushUnsubscribeInput>;

/** What the kit's service worker receives in each push. */
export interface PushPayload {
  id: string;
  title: string;
  body: string;
  url: string;
  unread: number;
}
