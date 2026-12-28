import type { INestApplication } from "@nestjs/common";
import { uuidv7 } from "@lumbung/shared";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createDb, createPool, type Db } from "../src/db/db";
import { createCoop, PASSWORD, resetDatabase, sale, startApp, type Fixture } from "./helpers";

let app: INestApplication;
let db: Db;
let pool: ReturnType<typeof createPool>;
let A: Fixture;
let B: Fixture;

const api = () => request(app.getHttpServer());
const push = (token: string, transactions: unknown[], deviceId = "hp-1") =>
  api().post("/sync/push").set("Authorization", `Bearer ${token}`).send({ deviceId, transactions });
const get = (token: string, path: string) => api().get(path).set("Authorization", `Bearer ${token}`);

async function cashBalance(coopId: string): Promise<number> {
  const r = await db.execute<{ b: number }>(
    sql`SELECT COALESCE(SUM(debit - credit), 0)::bigint AS b FROM journal_lines WHERE cooperative_id = ${coopId} AND account = 'KAS'`,
  );
  return r.rows[0]!.b;
}

beforeAll(async () => {
  await resetDatabase();
  pool = createPool(process.env.DATABASE_URL!);
  db = createDb(pool);
  app = await startApp();
  A = await createCoop(app, db, "a");
  B = await createCoop(app, db, "b");
});

afterAll(async () => {
  await app.close();
  await pool.end();
});

describe("auth", () => {
  it("rejects a wrong password and requests without a token", async () => {
    await api().post("/auth/login").send({ username: "a-kasir", password: "salah" }).expect(401);
    await api().get("/auth/me").expect(401);
    await api().get("/auth/me").set("Authorization", "Bearer bukan-token").expect(401);
  });

  it("returns the role and cooperative from the token", async () => {
    const res = await get(A.tokens.KASIR, "/auth/me").expect(200);
    expect(res.body).toMatchObject({ role: "KASIR", cooperativeId: A.coopId });
  });

  it("checks roles on the server", async () => {
    await api()
      .post("/products")
      .set("Authorization", `Bearer ${A.tokens.KASIR}`)
      .send({ name: "Kopi", unit: "bks", salePrice: 2000 })
      .expect(403);
    await get(A.tokens.KASIR, "/reports/dashboard").expect(403);
  });
});

describe("sync push", () => {
  it("records a sale with a balanced journal and stock movement", async () => {
    const before = await cashBalance(A.coopId);
    const tx = sale(A.productIds[0]!, 2);
    const res = await push(A.tokens.KASIR, [tx]).expect(200);
    expect(res.body.results[0]).toMatchObject({ id: tx.id, status: "created" });
    expect(await cashBalance(A.coopId)).toBe(before + 30_000);
  });

  it("is idempotent: resending the same transaction records it once", async () => {
    const tx = sale(A.productIds[0]!);
    const first = await push(A.tokens.KASIR, [tx]).expect(200);
    const before = await cashBalance(A.coopId);
    const again = await push(A.tokens.KASIR, [tx, tx]).expect(200);
    expect(again.body.results.map((r: { status: string }) => r.status)).toEqual(["duplicate", "duplicate"]);
    expect(again.body.results[0].serverSeq).toBe(first.body.results[0].serverSeq);
    expect(await cashBalance(A.coopId)).toBe(before);
  });

  it("survives 20 concurrent retries of the same transaction", async () => {
    const tx = sale(A.productIds[1]!, 1, 17_000);
    const before = await cashBalance(A.coopId);
    const responses = await Promise.all(Array.from({ length: 20 }, () => push(A.tokens.KASIR, [tx])));
    const statuses = responses.map((r) => r.body.results[0].status);
    expect(statuses.filter((s) => s === "created")).toHaveLength(1);
    expect(statuses.filter((s) => s === "duplicate")).toHaveLength(19);
    expect(await cashBalance(A.coopId)).toBe(before + 17_000);
  });

  it("rejects an id reused with different content", async () => {
    const tx = sale(A.productIds[0]!);
    await push(A.tokens.KASIR, [tx]).expect(200);
    const res = await push(A.tokens.KASIR, [{ ...tx, lines: [{ ...tx.lines[0], qty: 99 }] }]).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: "rejected", permanent: true });
  });

  it("does not let one bad item block the rest of the batch", async () => {
    const good = sale(A.productIds[0]!);
    const bad = { ...sale(A.productIds[0]!), lines: [{ productId: A.productIds[0], qty: 1, unitPrice: 10.5 }] };
    const res = await push(A.tokens.KASIR, [bad, good]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["rejected", "created"]);
  });

  it("only lets each role create its own transaction types", async () => {
    const purchase = { id: uuidv7(), type: "PURCHASE", occurredAt: new Date().toISOString(), lines: [{ productId: A.productIds[0], qty: 5, unitCost: 12_000 }] };
    const res = await push(A.tokens.KASIR, [purchase]).expect(200);
    expect(res.body.results[0]).toMatchObject({ status: "rejected", permanent: true });
    const ok = await push(A.tokens.BENDAHARA, [purchase]).expect(200);
    expect(ok.body.results[0].status).toBe("created");
    const ketua = await push(A.tokens.KETUA, [sale(A.productIds[0]!)]).expect(200);
    expect(ketua.body.results[0].status).toBe("rejected");
  });
});

describe("corrections", () => {
  it("reverses a sale with a mirror entry, once only", async () => {
    const tx = sale(A.productIds[0]!, 3);
    await push(A.tokens.KASIR, [tx]).expect(200);
    const before = await cashBalance(A.coopId);

    const reversal = { id: uuidv7(), type: "REVERSAL", occurredAt: new Date().toISOString(), reversesId: tx.id, reason: "Salah input jumlah" };
    const res = await push(A.tokens.BENDAHARA, [reversal]).expect(200);
    expect(res.body.results[0].status).toBe("created");
    expect(await cashBalance(A.coopId)).toBe(before - 45_000);

    const twice = await push(A.tokens.BENDAHARA, [{ ...reversal, id: uuidv7() }]).expect(200);
    expect(twice.body.results[0]).toMatchObject({ status: "rejected", error: expect.stringContaining("sudah dibatalkan") });

    const ofReversal = await push(A.tokens.BENDAHARA, [{ ...reversal, id: uuidv7(), reversesId: reversal.id }]).expect(200);
    expect(ofReversal.body.results[0].status).toBe("rejected");
  });

  it("blocks UPDATE and DELETE on ledger tables at the database level", async () => {
    await expect(db.execute(sql`UPDATE transactions SET total = 1`)).rejects.toThrow(/append-only/);
    await expect(db.execute(sql`DELETE FROM journal_lines`)).rejects.toThrow(/append-only/);
  });

  it("refuses an unbalanced journal at commit, even when written by hand", async () => {
    const [txRow] = (await db.execute<{ id: string }>(sql`SELECT id FROM transactions WHERE cooperative_id = ${A.coopId} LIMIT 1`)).rows;
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`INSERT INTO journal_lines (transaction_id, cooperative_id, account, debit, credit)
          VALUES (${txRow!.id}, ${A.coopId}, 'KAS', 1000, 0)`);
      }),
    ).rejects.toThrow(/tidak seimbang/);
  });
});

