import { beforeEach, describe, expect, it } from "vitest";
import { uuidv7, type SyncedTransactionDto } from "@lumbung/shared";
import { LumbungDB } from "../src/lib/db";
import { loadHistory, monthPeriod, monthsWithEntries } from "../src/lib/history";

let db: LumbungDB;
let seq = 0;
const entry = (occurredAt: string, over: Partial<SyncedTransactionDto> = {}): SyncedTransactionDto => ({
  id: uuidv7(), serverSeq: ++seq, type: "SALE", occurredAt, total: 10_000, createdBy: "Kasir", memberId: null, reversesId: null, reversedById: null, ...over,
});

beforeEach(() => { db = new LumbungDB(`history-${uuidv7()}`); seq = 0; });

describe("history periods", () => {
  it("knows how long each month is", () => {
    expect(monthPeriod("2026-12")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
    expect(monthPeriod("2028-02").to).toBe("2028-02-29");
  });

  it("cuts a month at midnight in Jakarta, not UTC", async () => {
    const before = entry("2026-11-30T16:59:59.999Z"); // 30 Nov 23:59 WIB
    const first = entry("2026-11-30T17:00:00.000Z"); // 1 Dec 00:00 WIB
    const last = entry("2026-12-31T16:59:59.999Z"); // 31 Dec 23:59 WIB
    const after = entry("2026-12-31T17:00:00.000Z"); // 1 Jan 00:00 WIB
    await db.transactions.bulkAdd([before, first, last, after]);
    const { rows } = await loadHistory(db, monthPeriod("2026-12"));
    expect(rows.map((t) => t.id)).toEqual([last.id, first.id]);
  });

  it("reads a range picked back to front", async () => {
    await db.transactions.add(entry("2026-12-10T03:00:00.000Z"));
    expect((await loadHistory(db, { from: "2026-12-12", to: "2026-12-08" })).rows).toHaveLength(1);
  });

  it("lists only months with entries, newest first, across years", async () => {
    await db.transactions.bulkAdd([entry("2025-11-10T03:00:00.000Z"), entry("2026-01-31T17:30:00.000Z"), entry("2026-04-02T03:00:00.000Z")]);
    expect(await monthsWithEntries(db)).toEqual(["2026-04", "2026-02", "2025-11"]);
    await db.transactions.clear();
    expect(await monthsWithEntries(db)).toEqual([]);
  });

  it("puts an entry that synced late on the day it happened", async () => {
    const recent = entry("2026-12-20T03:00:00.000Z");
    const late = entry("2026-12-15T03:00:00.000Z");
    await db.transactions.bulkAdd([recent, late]);
    expect((await loadHistory(db, null, 150)).rows.map((t) => t.id)).toEqual([recent.id, late.id]);
  });

  it("finds what a reversal cancels even when it is outside the period or the limit", async () => {
    const original = entry("2026-11-10T03:00:00.000Z", { type: "PURCHASE" });
    const reversal = entry("2026-12-02T03:00:00.000Z", { type: "REVERSAL", reversesId: original.id });
    await db.transactions.bulkAdd([original, reversal]);
    expect((await loadHistory(db, monthPeriod("2026-12"))).originals.get(original.id)?.type).toBe("PURCHASE");
    expect((await loadHistory(db, null, 1)).originals.get(original.id)?.type).toBe("PURCHASE");
  });
});
