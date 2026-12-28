import { describe, expect, it } from "vitest";
import { TransactionInput, uuidv7, type SyncedTransactionDto } from "@lumbung/shared";
import { clearDrafts, keepDraft, loadDraft, newRow, readRows, type GoodsRow } from "../src/lib/goods";
import { sameDayReversals } from "../src/lib/history";

const [RICE, SUGAR] = [uuidv7(), uuidv7()];
const row = (productId: string, qty = "", price = ""): GoodsRow => ({ ...newRow(productId), qty, price });

describe("goods lines", () => {
  it("reads a supplier's note and ignores the empty last line", () => {
    const read = readRows("PURCHASE", [row(RICE, "10", "Rp70.000"), row(SUGAR, "4", "15000"), row("")]);
    expect(read).toEqual({ lines: [{ productId: RICE, qty: 10, price: 70_000 }, { productId: SUGAR, qty: 4, price: 15_000 }], skipped: 0, incomplete: 0 });
  });

  it("never drops a half-filled purchase line quietly", () => {
    expect(readRows("PURCHASE", [row(RICE, "10"), row(SUGAR, "", "15000"), row(RICE, "0", "1"), row("", "3")]).incomplete).toBe(4);
  });

  it("skips shelves without a figure, but takes zero as a real count", () => {
    const rows = [row(RICE, "0"), row(SUGAR)];
    expect(readRows("STOCK_COUNT", rows)).toEqual({ lines: [{ productId: RICE, qty: 0, price: 0 }], skipped: 1, incomplete: 0 });
    expect(readRows("OPENING_STOCK", rows)).toEqual({ lines: [], skipped: 2, incomplete: 0 });
    expect(readRows("STOCK_COUNT", [row("", "5")]).incomplete).toBe(1);
  });

  it("produces something the server accepts", () => {
    const { lines } = readRows("PURCHASE", [row(RICE, "10", "70000"), row(SUGAR, "4", "15000")]);
    const input = { id: uuidv7(), occurredAt: new Date().toISOString(), type: "PURCHASE", lines: lines.map((l) => ({ productId: l.productId, qty: l.qty, unitCost: l.price })) };
    expect(TransactionInput.safeParse(input).success).toBe(true);
  });

  it("keeps unsaved lines until someone logs out", () => {
    keepDraft("PURCHASE", [row(RICE, "10")]);
    expect(loadDraft("PURCHASE")[0]).toMatchObject({ productId: RICE, qty: "10" });
    clearDrafts();
    expect(loadDraft("PURCHASE")).toMatchObject([{ productId: "", qty: "" }]);
  });
});

describe("reversals in the list", () => {
  const tx = (occurredAt: string, over: Partial<SyncedTransactionDto> = {}): SyncedTransactionDto =>
    ({ id: uuidv7(), serverSeq: 1, type: "SALE", occurredAt, total: 1_000, createdBy: "K", memberId: null, reversesId: null, reversedById: null, ...over });
  // 23:50 on 1 December in Jakarta.
  const sold = tx("2026-12-01T16:50:00Z");
  const undo = (at: string) => tx(at, { type: "REVERSAL", reversesId: sold.id });
  const originals = new Map([[sold.id, sold]]);

  it("pairs a reversal with its entry on the same Jakarta day only", () => {
    const same = undo("2026-12-01T16:59:00Z");
    expect(sameDayReversals({ rows: [same, sold], originals }).get(sold.id)).toBe(same);
    expect(sameDayReversals({ rows: [undo("2026-12-01T17:01:00Z"), sold], originals }).size).toBe(0);
  });

  it("leaves a reversal visible when its entry is not in the list", () => {
    expect(sameDayReversals({ rows: [undo("2026-12-01T16:59:00Z")], originals }).size).toBe(0);
  });
});
