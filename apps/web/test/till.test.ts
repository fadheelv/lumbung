import { beforeEach, describe, expect, it } from "vitest";
import { uuidv7, type SyncedTransactionDto, type TransactionInput } from "@lumbung/shared";
import { LumbungDB } from "../src/lib/db";
import { popularProducts } from "../src/lib/popular";
import { receiptCode, receiptText } from "../src/lib/receipt";

const [RICE, SUGAR, EGGS] = [uuidv7(), uuidv7(), uuidv7()];
let db: LumbungDB;
let seq = 0;
const line = (productId: string, qty = 1) => ({ productId, qty, price: 1_000 });
const sold = async (lines: ReturnType<typeof line>[], over: Partial<SyncedTransactionDto> = {}) => {
  const id = uuidv7();
  await db.transactions.add({ id, serverSeq: ++seq, type: "SALE", occurredAt: new Date().toISOString(), total: 1_000, createdBy: "K", memberId: null, reversesId: null, reversedById: null, lines, ...over });
  return id;
};
const queue = (payload: Record<string, unknown>) => {
  const id = uuidv7();
  const occurredAt = new Date().toISOString();
  return db.outbox.add({ id, payload: { id, occurredAt, ...payload } as TransactionInput, createdAt: occurredAt, status: "pending", attempts: 0 });
};
beforeEach(() => { db = new LumbungDB(`till-${uuidv7()}`); });

describe("popular products", () => {
  it("ranks by how many sales, not by quantity, and includes what is not sent yet", async () => {
    await sold([line(RICE, 50)]);
    await sold([line(SUGAR), line(SUGAR), line(EGGS)]);
    await sold([line(EGGS)]);
    await queue({ type: "SALE", lines: [{ productId: EGGS, qty: 1, unitPrice: 1_000 }, { productId: SUGAR, qty: 1, unitPrice: 1_000 }] });
    expect(await popularProducts(db)).toEqual([EGGS, SUGAR, RICE]);
    expect(await popularProducts(db, 1)).toEqual([EGGS]);
  });

  it("leaves out reversed sales, old sales, purchases, and rows without details", async () => {
    await sold([line(RICE)], { reversedById: uuidv7() });
    await sold([line(RICE)], { occurredAt: new Date(Date.now() - 31 * 86_400_000).toISOString() });
    await sold([line(RICE)], { type: "PURCHASE" });
    await sold([], { lines: undefined });
    await queue({ type: "REVERSAL", reversesId: await sold([line(SUGAR)]), reason: "salah" });
    expect(await popularProducts(db)).toEqual([]);
  });
});

describe("receipt", () => {
  const base = { id: "01940000-0000-7000-8000-00000abc12ef", at: "2026-12-28T04:05:00Z", cashier: "Kasir Contoh", total: 63_000,
    lines: [{ name: "Gula pasir 1 kg", unit: "kg", qty: 2, price: 17_000 }, { name: "Telur", unit: "kg", qty: 1, price: 29_000 }] };

  it("lists the goods, the total and the change, in Jakarta time", () => {
    const text = receiptText({ ...base, paid: 100_000 }, "Koperasi Desa").replace(/\u00a0/g, " ");
    expect(receiptCode(base.id)).toBe("BC12EF");
    for (const part of ["Koperasi Desa\nStruk BC12EF\n28 Desember 2026", "11.05 WIB", "2 kg x Rp17.000 = Rp34.000", "Total Rp63.000", "Uang diterima Rp100.000", "Kembalian Rp37.000"]) expect(text).toContain(part);
  });

  it("marks a later copy and does not invent the money received", () => {
    const text = receiptText({ ...base, copy: true }, "Koperasi Desa");
    expect(text).toContain("(salinan)");
    expect(text).not.toContain("Kembalian");
  });
});
