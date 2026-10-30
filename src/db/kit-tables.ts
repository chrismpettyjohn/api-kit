import type {Sql} from './migrator.js';

/**
 * Creates every table the kit needs, matching `db/schema.ts`. Call it from a new app's first migration.
 * Existing apps already have these tables and should not call it.
 */
export async function createKitTables(sql: Sql) {
  await sql.unsafe(`
    CREATE TABLE "users" (
      "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
      "discord_id" text UNIQUE,
      "username" text,
      "email" text NOT NULL UNIQUE,
      "display_name" text NOT NULL,
      "avatar" text,
      "discord_app_installed" boolean DEFAULT false NOT NULL,
      "discord_dm_enabled" boolean DEFAULT true NOT NULL,
      "discord_dm_blocked" boolean DEFAULT false NOT NULL,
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
  `);
}

export async function dropKitTables(sql: Sql) {
  await sql.unsafe(`
    DROP TABLE "bridges";
    DROP TABLE "notification_deliveries";
    DROP TABLE "notifications";
    DROP TABLE "users";
  `);
}
