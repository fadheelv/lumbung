import type { SyncedTransactionDto } from "@lumbung/shared";
import type { LumbungDB } from "./db";

/** Calendar days in Jakarta time, both ends included: { from: "2026-12-01", to: "2026-12-31" }. */
export interface Period { from: string; to: string }

/** The Jakarta calendar day of an instant, as "YYYY-MM-DD". */
export const dayKey = (at: string | Date) => new Date(new Date(at).getTime() + 7 * 3600_000).toISOString().slice(0, 10);

const midnight = (day: string) => new Date(`${day}T00:00:00+07:00`);

/** Every day of a month given as "YYYY-MM". */
export function monthPeriod(month: string): Period {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return { from: `${month}-01`, to: `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}` };
}

/** Transactions that happened in the period, whichever way round the two dates were picked. */
function inPeriod(db: LumbungDB, { from, to }: Period) {
  const [first, last] = from <= to ? [from, to] : [to, from];
  const end = new Date(midnight(last).getTime() + 24 * 3600_000);
  return db.transactions.where("occurredAt").between(midnight(first).toISOString(), end.toISOString(), true, false);
}

/** Months that have at least one transaction, newest first, as "YYYY-MM". */
export async function monthsWithEntries(db: LumbungDB): Promise<string[]> {
  const oldest = await db.transactions.orderBy("occurredAt").first();
  const newest = await db.transactions.orderBy("occurredAt").last();
  if (!oldest || !newest) return [];
  const months: string[] = [];
  const stop = dayKey(oldest.occurredAt).slice(0, 7);
  for (let m = dayKey(newest.occurredAt).slice(0, 7); m >= stop; ) {
    if (await inPeriod(db, monthPeriod(m)).count()) months.push(m);
    const [y, n] = m.split("-").map(Number) as [number, number];
    m = new Date(Date.UTC(y, n - 2, 1)).toISOString().slice(0, 7);
  }
  return months;
}

export interface History {
  /** Newest first by when it happened, so an entry that synced late still sits on its own day. */
  rows: SyncedTransactionDto[];
  /** What each reversal in `rows` cancels. It may lie outside the period, and decides which way the cash moved. */
  originals: Map<string, SyncedTransactionDto>;
}

/** Reads the device's own copy, so it works offline. `limit` keeps only the latest entries; leave it out to read them all. */
export async function loadHistory(db: LumbungDB, period: Period | null, limit?: number): Promise<History> {
  const rows = period
    ? await inPeriod(db, period).toArray()
    : limit === undefined
      ? await db.transactions.toArray()
      : await db.transactions.orderBy("serverSeq").reverse().limit(limit).toArray();
  rows.sort((a, b) => dayKey(b.occurredAt).localeCompare(dayKey(a.occurredAt)) || b.occurredAt.localeCompare(a.occurredAt) || b.serverSeq - a.serverSeq);
  const found = await db.transactions.bulkGet(rows.flatMap((t) => (t.reversesId ? [t.reversesId] : [])));
  return { rows, originals: new Map(found.flatMap((t) => (t ? [[t.id, t] as const] : []))) };
}

/**
 * Entries undone on the day they were made, by the id of the entry, with the reversal that did it. Such a pair is one
 * mistake and moves nothing that day, so the list shows it as one row. Undone on a later day, the reversal keeps
 * its own row, because that is the day the money went back.
 */
export function sameDayReversals({ rows, originals }: History): Map<string, SyncedTransactionDto> {
  const listed = new Set(rows.map((t) => t.id));
  const pairs = new Map<string, SyncedTransactionDto>();
  for (const t of rows) {
    const original = t.type === "REVERSAL" && t.reversesId ? originals.get(t.reversesId) : undefined;
    if (original && listed.has(original.id) && dayKey(original.occurredAt) === dayKey(t.occurredAt)) pairs.set(original.id, t);
  }
  return pairs;
}
