import {createKitTables, dropKitTables, type Sql} from '../../../src/index.js';

export async function up(sql: Sql) {
  await createKitTables(sql);
  await sql.unsafe(`CREATE TABLE "homes" ("id" uuid PRIMARY KEY DEFAULT gen_random_uuid(), "owner_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE, "name" text NOT NULL);`);
}

export async function down(sql: Sql) {
  await sql.unsafe(`DROP TABLE "homes";`);
  await dropKitTables(sql);
}
