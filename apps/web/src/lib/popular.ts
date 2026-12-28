import type { LumbungDB } from "./db";

const DAYS = 30;

/**
 * The products customers ask for most often, from this device's copy of the last month plus what it has not sent yet.
 * Counts sales, not quantity: one buyer taking 50 kg of fertiliser is still a single tap for the cashier.
 */
export async function popularProducts(db: LumbungDB, limit = 6, now = Date.now()): Promise<string[]> {
  const since = new Date(now - DAYS * 86_400_000).toISOString();
  const outbox = await db.outbox.toArray();
  const cancelled = new Set(outbox.flatMap((o) => (o.payload.type === "REVERSAL" ? [o.payload.reversesId] : [])));
  const sales = [
    ...(await db.transactions.where("occurredAt").aboveOrEqual(since).filter((t) => t.type === "SALE" && !t.reversedById && !cancelled.has(t.id)).toArray()).map((t) => t.lines ?? []),
    ...outbox.flatMap((o) => (o.payload.type === "SALE" ? [o.payload.lines] : [])),
  ];
  const times = new Map<string, number>();
  for (const lines of sales) for (const id of new Set(lines.map((l) => l.productId))) times.set(id, (times.get(id) ?? 0) + 1);
  return [...times].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(([id]) => id);
}
