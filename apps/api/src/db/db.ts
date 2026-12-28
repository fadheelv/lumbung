import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool, types } from "pg";
import * as path from "path";
import * as schema from "./schema";

// bigint (int8) arrives as a string by default. Money is validated as a safe integer everywhere,
// so reading it back as a JS number is exact.
types.setTypeParser(types.builtins.INT8, (v) => Number(v));

export type Db = NodePgDatabase<typeof schema>;
export type DbTx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export const DB = Symbol("DB");
export const POOL = Symbol("POOL");

export function createPool(url: string): Pool {
  const pool = new Pool({ connectionString: url, max: 10 });
  // Hosted databases drop idle connections when they go to sleep. Without a listener that would stop the whole process.
  pool.on("error", (err) => console.warn(`Koneksi database yang menganggur terputus: ${err.message}`));
  return pool;
}

export function createDb(pool: Pool): Db {
  return drizzle(pool, { schema });
}

export async function runMigrations(db: Db): Promise<void> {
  await migrate(db, { migrationsFolder: path.join(__dirname, "..", "..", "drizzle") });
}

/** Postgres unique_violation. */
export function isUniqueViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code === "23505" || e?.cause?.code === "23505";
}
