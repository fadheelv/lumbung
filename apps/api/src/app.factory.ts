import { ConsoleLogger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { NestFactory } from "@nestjs/core";
import helmet from "helmet";
import { AppModule } from "./app.module";
import { loadEnv } from "./common/env";

export async function createApp(opts: { logs?: boolean } = {}): Promise<NestExpressApplication> {
  const env = loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: opts.logs === false ? false : new ConsoleLogger({ json: env.NODE_ENV === "production" }),
  });
  app.set("trust proxy", env.TRUST_PROXY);
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGIN.split(",").map((s) => s.trim()) });
  app.useBodyParser("json", { limit: "1mb" });
  app.enableShutdownHooks();
  return app;
}