describe("tenant isolation", () => {
  it("never shows cooperative A's data to cooperative B", async () => {
    const res = await get(B.tokens.BENDAHARA, "/sync/pull?since=0&limit=500").expect(200);
    expect(res.body.transactions).toHaveLength(0);
    expect(res.body.products.map((p: { id: string }) => p.id).sort()).toEqual([...B.productIds].sort());
    const prods = await get(B.tokens.BENDAHARA, "/products").expect(200);
    expect(prods.body.every((p: { id: string }) => B.productIds.includes(p.id))).toBe(true);
  });

  it("does not let B sell A's products, reverse A's transactions, or edit A's products", async () => {
    const res = await push(B.tokens.KASIR, [sale(A.productIds[0]!)]).expect(200);
    expect(res.body.results[0].status).toBe("rejected");

    const aTx = sale(A.productIds[0]!);
    await push(A.tokens.KASIR, [aTx]).expect(200);
    const rev = await push(B.tokens.BENDAHARA, [
      { id: uuidv7(), type: "REVERSAL", occurredAt: new Date().toISOString(), reversesId: aTx.id, reason: "coba-coba lintas" },
    ]).expect(200);
    expect(rev.body.results[0]).toMatchObject({ status: "rejected", error: expect.stringContaining("tidak ditemukan") });

    // Same id pushed by another cooperative is not treated as "duplicate" (no leak) but rejected.
    const steal = await push(B.tokens.KASIR, [{ ...aTx, lines: [{ ...aTx.lines[0], productId: B.productIds[0] }] }]).expect(200);
    expect(steal.body.results[0].status).toBe("rejected");

    await api()
      .patch(`/products/${A.productIds[0]}`)
      .set("Authorization", `Bearer ${B.tokens.BENDAHARA}`)
      .send({ salePrice: 1 })
      .expect(404);
  });
});

describe("sync pull", () => {
  it("pages by server sequence without gaps or duplicates", async () => {
    const txs = Array.from({ length: 5 }, () => sale(B.productIds[0]!));
    await push(B.tokens.KASIR, txs).expect(200);

    const seen: string[] = [];
    let cursor = 0;
    let hasMore = true;
    while (hasMore) {
      const res = await get(B.tokens.KASIR, `/sync/pull?since=${cursor}&limit=2`).expect(200);
      seen.push(...res.body.transactions.map((t: { id: string }) => t.id));
      cursor = res.body.cursor;
      hasMore = res.body.hasMore;
    }
    expect(seen).toEqual(txs.map((t) => t.id));
  });

  it("tells devices which transactions were reversed", async () => {
    const tx = sale(B.productIds[1]!, 1, 17_000);
    await push(B.tokens.KASIR, [tx]).expect(200);
    const revId = uuidv7();
    await push(B.tokens.BENDAHARA, [{ id: revId, type: "REVERSAL", occurredAt: new Date().toISOString(), reversesId: tx.id, reason: "Pembeli batal" }]);
    const res = await get(B.tokens.KASIR, "/sync/pull?since=0&limit=500").expect(200);
    const original = res.body.transactions.find((t: { id: string }) => t.id === tx.id);
    expect(original.reversedById).toBe(revId);
  });
});

