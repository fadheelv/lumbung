/**
 * Demo data for local development only. Fictional cooperative, fictional people.
 * Login: kasir / bendahara / ketua, password from SEED_PASSWORD (default "lumbung-demo").
 */
import { NestFactory } from "@nestjs/core";
import { uuidv7 } from "@lumbung/shared";
import * as bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { AppModule } from "../src/app.module";
import { DB, type Db } from "../src/db/db";
import { cooperatives, members, products, users } from "../src/db/schema";
import { SyncService } from "../src/sync/sync.service";

const COOP_ID = "01940000-0000-7000-8000-000000000001";

async function main() {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["error"] });
  const db = app.get<Db>(DB);
  const [exists] = await db.select().from(cooperatives).where(eq(cooperatives.id, COOP_ID));
  if (exists) {
    console.log("Data contoh sudah ada, dilewati.");
    await app.close();
    return;
  }

  const passwordHash = await bcrypt.hash(process.env.SEED_PASSWORD ?? "lumbung-demo", 10);
  await db.insert(cooperatives).values({ id: COOP_ID, name: "Koperasi Desa Contoh (fiktif)" });
  const staff = [
    { username: "kasir", name: "Kasir Contoh", role: "KASIR" as const },
    { username: "bendahara", name: "Bendahara Contoh", role: "BENDAHARA" as const },
    { username: "ketua", name: "Ketua Contoh", role: "KETUA" as const },
  ].map((s) => ({ ...s, id: uuidv7(), cooperativeId: COOP_ID, passwordHash }));
  await db.insert(users).values(staff);

  const productRows = [
    ["Beras 5 kg", "karung", 78_000],
    ["Minyak goreng 1 L", "botol", 18_500],
    ["Gula pasir 1 kg", "kg", 17_000],
    ["Telur", "kg", 29_000],
    ["Pupuk NPK 1 kg", "kg", 14_000],
    ["Gas LPG 3 kg", "tabung", 22_000],
  ].map(([name, unit, salePrice]) => ({
    id: uuidv7(), cooperativeId: COOP_ID, name: name as string, unit: unit as string, salePrice: salePrice as number,
  }));
  await db.insert(products).values(productRows);

  const memberRows = ["Anggota Satu", "Anggota Dua", "Anggota Tiga", "Anggota Empat"].map((name, i) => ({
    id: uuidv7(), cooperativeId: COOP_ID, memberNo: `A-${String(i + 1).padStart(3, "0")}`, name,
  }));
  await db.insert(members).values(memberRows);

  const bendahara = staff[1]!;
  const sync = app.get(SyncService);
  const now = new Date().toISOString();
  await sync.push({ userId: bendahara.id, cooperativeId: COOP_ID, role: "BENDAHARA" }, "seed", [
    {
      id: uuidv7(), type: "PURCHASE", occurredAt: now, supplier: "Grosir contoh",
      lines: productRows.map((p) => ({ productId: p.id, qty: 10, unitCost: Math.round(p.salePrice * 0.9) })),
    },
    ...memberRows.map((m) => ({
      id: uuidv7(), type: "SAVING_DEPOSIT", occurredAt: now, memberId: m.id, savingType: "POKOK", amount: 1_000_000,
    })),
  ]);

  console.log("Data contoh dibuat. Login: kasir / bendahara / ketua");
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
