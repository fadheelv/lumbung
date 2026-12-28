import { NestFactory } from "@nestjs/core";
import { AppModule } from "../app.module";
import { loadEnv } from "../common/env";
import { DB, type Db } from "../db/db";
import { SyncService } from "../sync/sync.service";
import { refreshDemo } from "./refresh-demo";

/** Runs on every start of the container and does nothing unless DEMO_MODE is on. */
async function main() {
  if (!loadEnv().DEMO_MODE) return;
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  const result = await refreshDemo(app.get<Db>(DB), app.get(SyncService));
  console.log(result === "refreshed" ? "Data demo dibuat ulang" : "Data demo masih baru");
  await app.close();
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
