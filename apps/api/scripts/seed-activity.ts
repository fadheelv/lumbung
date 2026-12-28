/** Two weeks of demo activity for local development only. Run after `db:seed`. */
import { NestFactory } from "@nestjs/core";
import { and, eq } from "drizzle-orm";
import { AppModule } from "../src/app.module";
import { DB, type Db } from "../src/db/db";
import { transactions } from "../src/db/schema";
import { createDemoActivity } from "../src/demo/demo-data";
import { SyncService } from "../src/sync/sync.service";

const COOP_ID = "01940000-0000-7000-8000-000000000001";

async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("seed-activity hanya untuk development.");
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  const db = app.get<Db>(DB);
  const [sale] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(and(eq(transactions.cooperativeId, COOP_ID), eq(transactions.type, "SALE")))
    .limit(1);
  if (sale) console.log("Koperasi contoh sudah punya penjualan, data dummy dilewati.");
  else console.log("Data dummy dibuat:", await createDemoActivity(db, app.get(SyncService), COOP_ID));
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
