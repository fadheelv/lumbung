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

export const MAX_LINES = 100;

/**
 * The length is checked before any line is looked at. Zod reports every bad element of an array that is too long,
 * so without this one request of half a million junk lines takes the server hundreds of megabytes to refuse.
 */
const checkedLines = <T extends z.ZodTypeAny>(lines: T) => z.array(z.unknown()).min(1).max(MAX_LINES).pipe(lines);
const linesOf = <T extends z.ZodTypeAny>(line: T) => checkedLines(z.array(line));

export const SaleInput = Base.extend({
  type: z.literal("SALE"),
  memberId: Id.optional(),
  lines: linesOf(z.object({ productId: Id, qty: Qty, unitPrice: Rupiah.nonnegative() })),
});

export const PurchaseInput = Base.extend({
  type: z.literal("PURCHASE"),
  supplier: z.string().max(120).optional(),
  lines: linesOf(z.object({ productId: Id, qty: Qty, unitCost: Rupiah.nonnegative() })),
});

/**
 * Goods already on the shelf when a cooperative starts using the app. Quantities only: no money moved, so
 * it has no journal and a total of zero. Allowed once per product (reverse it to enter it again).
 */
export const OpeningStockInput = Base.extend({
  type: z.literal("OPENING_STOCK"),
  lines: linesOf(z.object({ productId: Id, qty: Qty })),
});

/**
 * A physical count. The device sends what was on the shelf, not the difference: its idea of the stock may be
 * missing another phone's sales, so the server works out the difference (see buildStockMovements).
 */
export const StockCountInput = Base.extend({
  type: z.literal("STOCK_COUNT"),
  /** Why the shelf and the book differ. Always asked, because this is how missing goods get explained. */
  reason: z.string().trim().min(3).max(100),
  lines: checkedLines(
    z
      .array(z.object({ productId: Id, counted: z.number().int().nonnegative().max(1_000_000) }))
      .refine((lines) => new Set(lines.map((l) => l.productId)).size === lines.length, "Satu produk dihitung dua kali"),
  ),
});
export type StockCountInput = z.infer<typeof StockCountInput>;

/** Cash already in the drawer on day one. Allowed once per cooperative (reverse it to enter it again). */
export const OpeningCashInput = Base.extend({
  type: z.literal("OPENING_CASH"),
  amount: PositiveRupiah,
});

/**
 * Savings a member already had on day one. That money is part of the opening cash, so this moves no cash:
 * it only says how much of it belongs to the member. Allowed once per member.
 */
export const OpeningSavingInput = Base.extend({
  type: z.literal("OPENING_SAVING"),
  memberId: Id,
  amounts: z.object({ POKOK: Rupiah.nonnegative(), WAJIB: Rupiah.nonnegative(), SUKARELA: Rupiah.nonnegative() }),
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
  OpeningCashInput,
  OpeningSavingInput,
  StockCountInput,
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
  "OPENING_CASH",
  "OPENING_SAVING",
  "STOCK_COUNT",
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
    case "STOCK_COUNT":
      return 0;
    case "OPENING_SAVING":
      return tx.amounts.POKOK + tx.amounts.WAJIB + tx.amounts.SUKARELA;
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
