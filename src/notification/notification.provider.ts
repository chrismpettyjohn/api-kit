import type {UserNotification} from '../contracts/notification.js';

/** A delivery channel beyond the in-app inbox (Discord DM, push, email, ...). */
export interface NotificationProvider {
  /** Stable id, stored with each delivery. */
  readonly name: string;
  /** Deliver; return an opaque ref if the delivery can later be retracted. */
  send(userId: string, notification: UserNotification): Promise<string | undefined>;
  /** Undo a delivery (called when the notification is read in-app). */
  retract(ref: string): Promise<void>;
}

export const NOTIFICATION_PROVIDERS = Symbol('NOTIFICATION_PROVIDERS');
