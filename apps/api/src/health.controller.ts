import { Controller, Get, Inject, ServiceUnavailableException } from "@nestjs/common";
import { sql } from "drizzle-orm";
import { Public } from "./common/auth-user";
import { DB, type Db } from "./db/db";

@Controller("health")
export class HealthController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Public()
  @Get()
  async check() {
    try {
      await this.db.execute(sql`SELECT 1`);
      return { status: "ok" };
    } catch {
      throw new ServiceUnavailableException({ status: "db_unavailable" });
    }
  }
}