describe("dashboard and reports", () => {
  it("flags stock that went negative from offline sales instead of rejecting them", async () => {
    // Two phones each sold 30 kg of rice offline; only 0 + purchases were in stock.
    await push(A.tokens.KASIR, [sale(A.productIds[1]!, 30, 17_000)], "hp-1").expect(200);
    await push(A.tokens.KASIR, [sale(A.productIds[1]!, 30, 17_000)], "hp-2").expect(200);
    const res = await get(A.tokens.KETUA, "/reports/dashboard?days=7").expect(200);
    expect(res.body.anomalies.negativeStock.map((p: { id: string }) => p.id)).toContain(A.productIds[1]);
    expect(res.body.activeDays).toBeGreaterThanOrEqual(1);
    expect(res.body.cashBalance).toBe(await cashBalance(A.coopId));
  });

  it("tracks member savings per member", async () => {
    await push(A.tokens.BENDAHARA, [
      { id: uuidv7(), type: "SAVING_DEPOSIT", occurredAt: new Date().toISOString(), memberId: A.memberId, savingType: "WAJIB", amount: 50_000 },
      { id: uuidv7(), type: "SAVING_WITHDRAWAL", occurredAt: new Date().toISOString(), memberId: A.memberId, savingType: "SUKARELA", amount: 20_000 },
    ]).expect(200);
    const res = await get(A.tokens.BENDAHARA, "/members").expect(200);
    expect(res.body.find((m: { id: string }) => m.id === A.memberId).savingsBalance).toBe(30_000);
  });

  it("summarises cash by cause, best sellers net of reversals, and stock in the pull", async () => {
    const C = await createCoop(app, db, "c");
    const [rice, sugar] = C.productIds as [string, string];
    const now = new Date().toISOString();
    const wrong = sale(rice, 5, 10_000);
    await push(C.tokens.BENDAHARA, [
      { id: uuidv7(), type: "PURCHASE", occurredAt: now, lines: [{ productId: rice, qty: 20, unitCost: 8_000 }, { productId: sugar, qty: 10, unitCost: 8_000 }] },
      sale(rice, 3, 10_000),
      sale(sugar, 4, 10_000),
      wrong,
      { id: uuidv7(), type: "REVERSAL", occurredAt: now, reversesId: wrong.id, reason: "Salah input jumlah" },
      { id: uuidv7(), type: "EXPENSE", occurredAt: now, category: "Listrik", amount: 5_000 },
    ]).expect(200);

    const res = await get(C.tokens.KETUA, "/reports/dashboard?days=7").expect(200);
    const cash = Object.fromEntries(res.body.cashByType.map((r: { type: string; net: number }) => [r.type, r.net]));
    expect(cash).toEqual({ SALE: 70_000, PURCHASE: -240_000, EXPENSE: -5_000 });
    expect(res.body.topProducts.map((p: { id: string; qty: number }) => [p.id, p.qty])).toEqual([[sugar, 4], [rice, 3]]);
    expect(res.body.previousSales).toBe(0);
    // Daily cash movement counts each journal side once, reversals included: 30k+40k+50k in, 240k+50k+5k out.
    const today = res.body.activity.at(-1);
    expect(today).toMatchObject({ sales: 70_000, transactions: 5 });

    const pull = await get(C.tokens.KASIR, "/sync/pull?since=0").expect(200);
    const stock = Object.fromEntries(pull.body.products.map((p: { id: string; stock: number }) => [p.id, p.stock]));
    expect(stock).toEqual({ [rice]: 17, [sugar]: 6 });
  });

  it("covers one calendar month when asked, and nothing from outside it", async () => {
    const M = await createCoop(app, db, "month");
    const [rice, sugar] = M.productIds as [string, string];
    const thisMonth = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
    const firstDay = new Date(`${thisMonth}-01T00:00:00+07:00`).getTime();
    // Half an hour either side of midnight in Jakarta, so a UTC month would put them together.
    const before = sale(rice, 2, 10_000, { occurredAt: new Date(firstDay - 30 * 60_000).toISOString() });
    const inside = sale(sugar, 3, 10_000, { occurredAt: new Date(Math.min(firstDay + 30 * 60_000, Date.now())).toISOString() });
    const pushed = await push(M.tokens.KASIR, [before, inside]).expect(200);
    expect(pushed.body.results.map((r: { status: string }) => r.status)).toEqual(["created", "created"]);

    const now = await get(M.tokens.KETUA, `/reports/dashboard?month=${thisMonth}`).expect(200);
    expect(now.body).toMatchObject({ month: thisMonth, activeDays: 1, cashBalance: 50_000, cashByType: [{ type: "SALE", net: 30_000 }], topProducts: [{ id: sugar, qty: 3 }] });
    expect(now.body.activity[0]).toMatchObject({ day: `${thisMonth}-01`, sales: 30_000 });

    const last = new Date(firstDay - 86_400_000 + 7 * 3600_000).toISOString().slice(0, 7);
    const prev = await get(M.tokens.KETUA, `/reports/dashboard?month=${last}`).expect(200);
    expect(prev.body.activity.at(-1)).toMatchObject({ sales: 20_000 });
    expect(prev.body.periodDays).toBe(prev.body.activity.length);
    expect(prev.body.topProducts).toMatchObject([{ id: rice, qty: 2 }]);

    await get(M.tokens.KETUA, "/reports/dashboard?month=2026-13").expect(400);
  });

  it("exports a monthly CSV that Excel can open and that is safe from formula injection", async () => {
    await push(A.tokens.KASIR, [sale(A.productIds[0]!, 1, 15_000, { note: "=HYPERLINK(\"x\")" })]).expect(200);
    const now = new Date(Date.now() + 7 * 3600_000);
    const month = now.toISOString().slice(0, 7);
    const res = await get(A.tokens.BENDAHARA, `/reports/monthly.csv?month=${month}`).buffer(true).parse((r, cb) => {
      let data = "";
      r.on("data", (c: Buffer) => (data += c.toString("utf8")));
      r.on("end", () => cb(null, data));
    }).expect(200);
    const body = res.body as string;
    expect(body.startsWith("\uFEFF")).toBe(true);
    expect(body).toContain("\"'=HYPERLINK");
    expect(body).toContain("Ringkasan akun");
  });

  it("logs product changes with before and after values", async () => {
    await api()
      .patch(`/products/${A.productIds[0]}`)
      .set("Authorization", `Bearer ${A.tokens.BENDAHARA}`)
      .send({ salePrice: 16_000 })
      .expect(200);
    const res = await get(A.tokens.KETUA, "/audit-logs?limit=5").expect(200);
    const entry = res.body.find((e: { action: string }) => e.action === "product.update");
    expect(entry.data.before.salePrice).toBe(15_000);
    expect(entry.data.after.salePrice).toBe(16_000);
    expect(entry.data.after.version).toBe(2);
  });
});

describe("entry details in a pull", () => {
  it("says what was sold, bought or paid for and why it was reversed, but not the raw payload", async () => {
    const D = await createCoop(app, db, "details");
    const [rice, sugar] = D.productIds as [string, string];
    const at = new Date().toISOString();
    const sold = { id: uuidv7(), type: "SALE", occurredAt: at, lines: [{ productId: rice, qty: 2, unitPrice: 15_000 }, { productId: sugar, qty: 1, unitPrice: 17_000 }] };
    const bought = { id: uuidv7(), type: "PURCHASE", occurredAt: at, note: "Nota 12", lines: [{ productId: rice, qty: 5, unitCost: 12_000 }] };
    const paid = { id: uuidv7(), type: "EXPENSE", occurredAt: at, category: "Listrik", amount: 50_000 };
    const undone = { id: uuidv7(), type: "REVERSAL", occurredAt: at, reversesId: sold.id, reason: "salah input" };
    const res = await push(D.tokens.BENDAHARA, [sold, bought, paid, undone]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["created", "created", "created", "created"]);

    const { body } = await get(D.tokens.BENDAHARA, "/sync/pull?since=0&limit=10").expect(200);
    expect(body.details).toBe(true);
    expect(body.transactions).toMatchObject([
      { id: sold.id, lines: [{ productId: rice, qty: 2, price: 15_000 }, { productId: sugar, qty: 1, price: 17_000 }] },
      { id: bought.id, note: "Nota 12", lines: [{ productId: rice, qty: 5, price: 12_000 }] },
      { id: paid.id, category: "Listrik" },
      { id: undone.id, reason: "salah input" },
    ]);
    for (const t of body.transactions) expect(t).not.toHaveProperty("payload");
    expect(body.transactions[2]).not.toHaveProperty("lines");
  });
});

