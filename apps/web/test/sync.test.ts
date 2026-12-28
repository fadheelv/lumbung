import { beforeEach, describe, expect, it } from "vitest";
import { uuidv7, type TransactionInput } from "@lumbung/shared";
import { LumbungDB } from "../src/lib/db";
import { SyncEngine } from "../src/lib/sync";

const PRODUCT = { id: uuidv7(), name: "Beras", unit: "kg", salePrice: 15_000, active: true, version: 1 };

/** A tiny in-memory stand-in for the API with the same idempotency rules. */
function fakeServer() {
  const stored: { tx: TransactionInput; seq: number }[] = [];
  let seq = 0;
  const discarded: string[] = [];
  let mode: "ok" | "offline" | "expired" = "ok";
  let pushCalls = 0;
  let details = false;
  const pulls: number[] = [];
  const fetchFn = (async (url: string, init?: RequestInit) => {
    if (mode === "offline") throw new TypeError("Failed to fetch");
    if (mode === "expired") return new Response("{}", { status: 401 });
    const u = new URL(url, "http://x");
    if (u.pathname.endsWith("/sync/discard")) {
      const { id } = JSON.parse(String(init?.body)) as { id: string };
      if (stored.some((s) => s.tx.id === id)) return new Response("{}", { status: 409 });
      discarded.push(id);
      return Response.json({ ok: true });
    }
    if (u.pathname.endsWith("/sync/push")) {
      pushCalls++;
      const body = JSON.parse(String(init?.body)) as { transactions: TransactionInput[] };
      const results = body.transactions.map((tx) => {
        if (tx.type === "SALE" && tx.lines.some((l) => l.unitPrice < 0)) {
          return { id: tx.id, status: "rejected", permanent: true, error: "Data tidak valid" };
        }
        const found = stored.find((s) => s.tx.id === tx.id);
        if (found) return { id: tx.id, status: "duplicate", serverSeq: found.seq };
        stored.push({ tx, seq: ++seq });
        return { id: tx.id, status: "created", serverSeq: seq };
      });
      return Response.json({ results });
    }
    const since = Number(u.searchParams.get("since"));
    const limit = Number(u.searchParams.get("limit"));
    const page = stored.filter((s) => s.seq > since).slice(0, limit);
    pulls.push(since);
    return Response.json({
      cursor: page.at(-1)?.seq ?? since,
      hasMore: stored.filter((s) => s.seq > since).length > limit,
      transactions: page.map((s) => ({
        id: s.tx.id, serverSeq: s.seq, type: s.tx.type, occurredAt: s.tx.occurredAt, total: 15_000,
        createdBy: "Kasir", memberId: null, reversesId: s.tx.type === "REVERSAL" ? s.tx.reversesId : null, reversedById: null,
        ...(details && s.tx.type === "SALE" ? { lines: s.tx.lines.map((l) => ({ productId: l.productId, qty: l.qty, price: l.unitPrice })) } : {}),
      })),
      ...(details ? { details: true } : {}),
      products: [PRODUCT],
      members: [],
    });
  }) as typeof fetch;
  return {
    fetchFn,
    stored,
    discarded,
    /** The `since` of every pull so far. */
    pulls,
    sendDetails: () => { details = true; },
    get pushCalls() { return pushCalls; },
    setMode: (m: typeof mode) => { mode = m; },
  };
}

const sale = (unitPrice = 15_000) => ({
  type: "SALE" as const,
  lines: [{ productId: PRODUCT.id, qty: 1, unitPrice }],
});

let db: LumbungDB;
let server: ReturnType<typeof fakeServer>;
let engine: SyncEngine;

beforeEach(async () => {
  db = new LumbungDB(`test-${uuidv7()}`);
  server = fakeServer();
  engine = new SyncEngine(db, "http://api", server.fetchFn);
  await db.setMeta("session", {
    token: "t",
    user: { id: uuidv7(), name: "Kasir", username: "kasir", role: "KASIR" },
    cooperative: { id: uuidv7(), name: "Koperasi" },
  });
});

