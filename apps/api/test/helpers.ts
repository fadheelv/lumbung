import type { INestApplication } from "@nestjs/common";
import { uuidv7 } from "@lumbung/shared";
import * as bcrypt from "bcryptjs";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../src/app.factory";
import { createDb, createPool, runMigrations, type Db } from "../src/db/db";
import { cooperatives, members, products, users } from "../src/db/schema";

export const PASSWORD = "rahasia-test-123";

export interface Fixture {
  coopId: string;
  productIds: string[];
  memberId: string;
  tokens: Record<"KASIR" | "BENDAHARA" | "KETUA", string>;
}

export async function resetDatabase(): Promise<void> {
  const pool = createPool(process.env.DATABASE_URL!);
  const db = createDb(pool);
  await db.execute(sql`DROP SCHEMA IF EXISTS public CASCADE`);
  await db.execute(sql`DROP SCHEMA IF EXISTS drizzle CASCADE`);
  await db.execute(sql`CREATE SCHEMA public`);
  await runMigrations(db);
  await pool.end();
}

export async function startApp(): Promise<INestApplication> {
  const app = await createApp({ logs: false });
  await app.init();
  return app;
}

export async function createCoop(app: INestApplication, db: Db, prefix: string): Promise<Fixture> {
  const coopId = uuidv7();
  await db.insert(cooperatives).values({ id: coopId, name: `Koperasi ${prefix}` });
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const roles = ["KASIR", "BENDAHARA", "KETUA"] as const;
  await db.insert(users).values(
    roles.map((role) => ({ id: uuidv7(), cooperativeId: coopId, username: `${prefix}-${role.toLowerCase()}`, name: `${prefix} ${role}`, role, passwordHash })),
  );
  const productIds = [uuidv7(), uuidv7()];
  await db.insert(products).values([
    { id: productIds[0]!, cooperativeId: coopId, name: "Beras", unit: "kg", salePrice: 15_000, lowStockAt: 2 },
    { id: productIds[1]!, cooperativeId: coopId, name: "Gula", unit: "kg", salePrice: 17_000, lowStockAt: 2 },
  ]);
  const memberId = uuidv7();
  await db.insert(members).values({ id: memberId, cooperativeId: coopId, memberNo: "A-001", name: "Anggota" });

  const tokens = {} as Fixture["tokens"];
  for (const role of roles) {
    const res = await request(app.getHttpServer())
      .post("/auth/login")
      .send({ username: `${prefix}-${role.toLowerCase()}`, password: PASSWORD })
      .expect(200);
    tokens[role] = res.body.accessToken;
  }
  return { coopId, productIds, memberId, tokens };
}

export const sale = (productId: string, qty = 1, unitPrice = 15_000, extra: Record<string, unknown> = {}) => ({
  id: uuidv7(),
  type: "SALE",
  occurredAt: new Date().toISOString(),
  lines: [{ productId, qty, unitPrice }],
  ...extra,
});
