/**
 * A fictional cooperative with fictional people, for development and for the public demo.
 * Login: kasir / bendahara / ketua, password from SEED_PASSWORD (default "lumbung-demo").
 *
 * Everything goes through SyncService, so journals, stock and audit logs are real. The one shortcut:
 * received_at is moved back to just after occurred_at, as if the phones had synced on time.
 */
import { DEMO_PASSWORD, uuidv7, type TransactionInput } from "@lumbung/shared";
import * as bcrypt from "bcryptjs";
import { eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/db";
import { cooperatives, members, products, transactions, users } from "../db/schema";
import type { SyncService } from "../sync/sync.service";

export const DEMO_COOP = "Koperasi Desa Contoh (fiktif)";
const DAYS = 14;
const WIB_OFFSET_MS = 7 * 3600_000;

/** Small deterministic PRNG so every fresh database gets the same story. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A moment on a given day (0 = today, 1 = yesterday...) at a WIB wall-clock time. */
function wib(daysAgo: number, hour: number, minute: number): Date {
  const nowWib = new Date(Date.now() + WIB_OFFSET_MS);
  const utc = Date.UTC(nowWib.getUTCFullYear(), nowWib.getUTCMonth(), nowWib.getUTCDate() - daysAgo, hour, minute);
  return new Date(utc - WIB_OFFSET_MS);
}

/** People, products, members, a first purchase and everybody's first deposit. */
export async function createDemoCoop(db: Db, sync: SyncService, coopId: string): Promise<void> {
  const passwordHash = await bcrypt.hash(process.env.SEED_PASSWORD ?? DEMO_PASSWORD, 10);
  await db.insert(cooperatives).values({ id: coopId, name: DEMO_COOP, createdAt: new Date(0) });
  const staff = [
    { username: "kasir", name: "Kasir Contoh", role: "KASIR" as const },
    { username: "bendahara", name: "Bendahara Contoh", role: "BENDAHARA" as const },
    { username: "ketua", name: "Ketua Contoh", role: "KETUA" as const },
  ].map((s) => ({ ...s, id: uuidv7(), cooperativeId: coopId, passwordHash }));
  await db.insert(users).values(staff);

  const productRows = [
    ["Beras 5 kg", "karung", 78_000],
    ["Minyak goreng 1 L", "botol", 18_500],
    ["Gula pasir 1 kg", "kg", 17_000],
    ["Telur", "kg", 29_000],
    ["Pupuk NPK 1 kg", "kg", 14_000],
    ["Gas LPG 3 kg", "tabung", 22_000],
  ].map(([name, unit, salePrice]) => ({
    id: uuidv7(), cooperativeId: coopId, name: name as string, unit: unit as string, salePrice: salePrice as number,
  }));
  await db.insert(products).values(productRows);

  const memberRows = ["Anggota Satu", "Anggota Dua", "Anggota Tiga", "Anggota Empat"].map((name, i) => ({
    id: uuidv7(), cooperativeId: coopId, memberNo: `A-${String(i + 1).padStart(3, "0")}`, name,
  }));
  await db.insert(members).values(memberRows);

  const bendahara = staff[1]!;
  const now = new Date().toISOString();
  await sync.push({ userId: bendahara.id, cooperativeId: coopId, role: "BENDAHARA" }, "seed", [
    {
      id: uuidv7(), type: "PURCHASE", occurredAt: now, supplier: "Grosir contoh",
      lines: productRows.map((p) => ({ productId: p.id, qty: 10, unitCost: Math.round(p.salePrice * 0.9) })),
    },
    ...memberRows.map((m) => ({
      id: uuidv7(), type: "SAVING_DEPOSIT", occurredAt: now, memberId: m.id, savingType: "POKOK", amount: 1_000_000,
    })),
  ]);
}

/** Two weeks of sales, restocks, savings, expenses, one reversal and one late entry, ending today. */
export async function createDemoActivity(db: Db, sync: SyncService, coopId: string): Promise<Record<string, number>> {
  const staff = await db.select().from(users).where(eq(users.cooperativeId, coopId));
  const kasir = staff.find((u) => u.role === "KASIR");
  const bendahara = staff.find((u) => u.role === "BENDAHARA");
  if (!kasir || !bendahara) throw new Error("Jalankan db:seed dulu.");
  const prods = await db.select().from(products).where(eq(products.cooperativeId, coopId));
  const mems = await db.select().from(members).where(eq(members.cooperativeId, coopId));
  const byName = (prefix: string) => prods.find((p) => p.name.startsWith(prefix))!;

  const rand = rng(20261221);
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
  const stock = new Map<string, number>(
    (await db.execute<{ product_id: string; qty: number }>(sql`
      SELECT product_id, SUM(qty_delta)::int AS qty FROM stock_movements
      WHERE product_id IN (SELECT id FROM products WHERE cooperative_id = ${coopId}) GROUP BY product_id`)).rows.map(
      (r) => [r.product_id, Number(r.qty)],
    ),
  );

  type Planned = { at: Date; by: "kasir" | "bendahara"; input: TransactionInput; late?: boolean };
  const plan: Planned[] = [];
  const add = (at: Date, by: Planned["by"], body: Record<string, unknown>, late = false) =>
    plan.push({ at, by, late, input: { id: uuidv7(), occurredAt: at.toISOString(), ...body } as TransactionInput });

  const restock = (daysAgo: number, qty: Record<string, number>) => {
    const lines = Object.entries(qty).map(([prefix, q]) => {
      const p = byName(prefix);
      stock.set(p.id, (stock.get(p.id) ?? 0) + q);
      return { productId: p.id, qty: q, unitCost: Math.round((p.salePrice * 0.85) / 500) * 500 };
    });
    add(wib(daysAgo, 7, 30), "bendahara", { type: "PURCHASE", supplier: "Grosir contoh", lines });
  };

  // Popular items sell more often; gas and fertiliser run low by the end of the two weeks.
  const weighted = [
    ...Array(4).fill(byName("Beras")), ...Array(3).fill(byName("Minyak")), ...Array(3).fill(byName("Gula")),
    ...Array(3).fill(byName("Telur")), ...Array(3).fill(byName("Pupuk")), ...Array(4).fill(byName("Gas")),
  ];
  const quietDays = new Set([11, 4]); // the shop was closed: "hari aktif" should not be a perfect 14
  const now = Date.now();
  let lateSale: Planned | undefined;

  for (let d = DAYS - 1; d >= 0; d--) {
    if (d === 13) restock(d, { Beras: 20, Minyak: 30, Gula: 30, Telur: 20, Pupuk: 20, Gas: 15 });
    if (d === 6) restock(d, { Beras: 15, Minyak: 25, Gula: 25, Telur: 15 });
    if (d === 10) {
      for (const m of mems) add(wib(d, 9, 10 + mems.indexOf(m) * 7), "bendahara", { type: "SAVING_DEPOSIT", memberId: m.id, savingType: "WAJIB", amount: 50_000 });
    }
    if (d === 8) add(wib(d, 10, 5), "bendahara", { type: "EXPENSE", category: "Listrik", amount: 185_000, note: "Token listrik toko" });
    if (d === 5) add(wib(d, 14, 20), "bendahara", { type: "SAVING_WITHDRAWAL", memberId: mems[1]!.id, savingType: "SUKARELA", amount: 150_000 });
    if (d === 3) add(wib(d, 11, 40), "bendahara", { type: "EXPENSE", category: "Transport", amount: 60_000, note: "Ambil barang ke grosir" });
    if (quietDays.has(d)) continue;

    const count = 3 + Math.floor(rand() * 5);
    for (let i = 0; i < count; i++) {
      const minuteOfDay = 7 * 60 + Math.floor(((i + rand()) / count) * 10 * 60); // 07:00-17:00, in order
      const at = wib(d, Math.floor(minuteOfDay / 60), minuteOfDay % 60);
      if (at.getTime() > now - 5 * 60_000) break;
      const lines = new Map<string, number>();
      const items = 1 + Math.floor(rand() * 3);
      for (let k = 0; k < items; k++) {
        const p = pick(weighted);
        const want = 1 + Math.floor(rand() * 2);
        const left = (stock.get(p.id) ?? 0) - (lines.get(p.id) ?? 0);
        if (left - want >= 1) lines.set(p.id, (lines.get(p.id) ?? 0) + want);
      }
      if (lines.size === 0) continue;
      for (const [id, q] of lines) stock.set(id, stock.get(id)! - q);
      add(at, "kasir", {
        type: "SALE",
        lines: [...lines].map(([productId, qty]) => ({ productId, qty, unitPrice: prods.find((p) => p.id === productId)!.salePrice })),
      });
      // One sale five days ago sits on a phone without signal and only arrives now: shows as "masuk terlambat".
      if (d === 5 && !lateSale) lateSale = plan.at(-1);
    }

    // A typo corrected the proper way: the sale is reversed with a reason, never edited.
    if (d === 2) {
      const wrong = plan.filter((p) => p.input.type === "SALE").at(-1)!;
      add(new Date(wrong.at.getTime() + 6 * 60_000), "bendahara", { type: "REVERSAL", reversesId: wrong.input.id, reason: "Salah input jumlah, sudah dicatat ulang" });
    }
  }

  if (lateSale) lateSale.late = true;
  plan.sort((a, b) => Number(a.late) - Number(b.late) || a.at.getTime() - b.at.getTime());

  const who = {
    kasir: { userId: kasir.id, cooperativeId: coopId, role: kasir.role },
    bendahara: { userId: bendahara.id, cooperativeId: coopId, role: bendahara.role },
  };
  for (const p of plan) {
    const [res] = await sync.push(who[p.by], `demo-${p.by}`, [p.input]);
    if (res?.status === "rejected") throw new Error(`Ditolak: ${p.input.type} ${p.at.toISOString()}: ${res.error}`);
  }

  const onTime = plan.filter((p) => !p.late).map((p) => p.input.id);
  await db.transaction(async (tx) => {
    // The one shortcut. Owning the table is enough for this, and the guard is back before anybody else can see the table.
    await tx.execute(sql`ALTER TABLE transactions DISABLE TRIGGER transactions_append_only`);
    await tx
      .update(transactions)
      .set({ receivedAt: sql`occurred_at + make_interval(mins => 1 + (abs(hashtext(id::text)) % 15))` })
      .where(inArray(transactions.id, onTime));
    await tx.execute(sql`ALTER TABLE transactions ENABLE TRIGGER transactions_append_only`);
  });

  return plan.reduce<Record<string, number>>((c, p) => ({ ...c, [p.input.type]: (c[p.input.type] ?? 0) + 1 }), {});
}
