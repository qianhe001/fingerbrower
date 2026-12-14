import type { IDatabase, SqlValue } from './driver';

interface PgPoolLike {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
  connect(): Promise<{
    query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
    release(): void;
  }>;
  end(): Promise<void>;
}

/**
 * PostgreSQL enterprise database adapter.
 * Activated when DB_DRIVER=postgres and DATABASE_URL is configured (with `pg` installed).
 */
export class PostgresDriver implements IDatabase {
  readonly driverName = 'postgres' as const;
  private readonly pool: PgPoolLike;

  private constructor(pool: PgPoolLike) {
    this.pool = pool;
  }

  static async open(connectionString: string): Promise<PostgresDriver> {
    // Dynamic import avoids bundling/requiring `pg` when running in embedded SQLite mode.
    const modName = 'pg';
    const pgMod = (await import(/* @vite-ignore */ modName)) as unknown as {
      Pool: new (opts: { connectionString: string }) => PgPoolLike;
    };
    const pool = new pgMod.Pool({ connectionString });
    await pool.query('SELECT 1');
    return new PostgresDriver(pool);
  }

  private static convertPlaceholders(sql: string): string {
    let idx = 0;
    return sql.replace(/\?/g, () => `$${++idx}`);
  }

  async exec(sql: string): Promise<void> {
    await this.pool.query(sql);
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    const res = await this.pool.query(PostgresDriver.convertPlaceholders(sql), params);
    return { changes: res.rowCount ?? 0 };
  }

  async get<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T | undefined> {
    const res = await this.pool.query(PostgresDriver.convertPlaceholders(sql), params);
    return res.rows[0] as T | undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    const res = await this.pool.query(PostgresDriver.convertPlaceholders(sql), params);
    return res.rows as T[];
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn();
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async flush(): Promise<void> {
    // PostgreSQL persists on commit
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
