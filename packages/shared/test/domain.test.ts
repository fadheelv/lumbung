import { describe, expect, it } from "vitest";
import {
  assertBalanced,
  buildJournal,
  buildStockMovements,
  effectiveOccurredAt,
  MAX_FUTURE_SKEW_MS,
  canCreateTransaction,
  formatRupiah,
  reverseJournal,
  SyncPushRequest,
  TransactionInput,
  transactionTotal,
  uuidv7,
  type BaseTransactionInput,
} from "../src/index.js";

const P1 = uuidv7();
const P2 = uuidv7();
const M1 = uuidv7();
const now = new Date().toISOString();

const sale: BaseTransactionInput = {
  id: uuidv7(),
  type: "SALE",
  occurredAt: now,
  lines: [
    { productId: P1, qty: 2, unitPrice: 15_000 },
    { productId: P2, qty: 1, unitPrice: 4_500 },
    { productId: P1, qty: 1, unitPrice: 15_000 },
  ],
};

describe("journal", () => {
  it("records a sale as cash in and revenue", () => {
    const lines = buildJournal(sale);
    expect(lines).toEqual([
      { account: "KAS", debit: 49_500, credit: 0 },
      { account: "PENJUALAN", debit: 0, credit: 49_500 },
    ]);
  });

  it("keeps savings in a per-member sub-ledger", () => {
    const lines = buildJournal({
      id: uuidv7(), type: "SAVING_DEPOSIT", occurredAt: now,
      memberId: M1, savingType: "WAJIB", amount: 25_000,
    });
    expect(lines[1]).toEqual({ account: "SIMPANAN_ANGGOTA", debit: 0, credit: 25_000, memberId: M1 });
  });

  it("adds opening stock without touching any account, and only for the treasurer", () => {
    const opening: BaseTransactionInput = {
      id: uuidv7(), type: "OPENING_STOCK", occurredAt: now, lines: [{ productId: P1, qty: 12 }, { productId: P2, qty: 3 }],
    };
    expect(buildJournal(opening)).toEqual([]);
    expect(transactionTotal(opening)).toBe(0);
    expect(buildStockMovements(opening)).toEqual([{ productId: P1, qtyDelta: 12 }, { productId: P2, qtyDelta: 3 }]);
    expect(TransactionInput.safeParse({ ...opening, lines: [{ productId: P1, qty: 0 }] }).success).toBe(false);
    expect(canCreateTransaction("BENDAHARA", "OPENING_STOCK")).toBe(true);
    expect(canCreateTransaction("KASIR", "OPENING_STOCK")).toBe(false);
    expect(canCreateTransaction("KETUA", "OPENING_STOCK")).toBe(false);
  });

  it("turns a stock count into the difference with the book, without touching any account", () => {
    const count: BaseTransactionInput = {
      id: uuidv7(), type: "STOCK_COUNT", occurredAt: now, reason: "Rusak", lines: [{ productId: P1, counted: 7 }, { productId: P2, counted: 4 }],
    };
    expect(buildJournal(count)).toEqual([]);
    expect(transactionTotal(count)).toBe(0);
    expect(buildStockMovements(count, new Map([[P1, 10], [P2, 4]])))
      .toEqual([{ productId: P1, qtyDelta: -3 }, { productId: P2, qtyDelta: 0 }]);
    expect(() => buildStockMovements(count)).toThrow();
    const lines = (l: unknown) => TransactionInput.safeParse({ ...count, lines: l }).success;
    expect(lines([{ productId: P1, counted: 0 }])).toBe(true);
    expect(lines([{ productId: P1, counted: -1 }])).toBe(false);
    expect(lines([{ productId: P1, counted: 1 }, { productId: P1, counted: 2 }])).toBe(false);
    expect(TransactionInput.safeParse({ ...count, reason: " " }).success).toBe(false);
    expect(canCreateTransaction("BENDAHARA", "STOCK_COUNT")).toBe(true);
    expect(canCreateTransaction("KASIR", "STOCK_COUNT")).toBe(false);
  });

  it("opens savings against opening equity, never against cash", () => {
    const lines = buildJournal({
      id: uuidv7(), type: "OPENING_SAVING", occurredAt: now, memberId: M1, amounts: { POKOK: 100_000, WAJIB: 60_000, SUKARELA: 0 },
    });
    expect(lines).toEqual([
      { account: "MODAL_AWAL", debit: 160_000, credit: 0 },
      { account: "SIMPANAN_ANGGOTA", debit: 0, credit: 160_000, memberId: M1 },
    ]);
  });

  it("produces balanced journals for every transaction type", () => {
    const all: BaseTransactionInput[] = [
      sale,
      { id: uuidv7(), type: "PURCHASE", occurredAt: now, lines: [{ productId: P1, qty: 10, unitCost: 12_000 }] },
      { id: uuidv7(), type: "SAVING_DEPOSIT", occurredAt: now, memberId: M1, savingType: "POKOK", amount: 100_000 },
      { id: uuidv7(), type: "SAVING_WITHDRAWAL", occurredAt: now, memberId: M1, savingType: "SUKARELA", amount: 5_000 },
      { id: uuidv7(), type: "EXPENSE", occurredAt: now, category: "Listrik", amount: 75_000 },
      { id: uuidv7(), type: "OPENING_CASH", occurredAt: now, amount: 2_000_000 },
      { id: uuidv7(), type: "OPENING_SAVING", occurredAt: now, memberId: M1, amounts: { POKOK: 100_000, WAJIB: 0, SUKARELA: 25_000 } },
    ];
    for (const tx of all) expect(() => assertBalanced(buildJournal(tx))).not.toThrow();
  });

  it("reversal mirrors the original and nets to zero", () => {
    const original = buildJournal(sale);
    const reversal = reverseJournal(original);
    const net = (acc: string) =>
      [...original, ...reversal]
        .filter((l) => l.account === acc)
        .reduce((s, l) => s + l.debit - l.credit, 0);
    expect(net("KAS")).toBe(0);
    expect(net("PENJUALAN")).toBe(0);
  });

  it("rejects unbalanced, fractional, or mixed lines", () => {
    expect(() => assertBalanced([{ account: "KAS", debit: 10, credit: 0 }, { account: "PENJUALAN", debit: 0, credit: 9 }])).toThrow();
    expect(() => assertBalanced([{ account: "KAS", debit: 10.5, credit: 0 }, { account: "PENJUALAN", debit: 0, credit: 10.5 }])).toThrow();
    expect(() => assertBalanced([{ account: "KAS", debit: 10, credit: 10 }, { account: "PENJUALAN", debit: 0, credit: 0 }])).toThrow();
  });
});

