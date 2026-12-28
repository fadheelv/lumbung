import { uuidv7 } from "@lumbung/shared";
import { ne, sql } from "drizzle-orm";
import type { Db } from "../db/db";
import { cooperatives } from "../db/schema";
import type { SyncService } from "../sync/sync.service";
import { createDemoActivity, createDemoCoop, DEMO_COOP } from "./demo-data";

const MAX_AGE_MS = 24 * 3600_000;

/**
 * Starts the public demo over once a day, so its two weeks of sales end today and what visitors typed is gone.
 * The new cooperative has a new id: a returning browser is asked to sign in again and drops its old copy.
 *
 * This empties the database, so it refuses to touch one that holds any other cooperative.
 */
export async function refreshDemo(db: Db, sync: SyncService, now = Date.now()): Promise<"kept" | "refreshed"> {
  const [real] = await db.select({ id: cooperatives.id }).from(cooperatives).where(ne(cooperatives.name, DEMO_COOP)).limit(1);
  if (real) throw new Error("DEMO_MODE menyala, tapi database ini berisi koperasi lain. Tidak ada yang dihapus. Matikan DEMO_MODE.");
  const [demo] = await db.select({ createdAt: cooperatives.createdAt }).from(cooperatives).limit(1);
  if (demo && now - demo.createdAt.getTime() < MAX_AGE_MS) return "kept";

  await db.execute(sql`TRUNCATE cooperatives CASCADE`);
  const coopId = uuidv7();
  await createDemoCoop(db, sync, coopId);
  await createDemoActivity(db, sync, coopId);
  // Written last: a start that was cut short looks old and is done again next time.
  await db.execute(sql`UPDATE cooperatives SET created_at = now() WHERE id = ${coopId}`);
  return "refreshed";
}
