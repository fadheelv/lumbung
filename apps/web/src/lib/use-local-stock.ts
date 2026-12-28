import { useMemo } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { buildStockMovements, type ProductDto } from "@lumbung/shared";
import { db } from "./db";

/**
 * Stock as the person at this device should see it: the server's figure from the last sync, adjusted for what
 * was recorded here since but not sent yet. Informational only (ADR-001): selling past zero is allowed and flagged later.
 */
export function useLocalStock(products: ProductDto[] | undefined) {
  // Ordered by id, and ids are UUIDv7, so a count replaces what came before it and later sales come off the count.
  const outbox = useLiveQuery(() => db.outbox.toArray(), []);
  return useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products ?? []) if (typeof p.stock === "number") m.set(p.id, p.stock);
    for (const o of outbox ?? []) {
      const t = o.payload;
      if (t.type === "REVERSAL") continue;
      for (const s of buildStockMovements(t, m)) if (m.has(s.productId)) m.set(s.productId, m.get(s.productId)! + s.qtyDelta);
    }
    return m;
  }, [products, outbox]);
}
