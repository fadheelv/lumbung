import type { BaseTransactionInput } from "./transactions.js";

export interface StockMovement {
  productId: string;
  /** Positive = in, negative = out. */
  qtyDelta: number;
}

/**
 * `stockBefore` is the book stock at the moment of a STOCK_COUNT and is required for one: the movement is the
 * difference. A count that matches still yields a zero movement, so the book shows the shelf was checked.
 */
export function buildStockMovements(tx: BaseTransactionInput, stockBefore?: ReadonlyMap<string, number>): StockMovement[] {
  const byProduct = new Map<string, number>();
  const add = (productId: string, delta: number) =>
    byProduct.set(productId, (byProduct.get(productId) ?? 0) + delta);
  if (tx.type === "SALE") for (const l of tx.lines) add(l.productId, -l.qty);
  if (tx.type === "PURCHASE" || tx.type === "OPENING_STOCK") for (const l of tx.lines) add(l.productId, l.qty);
  if (tx.type === "STOCK_COUNT") {
    if (!stockBefore) throw new Error("A stock count needs the stock before it");
    for (const l of tx.lines) add(l.productId, l.counted - (stockBefore.get(l.productId) ?? 0));
  }
  return [...byProduct].map(([productId, qtyDelta]) => ({ productId, qtyDelta }));
}

export function reverseStockMovements(movements: readonly StockMovement[]): StockMovement[] {
  return movements.map((m) => ({ productId: m.productId, qtyDelta: -m.qtyDelta }));
}
