import { Inject, Injectable, NotFoundException, ConflictException } from "@nestjs/common";
import { uuidv7 } from "@lumbung/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { AuthUser } from "../common/auth-user";
import { DB, isUniqueViolation, type Db } from "../db/db";
import { auditLogs, journalLines, members, products, stockMovements } from "../db/schema";

export interface ProductPatch {
  name?: string;
  unit?: string;
  salePrice?: number;
  lowStockAt?: number;
  active?: boolean;
}

@Injectable()
export class CatalogService {
  constructor(@Inject(DB) private readonly db: Db) {}

  async listProducts(user: AuthUser) {
    return this.db
      .select({
        id: products.id,
        name: products.name,
        unit: products.unit,
        salePrice: products.salePrice,
        lowStockAt: products.lowStockAt,
        active: products.active,
        version: products.version,
        stock: sql<number>`COALESCE(SUM(${stockMovements.qtyDelta}), 0)::int`,
      })
      .from(products)
      .leftJoin(
        stockMovements,
        and(eq(stockMovements.productId, products.id), eq(stockMovements.cooperativeId, products.cooperativeId)),
      )
      .where(eq(products.cooperativeId, user.cooperativeId))
      .groupBy(products.id)
      .orderBy(asc(products.name));
  }

  async createProduct(user: AuthUser, data: Required<Pick<ProductPatch, "name" | "unit" | "salePrice">> & ProductPatch) {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(products)
        .values({ id: uuidv7(), cooperativeId: user.cooperativeId, ...data })
        .returning();
      await tx.insert(auditLogs).values({
        cooperativeId: user.cooperativeId, actorId: user.userId,
        action: "product.create", entity: "product", entityId: row!.id, data: { after: row },
      });
      return row!;
    });
  }

  /** Last write received by the server wins; the before/after pair is kept in the audit log (ADR-002). */
  async updateProduct(user: AuthUser, id: string, patch: ProductPatch) {
    return this.db.transaction(async (tx) => {
      const [before] = await tx
        .select()
        .from(products)
        .where(and(eq(products.id, id), eq(products.cooperativeId, user.cooperativeId)))
        .for("update");
      if (!before) throw new NotFoundException("Produk tidak ditemukan");
      const [after] = await tx
        .update(products)
        .set({ ...patch, version: sql`${products.version} + 1`, updatedAt: new Date() })
        .where(eq(products.id, id))
        .returning();
      await tx.insert(auditLogs).values({
        cooperativeId: user.cooperativeId, actorId: user.userId,
        action: "product.update", entity: "product", entityId: id, data: { before, after },
      });
      return after!;
    });
  }

  async listMembers(user: AuthUser) {
    return this.db
      .select({
        id: members.id,
        memberNo: members.memberNo,
        name: members.name,
        active: members.active,
        savingsBalance: sql<number>`COALESCE(SUM(${journalLines.credit} - ${journalLines.debit}), 0)::bigint`,
      })
      .from(members)
      .leftJoin(
        journalLines,
        and(
          eq(journalLines.memberId, members.id),
          eq(journalLines.cooperativeId, members.cooperativeId),
          eq(journalLines.account, "SIMPANAN_ANGGOTA"),
        ),
      )
      .where(eq(members.cooperativeId, user.cooperativeId))
      .groupBy(members.id)
      .orderBy(asc(members.memberNo));
  }

  async createMember(user: AuthUser, data: { memberNo: string; name: string }) {
    try {
      return await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(members)
          .values({ id: uuidv7(), cooperativeId: user.cooperativeId, ...data })
          .returning();
        await tx.insert(auditLogs).values({
          cooperativeId: user.cooperativeId, actorId: user.userId,
          action: "member.create", entity: "member", entityId: row!.id, data: { after: row },
        });
        return row!;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("Nomor anggota sudah dipakai");
      throw err;
    }
  }

  /** Members are never deleted: old journal lines point at them. Deactivating hides them from the forms. */
  async updateMember(user: AuthUser, id: string, patch: { memberNo?: string; name?: string; active?: boolean }) {
    try {
      return await this.db.transaction(async (tx) => {
        const [before] = await tx
          .select()
          .from(members)
          .where(and(eq(members.id, id), eq(members.cooperativeId, user.cooperativeId)))
          .for("update");
        if (!before) throw new NotFoundException("Anggota tidak ditemukan");
        if (before.active && patch.active === false) {
          const [row] = await tx
            .select({ balance: sql<string>`COALESCE(SUM(${journalLines.credit} - ${journalLines.debit}), 0)::bigint` })
            .from(journalLines)
            .where(and(
              eq(journalLines.memberId, id),
              eq(journalLines.cooperativeId, user.cooperativeId),
              eq(journalLines.account, "SIMPANAN_ANGGOTA"),
            ));
          // An inactive member cannot be picked for a withdrawal, so their money would be stuck.
          if (Number(row!.balance) !== 0) {
            throw new ConflictException("Saldo simpanan anggota ini belum nol. Selesaikan dulu simpanannya, baru dinonaktifkan.");
          }
        }
        const [after] = await tx.update(members).set(patch).where(eq(members.id, id)).returning();
        await tx.insert(auditLogs).values({
          cooperativeId: user.cooperativeId, actorId: user.userId,
          action: "member.update", entity: "member", entityId: id, data: { before, after },
        });
        return after!;
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("Nomor anggota sudah dipakai");
      throw err;
    }
  }
}
