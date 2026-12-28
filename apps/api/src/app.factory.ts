import { ConsoleLogger } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { NestFactory } from "@nestjs/core";
import type { NextFunction, Request, Response } from "express";
import helmet from "helmet";
import { isIP } from "node:net";
import { AppModule } from "./app.module";
import { loadEnv } from "./common/env";

export async function createApp(opts: { logs?: boolean; apiPrefix?: boolean } = {}): Promise<NestExpressApplication> {
  const env = loadEnv();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bodyParser: false,
    logger: opts.logs === false ? false : new ConsoleLogger({ json: env.NODE_ENV === "production" }),
  });
  app.set("trust proxy", env.TRUST_PROXY);
  if (env.CLIENT_IP_HEADER) {
    const header = env.CLIENT_IP_HEADER;
    app.use((req: Request, _res: Response, next: NextFunction) => {
      const ip = req.headers[header];
      if (typeof ip === "string" && isIP(ip)) Object.defineProperty(req, "ip", { value: ip, configurable: true });
      next();
    });
  }
  app.use(helmet());
  app.enableCors({ origin: env.CORS_ORIGIN.split(",").map((s) => s.trim()) });
  app.useBodyParser("json", { limit: "1mb" });
  if (env.WEB_DIR || opts.apiPrefix) app.setGlobalPrefix("api");
  if (env.WEB_DIR) {
    app.useStaticAssets(env.WEB_DIR, {
      // Only files with a hash in their name may be kept. An old service worker would hold phones on an old version.
      setHeaders: (res, path) => res.setHeader("Cache-Control", /[\\/]assets[\\/]/.test(path) ? "public, max-age=31536000, immutable" : "no-cache"),
    });
  }
  app.enableShutdownHooks();
  return app;
}
