import { beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "@lumbung/shared";
import { Catalog } from "../src/lib/catalog";
import { LumbungDB } from "../src/lib/db";
import { SyncEngine } from "../src/lib/sync";

const input = { name: "Kopi", unit: "bks", salePrice: 2_000, lowStockAt: 3 };
const emptyPull = { cursor: 0, hasMore: false, transactions: [], members: [] };

let db: LumbungDB;
beforeEach(async () => {
  db = new LumbungDB(`test-${uuidv7()}`);
  await db.setMeta("session", { token: "t", user: { id: uuidv7(), name: "B", username: "b", role: "BENDAHARA" }, cooperative: { id: uuidv7(), name: "K" } });
});

/** The engine never syncs here, so what the test sees is what Catalog itself wrote. */
function withReply(reply: () => Response | Promise<Response>) {
  const engine = new SyncEngine(db, "http://api", (async () => { throw new TypeError("offline"); }) as typeof fetch);
  return new Catalog(db, engine, "http://api", (async () => reply()) as typeof fetch);
}

describe("catalog", () => {
  it("shows a saved product at once and keeps the stock already known", async () => {
    const id = uuidv7();
    await db.products.put({ id, ...input, active: true, version: 1, stock: 7 });
    await withReply(() => Response.json({ id, ...input, salePrice: 2_500, active: true, version: 2, cooperativeId: "x" })).saveProduct(id, { ...input, salePrice: 2_500 });
    expect(await db.products.get(id)).toEqual({ id, ...input, salePrice: 2_500, active: true, version: 2, stock: 7 });
  });

  it("passes on the server's reason and leaves the local list alone", async () => {
    const c = withReply(() => Response.json({ message: "Nomor anggota sudah dipakai" }, { status: 409 }));
    await expect(c.saveMember(null, { memberNo: "A-001", name: "Ani" })).rejects.toThrow("Nomor anggota sudah dipakai");
    expect(await db.members.count()).toBe(0);
  });

  it("warns that a dropped connection may still have saved", async () => {
    const c = withReply(() => { throw new TypeError("Failed to fetch"); });
    await expect(c.saveProduct(null, input)).rejects.toThrow("bisa saja sudah masuk");
  });

  it("syncFresh waits for a running pull, so a change made meanwhile is not missed", async () => {
    const id = uuidv7();
    let products: unknown[] = [];
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    let pulls = 0;
    const engine = new SyncEngine(db, "http://api", (async () => {
      const body = { ...emptyPull, products };
      if (++pulls === 1) await gate;
      return Response.json(body);
    }) as typeof fetch);
    const old = engine.sync();
    while (pulls === 0) await new Promise((r) => setTimeout(r, 1));
    products = [{ id, ...input, active: true, version: 1 }];
    const fresh = engine.syncFresh();
    release();
    await Promise.all([old, fresh]);
    expect(pulls).toBe(2);
    expect(await db.products.get(id)).toBeDefined();
  });
});
