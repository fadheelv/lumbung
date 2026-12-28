import { useState, type KeyboardEvent } from "react";
import { ListPlus, Plus, X } from "lucide-react";
import type { ProductDto } from "@lumbung/shared";
import { parseRupiah, rp, signed } from "../lib/format";
import { MAX_ROWS, newRow, type GoodsKind, type GoodsRow } from "../lib/goods";
import { Button, Input, Money, Select } from "./ui";

const GRID: Record<GoodsKind, string> = {
  PURCHASE: "@md:grid-cols-[minmax(0,1fr)_5.5rem_8.5rem_2.5rem] @2xl:grid-cols-[minmax(0,1fr)_5rem_8rem_7rem_2.5rem]",
  OPENING_STOCK: "@md:grid-cols-[minmax(0,1fr)_7rem_2.5rem]",
  STOCK_COUNT: "@md:grid-cols-[minmax(0,1fr)_6.5rem_6.5rem_4.5rem_2.5rem]",
};
const HEAD: Record<GoodsKind, string[]> = {
  PURCHASE: ["Barang", "Jumlah", "Harga satuan", "Subtotal"],
  OPENING_STOCK: ["Barang", "Jumlah"],
  STOCK_COUNT: ["Barang", "Stok tercatat", "Hasil hitung", "Selisih"],
};

/**
 * The lines of a note: a table where there is room for one, a stack of small blocks where there is not.
 * A line is locked until its product is chosen, and a dash marks a figure that is not known yet.
 * Sized by its own width (container queries), because the side panel leaves a laptop less room than a tablet.
 */
