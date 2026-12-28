import { z } from "zod";
import { Rupiah } from "./money.js";

const Id = z.string().uuid();
const Qty = z.number().int().positive().max(1_000_000);
const PositiveRupiah = Rupiah.positive();

const Base = z.object({
  /** UUIDv7 generated on the device. This is the idempotency key. */
  id: Id,
  /** When it happened on the device. Display only; ordering uses the server sequence. */
  occurredAt: z.string().datetime({ offset: true }),
  note: z.string().max(500).optional(),
});

export const SavingType = z.enum(["POKOK", "WAJIB", "SUKARELA"]);
export type SavingType = z.infer<typeof SavingType>;

export const SaleInput = Base.extend({
  type: z.literal("SALE"),
  memberId: Id.optional(),
  lines: z
    .array(z.object({ productId: Id, qty: Qty, unitPrice: Rupiah.nonnegative() }))
    .min(1)
    .max(100),
});

export const PurchaseInput = Base.extend({
  type: z.literal("PURCHASE"),
  supplier: z.string().max(120).optional(),
  lines: z
    .array(z.object({ productId: Id, qty: Qty, unitCost: Rupiah.nonnegative() }))
    .min(1)
    .max(100),
});

/**
 * Goods already on the shelf when a cooperative starts using the app. Quantities only: no money moved, so
 * it has no journal and a total of zero. Allowed once per product (reverse it to enter it again).
 */
export const OpeningStockInput = Base.extend({
  type: z.literal("OPENING_STOCK"),
  lines: z
    .array(z.object({ productId: Id, qty: Qty }))
    .min(1)
    .max(100),
});

export const SavingDepositInput = Base.extend({
  type: z.literal("SAVING_DEPOSIT"),
  memberId: Id,
  savingType: SavingType,
  amount: PositiveRupiah,
});

export const SavingWithdrawalInput = Base.extend({
  type: z.literal("SAVING_WITHDRAWAL"),
  memberId: Id,
  savingType: SavingType,
  amount: PositiveRupiah,
});

export const ExpenseInput = Base.extend({
  type: z.literal("EXPENSE"),
  category: z.string().min(1).max(60),
  amount: PositiveRupiah,
});

export const ReversalInput = Base.extend({
  type: z.literal("REVERSAL"),
  reversesId: Id,
  reason: z.string().trim().min(5).max(300),
});

export const TransactionInput = z.discriminatedUnion("type", [
  SaleInput,
  PurchaseInput,
  SavingDepositInput,
  SavingWithdrawalInput,
  ExpenseInput,
  ReversalInput,
  OpeningStockInput,
]);
export type TransactionInput = z.infer<typeof TransactionInput>;
export type TransactionType = TransactionInput["type"];
export const TRANSACTION_TYPES = [
  "SALE",
  "PURCHASE",
  "SAVING_DEPOSIT",
  "SAVING_WITHDRAWAL",
  "EXPENSE",
  "REVERSAL",
  "OPENING_STOCK",
] as const satisfies readonly TransactionType[];

/** Any transaction that is not itself a reversal. */
export type BaseTransactionInput = Exclude<TransactionInput, { type: "REVERSAL" }>;

export function transactionTotal(tx: BaseTransactionInput): number {
  switch (tx.type) {
    case "SALE":
      return tx.lines.reduce((sum, l) => sum + l.qty * l.unitPrice, 0);
    case "PURCHASE":
      return tx.lines.reduce((sum, l) => sum + l.qty * l.unitCost, 0);
    case "OPENING_STOCK":
      return 0;
    default:
      return tx.amount;
  }
}

/** A transaction before the device stamps its id and time. Distributes over the union. */
export type TransactionDraft = TransactionInput extends infer T
  ? T extends TransactionInput
    ? Omit<T, "id" | "occurredAt"> & Partial<Pick<T, "id" | "occurredAt">>
    : never
  : never;
