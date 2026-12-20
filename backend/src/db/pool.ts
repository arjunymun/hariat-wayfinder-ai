import { PGlite } from "@electric-sql/pglite";
import pg from "pg";
import fs from "node:fs";
import path from "node:path";
import { getConfig } from "../config/env.js";

const { Pool } = pg;

export interface QueryResultRow {
  [column: string]: unknown;
}

export interface DbQueryResult<T extends QueryResultRow = QueryResultRow> {
  rows: T[];
  rowCount: number;
}

export type DbMode = "postgres" | "pglite-local";

export interface DbClient {
  mode: DbMode;
  query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params?: unknown[],
  ): Promise<DbQueryResult<T>>;
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

let activeClient: DbClient | null = null;

export async function getDb(): Promise<DbClient> {
  if (activeClient) return activeClient;

  const cfg = getConfig();
  const usePostgres =
    cfg.DB_MODE === "postgres" ||
    (cfg.DB_MODE === "auto" && Boolean(cfg.DATABASE_URL && cfg.DATABASE_URL.trim().length > 0));

  if (usePostgres) {
    if (!cfg.DATABASE_URL) {
      throw new Error("DB_MODE=postgres requires DATABASE_URL to be set.");
    }
    const pool = new Pool({
      connectionString: cfg.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      ssl: cfg.DATABASE_URL.includes("sslmode=require") || cfg.DATABASE_URL.includes("neon.tech") || cfg.DATABASE_URL.includes("supabase")
        ? { rejectUnauthorized: true }
        : undefined,
    });

    activeClient = {
      mode: "postgres",
      async query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
        const res = await pool.query(text, params);
        return { rows: res.rows as T[], rowCount: res.rowCount ?? res.rows.length };
      },
      async exec(sql: string) {
        await pool.query(sql);
      },
      async close() {
        await pool.end();
        activeClient = null;
      },
    };
    return activeClient;
  }

  // Zero-setup embedded PostgreSQL-compatible PGlite for local dev & tests
  const isMemory = cfg.NODE_ENV === "test" && cfg.PGLITE_DATA_DIR === "memory://";
  let pglite: PGlite;
  if (isMemory) {
    pglite = new PGlite();
  } else {
    const dataDir = path.resolve(process.cwd(), cfg.PGLITE_DATA_DIR);
    fs.mkdirSync(dataDir, { recursive: true });
    pglite = new PGlite(dataDir);
  }
  await pglite.waitReady;

  activeClient = {
    mode: "pglite-local",
    async query<T extends QueryResultRow = QueryResultRow>(text: string, params: unknown[] = []) {
      const res = await pglite.query<T>(text, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    },
    async exec(sql: string) {
      await pglite.exec(sql);
    },
    async close() {
      await pglite.close();
      activeClient = null;
    },
  };
  return activeClient;
}

export async function closeDb(): Promise<void> {
  if (activeClient) {
    await activeClient.close();
    activeClient = null;
  }
}

export function setDbForTests(client: DbClient | null): void {
  activeClient = client;
}
