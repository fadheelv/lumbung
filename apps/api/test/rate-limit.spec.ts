import type { INestApplication } from "@nestjs/common";
import { uuidv7 } from "@lumbung/shared";
import request from "supertest";
import { createDb, createPool } from "../src/db/db";
import { createCoop, resetDatabase, startApp, type Fixture } from "./helpers";

const LIMIT = 5;
let app: INestApplication;
let pool: ReturnType<typeof createPool>;
let C: Fixture;

const me = (token: string) => request(app.getHttpServer()).get("/auth/me").set("Authorization", `Bearer ${token}`);
const health = () => request(app.getHttpServer()).get("/health");

beforeAll(async () => {
  process.env.API_RATE_LIMIT = String(LIMIT);
  await resetDatabase();
  pool = createPool(process.env.DATABASE_URL!);
  app = await startApp();
  C = await createCoop(app, createDb(pool), "rl");
});

afterAll(async () => {
  await app.close();
  await pool.end();
  delete process.env.API_RATE_LIMIT;
});

describe("rate limit per user", () => {
  it("limits one user without slowing a colleague on the same IP", async () => {
    for (let i = 0; i < LIMIT; i++) await me(C.tokens.KASIR).expect(200);
    await me(C.tokens.KASIR).expect(429);

    // Same IP (all requests here come from localhost), different user: unaffected.
    await me(C.tokens.BENDAHARA).expect(200);
  });

  it("does not spend the IP budget of anonymous callers on signed-in traffic", async () => {
    // The kasir above made LIMIT + 1 requests from this IP; none of them counted against the IP.
    for (let i = 0; i < LIMIT; i++) await health().expect(200);
    await health().expect(429);
  });

  it("treats a garbage token as anonymous, not as a fresh budget", async () => {
    // Limits are counted per route. The anonymous /health bucket is already used up above.
    await health().set("Authorization", `Bearer ${uuidv7()}`).expect(429);
    await health().set("Authorization", "Bearer a.b.c").expect(429);
  });
});