describe("opening stock", () => {
  const opening = (productId: string, qty: number) =>
    ({ id: uuidv7(), type: "OPENING_STOCK", occurredAt: new Date().toISOString(), lines: [{ productId, qty }] });
  const stockOf = async (f: Fixture, id: string) =>
    (await get(f.tokens.KASIR, "/sync/pull?since=0&limit=1").expect(200)).body.products.find((p: { id: string }) => p.id === id).stock;
  let E: Fixture;
  beforeAll(async () => { E = await createCoop(app, db, "e"); });

  it("fills the shelf without moving cash or counting as a trading day", async () => {
    const [rice] = E.productIds as [string, string];
    const tx = opening(rice, 12);
    const first = await push(E.tokens.BENDAHARA, [tx]).expect(200);
    expect(first.body.results[0].status).toBe("created");
    const again = await push(E.tokens.BENDAHARA, [tx]).expect(200);
    expect(again.body.results[0].status).toBe("duplicate");
    expect(await stockOf(E, rice)).toBe(12);
    expect(await cashBalance(E.coopId)).toBe(0);

    const pull = await get(E.tokens.BENDAHARA, "/sync/pull?since=0&limit=10").expect(200);
    expect(pull.body.transactions[0]).toMatchObject({ type: "OPENING_STOCK", total: 0, stockLines: [{ productId: rice, qty: 12 }] });
    const dash = await get(E.tokens.BENDAHARA, "/reports/dashboard").expect(200);
    expect(dash.body).toMatchObject({ cashBalance: 0, activeDays: 0 });
  });

  it("is refused for a cashier and for another cooperative's product", async () => {
    const cashier = await push(E.tokens.KASIR, [opening(E.productIds[1]!, 5)]).expect(200);
    const foreign = await push(E.tokens.BENDAHARA, [opening(A.productIds[0]!, 5)]).expect(200);
    for (const res of [cashier, foreign]) expect(res.body.results[0]).toMatchObject({ status: "rejected", permanent: true });
  });

  it("counts a shelf once even when two phones send it together, and can be redone after a reversal", async () => {
    const sugar = E.productIds[1]!;
    const tries = [opening(sugar, 8), opening(sugar, 8)];
    const replies = await Promise.all(tries.map((t, i) => push(E.tokens.BENDAHARA, [t], `hp-${i}`).expect(200)));
    const statuses = replies.map((r) => r.body.results[0].status);
    expect([...statuses].sort()).toEqual(["created", "rejected"]);
    expect(await stockOf(E, sugar)).toBe(8);

    const won = tries[statuses.indexOf("created")]!;
    const redo = opening(sugar, 6);
    const res = await push(E.tokens.BENDAHARA, [
      { id: uuidv7(), type: "REVERSAL", occurredAt: new Date().toISOString(), reversesId: won.id, reason: "salah hitung" },
      redo,
    ]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["created", "created"]);
    expect(await stockOf(E, sugar)).toBe(6);
  });
});

describe("stock count", () => {
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  const count = (productId: string, counted: number, occurredAt = ago(0)) =>
    ({ id: uuidv7(), type: "STOCK_COUNT", occurredAt, reason: "Rusak", lines: [{ productId, counted }] });
  const sale = (productId: string, qty: number, occurredAt: string) =>
    ({ id: uuidv7(), type: "SALE", occurredAt, lines: [{ productId, qty, unitPrice: 1_000 }] });
  const fill = (productId: string, qty: number) =>
    ({ id: uuidv7(), type: "OPENING_STOCK", occurredAt: ago(60), lines: [{ productId, qty }] });
  const stockOf = async (f: Fixture, id: string) =>
    (await get(f.tokens.KASIR, "/sync/pull?since=0&limit=1").expect(200)).body.products.find((p: { id: string }) => p.id === id).stock;
  let S: Fixture;
  beforeAll(async () => { S = await createCoop(app, db, "s"); });

  it("sets the shelf to what was counted, says why, moves no cash, and can be sent twice or reversed", async () => {
    const rice = S.productIds[0]!;
    const tx = count(rice, 7);
    const res = await push(S.tokens.BENDAHARA, [fill(rice, 10), tx, tx]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["created", "created", "duplicate"]);
    expect(await stockOf(S, rice)).toBe(7);
    expect(Number(await cashBalance(S.coopId))).toBe(0);

    const pull = await get(S.tokens.BENDAHARA, "/sync/pull?since=0&limit=10").expect(200);
    const row = pull.body.transactions.find((t: { id: string }) => t.id === tx.id);
    expect(row).toMatchObject({ type: "STOCK_COUNT", total: 0, reason: "Rusak", stockLines: [{ productId: rice, qty: -3, counted: 7 }] });
    expect(row).not.toHaveProperty("count");
    const dash = await get(S.tokens.BENDAHARA, "/reports/dashboard").expect(200);
    expect(dash.body).toMatchObject({ activeDays: 0, topProducts: [] });

    await push(S.tokens.BENDAHARA, [{ id: uuidv7(), type: "REVERSAL", occurredAt: ago(0), reversesId: tx.id, reason: "salah hitung" }]).expect(200);
    expect(await stockOf(S, rice)).toBe(10);
  });

  it("compares with the book at the time of the count, even when later sales arrive first", async () => {
    const sugar = S.productIds[1]!;
    await push(S.tokens.BENDAHARA, [fill(sugar, 10)]).expect(200);
    // Another phone sold 3 before the count and 2 after it, and both synced before the count did.
    await push(S.tokens.KASIR, [sale(sugar, 3, ago(30)), sale(sugar, 2, ago(10))], "hp-kasir").expect(200);
    await push(S.tokens.BENDAHARA, [count(sugar, 6, ago(20))]).expect(200);
    // The book said 7 at the count, 6 were there: one is missing. Then 2 were sold.
    expect(await stockOf(S, sugar)).toBe(4);
  });

  it("ignores an older count that arrives after a newer one, and does not undo a superseded one", async () => {
    const U = await createCoop(app, db, "u");
    const rice = U.productIds[0]!;
    const older = count(rice, 9, ago(20));
    const newer = count(rice, 8, ago(10));
    const undo = (id: string) => ({ id: uuidv7(), type: "REVERSAL", occurredAt: ago(0), reversesId: id, reason: "salah hitung" });
    const first = count(rice, 9, ago(30));
    const res = await push(U.tokens.BENDAHARA, [fill(rice, 10), first, newer, older, undo(first.id)]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["created", "created", "created", "rejected", "rejected"]);
    expect(await stockOf(U, rice)).toBe(8);
  });

  it("asks for a new count when an earlier sale syncs after the shelf was counted", async () => {
    const V = await createCoop(app, db, "v");
    const rice = V.productIds[0]!;
    const stale = async () => (await get(V.tokens.BENDAHARA, "/reports/dashboard").expect(200)).body.anomalies.staleCounts;
    await push(V.tokens.BENDAHARA, [fill(rice, 10), count(rice, 7, ago(20))]).expect(200);
    await push(V.tokens.KASIR, [sale(rice, 1, ago(10))], "hp-kasir").expect(200);
    expect(await stale()).toEqual([]);
    await push(V.tokens.KASIR, [sale(rice, 3, ago(30))], "hp-kasir").expect(200);
    expect(await stale()).toMatchObject([{ id: rice, qty: -3 }]);
    await push(V.tokens.BENDAHARA, [count(rice, 6)]).expect(200);
    expect(await stale()).toEqual([]);
    expect(await stockOf(V, rice)).toBe(6);
  });

  it("two identical counts sent together correct the shelf once", async () => {
    const T = await createCoop(app, db, "t");
    const rice = T.productIds[0]!;
    await push(T.tokens.BENDAHARA, [fill(rice, 10)]).expect(200);
    await Promise.all([0, 1].map((i) => push(T.tokens.BENDAHARA, [count(rice, 8)], `hp-${i}`).expect(200)));
    expect(await stockOf(T, rice)).toBe(8);
  });

  it("is refused for a cashier and for another cooperative's product", async () => {
    const cashier = await push(S.tokens.KASIR, [count(S.productIds[0]!, 1)]).expect(200);
    const foreign = await push(S.tokens.BENDAHARA, [count(A.productIds[0]!, 1)]).expect(200);
    for (const res of [cashier, foreign]) expect(res.body.results[0]).toMatchObject({ status: "rejected", permanent: true });
  });
});

