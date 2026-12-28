/** Demo cooperative for local development only. */
import { NestFactory } from "@nestjs/core";
import { eq } from "drizzle-orm";
import { AppModule } from "../src/app.module";
import { DB, type Db } from "../src/db/db";
import { cooperatives } from "../src/db/schema";
import { createDemoCoop } from "../src/demo/demo-data";
import { SyncService } from "../src/sync/sync.service";

const COOP_ID = "01940000-0000-7000-8000-000000000001";

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  const db = app.get<Db>(DB);
  const [exists] = await db.select().from(cooperatives).where(eq(cooperatives.id, COOP_ID));
  if (exists) {
    console.log("Data contoh sudah ada, dilewati.");
  } else {
    await createDemoCoop(db, app.get(SyncService), COOP_ID);
    console.log("Data contoh dibuat. Login: kasir / bendahara / ketua");
  }
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
