import postgres from 'postgres';
import type {Migrator} from './migrator.js';
import {type DynamicModule, Global, Module} from '@nestjs/common';
import {drizzle, type PostgresJsDatabase} from 'drizzle-orm/postgres-js';

/** Injection token for the app's drizzle instance: `@Inject(DB) private db: Db`. */
export const DB = Symbol('DB');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type KitDb = PostgresJsDatabase<any>;
export type KitTx = Parameters<Parameters<KitDb['transaction']>[0]>[0];

export interface DatabaseModuleOptions<TSchema extends Record<string, unknown>> {
  url: string;
  schema: TSchema;
  /** Applied on startup before the connection is handed out. */
  migrator?: Migrator;
  /** Runs after migrations, e.g. TimescaleDB setup. */
  afterMigrate?: (db: PostgresJsDatabase<TSchema>) => Promise<void>;
}

@Global()
@Module({})
export class DatabaseModule {
  static forRoot<TSchema extends Record<string, unknown>>(opts: DatabaseModuleOptions<TSchema>): DynamicModule {
    return {
      module: DatabaseModule,
      providers: [
        {
          provide: DB,
          useFactory: async () => {
            const db = drizzle(postgres(opts.url, {onnotice: () => {}}), {schema: opts.schema});
            if (opts.migrator) for (const name of await opts.migrator.up()) console.log(`migrated ${name}`);
            await opts.afterMigrate?.(db);
            return db;
          },
        },
      ],
      exports: [DB],
    };
  }
}
