import {index, integer, pgTable, primaryKey, text, timestamp, uuid} from 'drizzle-orm/pg-core';

const at = (name: string) => timestamp(name, {withTimezone: true});

/**
 * Columns the kit reads and writes on `users`. Apps extend the table with their own columns:
 *
 *   export const users = pgTable('users', {...userColumns(), goveeApiKeyEnc: text('govee_api_key_enc')});
 *
 * Extra columns must be nullable or have defaults, because the kit inserts users.
 */
export const userColumns = () => ({
  id: uuid('id').primaryKey().defaultRandom(),
  /** Always stored lowercased. */
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  /** Null until the user sets one (e.g. accounts moved over from Discord sign-in). */
  passwordHash: text('password_hash'),
  emailVerifiedAt: at('email_verified_at'),
  /** Tokens issued before this are refused (set on password change). */
  tokensValidAfter: at('tokens_valid_after'),
  createdAt: at('created_at').notNull().defaultNow(),
});

export const users = pgTable('users', userColumns());

export const notifications = pgTable(
  'notifications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    title: text('title').notNull(),
    body: text('body').notNull(),
    url: text('url'),
    readAt: at('read_at'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  t => [index('notifications_user_created_idx').on(t.userId, t.createdAt)],
);

export const notificationDeliveries = pgTable(
  'notification_deliveries',
  {
    notificationId: uuid('notification_id')
      .notNull()
      .references(() => notifications.id, {onDelete: 'cascade'}),
    provider: text('provider').notNull(),
    ref: text('ref').notNull(),
  },
  t => [primaryKey({columns: [t.notificationId, t.provider]})],
);

const userRef = () =>
  uuid('user_id')
    .notNull()
    .references(() => users.id, {onDelete: 'cascade'});

/** One-time links for setting or resetting a password. Only a SHA-256 of the token is stored. */
export const passwordTokens = pgTable(
  'password_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: userRef(),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: at('expires_at').notNull(),
    usedAt: at('used_at'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  t => [index('password_tokens_user_idx').on(t.userId)],
);

/** A browser's Web Push subscription. One user can have many (one per device). */
export const pushSubscriptions = pgTable(
  'push_subscriptions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: userRef(),
    endpoint: text('endpoint').notNull().unique(),
    p256dh: text('p256dh').notNull(),
    auth: text('auth').notNull(),
    userAgent: text('user_agent'),
    createdAt: at('created_at').notNull().defaultNow(),
    lastSuccessAt: at('last_success_at'),
  },
  t => [index('push_subscriptions_user_idx').on(t.userId)],
);

export const bridges = pgTable(
  'bridges',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, {onDelete: 'cascade'}),
    tokenHash: text('token_hash').notNull().unique(),
    hostname: text('hostname'),
    version: integer('version'),
    lastSeenAt: at('last_seen_at'),
    createdAt: at('created_at').notNull().defaultNow(),
  },
  t => [index('bridges_user_idx').on(t.userId)],
);

export type UserRecord = typeof users.$inferSelect;
export type BridgeRecord = typeof bridges.$inferSelect;
