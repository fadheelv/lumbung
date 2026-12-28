import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

export const roleEnum = pgEnum("role", ["KASIR", "BENDAHARA", "KETUA"]);
export const transactionTypeEnum = pgEnum("transaction_type", [
  "SALE",
  "PURCHASE",
  "SAVING_DEPOSIT",
  "SAVING_WITHDRAWAL",
  "EXPENSE",
  "REVERSAL",
  "OPENING_STOCK",
  "OPENING_CASH",
  "OPENING_SAVING",
  "STOCK_COUNT",
]);
export const accountEnum = pgEnum("account", [
  "KAS",
  "SIMPANAN_ANGGOTA",
  "PENJUALAN",
  "PEMBELIAN",
  "BEBAN_OPERASIONAL",
  "MODAL_AWAL",
]);

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

export const cooperatives = pgTable("cooperatives", {
  id: uuid("id").primaryKey(),
  name: text("name").notNull(),
  createdAt: createdAt(),
});

export const users = pgTable(
  "users",
  {
    id: uuid("id").primaryKey(),
    cooperativeId: uuid("cooperative_id").notNull().references(() => cooperatives.id),
    username: text("username").notNull().unique(),
    passwordHash: text("password_hash").notNull(),
    name: text("name").notNull(),
    role: roleEnum("role").notNull(),
    active: boolean("active").notNull().default(true),
    /** Set while the password is one somebody else handed out. Until it is replaced the account can do nothing else. */
    mustChangePassword: boolean("must_change_password").notNull().default(false),
    /** Part of every token. Raising it ends all sessions of this user at once. */
    tokenVersion: integer("token_version").notNull().default(0),
    createdAt: createdAt(),
  },
  (t) => [index("users_coop_idx").on(t.cooperativeId)],
);

/** Minimal personal data on purpose: no NIK in the MVP (UU PDP, data minimisation). */
export const members = pgTable(
  "members",
  {
    id: uuid("id").primaryKey(),
    cooperativeId: uuid("cooperative_id").notNull().references(() => cooperatives.id),
    memberNo: text("member_no").notNull(),
    name: text("name").notNull(),
    active: boolean("active").notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("members_coop_no_uq").on(t.cooperativeId, t.memberNo)],
);

export const products = pgTable(
  "products",
  {
    id: uuid("id").primaryKey(),
    cooperativeId: uuid("cooperative_id").notNull().references(() => cooperatives.id),
    name: text("name").notNull(),
    unit: text("unit").notNull(),
    salePrice: integer("sale_price").notNull(),
    lowStockAt: integer("low_stock_at").notNull().default(5),
    active: boolean("active").notNull().default(true),
    /** Incremented on every change. Last write received by the server wins (ADR-002). */
    version: integer("version").notNull().default(1),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("products_coop_idx").on(t.cooperativeId),
    check("products_price_nonneg", sql`${t.salePrice} >= 0`),
  ],
);

/** Append-only (enforced by trigger). Corrections are REVERSAL transactions. */
export const transactions = pgTable(
  "transactions",
  {
    /** UUIDv7 generated on the device; doubles as the idempotency key. */
    id: uuid("id").primaryKey(),
    cooperativeId: uuid("cooperative_id").notNull().references(() => cooperatives.id),
    /** Assigned under a per-cooperative lock, so a pull cursor never skips a row (ADR-001). */
    serverSeq: serial("server_seq").notNull().unique(),
    type: transactionTypeEnum("type").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
    createdById: uuid("created_by_id").notNull().references(() => users.id),
    deviceId: text("device_id").notNull(),
    /** bigint: a cooperative's running totals pass 2^31 (about Rp 2.1 billion) over time. */
    total: bigint("total", { mode: "number" }).notNull(),
    memberId: uuid("member_id").references(() => members.id),
    note: text("note"),
    payload: jsonb("payload").notNull(),
    payloadHash: text("payload_hash").notNull(),
    /** A transaction can be reversed at most once. */
    reversesId: uuid("reverses_id").unique(),
  },
  (t) => [
    index("tx_coop_seq_idx").on(t.cooperativeId, t.serverSeq),
    index("tx_coop_occurred_idx").on(t.cooperativeId, t.occurredAt),
    check("tx_total_nonneg", sql`${t.total} >= 0`),
  ],
);

export const journalLines = pgTable(
  "journal_lines",
  {
    id: serial("id").primaryKey(),
    transactionId: uuid("transaction_id").notNull().references(() => transactions.id),
    cooperativeId: uuid("cooperative_id").notNull(),
    account: accountEnum("account").notNull(),
    debit: bigint("debit", { mode: "number" }).notNull(),
    credit: bigint("credit", { mode: "number" }).notNull(),
    memberId: uuid("member_id"),
  },
  (t) => [
    index("jl_coop_account_idx").on(t.cooperativeId, t.account),
    index("jl_coop_member_idx").on(t.cooperativeId, t.memberId),
    index("jl_tx_idx").on(t.transactionId),
    check(
      "jl_one_side",
      sql`${t.debit} >= 0 AND ${t.credit} >= 0 AND (${t.debit} = 0) <> (${t.credit} = 0)`,
    ),
  ],
);

export const stockMovements = pgTable(
  "stock_movements",
  {
    id: serial("id").primaryKey(),
    transactionId: uuid("transaction_id").notNull().references(() => transactions.id),
    cooperativeId: uuid("cooperative_id").notNull(),
    productId: uuid("product_id").notNull().references(() => products.id),
    qtyDelta: integer("qty_delta").notNull(),
  },
  (t) => [
    index("sm_coop_product_idx").on(t.cooperativeId, t.productId),
    index("sm_tx_idx").on(t.transactionId),
  ],
);

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: serial("id").primaryKey(),
    cooperativeId: uuid("cooperative_id").notNull(),
    actorId: uuid("actor_id").notNull(),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id").notNull(),
    data: jsonb("data").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("audit_coop_created_idx").on(t.cooperativeId, t.createdAt)],
);
