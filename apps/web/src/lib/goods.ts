import { parseRupiah } from "./format";

/** Entries that list goods, the way a supplier's note or a shelf count does. */
export type GoodsKind = "PURCHASE" | "OPENING_STOCK" | "STOCK_COUNT";
export const isGoods = (kind: string): kind is GoodsKind => kind === "PURCHASE" || kind === "OPENING_STOCK" || kind === "STOCK_COUNT";
/** The server's limit for one entry. */
export const MAX_ROWS = 100;

/** One line as typed. Text, because an empty box and a zero mean different things in a count. */
export interface GoodsRow { key: number; productId: string; qty: string; price: string }

let nextKey = 1;
export const newRow = (productId = ""): GoodsRow => ({ key: nextKey++, productId, qty: "", price: "" });

/** Unsaved lines, kept while the app is open so a look at another screen does not cost a half-typed note. */
const drafts = new Map<GoodsKind, GoodsRow[]>();
export const loadDraft = (kind: GoodsKind) => drafts.get(kind) ?? [newRow()];
export const keepDraft = (kind: GoodsKind, rows: GoodsRow[]) => void drafts.set(kind, rows);
export const clearDrafts = () => drafts.clear();

export interface ReadRows {
  lines: { productId: string; qty: number; price: number }[];
  /** Products listed without a figure. Fine when going down a shelf: they are left out. */
  skipped: number;
  /** Lines that would be lost or wrong if saved as they are. */
  incomplete: number;
}

export function readRows(kind: GoodsKind, rows: GoodsRow[]): ReadRows {
  const out: ReadRows = { lines: [], skipped: 0, incomplete: 0 };
  for (const r of rows) {
    const qty = Number(r.qty || 0);
    const price = parseRupiah(r.price);
    if (!r.productId) {
      if (r.qty || r.price) out.incomplete++;
    } else if (kind === "PURCHASE") {
      if (qty > 0 && price > 0) out.lines.push({ productId: r.productId, qty, price });
      else out.incomplete++;
    } else if (r.qty === "" || (kind === "OPENING_STOCK" && qty === 0)) {
      out.skipped++;
    } else {
      out.lines.push({ productId: r.productId, qty, price: 0 });
    }
  }
  return out;
}
