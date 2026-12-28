import { DEMO_PASSWORD } from "@lumbung/shared";
import { sql } from "drizzle-orm";
import { createServer } from "node:http";
import request from "supertest";
import { createDb, createPool } from "../src/db/db";
import { cooperatives } from "../src/db/schema";

const KEYS = ["DEMO_MODE", "CLIENT_IP_HEADER"] as const;
const before = KEYS.map((k) => [k, process.env[k]] as const);
const pool = createPool(process.env.DATABASE_URL!);
const db = createDb(pool);

/** A separate copy of the module, like a second running copy of the function. */
function copy() {
  let mod!: typeof import("../src/demo/serverless");
  jest.isolateModules(() => {
    mod = require("../src/demo/serverless");
  });
  return { api: () => request(createServer(mod.handler)), stop: mod.stop };
}
let copies: ReturnType<typeof copy>[];

beforeAll(async () => {
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  copies = [copy(), copy()];
});
afterAll(async () => {
  for (const c of copies) await c.stop();
  await pool.end();
  for (const [k, v] of before) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

describe("the demo as a function", () => {
  it("sets up an empty database once when two copies start together", async () => {
    const answers = await Promise.all([...copies, ...copies].map((c) => c.api().get("/api/health")));
    for (const a of answers) expect([a.status, a.body]).toEqual([200, { status: "ok", demo: true }]);
    expect(await db.select().from(cooperatives)).toHaveLength(1);
  });

  it("signs in and reads the ledger under /api", async () => {
    const { api } = copies[0]!;
    const res = await api().post("/api/auth/login").send({ username: "bendahara", password: DEMO_PASSWORD }).expect(200);
    await api().get("/api/products").set("Authorization", `Bearer ${res.body.accessToken}`).expect(200);
    await api().get("/api/products").expect(401);
  });
});