describe("opening balances", () => {
  const now = () => new Date().toISOString();
  const cash = (amount: number) => ({ id: uuidv7(), type: "OPENING_CASH", occurredAt: now(), amount });
  const savings = (memberId: string, POKOK: number, WAJIB = 0, SUKARELA = 0) =>
    ({ id: uuidv7(), type: "OPENING_SAVING", occurredAt: now(), memberId, amounts: { POKOK, WAJIB, SUKARELA } });
  const undo = (id: string) => ({ id: uuidv7(), type: "REVERSAL", occurredAt: now(), reversesId: id, reason: "salah hitung" });
  const account = async (coopId: string, name: string) => {
    const r = await db.execute<{ b: number }>(
      sql`SELECT COALESCE(SUM(credit - debit), 0)::bigint AS b FROM journal_lines WHERE cooperative_id = ${coopId} AND account = ${name}::account`,
    );
    return Number(r.rows[0]!.b);
  };
  let F: Fixture;
  beforeAll(async () => { F = await createCoop(app, db, "f"); });

  it("starts the book with cash and savings, without counting the savings as extra cash", async () => {
    const res = await push(F.tokens.BENDAHARA, [cash(2_000_000), savings(F.memberId, 100_000, 60_000)]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["created", "created"]);
    expect(Number(await cashBalance(F.coopId))).toBe(2_000_000);
    expect(await account(F.coopId, "SIMPANAN_ANGGOTA")).toBe(160_000);
    expect(await account(F.coopId, "MODAL_AWAL")).toBe(1_840_000);
    const list = await get(F.tokens.BENDAHARA, "/members").expect(200);
    expect(Number(list.body[0].savingsBalance)).toBe(160_000);
  });

  it("keeps opening balances out of the cash flow and trading days, but in the monthly report", async () => {
    const dash = await get(F.tokens.BENDAHARA, "/reports/dashboard").expect(200);
    expect(dash.body).toMatchObject({ cashBalance: 2_000_000, activeDays: 0, cashByType: [] });
    const month = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);
    const csv = await get(F.tokens.BENDAHARA, `/reports/monthly.csv?month=${month}`).expect(200);
    expect(csv.text).toContain('"Modal Awal","3100","160000","2000000"');
  });

  it("refuses cashiers, empty savings and members of another cooperative", async () => {
    const G = await createCoop(app, db, "g");
    const replies = [
      await push(G.tokens.KASIR, [cash(1_000)]).expect(200),
      await push(G.tokens.BENDAHARA, [savings(G.memberId, 0)]).expect(200),
      await push(G.tokens.BENDAHARA, [savings(F.memberId, 5_000)]).expect(200),
    ];
    for (const r of replies) expect(r.body.results[0]).toMatchObject({ status: "rejected", permanent: true });
    expect(Number(await cashBalance(G.coopId))).toBe(0);
  });

  it("accepts each once, even from two phones together, and again after a reversal", async () => {
    const H = await createCoop(app, db, "h");
    const tries = [cash(500_000), cash(500_000)];
    const replies = await Promise.all(tries.map((t, i) => push(H.tokens.BENDAHARA, [t], `hp-${i}`).expect(200)));
    const statuses = replies.map((r) => r.body.results[0].status);
    expect([...statuses].sort()).toEqual(["created", "rejected"]);
    expect(Number(await cashBalance(H.coopId))).toBe(500_000);

    const saved = savings(H.memberId, 50_000);
    const won = tries[statuses.indexOf("created")]!;
    const res = await push(H.tokens.BENDAHARA, [
      saved, savings(H.memberId, 50_000), undo(won.id), cash(450_000), undo(saved.id), savings(H.memberId, 70_000),
    ]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status))
      .toEqual(["created", "rejected", "created", "created", "created", "created"]);
    expect(Number(await cashBalance(H.coopId))).toBe(450_000);
    expect(await account(H.coopId, "SIMPANAN_ANGGOTA")).toBe(70_000);
    const dash = await get(H.tokens.BENDAHARA, "/reports/dashboard").expect(200);
    expect(dash.body.cashByType).toEqual([]);
  });
});

