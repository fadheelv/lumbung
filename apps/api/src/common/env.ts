import { Global, Module } from "@nestjs/common";
import { z } from "zod";

const EnvSchema = z.object({
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(16, "JWT_SECRET minimal 16 karakter"),
  PORT: z.coerce.number().int().default(3000),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  /** Number of reverse proxies in front of the API (0 = none). Needed so req.ip is the phone, not the proxy. */
  TRUST_PROXY: z.coerce.number().int().min(0).default(0),
  /** Requests per minute per signed-in user (per IP for anonymous requests). */
  API_RATE_LIMIT: z.coerce.number().int().positive().default(300),
  /**
   * Header in which the host's edge puts the visitor's IP (e.g. cf-connecting-ip), for hosts that do not document
   * how many proxies they use. Only safe where every request passes that edge; otherwise a client can fake it.
   */
  CLIENT_IP_HEADER: z.string().toLowerCase().optional(),
  /** Folder with the built web app. When set, this server serves it at / and answers the API under /api. */
  WEB_DIR: z.string().optional(),
  /** Public demo: fictional data that starts over every day. Never on a database with a real cooperative. */
  DEMO_MODE: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  NODE_ENV: z.string().default("development"),
});
export type Env = z.infer<typeof EnvSchema>;
export const ENV = Symbol("ENV");

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    throw new Error(`Konfigurasi tidak valid: ${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`);
  }
  return parsed.data;
}

@Global()
@Module({ providers: [{ provide: ENV, useFactory: () => loadEnv() }], exports: [ENV] })
export class EnvModule {}
