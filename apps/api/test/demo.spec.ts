import type { INestApplication } from "@nestjs/common";
import { DEMO_PASSWORD, uuidv7 } from "@lumbung/shared";
import { sql } from "drizzle-orm";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { DB, type Db } from "../src/db/db";
import { cooperatives } from "../src/db/schema";
import { refreshDemo } from "../src/demo/refresh-demo";
import { SyncService } from "../src/sync/sync.service";
import { resetDatabase, startApp } from "./helpers";

const KEYS = ["DEMO_MODE", "WEB_DIR", "CLIENT_IP_HEADER"] as const;
const before = KEYS.map((k) => [k, process.env[k]] as const);
let app: INestApplication;
let db: Db;
let sync: SyncService;
const api = () => request(app.getHttpServer());
const coops = async () => (await db.select().from(cooperatives)).map((c) => c.id);

beforeAll(async () => {
  await resetDatabase();
  const web = mkdtempSync(join(tmpdir(), "lumbung-web-"));
  mkdirSync(join(web, "assets"));
  writeFileSync(join(web, "index.html"), "<title>Lumbung</title>");
  writeFileSync(join(web, "assets", "app-1a2b.js"), "1");
  Object.assign(process.env, { DEMO_MODE: "true", WEB_DIR: web, CLIENT_IP_HEADER: "cf-connecting-ip" });
  app = await startApp();
  db = app.get<Db>(DB);
  sync = app.get(SyncService);
});
afterAll(async () => {
  await app.close();
  for (const [k, v] of before) if (v === undefined) delete process.env[k]; else process.env[k] = v;
});

describe("one server for web and API", () => {
  it("serves the page at / and the API under /api, and only keeps hashed files", async () => {
    const page = await api().get("/").expect(200);
    expect(page.text).toContain("Lumbung");
    expect(page.headers["cache-control"]).toBe("no-cache");
    expect((await api().get("/assets/app-1a2b.js").expect(200)).headers["cache-control"]).toContain("immutable");
    expect((await api().get("/api/health").expect(200)).body).toEqual({ status: "ok", demo: true });
    await api().get("/api/products").expect(401);
  });
});

describe("public demo", () => {
  it("fills an empty database, leaves a fresh one alone and starts an old one over", async () => {
    expect(await refreshDemo(db, sync)).toBe("refreshed");
    const [first] = await coops();
    expect(await refreshDemo(db, sync)).toBe("kept");
    expect(await coops()).toEqual([first]);
    expect(await refreshDemo(db, sync, Date.now() + 25 * 3600_000)).toBe("refreshed");
    const after = await coops();
    expect(after).toHaveLength(1);
    expect(after[0]).not.toBe(first);
  });

  it("puts the ledger guard back after moving the arrival times", async () => {
    await expect(db.execute(sql`UPDATE transactions SET total = 0`)).rejects.toThrow();
    const late = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM transactions WHERE type = 'SALE' AND received_at > occurred_at + interval '1 day'`);
    expect(late.rows[0]!.n).toBe(1);
  });

  it("does not let a visitor lock the next one out", async () => {
    const res = await api().post("/api/auth/login").send({ username: "bendahara", password: DEMO_PASSWORD }).expect(200);
    const as = (r: request.Test) => r.set("Authorization", `Bearer ${res.body.accessToken}`);
    const list = await as(api().get("/api/users")).expect(200);
    const kasir = list.body.find((u: { role: string }) => u.role === "KASIR").id;
    await as(api().post("/api/auth/password")).send({ currentPassword: DEMO_PASSWORD, newPassword: "punya-saya-9" }).expect(403);
    await as(api().patch(`/api/users/${kasir}`)).send({ active: false }).expect(403);
    await as(api().post(`/api/users/${kasir}/reset-password`)).expect(403);
    await as(api().post("/api/users")).send({ username: "tamu", name: "T", role: "BENDAHARA" }).expect(403);
  });

  it("counts wrong passwords per visitor behind the host's edge", async () => {
    const wrong = (ip: string) => api().post("/api/auth/login").set("CF-Connecting-IP", ip).send({ username: "ketua", password: "salah" });
    for (let i = 0; i < 5; i++) await wrong("203.0.113.7").expect(401);
    await wrong("203.0.113.7").expect(429);
    await wrong("203.0.113.8").expect(401);
  });

  it("refuses to empty a database that holds a real cooperative", async () => {
    await db.insert(cooperatives).values({ id: uuidv7(), name: "Koperasi Sungguhan" });
    await expect(refreshDemo(db, sync, Date.now() + 99 * 3600_000)).rejects.toThrow("koperasi lain");
    expect(await coops()).toHaveLength(2);
  });
});
