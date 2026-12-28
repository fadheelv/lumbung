import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Minus, Plus, Search, X } from "lucide-react";
import type { ProductDto } from "@lumbung/shared";
import { db } from "../lib/db";
import { engine } from "../lib/api";
import { parseRupiah, rp } from "../lib/format";
import { Button, Empty, Kbd, Money, TotalLine } from "../components/ui";

const clock = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const dayKey = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);

/** Banknotes a customer is likely to hand over for this total, smallest first. */
function cashSuggestions(total: number): number[] {
  const out = new Set<number>();
  for (const step of [10_000, 50_000, 100_000]) {
    const v = Math.ceil(total / step) * step;
    if (v > total) out.add(v);
  }
  return [...out].sort((a, b) => a - b).slice(0, 3);
}

/**
 * Stock as the cashier should see it: the server's figure from the last sync, adjusted for what this phone
 * has recorded since but not sent yet. Informational only (ADR-001): selling past zero is allowed and flagged later.
 */
function useLocalStock(products: ProductDto[] | undefined) {
  const outbox = useLiveQuery(() => db.outbox.toArray(), []);
  return useMemo(() => {
    const m = new Map<string, number>();
    for (const p of products ?? []) if (typeof p.stock === "number") m.set(p.id, p.stock);
    for (const o of outbox ?? []) {
      const t = o.payload;
      if (t.type !== "SALE" && t.type !== "PURCHASE") continue;
      for (const l of t.lines) if (m.has(l.productId)) m.set(l.productId, m.get(l.productId)! + (t.type === "SALE" ? -l.qty : l.qty));
    }
    return m;
  }, [products, outbox]);
}

function useTodaySales() {
  return useLiveQuery(async () => {
    const today = dayKey(new Date());
    const synced = await db.transactions.where("occurredAt").aboveOrEqual(new Date(Date.now() - 86_400_000).toISOString()).toArray();
    const pending = await db.outbox.toArray();
    let count = 0;
    let total = 0;
    for (const t of synced) {
      if (t.type === "SALE" && !t.reversedById && dayKey(new Date(t.occurredAt)) === today) { count++; total += t.total; }
    }
    for (const o of pending) {
      const t = o.payload;
      if (t.type === "SALE" && dayKey(new Date(t.occurredAt)) === today) { count++; total += t.lines.reduce((s, l) => s + l.qty * l.unitPrice, 0); }
    }
    return { count, total };
  }, []);
}

