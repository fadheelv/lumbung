import {
  MAX_PUSH_BATCH,
  SyncPullResponse,
  SyncPushResponse,
  uuidv7,
  type TransactionDraft,
  type TransactionInput,
} from "@lumbung/shared";
import { markExpired } from "./send";
import type { LumbungDB, Session } from "./db";

export class AuthExpiredError extends Error {}
export class HttpError extends Error {
  constructor(readonly status: number) {
    super(`Server menjawab ${status}`);
  }
}

export interface SyncReport {
  pushed: number;
  rejected: number;
  pulled: number;
}

type FetchFn = typeof fetch;
const PUSH_BATCH = Math.min(50, MAX_PUSH_BATCH);

/**
 * Offline-first sync:
 *  1. Every transaction is written to the local outbox first, with a UUIDv7 made on the device.
 *  2. push() sends the outbox; the server treats a known id as "duplicate", so resending is always safe.
 *  3. pull() asks for everything after the last server sequence it saw (never the device clock).
 */
export class SyncEngine {
  private running: Promise<SyncReport> | null = null;

  constructor(
    private readonly db: LumbungDB,
    private readonly baseUrl: string,
    private readonly fetchFn: FetchFn = (...a) => fetch(...a),
  ) {}

  async deviceId(): Promise<string> {
    let id = await this.db.getMeta<string>("deviceId");
    if (!id) {
      id = uuidv7();
      await this.db.setMeta("deviceId", id);
    }
    return id;
  }

  /** Record locally. Works with no network at all. */
  async record(tx: TransactionDraft): Promise<TransactionInput> {
    const payload = { ...tx, id: tx.id ?? uuidv7(), occurredAt: tx.occurredAt ?? new Date().toISOString() } as TransactionInput;
    await this.db.outbox.add({ id: payload.id, payload, createdAt: new Date().toISOString(), status: "pending", attempts: 0 });
    return payload;
  }

  /** Put a refused item back in the queue, e.g. after the thing it was waiting for has arrived. */
  async retryRejected(id: string): Promise<void> {
    await this.db.outbox.where("id").equals(id).and((o) => o.status === "rejected").modify((o) => {
      o.status = "pending";
      o.attempts = 0;
      delete o.error;
    });
  }

  /**
   * Give up on a refused item. The server is told first (it keeps the reason in the audit log), so a sale
   * can never just vanish from a phone. Needs a connection on purpose.
   */
  async discardRejected(id: string, reason: string): Promise<void> {
    const session = await this.db.getMeta<Session>("session");
    if (!session) throw new AuthExpiredError("Login dulu.");
    // Only refused items can be given up on; a pending one is still on its way to the books.
    if ((await this.db.outbox.get(id))?.status !== "rejected") return;
    try {
      await this.request(session, "/sync/discard", { method: "POST", body: JSON.stringify({ id, reason }) });
    } catch (err) {
      if (err instanceof HttpError && err.status === 409) {
        // The server already has it (a reply was lost earlier). Re-queue so the next sync reconciles it.
        await this.retryRejected(id);
        throw new Error("Transaksi ini ternyata sudah tercatat di server. Tidak dibuang, dikirim ulang untuk dirapikan.");
      }
      throw err;
    }
    await this.db.outbox.where("id").equals(id).and((o) => o.status === "rejected").delete();
  }

  /** One sync at a time; concurrent callers share the same run. */
  sync(): Promise<SyncReport> {
    if (!this.running) {
      this.running = this.run().finally(() => {
        this.running = null;
      });
    }
    return this.running;
  }

  /** A sync that starts now. sync() may join a run whose pull began before a change made on the server. */
  async syncFresh(): Promise<SyncReport> {
    await this.running?.catch(() => undefined);
    return this.sync();
  }

  private async run(): Promise<SyncReport> {
    const session = await this.db.getMeta<Session>("session");
    if (!session) return { pushed: 0, rejected: 0, pulled: 0 };
    const report = { pushed: 0, rejected: 0, pulled: 0 };
    await this.push(session, report);
    await this.pull(session, report);
    await this.db.setMeta("lastSyncAt", new Date().toISOString());
    return report;
  }

  private async request(session: Session, path: string, init?: RequestInit): Promise<unknown> {
    const res = await this.fetchFn(`${this.baseUrl}${path}`, {
      ...init,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.token}`, ...init?.headers },
    });
    if (res.status === 401) {
      await markExpired(this.db, session.token);
      throw new AuthExpiredError("Sesi habis, silakan login lagi. Data yang belum terkirim tetap aman.");
    }
    if (!res.ok) throw new HttpError(res.status);
    return res.json();
  }

  private async push(session: Session, report: SyncReport) {
    const deviceId = await this.deviceId();
    for (;;) {
      const batch = await this.db.outbox.where("status").equals("pending").sortBy("createdAt");
      const chunk = batch.slice(0, PUSH_BATCH);
      if (chunk.length === 0) return;

      const body = await this.request(session, "/sync/push", {
        method: "POST",
        body: JSON.stringify({ deviceId, transactions: chunk.map((c) => c.payload) }),
      });
      const { results } = SyncPushResponse.parse(body);

      let progressed = false;
      await this.db.transaction("rw", this.db.outbox, async () => {
        for (const r of results) {
          if (r.status === "created" || r.status === "duplicate") {
            await this.db.outbox.delete(r.id);
            report.pushed++;
            progressed = true;
          } else if (r.permanent) {
            await this.db.outbox.update(r.id, { status: "rejected", error: r.error ?? "Ditolak server" });
            report.rejected++;
            progressed = true;
          } else {
            await this.db.outbox.where("id").equals(r.id).modify((item) => {
              item.attempts++;
              item.error = r.error;
            });
          }
        }
      });
      // Only temporary failures left: stop and retry on the next sync instead of looping.
      if (!progressed) return;
    }
  }

  private async pull(session: Session, report: SyncReport) {
    let cursor = (await this.db.getMeta<number>("cursor")) ?? 0;
    for (;;) {
      const page = SyncPullResponse.parse(await this.request(session, `/sync/pull?since=${cursor}&limit=200`));
      if (page.details && !(await this.db.getMeta<boolean>("hasDetails"))) {
        // Entries pulled before the server sent details have none, and the cursor is already past them. Read once from the start.
        await this.db.transaction("rw", this.db.meta, async () => {
          await this.db.setMeta("hasDetails", true);
          await this.db.setMeta("cursor", 0);
        });
        if (cursor > 0) { cursor = 0; continue; }
      }
      await this.db.transaction("rw", [this.db.transactions, this.db.products, this.db.members, this.db.meta], async () => {
        await this.db.transactions.bulkPut(page.transactions);
        // A pulled reversal marks the original as reversed, even if the original arrived in an earlier page.
        for (const t of page.transactions) {
          if (t.reversesId) await this.db.transactions.update(t.reversesId, { reversedById: t.id });
        }
        await this.db.products.clear();
        await this.db.products.bulkPut(page.products);
        await this.db.members.clear();
        await this.db.members.bulkPut(page.members);
        await this.db.setMeta("cursor", page.cursor);
      });
      report.pulled += page.transactions.length;
      cursor = page.cursor;
      if (!page.hasMore) return;
    }
  }
}
