import { Global, Inject, Module, type OnModuleDestroy } from "@nestjs/common";
import type { Pool } from "pg";
import { ENV, type Env } from "../common/env";
import { createDb, createPool, DB, POOL } from "./db";

@Global()
@Module({
  providers: [
    { provide: POOL, inject: [ENV], useFactory: (env: Env) => createPool(env.DATABASE_URL) },
    { provide: DB, inject: [POOL], useFactory: (pool: Pool) => createDb(pool) },
  ],
  exports: [DB, POOL],
})
export class DbModule implements OnModuleDestroy {
  constructor(@Inject(POOL) private readonly pool: Pool) {}
  async onModuleDestroy() {
    await this.pool.end();
  }
}
