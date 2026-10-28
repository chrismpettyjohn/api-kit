import {boolean, index, integer, pgTable, primaryKey, text, timestamp, uuid} from 'drizzle-orm/pg-core';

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
  discordId: text('discord_id').unique(),
  username: text('username'),
  email: text('email').notNull().unique(),
  displayName: text('display_name').notNull(),
  avatar: text('avatar'),
  discordAppInstalled: boolean('discord_app_installed').notNull().default(false),
  discordDmEnabled: boolean('discord_dm_enabled').notNull().default(true),
  discordDmBlocked: boolean('discord_dm_blocked').notNull().default(false),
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
