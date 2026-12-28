import type { NestExpressApplication } from "@nestjs/platform-express";
import { attachDatabasePool } from "@vercel/functions";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Pool } from "pg";
import { createApp } from "../app.factory";
import { DB, POOL, runMigrations, type Db } from "../db/db";
import { SyncService } from "../sync/sync.service";
import { refreshDemo } from "./refresh-demo";

const CHECK_EVERY_MS = 10 * 60_000;
const LOCK = "lumbung-demo";

/**
 * The public demo as a Vercel function. The web app is served by Vercel itself; this answers /api.
 *
 * For the demo only: login limits are counted in memory, so each running copy of the function counts on its own.
 * A real cooperative needs the single long-running server from main.ts.
 */
Object.assign(process.env, { DEMO_MODE: "true" });
// Vercel overwrites this header, so a visitor cannot fake it.
process.env.CLIENT_IP_HEADER ??= "x-forwarded-for";

let app: Promise<NestExpressApplication> | undefined;
let prepared: Promise<void> | undefined;
let preparedAt = 0;

async function start(): Promise<NestExpressApplication> {
  const created = await createApp({ apiPrefix: true, logs: process.env.NODE_ENV !== "test" });
  // Close idle connections before the function is suspended; the database would drop them meanwhile.
  attachDatabasePool(created.get<Pool>(POOL));
  await created.init();
  return created;
}

/** Migrations and the daily fresh start, one copy of the function at a time. */
async function prepare(from: NestExpressApplication): Promise<void> {
  const db = from.get<Db>(DB);
  const holder = await from.get<Pool>(POOL).connect();
  let failed: Error | undefined;
  try {
    await holder.query("SELECT pg_advisory_lock(hashtextextended($1, 0))", [LOCK]);
    await runMigrations(db);
    await refreshDemo(db, from.get(SyncService));
    await holder.query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [LOCK]);
  } catch (err) {
    failed = err as Error;
    throw err;
  } finally {
    // After an error the connection is closed instead of reused, which also lets go of the lock.
    holder.release(failed);
  }
}

async function ready(): Promise<NestExpressApplication> {
  app ??= start();
  const running = await app.catch((err) => {
    app = undefined;
    throw err;
  });
  if (!prepared || Date.now() - preparedAt > CHECK_EVERY_MS) {
    preparedAt = Date.now();
    prepared = prepare(running);
  }
  await prepared.catch((err) => {
    prepared = undefined;
    throw err;
  });
  return running;
}

export async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  try {
    (await ready()).getHttpAdapter().getInstance()(req, res);
  } catch (err) {
    console.error(err);
    res.statusCode = 503;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ status: "unavailable" }));
  }
}

/** For tests. */
export async function stop(): Promise<void> {
  await (await app)?.close();
  app = prepared = undefined;
}
