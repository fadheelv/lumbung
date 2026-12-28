import { z } from "zod";
import { TransactionInput } from "./transactions.js";

export const MAX_PUSH_BATCH = 200;

export const SyncPushRequest = z.object({
  deviceId: z.string().min(1).max(64),
  transactions: z.array(TransactionInput).min(1).max(MAX_PUSH_BATCH),
});
export type SyncPushRequest = z.infer<typeof SyncPushRequest>;

export const PushStatus = z.enum(["created", "duplicate", "rejected"]);
export type PushStatus = z.infer<typeof PushStatus>;

export const SyncPushResult = z.object({
  id: z.string(),
  status: PushStatus,
  serverSeq: z.number().int().optional(),
  error: z.string().optional(),
  /** Retrying a rejected item will not help; the client should surface it. */
  permanent: z.boolean().optional(),
});
export type SyncPushResult = z.infer<typeof SyncPushResult>;

export const SyncPushResponse = z.object({ results: z.array(SyncPushResult) });
export type SyncPushResponse = z.infer<typeof SyncPushResponse>;

export const ProductDto = z.object({
  id: z.string().uuid(),
  name: z.string(),
  unit: z.string(),
  salePrice: z.number().int(),
  active: z.boolean(),
  version: z.number().int(),
  /**
   * Server stock when this was pulled. Informational offline (ADR-001): subtract what is still in the outbox.
   * Optional so a newer app still syncs against an older server (the PWA can update before the API does).
   */
  stock: z.number().int().optional(),
  lowStockAt: z.number().int().optional(),
});
export type ProductDto = z.infer<typeof ProductDto>;

export const MemberDto = z.object({
  id: z.string().uuid(),
  memberNo: z.string(),
  name: z.string(),
  active: z.boolean(),
});
export type MemberDto = z.infer<typeof MemberDto>;

export const SyncedTransactionDto = z.object({
  id: z.string().uuid(),
  serverSeq: z.number().int(),
  type: z.string(),
  occurredAt: z.string(),
  total: z.number().int(),
  createdBy: z.string(),
  memberId: z.string().uuid().nullable(),
  reversesId: z.string().uuid().nullable(),
  reversedById: z.string().uuid().nullable(),
  /**
   * What an OPENING_STOCK or STOCK_COUNT changed; they have no amount to recognise them by. `qty` is the change,
   * `counted` what was on the shelf (counts only). Absent for other types and older servers.
   */
  stockLines: z.array(z.object({ productId: z.string().uuid(), qty: z.number().int(), counted: z.number().int().optional() })).optional(),
  /** What was sold or bought, at the price of that moment (SALE and PURCHASE only). */
  lines: z.array(z.object({ productId: z.string().uuid(), qty: z.number().int(), price: z.number().int() })).optional(),
  /** What an EXPENSE was for. */
  category: z.string().optional(),
  /** Why a STOCK_COUNT differed from the book, or why a REVERSAL was made. */
  reason: z.string().optional(),
  /** Free text the person who recorded it added. */
  note: z.string().optional(),
});
export type SyncedTransactionDto = z.infer<typeof SyncedTransactionDto>;

export const SyncPullResponse = z.object({
  /** Pass back as `since` next time. Never derived from the device clock. */
  cursor: z.number().int(),
  hasMore: z.boolean(),
  /** This server sends `lines`, `category` and `note`. A device that synced before it did reads the history once more. */
  details: z.boolean().optional(),
  transactions: z.array(SyncedTransactionDto),
  products: z.array(ProductDto),
  members: z.array(MemberDto),
});
export type SyncPullResponse = z.infer<typeof SyncPullResponse>;

/**
 * A cashier gives up on a transaction the server refused. The server never recorded it, so this is the
 * only trace that a sale was dropped: it lands in the audit log and clears the treasurer's warning.
 */
export const SyncDiscardRequest = z.object({
  id: z.string().uuid(),
  reason: z.string().trim().min(5, "Alasan minimal 5 huruf").max(300),
});
export type SyncDiscardRequest = z.infer<typeof SyncDiscardRequest>;