export function GoodsRows({ kind, rows, onChange, products, stock, taken, listAll }: {
  kind: GoodsKind; rows: GoodsRow[]; onChange: (rows: GoodsRow[]) => void; products: ProductDto[];
  stock: ReadonlyMap<string, number>;
  /** Products whose opening stock is in the book already. */
  taken?: ReadonlySet<string>;
  /** Products offered by "Masukkan semua produk". Leave out when that makes no sense. */
  listAll?: ProductDto[];
}) {
  const [focus, setFocus] = useState<number | null>(null);
  const once = kind !== "PURCHASE";
  const used = new Set(rows.map((r) => r.productId));
  const missing = (listAll ?? []).filter((p) => !used.has(p.id));

  const patch = (key: number, v: Partial<GoodsRow>) => onChange(rows.map((r) => (r.key === key ? { ...r, ...v } : r)));
  const add = () => {
    if (rows.length >= MAX_ROWS) return;
    const row = newRow();
    setFocus(row.key);
    onChange([...rows, row]);
  };
  const remove = (key: number) => onChange(rows.length > 1 ? rows.filter((r) => r.key !== key) : [newRow()]);
  // Enter moves on to the next line, as on a cash register. Saving stays a deliberate press on the button.
  const onEnter = (e: KeyboardEvent, i: number) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    const r = rows[i]!;
    if (i === rows.length - 1) { if (r.productId && r.qty) add(); }
    else {
      const next = e.currentTarget.closest("ul")?.children[i + 1];
      (next?.querySelector<HTMLElement>("[data-qty]:enabled") ?? next?.querySelector("select"))?.focus();
    }
  };

  return (
    <div className="@container">
      {/* Headings line up with the text inside the boxes below them, hence the same 12px inset. */}
      <div className={`hidden gap-3 border-b border-ink/60 pb-2 text-xs text-muted @md:grid ${GRID[kind]}`} aria-hidden>
        {HEAD[kind].map((h, i) => <span key={h} className={`whitespace-nowrap ${i ? "text-right" : "pl-3"} ${h === "Subtotal" ? "hidden @2xl:block" : h === "Selisih" ? "" : "pr-3"}`}>{h}</span>)}
        <span />
      </div>
      <ul className="divide-y divide-line border-b border-line">
        {rows.map((r, i) => {
          const p = products.find((x) => x.id === r.productId);
          const book = stock.get(r.productId);
          const diff = r.qty !== "" && book !== undefined ? Number(r.qty) - book : null;
          const name = p?.name ?? `baris ${i + 1}`;
          const subtotal = Number(r.qty || 0) * parseRupiah(r.price);
          return (
            <li key={r.key} className={`relative grid grid-cols-2 items-end gap-3 py-4 @md:items-center @md:py-2.5 ${GRID[kind]}`}>
              <div className="col-span-2 pr-12 @md:col-span-1 @md:pr-0">
                <Select value={r.productId} aria-label={`Barang, baris ${i + 1}`} autoFocus={r.key === focus} onChange={(e) => patch(r.key, { productId: e.target.value })}>
                  <option value="">Pilih barang</option>
                  {products.map((x) => {
                    const done = !!taken?.has(x.id);
                    return <option key={x.id} value={x.id} disabled={done || (once && x.id !== r.productId && used.has(x.id))}>{x.name} ({done ? "sudah diisi" : x.unit})</option>;
                  })}
                </Select>
              </div>
              {kind === "STOCK_COUNT" && (
                <div className="hidden pr-3 text-right text-base text-muted tabular-nums @md:block">{book ?? "–"}</div>
              )}
              <label className="block">
                <span className="mb-1 block text-xs text-muted @md:hidden">{kind === "STOCK_COUNT" ? `Hasil hitung${book !== undefined ? ` (tercatat ${book})` : ""}` : `Jumlah${p ? ` (${p.unit})` : ""}`}</span>
                <Input
                  data-qty inputMode="numeric" value={r.qty} disabled={!r.productId && !r.qty} aria-label={`${kind === "STOCK_COUNT" ? "Hasil hitung" : "Jumlah"}, ${name}`} className="@md:text-right"
                  maxLength={7} onChange={(e) => patch(r.key, { qty: e.target.value.replace(/\D/g, "").slice(0, 6) })} onKeyDown={(e) => onEnter(e, i)}
                />
              </label>
              {kind === "PURCHASE" && (
                <label className="block">
                  <span className="mb-1 block text-xs text-muted @md:hidden">Harga satuan</span>
                  <Input
                    inputMode="numeric" disabled={!r.productId && !r.price} placeholder="Rp0" value={r.price ? rp(parseRupiah(r.price)) : ""} aria-label={`Harga beli satuan, ${name}`} className="@md:text-right"
                    onChange={(e) => patch(r.key, { price: e.target.value.replace(/\D/g, "").slice(0, 9) })} onKeyDown={(e) => onEnter(e, i)}
                  />
                </label>
              )}
              {kind === "PURCHASE" && (
                <Money className={`col-span-2 text-right text-sm @md:hidden @2xl:col-span-1 @2xl:block ${subtotal ? "" : "hidden"}`}>
                  <span className="text-muted @2xl:hidden">Subtotal </span>{subtotal ? rp(subtotal) : <span className="text-muted">–</span>}
                </Money>
              )}
              {kind === "STOCK_COUNT" && (
                <Money className={`pb-3 text-right text-base @md:pb-0 ${diff ? "font-medium text-grain-ink" : "text-muted"}`}>
                  {diff === null ? <span className="hidden @md:inline">–</span> : diff === 0 ? "Cocok" : <><span className="font-normal text-muted @md:hidden">Selisih </span>{signed(diff)}</>}
                </Money>
              )}
              <button
                type="button" onClick={() => remove(r.key)} aria-label={`Hapus ${name}`}
                className="absolute right-0 top-4 grid h-11 w-10 place-items-center rounded-lg text-muted hover:bg-ink/5 hover:text-alert @md:static"
              >
                <X size={18} aria-hidden />
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={add} disabled={rows.length >= MAX_ROWS}><Plus size={17} aria-hidden />Tambah barang</Button>
        {missing.length > 1 && (
          <Button
            type="button" variant="ghost"
            onClick={() => onChange([...rows.filter((r) => r.productId || r.qty), ...missing.map((p) => newRow(p.id))].slice(0, MAX_ROWS))}
          >
            <ListPlus size={18} aria-hidden />Masukkan semua produk
          </Button>
        )}
      </div>
    </div>
  );
}
