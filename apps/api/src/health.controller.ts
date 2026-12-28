import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { Public } from "./common/auth-user";
import { ENV, type Env } from "./common/env";
import { DB, type Db } from "./db/db";

@Controller("health")
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(ENV) private readonly env: Env,
  ) {}

  @Public()
  @Get()
  async check() {
    try {
      await this.db.execute(sql`SELECT 1`);
      return { status: "ok", demo: this.env.DEMO_MODE };
    } catch {
      throw new ServiceUnavailableException({ status: "db_unavailable" });
    }
  }
}
