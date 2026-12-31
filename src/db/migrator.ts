import postgres from 'postgres';
import {existsSync, readdirSync, writeFileSync} from 'node:fs';

export type Sql = postgres.TransactionSql;

export interface Migration {
  name: string;
  up(sql: Sql): Promise<unknown>;
  down(sql: Sql): Promise<unknown>;
}

export interface MigratorOptions {
  databaseUrl: string;
  /** Absolute path of the directory holding `NNNN_name.ts` files. */
  dir: string;
  /** Postgres advisory lock id. Use a distinct one per app sharing a server. */
  lockId: number;
  /** One-time adoption of a legacy drizzle-kit `drizzle.__drizzle_migrations` table. */
  adoptDrizzle?: boolean;
  /** Module path the generated migration template imports `Sql` from. Default `@ex-operato/api-kit`. */
  templateImport?: string;
}

export const MIGRATION_FILE = /^(\d{4})_\w+\.(ts|js)$/;

/** Plain-SQL, numbered, transactional migrations, guarded by an advisory lock. */
export class Migrator {
  constructor(private readonly opts: MigratorOptions) {}

  up(): Promise<string[]> {
    return this.withLock(async (sql, migrations) => {
      const done = new Set((await sql<{name: string}[]>`select name from schema_migrations`).map(r => r.name));
      const applied: string[] = [];
      for (const m of migrations) {
        if (done.has(m.name)) continue;
        await sql.begin(async tx => {
          await m.up(tx);
          await tx`insert into schema_migrations (name) values (${m.name})`;
        });
        applied.push(m.name);
      }
      return applied;
    });
  }

  revertLast(): Promise<string | null> {
    return this.withLock(async (sql, migrations) => {
      const [last] = await sql<{name: string}[]>`select name from schema_migrations order by name desc limit 1`;
      if (!last) return null;
      const m = migrations.find(x => x.name === last.name);
      if (!m) throw new Error(`${last.name} is applied but its file does not exist in ${this.opts.dir}`);
      await sql.begin(async tx => {
        await m.down(tx);
        await tx`delete from schema_migrations where name = ${m.name}`;
      });
      return m.name;
    });
  }

  create(rawName: string): string {
    const name = rawName.trim().toLowerCase().replace(/\W+/g, '_');
    if (!name) throw new Error('Migration name is required');
    const last = Math.max(-1, ...this.files().map(f => Number(MIGRATION_FILE.exec(f)?.[1] ?? -1)));
    const file = `${this.opts.dir}/${String(last + 1).padStart(4, '0')}_${name}.ts`;
    if (existsSync(file)) throw new Error(`${file} already exists`);
    writeFileSync(
      file,
      `import type {Sql} from '${this.opts.templateImport ?? '@ex-operato/api-kit'}';

export async function up(sql: Sql) {
  await sql.unsafe(\`\`);
}

export async function down(sql: Sql) {
  await sql.unsafe(\`\`);
}
`,
    );
    return file;
  }

  private files() {
    return readdirSync(this.opts.dir)
      .filter(f => MIGRATION_FILE.test(f) && !f.endsWith('.d.ts'))
      .sort();
  }

  private async load(): Promise<Migration[]> {
    return Promise.all(
      this.files().map(async f => {
        const m = (await import(`${this.opts.dir}/${f}`)) as Omit<Migration, 'name'>;
        return {name: f.replace(/\.(ts|js)$/, ''), up: m.up, down: m.down};
      }),
    );
  }

  private async adoptDrizzle(sql: postgres.Sql) {
    const [{found}] = await sql<{found: boolean}[]>`select to_regclass('drizzle.__drizzle_migrations') is not null as found`;
    if (!found) return;
    const [{count}] = await sql<{count: number}[]>`select count(*)::int as count from drizzle.__drizzle_migrations`;
    const names = (await this.load()).slice(0, count).map(m => ({name: m.name}));
    await sql.begin(async tx => {
      if (names.length > 0) await tx`insert into schema_migrations ${tx(names)} on conflict do nothing`;
      await tx`drop schema drizzle cascade`;
    });
  }

  private async withLock<T>(fn: (sql: postgres.Sql, migrations: Migration[]) => Promise<T>): Promise<T> {
    const sql = postgres(this.opts.databaseUrl, {max: 1, onnotice: () => {}});
    try {
      await sql`select pg_advisory_lock(${this.opts.lockId})`;
      await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
      if (this.opts.adoptDrizzle) await this.adoptDrizzle(sql);
      return await fn(sql, await this.load());
    } finally {
      await sql.end();
    }
  }
}

export interface MigrationCliOptions {
  /** Runs after `up`, even when nothing was applied, e.g. TimescaleDB setup. */
  afterUp?: () => Promise<void>;
}

/**
 * Tiny CLI: `up` | `revert` | `create <name>`. Wire it from one file:
 *   await runMigrationCli(migrator);   // bun src/db/migrate.cli.ts up
 */
export async function runMigrationCli(migrator: Migrator, argv: string[] = process.argv.slice(2), opts: MigrationCliOptions = {}): Promise<void> {
  const [cmd, ...rest] = argv;
  switch (cmd ?? 'up') {
    case 'up': {
      const applied = await migrator.up();
      for (const name of applied) console.log(`migrated ${name}`);
      await opts.afterUp?.();
      console.log(applied.length ? 'Migrations applied' : 'Already up to date');
      return;
    }
    case 'revert': {
      const name = await migrator.revertLast();
      console.log(name ? `reverted ${name}` : 'nothing to revert');
      return;
    }
    case 'create': {
      if (!rest.join(' ').trim()) throw new Error('usage: create <name>');
      console.log(`created ${migrator.create(rest.join(' '))}`);
      return;
    }
    default:
      throw new Error(`Unknown migration command "${cmd}" (expected up | revert | create <name>)`);
  }
}
