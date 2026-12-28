import { ConflictException, Inject, Injectable, Logger } from "@nestjs/common";
import {
  buildJournal,
  buildStockMovements,
  canCreateTransaction,
  effectiveOccurredAt,
  reverseJournal,
  reverseStockMovements,
  TransactionInput,
  transactionTotal,
  type JournalLine,
  type StockMovement,
  type SyncedTransactionDto,
  type SyncPullResponse,
  type SyncPushResult,
} from "@lumbung/shared";
import { and, asc, eq, gt, inArray, lte, sql } from "drizzle-orm";
import { stableHash } from "../common/stable-hash";
import type { AuthUser } from "../common/auth-user";
import { DB, isUniqueViolation, type Db, type DbTx } from "../db/db";
import {
  auditLogs,
  journalLines,
  members,
  products,
  stockMovements,
  transactions,
  users,
} from "../db/schema";

/** A business-rule rejection. Retrying the same payload will not change the answer. */
export class DomainError extends Error {}

const MAX_TRANSACTION_TOTAL = 2_000_000_000;

/** The parts of an entry a person would ask about later: which goods, at what price, what for, and why. */
function entryDetails(input: TransactionInput): Pick<SyncedTransactionDto, "lines" | "category" | "reason" | "note"> {
  return {
    ...(input.type === "SALE" ? { lines: input.lines.map((l) => ({ productId: l.productId, qty: l.qty, price: l.unitPrice })) } : {}),
    ...(input.type === "PURCHASE" ? { lines: input.lines.map((l) => ({ productId: l.productId, qty: l.qty, price: l.unitCost })) } : {}),
    ...(input.type === "EXPENSE" ? { category: input.category } : {}),
    ...("reason" in input ? { reason: input.reason } : {}),
    ...("note" in input && input.note ? { note: input.note } : {}),
  };
}

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(@Inject(DB) private readonly db: Db) {}

  /**
   * Each transaction is processed in its own DB transaction, so one bad item never blocks the rest
   * of the device's queue. Sending the same batch again is always safe.
   */
  async push(user: AuthUser, deviceId: string, items: unknown[]): Promise<SyncPushResult[]> {
    const results: SyncPushResult[] = [];
    for (const raw of items) {
      const parsed = TransactionInput.safeParse(raw);
      const id = parsed.success ? parsed.data.id : String((raw as { id?: unknown })?.id ?? "");
      if (!parsed.success) {
        const error = parsed.error.issues[0]?.message ?? "Data tidak valid";
        await this.logRejection(user, deviceId, id, raw, error);
        results.push({ id, status: "rejected", permanent: true, error });
        continue;
      }
      if (!canCreateTransaction(user.role, parsed.data.type)) {
        const error = "Peran Anda tidak boleh membuat transaksi ini";
        await this.logRejection(user, deviceId, id, raw, error);
        results.push({ id, status: "rejected", permanent: true, error });
        continue;
      }
      results.push(await this.pushOne(user, deviceId, parsed.data));
    }
    return results;
  }

  private async pushOne(user: AuthUser, deviceId: string, input: TransactionInput, attempt = 1): Promise<SyncPushResult> {
    try {
      return await this.db.transaction((tx) => this.record(tx, user, deviceId, input));
    } catch (err) {
      if (err instanceof DomainError) {
        await this.logRejection(user, deviceId, input.id, input, err.message);
        return { id: input.id, status: "rejected", permanent: true, error: err.message };
      }
      if (isUniqueViolation(err) && attempt === 1) {
        // Lost a race with a concurrent request carrying the same id: re-run and it resolves to "duplicate".
        return this.pushOne(user, deviceId, input, 2);
      }
      this.logger.error({ msg: "sync push failed", transactionId: input.id, err: String(err) });
      return { id: input.id, status: "rejected", permanent: false, error: "Gagal sementara, akan dicoba lagi" };
    }
  }

  /**
   * A refused transaction lives only on the phone that made it, and the cash may already be in the drawer.
   * Leaving a server-side trace lets the treasurer see it instead of it vanishing. Logged once per id,
   * and never allowed to fail the push itself.
   */
  private async logRejection(user: AuthUser, deviceId: string, id: string, raw: unknown, reason: string): Promise<void> {
    try {
      const entityId = id.slice(0, 64) || "unknown";
      const [seen] = await this.db
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(and(eq(auditLogs.cooperativeId, user.cooperativeId), eq(auditLogs.action, "sync.rejected"), eq(auditLogs.entityId, entityId)))
        .limit(1);
      if (seen) return;
      const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
      const parsed = TransactionInput.safeParse(raw);
      const total = parsed.success && parsed.data.type !== "REVERSAL" ? transactionTotal(parsed.data) : null;
      await this.db.insert(auditLogs).values({
        cooperativeId: user.cooperativeId,
        actorId: user.userId,
        action: "sync.rejected",
        entity: "transaction",
        entityId,
        data: { reason, deviceId, type: typeof item.type === "string" ? item.type.slice(0, 30) : null, occurredAt: typeof item.occurredAt === "string" ? item.occurredAt.slice(0, 40) : null, total },
      });
    } catch (err) {
      this.logger.error({ msg: "could not log rejection", transactionId: id, err: String(err) });
    }
  }

  /** The cashier gave up on a refused transaction. Only allowed if the server never recorded it. */
  async discard(user: AuthUser, id: string, reason: string): Promise<{ ok: true }> {
    const [recorded] = await this.db.select({ id: transactions.id }).from(transactions).where(eq(transactions.id, id)).limit(1);
    if (recorded) throw new ConflictException("Transaksi ini sudah tercatat di server, jadi tidak bisa dibuang.");
    const [already] = await this.db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.cooperativeId, user.cooperativeId), eq(auditLogs.action, "sync.discarded"), eq(auditLogs.entityId, id)))
      .limit(1);
    if (!already) {
      await this.db.insert(auditLogs).values({
        cooperativeId: user.cooperativeId,
        actorId: user.userId,
        action: "sync.discarded",
        entity: "transaction",
        entityId: id,
        data: { reason },
      });
    }
    return { ok: true };
  }

  private async record(tx: DbTx, user: AuthUser, deviceId: string, input: TransactionInput): Promise<SyncPushResult> {
    const coop = user.cooperativeId;
    // Serialise writes per cooperative so server_seq commits in order and pull cursors never skip a row.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${coop}, 0))`);

    const payloadHash = stableHash(input);
    const [existing] = await tx
      .select({ cooperativeId: transactions.cooperativeId, serverSeq: transactions.serverSeq, payloadHash: transactions.payloadHash })
      .from(transactions)
      .where(eq(transactions.id, input.id));
    if (existing) {
      if (existing.cooperativeId !== coop || existing.payloadHash !== payloadHash) {
        throw new DomainError("ID transaksi sudah dipakai untuk data lain");
      }
      return { id: input.id, status: "duplicate", serverSeq: existing.serverSeq };
    }

    const when = effectiveOccurredAt(new Date(input.occurredAt), new Date());
    let journal: JournalLine[];
    let stock: StockMovement[];
    let total: number;
    let memberId: string | null = null;
    let reversesId: string | null = null;

    if (input.type === "REVERSAL") {
      const [original] = await tx
        .select()
        .from(transactions)
        .where(and(eq(transactions.id, input.reversesId), eq(transactions.cooperativeId, coop)));
      if (!original) throw new DomainError("Transaksi yang mau dibatalkan tidak ditemukan");
      if (original.type === "REVERSAL") throw new DomainError("Pembatalan tidak bisa dibatalkan lagi");
      const [already] = await tx
        .select({ id: transactions.id })
        .from(transactions)
        .where(eq(transactions.reversesId, original.id));
      if (already) throw new DomainError("Transaksi ini sudah dibatalkan sebelumnya");

      const originalJournal = await tx.select().from(journalLines).where(eq(journalLines.transactionId, original.id));
      const originalStock = await tx.select().from(stockMovements).where(eq(stockMovements.transactionId, original.id));
      if (original.type === "STOCK_COUNT") {
        await this.assertNoLaterCount(tx, coop, originalStock.map((m) => m.productId), original.occurredAt);
      }
      journal = reverseJournal(
        originalJournal.map((l) => ({ account: l.account, debit: l.debit, credit: l.credit, ...(l.memberId ? { memberId: l.memberId } : {}) })),
      );
      stock = reverseStockMovements(originalStock.map((m) => ({ productId: m.productId, qtyDelta: m.qtyDelta })));
      total = original.total;
      memberId = original.memberId;
      reversesId = original.id;
    } else {
      total = transactionTotal(input);
      if (total > MAX_TRANSACTION_TOTAL) throw new DomainError("Nilai transaksi terlalu besar");
      if ("memberId" in input && input.memberId) {
        await this.assertMemberInCoop(tx, coop, input.memberId);
        memberId = input.memberId;
      }
      if (input.type === "SALE" || input.type === "PURCHASE" || input.type === "OPENING_STOCK" || input.type === "STOCK_COUNT") {
        await this.assertProductsInCoop(tx, coop, input.lines.map((l) => l.productId));
      }
      if (input.type === "OPENING_STOCK") {
        await this.assertNoOpeningStock(tx, coop, input.lines.map((l) => l.productId));
      }
      if (input.type === "OPENING_CASH" || input.type === "OPENING_SAVING") {
        if (total === 0) throw new DomainError("Saldo awal tidak boleh nol");
        await this.assertNoOpeningBalance(tx, coop, input.type, memberId);
      }
      if (input.type === "STOCK_COUNT") {
        await this.assertNoLaterCount(tx, coop, input.lines.map((l) => l.productId), when.at);
      }
      journal = buildJournal(input);
      stock = input.type === "STOCK_COUNT"
        ? buildStockMovements(input, await this.stockAt(tx, coop, input.lines.map((l) => l.productId), when.at))
        : buildStockMovements(input);
    }

    const [row] = await tx
      .insert(transactions)
      .values({
        id: input.id,
        cooperativeId: coop,
        type: input.type,
        occurredAt: when.at,
        createdById: user.userId,
        deviceId,
        total,
        memberId,
        note: "reason" in input ? [input.reason, input.type === "STOCK_COUNT" ? input.note : null].filter(Boolean).join(". ") : (input.note ?? null),
        payload: input,
        payloadHash,
        reversesId,
      })
      .returning({ serverSeq: transactions.serverSeq });

    if (journal.length) {
      await tx.insert(journalLines).values(
        journal.map((l) => ({ transactionId: input.id, cooperativeId: coop, account: l.account, debit: l.debit, credit: l.credit, memberId: l.memberId ?? null })),
      );
    }
    if (stock.length) {
      await tx.insert(stockMovements).values(
        stock.map((m) => ({ transactionId: input.id, cooperativeId: coop, productId: m.productId, qtyDelta: m.qtyDelta })),
      );
    }
    await tx.insert(auditLogs).values({
      cooperativeId: coop,
      actorId: user.userId,
      action: input.type === "REVERSAL" ? "transaction.reverse" : "transaction.create",
      entity: "transaction",
      entityId: input.id,
      data: { type: input.type, total, deviceId, ...(reversesId ? { reversesId } : {}),
        ...(when.clamped ? { clampedOccurredAt: { claimed: input.occurredAt, stored: when.at.toISOString() } } : {}),
      },
    });

    return { id: input.id, status: "created", serverSeq: row!.serverSeq };
  }

  private async assertProductsInCoop(tx: DbTx, coop: string, ids: string[]) {
    const unique = [...new Set(ids)];
    const found = await tx
      .select({ id: products.id })
      .from(products)
      .where(and(eq(products.cooperativeId, coop), inArray(products.id, unique)));
    if (found.length !== unique.length) throw new DomainError("Ada produk yang tidak dikenal");
  }

  /**
   * Book stock when a shelf was counted, not when the count arrived: sales made after the count may have synced
   * first, and those goods were still on the shelf. The per-cooperative lock keeps the figure still.
   */
  private async stockAt(tx: DbTx, coop: string, productIds: string[], at: Date): Promise<Map<string, number>> {
    const rows = await tx
      .select({ productId: stockMovements.productId, qty: sql<number>`SUM(${stockMovements.qtyDelta})::int` })
      .from(stockMovements)
      .innerJoin(transactions, eq(transactions.id, stockMovements.transactionId))
      .where(and(eq(stockMovements.cooperativeId, coop), inArray(stockMovements.productId, productIds), lte(transactions.occurredAt, at)))
      .groupBy(stockMovements.productId);
    return new Map(rows.map((r) => [r.productId, Number(r.qty)]));
  }

  /**
   * A later count already settled the shelf. Recording or undoing an older one on top would apply the same
   * difference twice.
   */
  private async assertNoLaterCount(tx: DbTx, coop: string, productIds: string[], at: Date) {
    const later = await tx
      .selectDistinct({ name: products.name })
      .from(stockMovements)
      .innerJoin(transactions, eq(transactions.id, stockMovements.transactionId))
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .where(and(
        eq(transactions.cooperativeId, coop),
        eq(transactions.type, "STOCK_COUNT"),
        gt(transactions.occurredAt, at),
        inArray(stockMovements.productId, productIds),
        sql`NOT EXISTS (SELECT 1 FROM transactions r WHERE r.reverses_id = ${transactions.id})`,
      ));
    if (later.length) {
      throw new DomainError(`${later.map((r) => r.name).join(", ")} sudah dihitung lagi sesudah itu, jadi hitungan yang lebih baru yang dipakai.`);
    }
  }

  /** Two phones entering the same shelf would double it. The per-cooperative lock makes this check race-free. */
  private async assertNoOpeningStock(tx: DbTx, coop: string, productIds: string[]) {
    const taken = await tx
      .selectDistinct({ name: products.name })
      .from(stockMovements)
      .innerJoin(transactions, eq(transactions.id, stockMovements.transactionId))
      .innerJoin(products, eq(products.id, stockMovements.productId))
      .where(and(
        eq(transactions.cooperativeId, coop),
        eq(transactions.type, "OPENING_STOCK"),
        inArray(stockMovements.productId, productIds),
        sql`NOT EXISTS (SELECT 1 FROM transactions r WHERE r.reverses_id = ${transactions.id})`,
      ));
    if (taken.length) {
      throw new DomainError(`Stok awal ${taken.map((r) => r.name).join(", ")} sudah pernah diisi. Batalkan dulu yang lama kalau salah.`);
    }
  }

  /** One opening cash per cooperative, one opening saving per member. Race-free for the same reason as above. */
  private async assertNoOpeningBalance(tx: DbTx, coop: string, type: "OPENING_CASH" | "OPENING_SAVING", memberId: string | null) {
    const [taken] = await tx
      .select({ id: transactions.id })
      .from(transactions)
      .where(and(
        eq(transactions.cooperativeId, coop),
        eq(transactions.type, type),
        memberId ? eq(transactions.memberId, memberId) : undefined,
        sql`NOT EXISTS (SELECT 1 FROM transactions r WHERE r.reverses_id = ${transactions.id})`,
      ))
      .limit(1);
    if (taken) {
      throw new DomainError(`${type === "OPENING_CASH" ? "Saldo awal kas" : "Simpanan awal anggota ini"} sudah pernah diisi. Batalkan dulu yang lama kalau salah.`);
    }
  }

  private async assertMemberInCoop(tx: DbTx, coop: string, memberId: string) {
    const [m] = await tx
      .select({ id: members.id })
      .from(members)
      .where(and(eq(members.cooperativeId, coop), eq(members.id, memberId)));
    if (!m) throw new DomainError("Anggota tidak dikenal");
  }

  async pull(user: AuthUser, since: number, limit: number): Promise<SyncPullResponse> {
    const coop = user.cooperativeId;
    const rows = await this.db
      .select({
        id: transactions.id,
        serverSeq: transactions.serverSeq,
        type: transactions.type,
        occurredAt: transactions.occurredAt,
        total: transactions.total,
        memberId: transactions.memberId,
        reversesId: transactions.reversesId,
        createdBy: users.name,
        /** As the device sent it and validated on the way in. Never returned whole: see entryDetails(). */
        payload: transactions.payload,
      })
      .from(transactions)
      .innerJoin(users, eq(users.id, transactions.createdById))
      .where(and(eq(transactions.cooperativeId, coop), gt(transactions.serverSeq, since)))
      .orderBy(asc(transactions.serverSeq))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const page = rows.slice(0, limit);
    const ids = page.map((r) => r.id);
    const reversals = ids.length
      ? await this.db
          .select({ id: transactions.id, reversesId: transactions.reversesId })
          .from(transactions)
          .where(and(eq(transactions.cooperativeId, coop), inArray(transactions.reversesId, ids)))
      : [];
    const stockOnlyIds = page.filter((r) => r.type === "OPENING_STOCK" || r.type === "STOCK_COUNT").map((r) => r.id);
    const stockOnlyRows = stockOnlyIds.length
      ? await this.db
          .select({ transactionId: stockMovements.transactionId, productId: stockMovements.productId, qty: stockMovements.qtyDelta })
          .from(stockMovements)
          .where(and(eq(stockMovements.cooperativeId, coop), inArray(stockMovements.transactionId, stockOnlyIds)))
      : [];
    const reversedBy = new Map(reversals.map((r) => [r.reversesId!, r.id]));

    const [productRows, memberRows, stockRows] = await Promise.all([
      this.db.select().from(products).where(eq(products.cooperativeId, coop)).orderBy(asc(products.name)),
      this.db.select().from(members).where(eq(members.cooperativeId, coop)).orderBy(asc(members.memberNo)),
      this.db
        .select({ productId: stockMovements.productId, qty: sql<number>`COALESCE(SUM(${stockMovements.qtyDelta}), 0)::int` })
        .from(stockMovements)
        .where(eq(stockMovements.cooperativeId, coop))
        .groupBy(stockMovements.productId),
    ]);
    const stockOf = new Map(stockRows.map((r) => [r.productId, Number(r.qty)]));

    return {
      cursor: page.at(-1)?.serverSeq ?? since,
      hasMore,
      details: true,
      transactions: page.map(({ payload, ...r }) => {
        const input = payload as TransactionInput;
        return {
          ...r,
          occurredAt: r.occurredAt.toISOString(),
          reversedById: reversedBy.get(r.id) ?? null,
          ...(input.type === "OPENING_STOCK" || input.type === "STOCK_COUNT"
            ? {
                stockLines: stockOnlyRows.filter((l) => l.transactionId === r.id).map(({ productId, qty }) => {
                  const counted = input.type === "STOCK_COUNT" ? input.lines.find((l) => l.productId === productId)?.counted : undefined;
                  return { productId, qty, ...(counted === undefined ? {} : { counted }) };
                }),
              }
            : {}),
          ...entryDetails(input),
        };
      }),
      products: productRows.map((p) => ({
        id: p.id, name: p.name, unit: p.unit, salePrice: p.salePrice, active: p.active, version: p.version,
        stock: stockOf.get(p.id) ?? 0, lowStockAt: p.lowStockAt,
      })),
      members: memberRows.map((m) => ({ id: m.id, memberNo: m.memberNo, name: m.name, active: m.active })),
    };
  }
}