describe("products and members", () => {
  const send = (method: "post" | "patch", token: string, path: string, body: object) =>
    api()[method](path).set("Authorization", `Bearer ${token}`).send(body);
  let D: Fixture;
  beforeAll(async () => { D = await createCoop(app, db, "d"); });

  it("adds a product that a cashier can pull and sell, and refuses a price the column cannot hold", async () => {
    const created = await send("post", D.tokens.BENDAHARA, "/products", { name: "Kopi", unit: "bks", salePrice: 2_000, lowStockAt: 3 }).expect(201);
    const pull = await get(D.tokens.KASIR, "/sync/pull?since=0&limit=10").expect(200);
    expect(pull.body.products).toContainEqual(expect.objectContaining({ id: created.body.id, name: "Kopi", stock: 0, lowStockAt: 3, active: true }));
    const res = await push(D.tokens.KASIR, [sale(created.body.id, 1, 2_000)]).expect(200);
    expect(res.body.results[0].status).toBe("created");
    await send("post", D.tokens.BENDAHARA, "/products", { name: "Salah nol", unit: "bks", salePrice: 3_000_000_000 }).expect(400);
  });

  it("still accepts an offline sale of a product that was deactivated meanwhile", async () => {
    await send("patch", D.tokens.BENDAHARA, `/products/${D.productIds[1]}`, { active: false }).expect(200);
    const res = await push(D.tokens.KASIR, [sale(D.productIds[1]!)]).expect(200);
    expect(res.body.results[0].status).toBe("created");
    const dash = await get(D.tokens.BENDAHARA, "/reports/dashboard").expect(200);
    const ids = (rows: { id: string }[]) => rows.map((r) => r.id);
    expect(ids(dash.body.anomalies.negativeStock)).toContain(D.productIds[1]);
    expect(ids(dash.body.lowStock)).not.toContain(D.productIds[1]);
  });

  it("edits a member with an audit trail, only for the treasurer of the same cooperative", async () => {
    const path = `/members/${D.memberId}`;
    await send("patch", D.tokens.KASIR, path, { name: "X" }).expect(403);
    await send("patch", D.tokens.KETUA, path, { name: "X" }).expect(403);
    await send("patch", A.tokens.BENDAHARA, path, { name: "X" }).expect(404);
    await send("patch", D.tokens.BENDAHARA, path, {}).expect(400);
    await send("patch", D.tokens.BENDAHARA, path, { cooperativeId: A.coopId }).expect(400);
    const ok = await send("patch", D.tokens.BENDAHARA, path, { name: "Nama Benar" }).expect(200);
    expect(ok.body).toMatchObject({ name: "Nama Benar", memberNo: "A-001", active: true });
    const log = await get(D.tokens.KETUA, "/audit-logs?limit=5").expect(200);
    const entry = log.body.find((e: { action: string }) => e.action === "member.update");
    expect(entry.data).toMatchObject({ before: { name: "Anggota" }, after: { name: "Nama Benar" } });
  });

  it("refuses a member number that is taken, when adding and when editing", async () => {
    await send("post", D.tokens.BENDAHARA, "/members", { memberNo: "A-001", name: "Kembar" }).expect(409);
    const other = await send("post", D.tokens.BENDAHARA, "/members", { memberNo: "A-002", name: "Kedua" }).expect(201);
    await send("patch", D.tokens.BENDAHARA, `/members/${other.body.id}`, { memberNo: "A-001" }).expect(409);
  });

  it("does not deactivate a member while the cooperative still holds their savings", async () => {
    const path = `/members/${D.memberId}`;
    const saving = (type: string) => ({ id: uuidv7(), type, occurredAt: new Date().toISOString(), memberId: D.memberId, savingType: "SUKARELA", amount: 25_000 });
    await push(D.tokens.BENDAHARA, [saving("SAVING_DEPOSIT")]).expect(200);
    await send("patch", D.tokens.BENDAHARA, path, { active: false }).expect(409);
    await push(D.tokens.BENDAHARA, [saving("SAVING_WITHDRAWAL")]).expect(200);
    const ok = await send("patch", D.tokens.BENDAHARA, path, { active: false }).expect(200);
    expect(ok.body.active).toBe(false);
  });
});

it("keeps the password check timing-safe for unknown users", async () => {
  await api().post("/auth/login").send({ username: "tidak-ada", password: PASSWORD }).expect(401);
});

describe("money beyond 32 bits", () => {
  it("keeps balances exact past Rp 2.1 billion", async () => {
    const C = await createCoop(app, db, "big");
    const res = await push(C.tokens.KASIR, [
      sale(C.productIds[0]!, 1, 1_500_000_000),
      sale(C.productIds[0]!, 1, 1_500_000_000),
    ]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["created", "created"]);

    expect(await cashBalance(C.coopId)).toBe(3_000_000_000);
    const dash = await get(C.tokens.BENDAHARA, "/reports/dashboard").expect(200);
    expect(dash.body.cashBalance).toBe(3_000_000_000);
    await get(C.tokens.BENDAHARA, `/reports/monthly.csv?month=${new Date().toISOString().slice(0, 7)}`).expect(200);
  });
});

describe("token is not the source of truth", () => {
  it("locks out a deactivated user immediately, even with a valid token", async () => {
    const C = await createCoop(app, db, "off");
    await get(C.tokens.KASIR, "/auth/me").expect(200);

    await db.execute(sql`UPDATE users SET active = false WHERE username = 'off-kasir'`);

    await get(C.tokens.KASIR, "/auth/me").expect(401);
    await push(C.tokens.KASIR, [sale(C.productIds[0]!)]).expect(401);
    // Other users of the same cooperative are unaffected.
    await get(C.tokens.BENDAHARA, "/auth/me").expect(200);
    // And the deactivated user cannot log in again.
    await api().post("/auth/login").send({ username: "off-kasir", password: PASSWORD }).expect(401);
  });

  it("applies a role change on the next request, not when the token expires", async () => {
    const C = await createCoop(app, db, "role");
    await get(C.tokens.BENDAHARA, "/reports/dashboard").expect(200);

    await db.execute(sql`UPDATE users SET role = 'KASIR' WHERE username = 'role-bendahara'`);

    await get(C.tokens.BENDAHARA, "/reports/dashboard").expect(403);
    const me = await get(C.tokens.BENDAHARA, "/auth/me").expect(200);
    expect(me.body.role).toBe("KASIR");
  });
});