describe("stock", () => {
  it("merges lines per product and subtracts on sale", () => {
    expect(buildStockMovements(sale)).toEqual([
      { productId: P1, qtyDelta: -3 },
      { productId: P2, qtyDelta: -1 },
    ]);
  });
});

describe("validation", () => {
  it("rejects decimal rupiah and non-UUID ids", () => {
    expect(TransactionInput.safeParse({ ...sale, lines: [{ productId: P1, qty: 1, unitPrice: 10.5 }] }).success).toBe(false);
    expect(TransactionInput.safeParse({ ...sale, id: "abc" }).success).toBe(false);
  });

  it("requires a reason for reversals", () => {
    const r = { id: uuidv7(), type: "REVERSAL", occurredAt: now, reversesId: sale.id, reason: "x" };
    expect(TransactionInput.safeParse(r).success).toBe(false);
  });

  it("caps push batch size", () => {
    const txs = Array.from({ length: 201 }, () => ({ ...sale, id: uuidv7() }));
    expect(SyncPushRequest.safeParse({ deviceId: "d1", transactions: txs }).success).toBe(false);
  });
});

describe("roles", () => {
  it("lets kasir only sell and ketua only read", () => {
    expect(canCreateTransaction("KASIR", "SALE")).toBe(true);
    expect(canCreateTransaction("KASIR", "REVERSAL")).toBe(false);
    expect(canCreateTransaction("KETUA", "SALE")).toBe(false);
    expect(canCreateTransaction("BENDAHARA", "REVERSAL")).toBe(true);
  });
});

it("formats rupiah", () => {
  expect(formatRupiah(1_250_000)).toBe("Rp1.250.000");
  expect(formatRupiah(-500)).toBe("-Rp500");
});

describe("device clock", () => {
  const now = new Date("2026-12-21T05:00:00Z");
  it("keeps a past time and tolerates small clock skew", () => {
    const past = new Date(now.getTime() - 7 * 86_400_000);
    expect(effectiveOccurredAt(past, now)).toEqual({ at: past, clamped: false });
    const slightlyFast = new Date(now.getTime() + MAX_FUTURE_SKEW_MS);
    expect(effectiveOccurredAt(slightlyFast, now).clamped).toBe(false);
  });
  it("clamps a time in the future to now", () => {
    const future = new Date(now.getTime() + MAX_FUTURE_SKEW_MS + 1);
    expect(effectiveOccurredAt(future, now)).toEqual({ at: now, clamped: true });
  });
});

describe("oversized input", () => {
  it("is refused by its length, without a complaint per line", () => {
    const base = { id: "0199c0de-0000-7000-8000-000000000001", occurredAt: new Date().toISOString(), reason: "Hitung rutin" };
    for (const type of ["SALE", "PURCHASE", "OPENING_STOCK", "STOCK_COUNT"]) {
      const result = TransactionInput.safeParse({ ...base, type, lines: new Array(50_000).fill(null) });
      expect(result.success).toBe(false);
      expect(result.error!.issues).toHaveLength(1);
    }
  });
});