export function SaleScreen() {
  const products = useLiveQuery(() => db.products.orderBy("name").filter((p) => p.active).toArray(), []);
  const stock = useLocalStock(products);
  const today = useTodaySales();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [query, setQuery] = useState("");
  const [paidText, setPaidText] = useState("");
  const [last, setLast] = useState<{ total: number; paid: number; at: Date } | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const shown = useMemo(
    () => (products ?? []).filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase())),
    [products, query],
  );
  const lines = (products ?? []).filter((p) => cart[p.id]).map((p) => ({ product: p, qty: cart[p.id]! }));
  const total = lines.reduce((s, l) => s + l.qty * l.product.salePrice, 0);
  const items = lines.reduce((s, l) => s + l.qty, 0);
  const paid = parseRupiah(paidText);
  const short = paidText !== "" && paid < total;
  const canSave = lines.length > 0 && !short;

  const change = (id: string, d: number) => {
    setLast(null);
    setCart((c) => {
      const qty = Math.max(0, (c[id] ?? 0) + d);
      const next = { ...c, [id]: qty };
      if (qty === 0) delete next[id];
      return next;
    });
  };
  const clear = () => { setCart({}); setPaidText(""); };

  async function save() {
    if (!canSave) return;
    await engine.record({
      type: "SALE",
      lines: lines.map((l) => ({ productId: l.product.id, qty: l.qty, unitPrice: l.product.salePrice })),
    });
    setLast({ total, paid: paidText ? paid : total, at: new Date() });
    clear();
    void engine.sync().catch(() => undefined);
    searchRef.current?.focus();
  }

  // Desktop speed: "/" jumps to search, Ctrl+Enter saves, Esc empties the search.
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if (e.key === "/" && !typing) { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void saveRef.current(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (products && products.length === 0) {
    return <Empty>Belum ada produk di perangkat ini. Bendahara menambahkannya di layar Data. Kalau sudah ada, sambungkan ke internet sekali supaya daftarnya terunduh.</Empty>;
  }

  return (
    <div className="pb-44 lg:grid lg:grid-cols-[minmax(0,1fr)_23rem] lg:items-start lg:gap-8 lg:pb-0">
      <div>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <div className="relative min-w-72 flex-1">
            <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
            <input
              ref={searchRef}
              type="search"
              placeholder="Cari produk"
              aria-label="Cari produk"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.ctrlKey && !e.metaKey && shown[0]) { change(shown[0].id, 1); setQuery(""); }
                if (e.key === "Escape") setQuery("");
              }}
              autoFocus={window.matchMedia("(min-width: 1024px)").matches}
              className="peer min-h-11 w-full rounded-lg border border-line bg-white pl-9 pr-24 text-[15px] outline-none transition-colors focus:border-brand focus:ring-3 focus:ring-brand/15"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 items-center gap-1 text-[11px] text-muted lg:flex">
              <Kbd>/</Kbd> cari <Kbd>↵</Kbd> tambah
            </span>
          </div>
          {today && (
            <p className="text-sm text-muted">
              Hari ini <Money className="font-semibold text-ink">{rp(today.total)}</Money> dari {today.count} penjualan
            </p>
          )}
        </div>

        <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 2xl:grid-cols-4">
          {shown.map((p, i) => {
            const qty = cart[p.id];
            const left = stock.has(p.id) ? stock.get(p.id)! - (qty ?? 0) : null;
            const low = left !== null && left <= (p.lowStockAt ?? 5);
            return (
              <li key={p.id}>
                <button
                  onClick={() => change(p.id, 1)}
                  className={`group relative flex h-full min-h-28 w-full flex-col rounded-lg border px-3.5 pb-3 pt-3 text-left transition-colors ${qty ? "border-brand bg-brand-soft/50 ring-1 ring-brand" : "border-line bg-white hover:border-ink/25"}`}
                >
                  <span className={`font-semibold leading-snug ${qty ? "pr-8" : ""}`}>{p.name}</span>
                  <span className="mt-0.5 text-sm text-muted"><Money className="font-semibold text-ink">{rp(p.salePrice)}</Money> / {p.unit}</span>
                  <span className="mt-auto flex items-center justify-between pt-3 text-xs">
                    {left === null ? <span /> : left <= 0 ? (
                      <span className="font-semibold text-alert">Stok habis</span>
                    ) : (
                      <span className={low ? "font-semibold text-grain-ink" : "text-muted"}>Sisa {left} {p.unit}</span>
                    )}
                    {query && i === 0 && <span className="hidden text-muted lg:inline">↵ tambah</span>}
                  </span>
                  {qty && (
                    <span key={qty} className="absolute right-2.5 top-2.5 min-w-6 animate-pop rounded-md bg-brand px-1.5 text-center text-sm font-bold text-white">{qty}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        {shown.length === 0 && <p className="py-10 text-center text-sm text-muted">Tidak ada produk bernama “{query}”. Periksa ejaannya, atau minta bendahara menambahkannya.</p>}
      </div>

      {/* The receipt. On a phone it collapses into a bar above the tabs. */}
      <section
        aria-label="Struk penjualan"
        className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-white px-4 pb-3 pt-3 shadow-pop lg:sticky lg:top-8 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none lg:[filter:drop-shadow(0_1px_1.5px_rgb(16_36_34/0.18))]"
      >
        <div className="mx-auto max-w-2xl lg:max-w-none lg:bg-white lg:px-5 lg:pb-5 lg:pt-4">
          <div className="mb-3 hidden items-baseline justify-between border-b border-dashed border-line pb-3 lg:flex">
            <h2 className="text-[15px] font-bold">Penjualan baru</h2>
            {lines.length > 0 ? (
              <button onClick={clear} className="inline-flex items-center gap-1 text-xs font-medium text-muted hover:text-alert">
                <X size={13} /> Kosongkan
              </button>
            ) : (
              <span className="text-xs text-muted">{clock.format(new Date())}</span>
            )}
          </div>

          {last && lines.length === 0 ? (
            <div role="status" className="animate-pop py-2 text-center">
              <p className="text-sm font-semibold text-ok">Penjualan {rp(last.total)} tersimpan</p>
              {last.paid > last.total ? (
                <>
                  <p className="mt-4 text-sm text-muted">Kembalian</p>
                  <p className="text-4xl font-extrabold tracking-tight">{rp(last.paid - last.total)}</p>
                  <p className="mt-1 text-xs text-muted">dari uang {rp(last.paid)}</p>
                </>
              ) : (
                <p className="mt-2 text-xs text-muted">Uang pas, tanpa kembalian.</p>
              )}
              <p className="mt-5 hidden text-xs text-muted lg:block">Klik produk untuk penjualan berikutnya.</p>
            </div>
          ) : (
            <>
              {lines.length === 0 ? (
                <div className="hidden py-8 text-center lg:block">
                  <p className="text-sm text-muted">Klik produk di sebelah kiri,<br />atau ketik namanya lalu tekan Enter.</p>
                </div>
              ) : (
                <ul className="mb-3 max-h-28 space-y-2.5 overflow-auto text-sm lg:max-h-[38vh]">
                  {lines.map((l) => (
                    <li key={l.product.id}>
                      <div className="flex items-baseline gap-2">
                        <span className="truncate font-medium">{l.product.name}</span>
                        <span className="hidden flex-1 border-b border-dotted border-muted/40 lg:block" aria-hidden />
                        <Money className="ml-auto font-semibold lg:ml-0">{rp(l.qty * l.product.salePrice)}</Money>
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <span className="text-xs text-muted">{l.qty} × {rp(l.product.salePrice)}</span>
                        <span className="flex items-center gap-1">
                          <button aria-label={`Kurangi ${l.product.name}`} onClick={() => change(l.product.id, -1)} className="grid h-7 w-7 place-items-center rounded-md border border-line text-muted hover:border-ink/30 hover:text-ink"><Minus size={13} /></button>
                          <button aria-label={`Tambah ${l.product.name}`} onClick={() => change(l.product.id, 1)} className="grid h-7 w-7 place-items-center rounded-md border border-line text-muted hover:border-ink/30 hover:text-ink"><Plus size={13} /></button>
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}

              <div className="hidden lg:block">
                <TotalLine label={`Total${items ? `, ${items} barang` : ""}`}>{rp(total)}</TotalLine>

                {lines.length > 0 && (
                  <div className="mt-5 space-y-2">
                    <label className="flex items-center justify-between gap-3">
                      <span className="text-sm font-medium">Uang diterima</span>
                      <input
                        inputMode="numeric"
                        placeholder="Opsional"
                        value={paidText ? rp(paid) : ""}
                        onChange={(e) => setPaidText(e.target.value.replace(/[^\d]/g, ""))}
                        className="min-h-9 w-36 rounded-lg border border-line px-3 text-right font-semibold tabular-nums outline-none focus:border-brand focus:ring-3 focus:ring-brand/15"
                      />
                    </label>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <button onClick={() => setPaidText(String(total))} className="rounded-md border border-line px-2 py-1 text-xs font-medium hover:border-ink/30">Uang pas</button>
                      {cashSuggestions(total).map((v) => (
                        <button key={v} onClick={() => setPaidText(String(v))} className="rounded-md border border-line px-2 py-1 text-xs font-medium tabular-nums hover:border-ink/30">{rp(v)}</button>
                      ))}
                    </div>
                    {paidText !== "" && (
                      <p className={`flex items-baseline justify-between pt-1 text-sm ${short ? "text-alert" : ""}`}>
                        <span className="font-medium">{short ? "Uang kurang" : "Kembalian"}</span>
                        <Money className="text-lg font-bold">{rp(Math.abs(paid - total))}</Money>
                      </p>
                    )}
                  </div>
                )}
              </div>

              <Button onClick={save} disabled={!canSave} className="mt-4 h-11 w-full text-[15px]">
                Simpan penjualan<span className="lg:hidden">{total > 0 && ` ${rp(total)}`}</span>
                <span className="ml-1 hidden text-xs font-medium text-white/70 lg:inline">Ctrl ↵</span>
              </Button>
            </>
          )}
        </div>
        <div className="struk-edge hidden bg-white lg:block" aria-hidden />
      </section>
    </div>
  );
}
