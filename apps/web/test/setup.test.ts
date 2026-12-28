import { beforeEach, describe, expect, it } from "vitest";
import { uuidv7, type Role, type SyncedTransactionDto, type TransactionInput } from "@lumbung/shared";
import { LumbungDB } from "../src/lib/db";
import { hideSetup, loadSetup, startCashFromZero } from "../src/lib/setup";

const RICE = uuidv7();
let db: LumbungDB;
let seq = 0;
const signIn = (role: Role = "BENDAHARA", coop = uuidv7()) =>
  db.setMeta("session", { token: "t", user: { id: uuidv7(), name: "B", username: "b", role }, cooperative: { id: coop, name: "K" } });
const addProduct = () => db.products.put({ id: RICE, name: "Beras", unit: "kg", salePrice: 1_000, active: true, version: 1, stock: 0 });
const synced = (type: string, over: Partial<SyncedTransactionDto> = {}) =>
  db.transactions.add({ id: uuidv7(), serverSeq: ++seq, type, occurredAt: new Date().toISOString(), total: 1_000, createdBy: "B", memberId: null, reversesId: null, reversedById: null, ...over });
const queued = (payload: Record<string, unknown>, status: "pending" | "rejected" = "pending") => {
  const id = uuidv7();
  const occurredAt = new Date().toISOString();
  return db.outbox.add({ id, payload: { id, occurredAt, ...payload } as TransactionInput, createdAt: occurredAt, status, attempts: 0 });
};

beforeEach(async () => {
  db = new LumbungDB(`setup-${uuidv7()}`);
  await signIn();
  await db.setMeta("lastSyncAt", new Date().toISOString());
});

describe("setup guide", () => {
  it("waits for the first sync, when an old cooperative still looks empty", async () => {
    await db.meta.delete("lastSyncAt");
    expect(await loadSetup(db)).toBeNull();
  });

  it("ticks each step from the data, including what has not been sent yet, and leaves when all are done", async () => {
    expect(await loadSetup(db)).toMatchObject({ visible: true, done: 0 });
    await addProduct();
    expect(await loadSetup(db)).toMatchObject({ products: 1, stocked: 0, done: 1 });
    await queued({ type: "OPENING_CASH", amount: 500_000 });
    expect(await loadSetup(db)).toMatchObject({ cash: true, done: 2 });
    await queued({ type: "OPENING_STOCK", lines: [{ productId: RICE, qty: 5 }] });
    expect(await loadSetup(db)).toMatchObject({ stocked: 1, done: 3, visible: true });
    await queued({ type: "SALE", lines: [{ productId: RICE, qty: 1, unitPrice: 1_000 }] });
    expect(await loadSetup(db)).toMatchObject({ sold: true, done: 4, visible: false });
  });

  it("keeps the stock step done after the last item is sold, but not after the entry is reversed", async () => {
    await addProduct();
    const id = await synced("OPENING_STOCK", { stockLines: [{ productId: RICE, qty: 1 }] });
    await synced("SALE", { lines: [{ productId: RICE, qty: 1, price: 1_000 }] });
    expect(await loadSetup(db)).toMatchObject({ stocked: 1, sold: true });
    await db.transactions.update(id, { reversedById: uuidv7() });
    expect((await loadSetup(db))!.stocked).toBe(0);
  });

  it("does not count an opening balance that was refused or reversed", async () => {
    await queued({ type: "OPENING_CASH", amount: 500_000 }, "rejected");
    await synced("OPENING_CASH", { reversedById: uuidv7() });
    expect((await loadSetup(db))!.cash).toBe(false);
  });

  it("stays away from cashiers, the chair, and a book already in use", async () => {
    for (const role of ["KASIR", "KETUA"] as const) {
      await signIn(role);
      expect((await loadSetup(db))!.visible).toBe(false);
    }
    await signIn();
    for (let i = 0; i < 10; i++) await synced("SALE");
    expect((await loadSetup(db))!.visible).toBe(false);
  });

  it("remembers 'from zero' and 'hide' for this cooperative only", async () => {
    await startCashFromZero(db);
    expect(await loadSetup(db)).toMatchObject({ cash: false, cashFromZero: true, done: 1 });
    await hideSetup(db);
    expect((await loadSetup(db))!.visible).toBe(false);
    await signIn();
    expect(await loadSetup(db)).toMatchObject({ visible: true, cashFromZero: false, done: 0 });
  });
});
