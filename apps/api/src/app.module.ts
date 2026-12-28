import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { ThrottlerGuard, ThrottlerModule } from "@nestjs/throttler";
import { AuthModule } from "./auth/auth.module";
import { CatalogModule } from "./catalog/catalog.module";
import { ENV, EnvModule, type Env } from "./common/env";
import { rateLimitOptions } from "./common/rate-limit";
import { DbModule } from "./db/db.module";
import { HealthController } from "./health.controller";
import { ReportsModule } from "./reports/reports.module";
import { SyncModule } from "./sync/sync.module";

@Module({
  imports: [
    EnvModule,
    DbModule,
    ThrottlerModule.forRootAsync({
      inject: [ENV, JwtService],
      useFactory: (env: Env, jwt: JwtService) => rateLimitOptions(env, jwt),
    }),
    AuthModule,
    SyncModule,
    CatalogModule,
    ReportsModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: ThrottlerGuard }],
})
export class AppModule {}
