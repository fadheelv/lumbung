import { createDb, createPool, runMigrations } from "./db";
import { loadEnv } from "../common/env";

async function main() {
  const pool = createPool(loadEnv().DATABASE_URL);
  await runMigrations(createDb(pool));
  await pool.end();
  console.log("Migrasi selesai");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