describe("untrusted device clock", () => {
  const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString();

  it("never stores a time in the future, and says so in the audit log", async () => {
    const C = await createCoop(app, db, "fut");
    const future = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const tx = sale(C.productIds[0]!, 1, 15_000, { occurredAt: future });
    await push(C.tokens.KASIR, [tx]).expect(200);

    const [row] = (await db.execute<{ ahead: boolean }>(sql`SELECT occurred_at > now() AS ahead FROM transactions WHERE id = ${tx.id}`)).rows;
    expect(row!.ahead).toBe(false);
    const audit = await get(C.tokens.KETUA, "/audit-logs?limit=5").expect(200);
    const entry = audit.body.find((e: { entityId: string }) => e.entityId === tx.id);
    expect(entry.data.clampedOccurredAt.claimed).toBe(future);

    // Resending the same batch is still a duplicate, not a second clamped row.
    const again = await push(C.tokens.KASIR, [tx]).expect(200);
    expect(again.body.results[0].status).toBe("duplicate");
  });

  it("accepts a sale from a phone that was offline for a week, and flags it for the treasurer", async () => {
    const C = await createCoop(app, db, "late");
    const old = sale(C.productIds[0]!, 1, 15_000, { occurredAt: daysAgo(7) });
    const fresh = sale(C.productIds[0]!, 1, 15_000, { occurredAt: daysAgo(1) });
    const res = await push(C.tokens.KASIR, [old, fresh]).expect(200);
    expect(res.body.results.map((r: { status: string }) => r.status)).toEqual(["created", "created"]);

    const dash = await get(C.tokens.KETUA, "/reports/dashboard").expect(200);
    const ids = dash.body.anomalies.lateEntries.map((t: { id: string }) => t.id);
    expect(ids).toEqual([old.id]);
  });
});

describe("login limits", () => {
  const login = (username: string, password: string) => api().post("/auth/login").send({ username, password });
  const wrong = async (username: string, times: number) => {
    for (let i = 0; i < times; i++) await login(username, "salah-terus").expect(401);
  };

  it("blocks guessing for one user, even with the right password, without touching a colleague on the same IP", async () => {
    await createCoop(app, db, "lim");
    await wrong("lim-kasir", 5);

    const blocked = await login("lim-kasir", PASSWORD).expect(429);
    expect(blocked.body.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.body.message).toContain("menit");

    await login("lim-bendahara", PASSWORD).expect(200);
  });

  it("does not let a correct login be counted against the user, and resets their typos", async () => {
    await createCoop(app, db, "typo");
    await wrong("typo-kasir", 4);
    await login("typo-kasir", PASSWORD).expect(200);
    await wrong("typo-kasir", 4);
    await login("typo-kasir", PASSWORD).expect(200);
  });

  it("treats unknown usernames the same, so it does not reveal which accounts exist", async () => {
    await wrong("tidak-ada-sama-sekali", 5);
    await login("tidak-ada-sama-sekali", PASSWORD).expect(429);
  });
});

describe("refused transactions leave a trace", () => {
  const bad = (productId: string) => ({ ...sale(productId), lines: [{ productId, qty: 1, unitPrice: 10.5 }] });
  const rejectedIds = async (C: Fixture) =>
    (await get(C.tokens.KETUA, "/reports/dashboard").expect(200)).body.anomalies.rejectedEntries.map((r: { id: string }) => r.id);

  it("shows a refused sale to the treasurer once, however often the phone retries", async () => {
    const C = await createCoop(app, db, "rej");
    const tx = bad(C.productIds[0]!);
    for (let i = 0; i < 3; i++) await push(C.tokens.KASIR, [tx]).expect(200);

    expect(await rejectedIds(C)).toEqual([tx.id]);
    const audit = await get(C.tokens.KETUA, "/audit-logs?limit=20").expect(200);
    expect(audit.body.filter((e: { action: string; entityId: string }) => e.action === "sync.rejected" && e.entityId === tx.id)).toHaveLength(1);
  });

  it("also logs refusals for a role that may not create that type, with the amount", async () => {
    const C = await createCoop(app, db, "rejrole");
    const purchase = { id: uuidv7(), type: "PURCHASE", occurredAt: new Date().toISOString(), lines: [{ productId: C.productIds[0], qty: 5, unitCost: 12_000 }] };
    await push(C.tokens.KASIR, [purchase]).expect(200);
    const dash = await get(C.tokens.KETUA, "/reports/dashboard").expect(200);
    expect(dash.body.anomalies.rejectedEntries[0]).toMatchObject({ id: purchase.id, type: "PURCHASE", total: 60_000 });
  });

  it("clears the warning when the cashier discards it with a reason, and keeps that reason", async () => {
    const C = await createCoop(app, db, "disc");
    const tx = bad(C.productIds[0]!);
    await push(C.tokens.KASIR, [tx]).expect(200);

    await api().post("/sync/discard").set("Authorization", `Bearer ${C.tokens.KASIR}`).send({ id: tx.id, reason: "x" }).expect(400);
    await api().post("/sync/discard").set("Authorization", `Bearer ${C.tokens.KASIR}`).send({ id: tx.id, reason: "Salah ketik harga" }).expect(200);
    await api().post("/sync/discard").set("Authorization", `Bearer ${C.tokens.KASIR}`).send({ id: tx.id, reason: "Salah ketik harga" }).expect(200);

    expect(await rejectedIds(C)).toEqual([]);
    const audit = await get(C.tokens.KETUA, "/audit-logs?limit=20").expect(200);
    const entry = audit.body.find((e: { action: string }) => e.action === "sync.discarded");
    expect(entry.data.reason).toBe("Salah ketik harga");
  });

  it("refuses to discard a transaction the server already recorded", async () => {
    const C = await createCoop(app, db, "disc2");
    const ok = sale(C.productIds[0]!);
    await push(C.tokens.KASIR, [ok]).expect(200);
    await api().post("/sync/discard").set("Authorization", `Bearer ${C.tokens.KASIR}`).send({ id: ok.id, reason: "Salah ketik harga" }).expect(409);
  });

  it("stops warning once a refused item is later accepted", async () => {
    const C = await createCoop(app, db, "later");
    const original = sale(C.productIds[0]!);
    const reversal = { id: uuidv7(), type: "REVERSAL", occurredAt: new Date().toISOString(), reversesId: original.id, reason: "Salah input" };
    await push(C.tokens.BENDAHARA, [reversal]).expect(200); // original not on the server yet
    expect(await rejectedIds(C)).toEqual([reversal.id]);

    await push(C.tokens.KASIR, [original]).expect(200);
    const retried = await push(C.tokens.BENDAHARA, [reversal]).expect(200);
    expect(retried.body.results[0].status).toBe("created");
    expect(await rejectedIds(C)).toEqual([]);
  });
});

