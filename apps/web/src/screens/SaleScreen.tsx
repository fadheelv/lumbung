import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ArrowLeft, Minus, Plus, Search } from "lucide-react";
import { db, type Session } from "../lib/db";
import { popularProducts } from "../lib/popular";
import type { Receipt } from "../lib/receipt";
import { useLocalStock } from "../lib/use-local-stock";
import { engine } from "../lib/api";
import { parseRupiah, rp } from "../lib/format";
import { Button, Empty, Kbd, Money } from "../components/ui";
import { ReceiptActions } from "../components/Receipt";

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

export function SaleScreen({ header, onAddProduct }: { header: ReactNode; onAddProduct?: () => void }) {
  const products = useLiveQuery(() => db.products.orderBy("name").filter((p) => p.active).toArray(), []);
  const stock = useLocalStock(products);
  const today = useTodaySales();
  const [cart, setCart] = useState<Record<string, number>>({});
  const [query, setQuery] = useState("");
  const [paidText, setPaidText] = useState("");
  const [last, setLast] = useState<{ total: number; paid: number; receipt: Receipt } | null>(null);
  /** Phone only: the cart is open to take the money. On a desktop it is always beside the products. */
  const [paying, setPaying] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  // Read once per visit: tiles that trade places after every sale would make a fast cashier miss.
  const [popular, setPopular] = useState<string[] | null>(null);
  useEffect(() => { void popularProducts(db).then(setPopular, () => setPopular([])); }, []);
  const { often, others } = useMemo(() => {
    const found = (products ?? []).filter((p) => p.name.toLowerCase().includes(query.trim().toLowerCase()));
    const rank = new Map((popular ?? []).map((id, i) => [id, i]));
    return {
      often: found.filter((p) => rank.has(p.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!),
      others: found.filter((p) => !rank.has(p.id)),
    };
  }, [products, query, popular]);
  const shown = [...often, ...others];
  // Headings only help when there are two groups to tell apart.
  const groups = !query && often.length > 0 && others.length > 0
    ? [{ title: "Sering dibeli", list: often }, { title: "Produk lain", list: others }]
    : [{ title: "", list: shown }];
  const lines = (products ?? []).filter((p) => cart[p.id]).map((p) => ({ product: p, qty: cart[p.id]! }));
  const total = lines.reduce((s, l) => s + l.qty * l.product.salePrice, 0);
  const items = lines.reduce((s, l) => s + l.qty, 0);
  const paid = parseRupiah(paidText);
  const short = paidText !== "" && paid < total;
  const canSave = lines.length > 0 && !short;
  const sheet = paying && (lines.length > 0 || !!last);

  const change = (id: string, d: number) => {
    setLast(null);
    setCart((c) => {
      const qty = Math.max(0, (c[id] ?? 0) + d);
      const next = { ...c, [id]: qty };
      if (qty === 0) delete next[id];
      return next;
    });
  };
  const clear = () => { setCart({}); setPaidText(""); setPaying(false); };

  async function save() {
    if (!canSave) return;
    const sold = await engine.record({
      type: "SALE",
      lines: lines.map((l) => ({ productId: l.product.id, qty: l.qty, unitPrice: l.product.salePrice })),
    });
    const session = await db.getMeta<Session>("session");
    setLast({
      total, paid: paidText ? paid : total,
      receipt: {
        id: sold.id, at: sold.occurredAt, cashier: session?.user.name ?? "", total, ...(paidText ? { paid } : {}),
        lines: lines.map((l) => ({ name: l.product.name, unit: l.product.unit, qty: l.qty, price: l.product.salePrice })),
      },
    });
    setCart({});
    setPaidText("");
    void engine.sync().catch(() => undefined);
    // On a phone this would open the keyboard over the change that was just worked out.
    if (window.matchMedia("(min-width: 1024px)").matches) searchRef.current?.focus();
  }
  const nextSale = () => { setLast(null); setPaying(false); };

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
    return <div className="lg:px-10 lg:py-9">{header}{onAddProduct
      ? <Empty action={<Button onClick={onAddProduct}>Tambah produk</Button>}>Belum ada produk yang bisa dijual. Tambahkan dulu barang pertamanya.</Empty>
      : <Empty>Belum ada produk di perangkat ini. Minta bendahara menambahkannya. Kalau sudah ada, sambungkan ke internet sekali supaya daftarnya terunduh.</Empty>}</div>;
  }

  return (
    <div className="pb-20 lg:flex lg:h-screen lg:pb-0">
      <div className="min-w-0 flex-1 lg:overflow-y-auto lg:px-10 lg:py-9">
        <div className="flex items-start justify-between gap-6">
          {header}
          {today && (
            <p className="mb-4 text-sm text-muted lg:mb-0 lg:text-right">
              <span className="lg:block">Penjualan hari ini </span>
              <Money className="font-medium text-ink lg:text-lg">{rp(today.total)}</Money>
              <span className="lg:hidden">, {today.count} kali</span>
            </p>
          )}
        </div>
        <div className="relative mb-5">
          <Search size={17} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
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
            className="min-h-12 w-full rounded-lg border border-ink/30 bg-white pl-11 pr-4 lg:pr-60 text-base outline-none transition-colors placeholder:text-muted focus:border-brand focus:bg-white focus:ring-3 focus:ring-brand/15"
          />
          <span className="pointer-events-none absolute right-4 top-1/2 hidden -translate-y-1/2 items-center gap-1.5 text-xs text-muted lg:flex">
            {query ? <><Kbd>Enter</Kbd> masukkan ke keranjang</> : <>Tekan <Kbd>/</Kbd> untuk mencari</>}
          </span>
        </div>

        {popular && groups.map((g) => (
        <section key={g.title} className="mb-7 last:mb-0">
        {g.title && <h2 className="mb-2.5 text-sm font-medium">{g.title}</h2>}
        <ul className="grid grid-cols-2 border-l border-t border-ink/25 lg:grid-cols-[repeat(auto-fill,minmax(12.5rem,1fr))]">
          {g.list.map((p, i) => {
            const qty = cart[p.id];
            const left = stock.has(p.id) ? stock.get(p.id)! - (qty ?? 0) : null;
            const low = left !== null && left <= (p.lowStockAt ?? 5);
            const next = !!query && i === 0;
            return (
              <li key={p.id} className="border-b border-r border-ink/25">
                <button
                  onClick={() => { change(p.id, 1); setPaying(false); }}
                  className={`relative flex h-full min-h-32 w-full flex-col p-4 text-left transition-colors focus-visible:outline-offset-[-2px] ${qty ? "bg-brand-soft" : next ? "ring-2 ring-inset ring-brand" : "hover:bg-paper"}`}
                >
                  <span className={`text-balance text-base font-semibold leading-snug ${qty ? "pr-9" : ""}`}>{p.name}</span>
                  {left !== null && (left <= 0
                    ? <span className="mt-0.5 text-xs font-medium text-alert">Stok habis</span>
                    : <span className={`mt-0.5 text-xs ${low ? "text-grain-ink" : "text-muted"}`}>Sisa {left} {p.unit}</span>)}
                  <span className="mt-auto pt-5"><Money className="text-lg">{rp(p.salePrice)}</Money></span>
                  {qty && (
                    <span key={qty} className="absolute right-3 top-3 grid h-7 min-w-7 animate-pop place-items-center rounded-lg bg-brand px-2 text-sm font-medium text-white">{qty}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
        </section>
        ))}
        {products && shown.length === 0 && <p className="py-10 text-center text-sm text-muted">Tidak ada produk bernama “{query}”. Periksa ejaannya, atau minta bendahara menambahkannya.</p>}
      </div>

      {lines.length > 0 && !sheet && (
        <div className="fixed inset-x-0 bottom-16 z-10 border-t border-line bg-white px-4 py-3 shadow-pop lg:hidden">
          <Button onClick={() => setPaying(true)} className="h-13 w-full !justify-between text-base">
            <span>Bayar, {items} barang</span><Money>{rp(total)}</Money>
          </Button>
        </div>
      )}

      {/* The cart: beside the products on a desktop; on a phone it takes the whole screen once it is time to pay. */}
      <section
        aria-label="Keranjang"
        className={`flex-col bg-white lg:static lg:flex lg:w-[25rem] lg:shrink-0 lg:border-l lg:border-line xl:w-[27rem] ${sheet ? "fixed inset-0 z-30 flex" : "hidden"}`}
      >
        <div className="flex items-center justify-between gap-3 px-4 pb-2 pt-4 lg:items-baseline lg:px-6 lg:pb-3 lg:pt-10">
          <div className="flex items-center gap-1">
            {lines.length > 0 && (
              <button onClick={() => setPaying(false)} aria-label="Kembali pilih barang" className="-ml-2 grid h-11 w-11 place-items-center rounded-lg hover:bg-ink/5 lg:hidden"><ArrowLeft size={20} /></button>
            )}
            <h2 className={`text-lg font-medium ${lines.length ? "" : "max-lg:invisible"}`}>Keranjang</h2>
          </div>
          {lines.length > 0 && <button onClick={clear} className="min-h-11 text-sm text-muted hover:text-alert lg:min-h-0">Kosongkan</button>}
        </div>

        {last && lines.length === 0 ? (
          <div role="status" className="flex flex-1 animate-pop flex-col justify-center px-4 pb-6 text-center lg:px-6 lg:pb-24">
            {last.paid > last.total ? (
              <>
                <p className="text-sm text-muted">Kembalian</p>
                <p className="mt-1 text-[44px] font-medium leading-none tracking-[-0.015em]">{rp(last.paid - last.total)}</p>
                <p className="mt-3 text-sm text-muted">dari uang {rp(last.paid)}</p>
              </>
            ) : (
              <p className="text-sm text-muted">Uang pas, tanpa kembalian.</p>
            )}
            <p className="mt-6 text-sm font-medium text-ok">Penjualan {rp(last.total)} tersimpan</p>
            <Button onClick={nextSale} className="mt-10 h-13 w-full text-base lg:hidden">Penjualan berikutnya</Button>
            <ReceiptActions receipt={last.receipt} className="mt-4 justify-center lg:mt-8" />
          </div>
        ) : (
          <>
            {lines.length === 0 ? (
              <div className="flex-1 px-6 pt-1 text-sm text-muted">
                Belum ada barang. Klik produk di kiri untuk memasukkannya ke sini.
              </div>
            ) : (
              <ul className="flex-1 divide-y divide-line overflow-y-auto overscroll-contain px-4 text-sm lg:px-6">
                {lines.map((l) => (
                  <li key={l.product.id} className="flex items-center gap-3 py-3.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium lg:text-base">{l.product.name}</p>
                      <p className="text-xs text-muted">{rp(l.product.salePrice)} / {l.product.unit}</p>
                    </div>
                    <span className="flex items-center rounded-lg border border-ink/30">
                      <button aria-label={`Kurangi ${l.product.name}`} onClick={() => change(l.product.id, -1)} className="grid h-10 w-10 place-items-center lg:h-9 lg:w-9 rounded-lg text-muted hover:bg-ink/5 hover:text-ink"><Minus size={14} /></button>
                      <span className="min-w-5 text-center font-medium">{l.qty}</span>
                      <button aria-label={`Tambah ${l.product.name}`} onClick={() => change(l.product.id, 1)} className="grid h-10 w-10 place-items-center lg:h-9 lg:w-9 rounded-lg text-muted hover:bg-ink/5 hover:text-ink"><Plus size={14} /></button>
                    </span>
                    <Money className="w-[6.25rem] text-right font-medium">{rp(l.qty * l.product.salePrice)}</Money>
                  </li>
                ))}
              </ul>
            )}

            <div className="border-t border-line px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4 lg:px-6 lg:pb-6 lg:pt-5">
              <div>
                {lines.length > 0 && (
                  <div className="mb-5">
                    <label className="flex items-center justify-between gap-3">
                      <span className="text-sm">Uang diterima</span>
                      <input
                        inputMode="numeric"
                        placeholder="Boleh kosong"
                        value={paidText ? rp(paid) : ""}
                        onChange={(e) => setPaidText(e.target.value.replace(/[^\d]/g, ""))}
                        className="min-h-11 w-40 rounded-lg border border-ink/30 px-3 text-right font-medium tabular-nums outline-none placeholder:font-normal placeholder:text-muted/70 focus:border-brand focus:ring-3 focus:ring-brand/15"
                      />
                    </label>
                    <div className="mt-2 flex flex-wrap justify-end gap-1">
                      {[total, ...cashSuggestions(total)].map((v, i) => (
                        <button
                          key={v} onClick={() => setPaidText(String(v))}
                          className={`min-h-10 rounded-lg border px-2.5 text-xs tabular-nums transition-colors ${paidText !== "" && paid === v ? "border-brand bg-brand-soft text-brand" : "border-ink/30 hover:border-ink/60"}`}
                        >
                          {i === 0 ? "Uang pas" : rp(v)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-sm">Total{items > 0 && <span className="text-muted">, {items} barang</span>}</span>
                  <Money className="text-[36px] font-medium leading-none tracking-[-0.015em]">{rp(total)}</Money>
                </div>
                {paidText !== "" && lines.length > 0 && (
                  <p className={`mt-3 flex items-baseline justify-between text-sm ${short ? "text-alert" : ""}`}>
                    <span>{short ? "Uang kurang" : "Kembalian"}</span>
                    <Money className="text-lg font-medium">{rp(Math.abs(paid - total))}</Money>
                  </p>
                )}
              </div>

              <Button onClick={save} disabled={!canSave} className="mt-5 h-13 w-full text-base lg:h-12">
                Simpan penjualan
                <span className="ml-1 hidden text-xs font-normal text-white/75 lg:inline">Ctrl + Enter</span>
              </Button>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