describe("offline-first sync", () => {
  it("records sales with no network and sends them once the connection returns", async () => {
    server.setMode("offline");
    await engine.record(sale());
    await engine.record(sale());
    await expect(engine.sync()).rejects.toThrow();
    expect(await db.outbox.count()).toBe(2);

    server.setMode("ok");
    const report = await engine.sync();
    expect(report.pushed).toBe(2);
    expect(await db.outbox.count()).toBe(0);
    expect(await db.transactions.count()).toBe(2);
    expect(server.stored).toHaveLength(2);
  });

  it("does not duplicate a sale when the response was lost and the push is repeated", async () => {
    const tx = await engine.record(sale());
    // Simulate: server stored it, but the phone never saw the reply.
    server.stored.push({ tx, seq: 1 });
    await engine.sync();
    expect(server.stored.filter((s) => s.tx.id === tx.id)).toHaveLength(1);
    expect(await db.outbox.count()).toBe(0);
  });

  it("parks permanently rejected items for a human instead of retrying forever", async () => {
    await engine.record(sale(-1));
    await engine.record(sale());
    const report = await engine.sync();
    expect(report).toMatchObject({ pushed: 1, rejected: 1 });
    const parked = await db.outbox.toArray();
    expect(parked).toHaveLength(1);
    expect(parked[0]).toMatchObject({ status: "rejected", error: "Data tidak valid" });

    const callsBefore = server.pushCalls;
    await engine.sync();
    expect(server.pushCalls).toBe(callsBefore);
  });

  it("keeps the queue when the session expires", async () => {
    await engine.record(sale());
    server.setMode("expired");
    await expect(engine.sync()).rejects.toThrow(/login lagi/);
    expect(await db.outbox.count()).toBe(1);
    expect(await db.getMeta("authExpired")).toBe(true);
  });

  it("reads the history once more when the server starts sending details, then carries on from the cursor", async () => {
    const old = await engine.record(sale());
    await engine.sync();
    expect((await db.transactions.get(old.id))!.lines).toBeUndefined();

    server.sendDetails();
    await engine.sync();
    expect((await db.transactions.get(old.id))!.lines).toEqual([{ productId: PRODUCT.id, qty: 1, price: 15_000 }]);
    expect(await db.transactions.count()).toBe(1);

    server.pulls.length = 0;
    await engine.sync();
    expect(server.pulls).toEqual([1]);
  });

  it("does not read twice on a new device", async () => {
    server.sendDetails();
    await engine.sync();
    expect(server.pulls).toEqual([0]);
  });

  it("pulls in pages and remembers the server cursor", async () => {
    for (let i = 0; i < 450; i++) await engine.record(sale());
    await engine.sync();
    expect(await db.transactions.count()).toBe(450);
    expect(await db.getMeta("cursor")).toBe(450);
    expect(await db.products.count()).toBe(1);
  });

  it("shares one run between concurrent sync calls", async () => {
    await engine.record(sale());
    await Promise.all([engine.sync(), engine.sync(), engine.sync()]);
    expect(server.pushCalls).toBe(1);
  });

  it("marks a transaction as reversed when the reversal arrives later", async () => {
    const tx = await engine.record(sale());
    await engine.sync();
    const rev = await engine.record({ type: "REVERSAL", reversesId: tx.id, reason: "Salah input" });
    await engine.sync();
    expect((await db.transactions.get(tx.id))?.reversedById).toBe(rev.id);
  });
});

describe("refused items", () => {
  async function park() {
    const tx = await engine.record(sale(-1));
    await engine.sync();
    expect((await db.outbox.get(tx.id))?.status).toBe("rejected");
    return tx;
  }

  it("can be sent again, and goes back to the normal queue", async () => {
    const tx = await park();
    await engine.retryRejected(tx.id);
    expect(await db.outbox.get(tx.id)).toMatchObject({ status: "pending", attempts: 0 });
    expect((await db.outbox.get(tx.id))?.error).toBeUndefined();
  });

  it("is only dropped after the server has been told why", async () => {
    const tx = await park();
    await engine.discardRejected(tx.id, "Salah catat harga");
    expect(server.discarded).toEqual([tx.id]);
    expect(await db.outbox.get(tx.id)).toBeUndefined();
  });

  it("stays on the phone when offline, so a sale cannot vanish silently", async () => {
    const tx = await park();
    server.setMode("offline");
    await expect(engine.discardRejected(tx.id, "Salah catat harga")).rejects.toThrow();
    expect(await db.outbox.get(tx.id)).toBeDefined();
  });

  it("is not dropped if the server turns out to have it, and is re-queued instead", async () => {
    const tx = await park();
    server.stored.push({ tx: tx, seq: 99 });
    await expect(engine.discardRejected(tx.id, "Salah catat harga")).rejects.toThrow(/sudah tercatat/);
    expect(await db.outbox.get(tx.id)).toMatchObject({ status: "pending" });
  });

  it("never discards an item that is still pending", async () => {
    const tx = await engine.record(sale());
    await engine.discardRejected(tx.id, "Salah catat harga");
    expect(await db.outbox.get(tx.id)).toBeDefined();
    expect(server.discarded).toEqual([]);
  });
});