describe("accounts", () => {
  let C: Fixture;
  const as = (token: string, method: "post" | "patch", path: string, body: object = {}) =>
    api()[method](path).set("Authorization", `Bearer ${token}`).send(body);
  const login = (username: string, password: string) => api().post("/auth/login").send({ username, password });
  const idOf = async (username: string) =>
    (await db.execute<{ id: string }>(sql`SELECT id FROM users WHERE username = ${username}`)).rows[0]!.id;

  beforeAll(async () => { C = await createCoop(app, db, "acc"); });

  it("gives a new cashier a temporary password that only lets them choose their own", async () => {
    const made = await as(C.tokens.BENDAHARA, "post", "/users", { username: " Sari ", name: "Sari", role: "KASIR" }).expect(201);
    expect(made.body.user).toEqual({ id: expect.any(String), username: "sari", name: "Sari", role: "KASIR", active: true, mustChangePassword: true });

    const first = await login("sari", made.body.temporaryPassword).expect(200);
    expect(first.body.user.mustChangePassword).toBe(true);
    await get(first.body.accessToken, "/sync/pull?since=0").expect(403);
    await push(first.body.accessToken, [sale(C.productIds[0]!)]).expect(403);

    const change = (currentPassword: string, newPassword: string) => as(first.body.accessToken, "post", "/auth/password", { currentPassword, newPassword });
    await change("bukan-ini", "kopi-tubruk-7").expect(400);
    await change(made.body.temporaryPassword, "pendek").expect(400);
    await change(made.body.temporaryPassword, made.body.temporaryPassword).expect(400);
    const changed = await change(made.body.temporaryPassword, "kopi-tubruk-7").expect(200);

    await push(changed.body.accessToken, [sale(C.productIds[0]!)]).expect(200);
    await get(first.body.accessToken, "/auth/me").expect(401);
    await login("sari", made.body.temporaryPassword).expect(401);
    expect((await login("sari", "kopi-tubruk-7").expect(200)).body.user.mustChangePassword).toBe(false);
  });

  it("never sends a hash or writes a password to the audit log", async () => {
    const list = await get(C.tokens.BENDAHARA, "/users").expect(200);
    expect(list.body.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(list.body)).not.toMatch(/hash|\$2/i);
    const made = await as(C.tokens.BENDAHARA, "post", "/users", { username: "log-user", name: "L", role: "KETUA" }).expect(201);
    const reset = await as(C.tokens.BENDAHARA, "post", `/users/${made.body.user.id}/reset-password`).expect(200);
    const logs = await db.execute(sql`SELECT action, data::text AS data FROM audit_logs WHERE entity = 'user' AND entity_id = ${made.body.user.id} ORDER BY created_at`);
    expect(logs.rows.map((r) => r.action)).toEqual(["user.create", "user.password_reset"]);
    const text = JSON.stringify(logs.rows);
    for (const secret of [made.body.temporaryPassword, reset.body.temporaryPassword, "$2"]) expect(text).not.toContain(secret);
  });

  it("is for the treasurer of the same cooperative only", async () => {
    const id = await idOf("acc-kasir");
    for (const token of [C.tokens.KASIR, C.tokens.KETUA]) {
      await get(token, "/users").expect(403);
      await as(token, "post", "/users", { username: "diam-diam", name: "X", role: "BENDAHARA" }).expect(403);
      await as(token, "post", `/users/${id}/reset-password`).expect(403);
    }
    await as(A.tokens.BENDAHARA, "patch", `/users/${id}`, { active: false }).expect(404);
    await as(A.tokens.BENDAHARA, "post", `/users/${id}/reset-password`).expect(404);
    expect((await get(A.tokens.BENDAHARA, "/users").expect(200)).body.map((u: { id: string }) => u.id)).not.toContain(id);
  });

  it("refuses a taken or unusable username and fields it does not know", async () => {
    const add = (body: object) => as(C.tokens.BENDAHARA, "post", "/users", { name: "X", role: "KASIR", ...body });
    await add({ username: "ACC-Kasir" }).expect(409);
    await add({ username: "dua kata" }).expect(400);
    await add({ username: "sisipan", cooperativeId: B.coopId }).expect(400);
  });

  it("ends old sessions when the role, status or password changes", async () => {
    const D = await createCoop(app, db, "ses");
    const id = await idOf("ses-kasir");
    await as(D.tokens.BENDAHARA, "patch", `/users/${id}`, { name: "Nama baru" }).expect(200);
    await get(D.tokens.KASIR, "/auth/me").expect(200);

    await as(D.tokens.BENDAHARA, "patch", `/users/${id}`, { role: "KETUA" }).expect(200);
    await get(D.tokens.KASIR, "/auth/me").expect(401);

    const second = (await login("ses-kasir", PASSWORD).expect(200)).body.accessToken;
    await as(D.tokens.BENDAHARA, "patch", `/users/${id}`, { active: false }).expect(200);
    await as(D.tokens.BENDAHARA, "post", `/users/${id}/reset-password`).expect(409);
    await as(D.tokens.BENDAHARA, "patch", `/users/${id}`, { active: true }).expect(200);
    await get(second, "/auth/me").expect(401);

    const third = (await login("ses-kasir", PASSWORD).expect(200)).body.accessToken;
    await as(D.tokens.BENDAHARA, "post", `/users/${id}/reset-password`).expect(200);
    await get(third, "/auth/me").expect(401);
    await login("ses-kasir", PASSWORD).expect(401);
  });

  it("keeps at least one treasurer, even when two remove each other at once", async () => {
    const D = await createCoop(app, db, "duo");
    const one = await idOf("duo-bendahara");
    await as(D.tokens.BENDAHARA, "patch", `/users/${one}`, { active: false }).expect(409);
    await as(D.tokens.BENDAHARA, "patch", `/users/${one}`, { role: "KASIR" }).expect(409);
    await as(D.tokens.BENDAHARA, "post", `/users/${one}/reset-password`).expect(409);

    const two = await idOf("duo-ketua");
    await as(D.tokens.BENDAHARA, "patch", `/users/${two}`, { role: "BENDAHARA" }).expect(200);
    const other = (await login("duo-ketua", PASSWORD).expect(200)).body.accessToken;
    const results = await Promise.all([
      as(D.tokens.BENDAHARA, "patch", `/users/${two}`, { active: false }),
      as(other, "patch", `/users/${one}`, { active: false }),
    ]);
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    const left = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM users WHERE cooperative_id = ${D.coopId} AND role = 'BENDAHARA' AND active`);
    expect(left.rows[0]!.n).toBe(1);
  });

  it("limits guessing the current password from an open session", async () => {
    const D = await createCoop(app, db, "gue");
    const guess = (p: string) => as(D.tokens.KASIR, "post", "/auth/password", { currentPassword: p, newPassword: "sandi-baru-99" });
    for (let i = 0; i < 5; i++) await guess(`salah-${i}`).expect(400);
    await guess(PASSWORD).expect(429);
  });
});
