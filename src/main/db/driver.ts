import fs from 'node:fs';
import path from 'node:path';
import initSqlJs, { type Database as SqlJsDatabase, type SqlJsStatic } from 'sql.js';

export type SqlValue = string | number | null | Uint8Array;

export interface IDatabase {
  readonly driverName: 'sqlite-wasm' | 'postgres';
  exec(sql: string): Promise<void>;
  run(sql: string, params?: SqlValue[]): Promise<{ changes: number }>;
  get<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, params?: SqlValue[]): Promise<T[]>;
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  flush(): Promise<void>;
  close(): Promise<void>;
}

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

function resolveWasmPath(file: string): string {
  const candidates: string[] = [];
  if (typeof process.resourcesPath === 'string' && process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'dist-electron', file));
  }
  candidates.push(
    path.join(__dirname, file),
    path.join(process.cwd(), 'dist-electron', file),
    path.join(process.cwd(), 'node_modules', 'sql.js', 'dist', file)
  );
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return candidates[candidates.length - 1];
}

async function getSqlJs(): Promise<SqlJsStatic> {
  if (!sqlJsPromise) {
    sqlJsPromise = initSqlJs({
      locateFile: (file) => resolveWasmPath(file),
    });
  }
  return sqlJsPromise;
}

export class SqliteWasmDriver implements IDatabase {
  readonly driverName = 'sqlite-wasm' as const;
  private readonly db: SqlJsDatabase;
  private readonly filePath: string | null;
  private dirty = false;
  private inTx = false;

  private constructor(db: SqlJsDatabase, filePath: string | null) {
    this.db = db;
    this.filePath = filePath;
  }

  static async open(filePath?: string): Promise<SqliteWasmDriver> {
    const SQL = await getSqlJs();
    let db: SqlJsDatabase;
    if (filePath && fs.existsSync(filePath)) {
      const buffer = fs.readFileSync(filePath);
      db = new SQL.Database(buffer);
    } else {
      db = new SQL.Database();
    }
    if (filePath) {
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
    }
    db.run('PRAGMA foreign_keys = ON;');
    return new SqliteWasmDriver(db, filePath || null);
  }

  async exec(sql: string): Promise<void> {
    this.db.run(sql);
    this.dirty = true;
    if (!this.inTx) {
      this.persistNow();
    }
  }

  async run(sql: string, params: SqlValue[] = []): Promise<{ changes: number }> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      stmt.step();
    } finally {
      stmt.free();
    }
    const changes = this.db.getRowsModified();
    this.dirty = true;
    if (!this.inTx) {
      this.persistNow();
    }
    return { changes };
  }

  async get<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T | undefined> {
    const stmt = this.db.prepare(sql);
    try {
      stmt.bind(params);
      if (stmt.step()) {
        return stmt.getAsObject() as T;
      }
      return undefined;
    } finally {
      stmt.free();
    }
  }

  async all<T = Record<string, unknown>>(sql: string, params: SqlValue[] = []): Promise<T[]> {
    const stmt = this.db.prepare(sql);
    const rows: T[] = [];
    try {
      stmt.bind(params);
      while (stmt.step()) {
        rows.push(stmt.getAsObject() as T);
      }
      return rows;
    } finally {
      stmt.free();
    }
  }

  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    const wasInTx = this.inTx;
    if (!wasInTx) {
      this.db.run('BEGIN IMMEDIATE;');
      this.inTx = true;
    }
    try {
      const result = await fn();
      if (!wasInTx) {
        this.db.run('COMMIT;');
        this.inTx = false;
        this.persistNow();
      }
      return result;
    } catch (err) {
      if (!wasInTx) {
        try {
          this.db.run('ROLLBACK;');
        } catch {
          // ignore rollback error
        }
        this.inTx = false;
      }
      throw err;
    }
  }

  private persistNow(): void {
    if (!this.filePath || !this.dirty) return;
    const data = this.db.export();
    const tmpPath = `${this.filePath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(data));
    fs.renameSync(tmpPath, this.filePath);
    this.dirty = false;
  }

  async flush(): Promise<void> {
    this.persistNow();
  }

  async close(): Promise<void> {
    this.persistNow();
    this.db.close();
  }
}
