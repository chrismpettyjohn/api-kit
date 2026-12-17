import type {Sql} from './migrator.js';

const V1_TABLES = `
    CREATE TABLE "password_tokens" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "token_hash" text NOT NULL UNIQUE,
      "expires_at" timestamp with time zone NOT NULL,
      "used_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX "password_tokens_user_idx" ON "password_tokens" ("user_id");

    CREATE TABLE "push_subscriptions" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "endpoint" text NOT NULL UNIQUE,
      "p256dh" text NOT NULL,
      "auth" text NOT NULL,
      "user_agent" text,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "last_success_at" timestamp with time zone
    );
    CREATE INDEX "push_subscriptions_user_idx" ON "push_subscriptions" ("user_id");
`;

/**
 * Creates every table the kit needs, matching `db/schema.ts`. Call it from a new app's first migration.
 * Apps that started on 0.x already have the older tables: call `migrateKitToV1` instead.
 */
export async function createKitTables(sql: Sql) {
  await sql.unsafe(`
    CREATE TABLE "users" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "email" text NOT NULL UNIQUE,
      "display_name" text NOT NULL,
      "password_hash" text,
      "email_verified_at" timestamp with time zone,
      "tokens_valid_after" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    );

    CREATE TABLE "notifications" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "title" text NOT NULL,
      "body" text NOT NULL,
      "url" text,
      "read_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX "notifications_user_created_idx" ON "notifications" ("user_id", "created_at");

    CREATE TABLE "notification_deliveries" (
      "notification_id" uuid NOT NULL REFERENCES "notifications"("id") ON DELETE CASCADE,
      "provider" text NOT NULL,
      "ref" text NOT NULL,
      PRIMARY KEY ("notification_id", "provider")
    );

    CREATE TABLE "bridges" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
      "token_hash" text NOT NULL UNIQUE,
      "hostname" text,
      "version" integer,
      "last_seen_at" timestamp with time zone,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL
    );
    CREATE INDEX "bridges_user_idx" ON "bridges" ("user_id");
    ${V1_TABLES}
  `);
}

export async function dropKitTables(sql: Sql) {
  await sql.unsafe(`
    DROP TABLE "push_subscriptions";
    DROP TABLE "password_tokens";
    DROP TABLE "bridges";
    DROP TABLE "notification_deliveries";
    DROP TABLE "notifications";
    DROP TABLE "users";
  `);
}

/**
 * The one migration an app made on api-kit 0.x adds to move to 1.x: drops Discord sign-in and DMs,
 * adds password sign-in and Web Push. Emails are lowercased (Discord's were already), and existing
 * users have no password until they use "Forgot password". Discord DM deliveries are forgotten.
 */
export async function migrateKitToV1(sql: Sql) {
  await sql.unsafe(`
    DELETE FROM "notification_deliveries" WHERE "provider" = 'discord';
    ALTER TABLE "users" DROP COLUMN "discord_id";
    ALTER TABLE "users" DROP COLUMN "username";
    ALTER TABLE "users" DROP COLUMN "avatar";
    ALTER TABLE "users" DROP COLUMN "discord_app_installed";
    ALTER TABLE "users" DROP COLUMN "discord_dm_enabled";
    ALTER TABLE "users" DROP COLUMN "discord_dm_blocked";
    ALTER TABLE "users" ADD COLUMN "password_hash" text;
    ALTER TABLE "users" ADD COLUMN "email_verified_at" timestamp with time zone;
    ALTER TABLE "users" ADD COLUMN "tokens_valid_after" timestamp with time zone;
    UPDATE "users" SET "email" = lower("email"), "email_verified_at" = "created_at";
    ${V1_TABLES}
  `);
}

/** Undoes `migrateKitToV1`. The Discord columns come back empty, so users must sign in with Discord again. */
export async function revertKitFromV1(sql: Sql) {
  await sql.unsafe(`
    DROP TABLE "push_subscriptions";
    DROP TABLE "password_tokens";
    ALTER TABLE "users" DROP COLUMN "tokens_valid_after";
    ALTER TABLE "users" DROP COLUMN "email_verified_at";
    ALTER TABLE "users" DROP COLUMN "password_hash";
    ALTER TABLE "users" ADD COLUMN "discord_id" text UNIQUE;
    ALTER TABLE "users" ADD COLUMN "username" text;
    ALTER TABLE "users" ADD COLUMN "avatar" text;
    ALTER TABLE "users" ADD COLUMN "discord_app_installed" boolean DEFAULT false NOT NULL;
    ALTER TABLE "users" ADD COLUMN "discord_dm_enabled" boolean DEFAULT true NOT NULL;
    ALTER TABLE "users" ADD COLUMN "discord_dm_blocked" boolean DEFAULT false NOT NULL;
  `);
}
