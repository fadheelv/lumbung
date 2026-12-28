import type { BaseTransactionInput } from "./transactions.js";

export interface StockMovement {
  productId: string;
  /** Positive = in, negative = out. */
  qtyDelta: number;
}

export function buildStockMovements(tx: BaseTransactionInput): StockMovement[] {
  const byProduct = new Map<string, number>();
  const add = (productId: string, delta: number) =>
    byProduct.set(productId, (byProduct.get(productId) ?? 0) + delta);
  if (tx.type === "SALE") for (const l of tx.lines) add(l.productId, -l.qty);
  if (tx.type === "PURCHASE" || tx.type === "OPENING_STOCK") for (const l of tx.lines) add(l.productId, l.qty);
  return [...byProduct].map(([productId, qtyDelta]) => ({ productId, qtyDelta }));
}

export function reverseStockMovements(movements: readonly StockMovement[]): StockMovement[] {
  return movements.map((m) => ({ productId: m.productId, qtyDelta: -m.qtyDelta }));
}
