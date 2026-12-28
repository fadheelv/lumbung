import { useMemo, useState, type ReactNode } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, Search } from "lucide-react";
import { transactionTotal, type Role, type SyncedTransactionDto } from "@lumbung/shared";
import { db } from "../lib/db";
import { engine } from "../lib/api";
import { rp, signed, signedRp, TYPE_LABEL, when } from "../lib/format";
import { Badge, Button, Card, CardTitle, Empty, Input, Money, Select, Skeleton, Tabs, TotalLine } from "../components/ui";
import { dayKey, loadHistory, monthPeriod, monthsWithEntries, sameDayReversals, type Period } from "../lib/history";
import { ReasonDialog } from "../components/Dialog";
import { receiptCode } from "../lib/receipt";
import { ReceiptActions } from "../components/Receipt";
import { useToast } from "../components/Toast";

type Filter = "ALL" | "SALE" | "PURCHASE" | "SAVINGS" | "EXPENSE" | "COUNT" | "OPENING" | "REVERSAL";
const FILTERS: { value: Filter; label: string; match: (t: string) => boolean }[] = [
  { value: "ALL", label: "Semua", match: () => true },
  { value: "SALE", label: "Penjualan", match: (t) => t === "SALE" },
  { value: "PURCHASE", label: "Pembelian", match: (t) => t === "PURCHASE" },
  { value: "SAVINGS", label: "Simpanan", match: (t) => t === "SAVING_DEPOSIT" || t === "SAVING_WITHDRAWAL" },
  { value: "EXPENSE", label: "Pengeluaran", match: (t) => t === "EXPENSE" },
  { value: "COUNT", label: "Stok opname", match: (t) => t === "STOCK_COUNT" },
  { value: "OPENING", label: "Data awal", match: (t) => t.startsWith("OPENING_") },
  { value: "REVERSAL", label: "Pembatalan", match: (t) => t === "REVERSAL" },
];

/** +1 when cash comes in, -1 when it goes out, 0 when no money moves. A reversal moves cash against the kind it cancels. */
const CASH_SIGN: Record<string, 1 | 0 | -1> = { OPENING_CASH: 1, OPENING_SAVING: 0, OPENING_STOCK: 0, STOCK_COUNT: 0, SALE: 1, SAVING_DEPOSIT: 1, PURCHASE: -1, SAVING_WITHDRAWAL: -1, EXPENSE: -1 };

const dayLabel = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Jakarta" });
const timeLabel = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const dayYearLabel = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const monthLabel = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const PAGE = 150;

const COLS = "lg:grid-cols-[3rem_4rem_minmax(0,1fr)_11rem_7rem_9.5rem]";

export function HistoryScreen({ role }: { role: Role }) {
  const toast = useToast();
  const [limit, setLimit] = useState(PAGE);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  /** "all", "today", "custom", or a month as "YYYY-MM". */
  const [span, setSpan] = useState("all");
  const [range, setRange] = useState<Period>(() => ({ from: `${dayKey(new Date()).slice(0, 7)}-01`, to: dayKey(new Date()) }));
  const today = dayKey(new Date());
  const period = useMemo((): Period | null => {
    if (span === "all") return null;
    if (span === "today") return { from: today, to: today };
    if (span === "custom") return range.from && range.to ? range : null;
    return monthPeriod(span);
  }, [span, range, today]);
  // Only the untouched list is cut to the latest entries. A chosen period or a search always covers everything.
  const complete = !!period || !!query.trim();
  const reset = () => { setFilter("ALL"); setQuery(""); setSpan("all"); setLimit(PAGE); };
  const [reversing, setReversing] = useState<SyncedTransactionDto | null>(null);
  /** The entry whose details are open. One at a time keeps the list easy to follow. */
  const [openId, setOpenId] = useState<string | null>(null);
  const [discarding, setDiscarding] = useState<string | null>(null);

  const outbox = useLiveQuery(() => db.outbox.orderBy("createdAt").reverse().toArray(), []);
  const history = useLiveQuery(() => loadHistory(db, period, complete ? undefined : limit), [period, complete, complete ? 0 : limit]);
  const synced = history?.rows;
  const months = useLiveQuery(() => monthsWithEntries(db), [], []);
  const totalCount = useLiveQuery(() => db.transactions.count(), [], 0);
  const members = useLiveQuery(() => db.members.toArray(), []);
  const products = useLiveQuery(() => db.products.toArray(), []);
  const stockText = (lines: { productId: string; qty: number }[] | undefined) =>
    lines?.map((l) => {
      const p = products?.find((x) => x.id === l.productId);
      return p ? `${p.name} ${l.qty} ${p.unit}` : `${l.qty} barang`;
    }).join(", ");
  const productName = (id: string) => products?.find((p) => p.id === id)?.name ?? "Barang";
  /** "Beras 5 kg × 2, Telur × 1, dan 3 lainnya": enough to recognise a sale without opening it. */
  const goodsText = (lines: { productId: string; qty: number }[]) => {
    const rest = lines.length - 2;
    return lines.slice(0, rest === 1 ? 3 : 2).map((l) => `${productName(l.productId)} × ${l.qty}`).join(", ") + (rest > 1 ? `, dan ${rest} lainnya` : "");
  };
  /** "Telur 15 kg, selisih −3 (Rusak)" */
  const countText = (t: SyncedTransactionDto) =>
    t.stockLines?.map((l) => `${stockText([{ productId: l.productId, qty: l.counted ?? 0 }])}, ${l.qty ? `selisih ${signed(l.qty)}` : "cocok"}`).join("; ")
    + (t.reason ? ` (${t.reason})` : "");
  const memberName = useMemo(() => new Map((members ?? []).map((m) => [m.id, m.name])), [members]);

  const pendingReversals = new Set((outbox ?? []).flatMap((o) => (o.payload.type === "REVERSAL" ? [o.payload.reversesId] : [])));

  const signOf = (t: SyncedTransactionDto): 1 | 0 | -1 => {
    if (t.type !== "REVERSAL") return CASH_SIGN[t.type] ?? -1;
    const original = t.reversesId ? history?.originals.get(t.reversesId) : undefined;
    return original ? (-(CASH_SIGN[original.type] ?? -1) as 1 | 0 | -1) : -1;
  };

  const undone = useMemo(() => (history ? sameDayReversals(history) : new Map<string, SyncedTransactionDto>()), [history]);
  const folded = useMemo(() => new Set([...undone.values()].map((t) => t.id)), [undone]);

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { ALL: 0, SALE: 0, PURCHASE: 0, SAVINGS: 0, EXPENSE: 0, COUNT: 0, OPENING: 0, REVERSAL: 0 };
    for (const t of synced ?? []) for (const f of FILTERS) if (f.match(t.type) && !(f.value === "ALL" && folded.has(t.id))) c[f.value]++;
    return c;
  }, [synced, folded]);

  const days = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = FILTERS.find((f) => f.value === filter)!.match;
    const groups = new Map<string, SyncedTransactionDto[]>();
    for (const t of synced ?? []) {
      if (!match(t.type) || (filter !== "REVERSAL" && folded.has(t.id))) continue;
      if (q) {
        const at = new Date(t.occurredAt);
        const text = [t.createdBy, t.memberId ? memberName.get(t.memberId) : "", TYPE_LABEL[t.type as keyof typeof TYPE_LABEL], dayYearLabel.format(at), rp(t.total), t.total, `no. ${t.serverSeq}`, receiptCode(t.id), t.category, t.note, ...(t.lines ?? t.stockLines ?? []).map((l) => productName(l.productId))];
        const undo = undone.get(t.id);
        if (undo) text.push(TYPE_LABEL.REVERSAL, `no. ${undo.serverSeq}`, undo.reason, undo.createdBy);
        if (!text.join(" ").toLowerCase().includes(q)) continue;
      }
      const k = dayKey(t.occurredAt);
      groups.set(k, [...(groups.get(k) ?? []), t]);
    }
    return [...groups].map(([key, rows]) => {
      let cashIn = 0;
      let cashOut = 0;
      for (const t of rows) {
        if (filter !== "REVERSAL" && undone.has(t.id)) continue;
        const sign = signOf(t);
        if (sign > 0) cashIn += t.total;
        if (sign < 0) cashOut += t.total;
      }
      return { key, label: (key.slice(0, 4) === dayKey(new Date()).slice(0, 4) ? dayLabel : dayYearLabel).format(new Date(rows[0]!.occurredAt)), rows, cashIn, cashOut };
    });
    // signOf only depends on history.originals, which arrives together with synced
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synced, filter, query, memberName, products, undone, folded]);

  const cashIn = days.reduce((s, d) => s + d.cashIn, 0);
  const cashOut = days.reduce((s, d) => s + d.cashOut, 0);
  const partial = !complete && !!synced && synced.length < totalCount;
  // Totals cover every match; only the drawing is paged, so a busy month does not put thousands of rows on screen.
  let room = limit;
  const visible = days.flatMap((d) => {
    const rows = d.rows.slice(0, Math.max(0, room));
    room -= rows.length;
    return rows.length ? [{ ...d, rows }] : [];
  });
  const matches = days.reduce((n, d) => n + d.rows.length, 0);
  const hidden = complete ? Math.max(0, matches - limit) : partial ? totalCount - synced.length : 0;

  async function retry(id: string) {
    await engine.retryRejected(id);
    void engine.sync().catch(() => undefined);
    toast("Dikirim ulang");
  }

  return (
    <div className="space-y-8">
      {!!outbox?.length && (
        <Card flush className={outbox.some((o) => o.status === "rejected") ? "border-alert/40" : ""}>
          <div className="px-5 pt-4">
            <CardTitle aside={`${outbox.length} catatan`}>Belum terkirim ke server</CardTitle>
            <p className="-mt-1 mb-3 text-sm text-muted">Tersimpan di perangkat ini. Yang menunggu sinyal akan terkirim sendiri. Yang ditolak perlu kamu kirim ulang atau buang.</p>
          </div>
          <ul className="divide-y divide-line border-t border-line">
            {outbox.map((o) => {
              const rejected = o.status === "rejected";
              return (
                <li key={o.id} className={`flex flex-wrap items-center gap-x-6 gap-y-2 px-5 py-3 ${rejected ? "bg-alert-soft/50" : ""}`}>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">{TYPE_LABEL[o.payload.type]} <span className="font-normal text-muted">{when(o.payload.occurredAt)}</span></p>
                    {rejected && <p className="mt-0.5 text-sm text-alert">Ditolak server: {o.error}</p>}
                  </div>
                  {(o.payload.type === "SALE" || o.payload.type === "PURCHASE") && <span className="text-sm text-muted">{goodsText(o.payload.lines)}</span>}
                  {o.payload.type === "OPENING_STOCK" && <span className="text-sm">{stockText(o.payload.lines)}</span>}
                  {o.payload.type === "STOCK_COUNT" && <span className="text-sm">{stockText(o.payload.lines.map((l) => ({ productId: l.productId, qty: l.counted })))}</span>}
                  {o.payload.type !== "REVERSAL" && o.payload.type !== "OPENING_STOCK" && o.payload.type !== "STOCK_COUNT" && <Money className="font-semibold">{rp(transactionTotal(o.payload))}</Money>}
                  {rejected ? (
                    <div className="flex items-center gap-1.5">
                      <Button variant="secondary" className="min-h-10 px-3 text-xs" onClick={() => retry(o.id)}>Kirim ulang</Button>
                      <Button variant="ghost" className="min-h-10 px-3 text-xs hover:text-alert" onClick={() => setDiscarding(o.id)}>Buang</Button>
                    </div>
                  ) : (
                    <Badge tone="wait">Menunggu sinyal</Badge>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}

      <section>
        <Tabs label="Jenis transaksi" value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ value: f.value, label: f.label, count: counts[f.value] }))} />
        <div className="grid grid-cols-2 items-end gap-3 pt-4 sm:flex sm:flex-wrap sm:pt-5">
          <label className="min-w-0 sm:w-56">
            <span className="sr-only sm:not-sr-only sm:mb-1.5 sm:block sm:text-sm">Waktu</span>
            <Select value={span} onChange={(e) => { setSpan(e.target.value); setLimit(PAGE); }}>
              <option value="all">Semua waktu</option>
              <option value="today">Hari ini</option>
              <option value="custom">Pilih tanggal</option>
              {months.length > 0 && (
                <optgroup label="Per bulan">
                  {months.map((m) => <option key={m} value={m}>{monthLabel.format(new Date(`${m}-01`))}</option>)}
                </optgroup>
              )}
            </Select>
          </label>
          {span === "custom" && ([["Dari tanggal", "from"], ["Sampai tanggal", "to"]] as const).map(([label, key]) => (
            <label key={key} className="order-last min-w-0 sm:order-none sm:w-44">
              <span className="mb-1.5 block text-sm">{label}</span>
              <Input type="date" value={range[key]} max={today} onChange={(e) => setRange((r) => ({ ...r, [key]: e.target.value }))} />
            </label>
          ))}
          <div className="relative min-w-0 sm:ml-auto sm:w-80">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search" value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari barang, nama, atau tanggal" aria-label="Cari barang, nama, nominal, atau tanggal"
              className="min-h-11 w-full rounded-lg border border-ink/30 bg-white pl-9 pr-3 text-sm outline-none transition-colors placeholder:text-muted focus:border-brand focus:bg-white focus:ring-3 focus:ring-brand/15"
            />
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-x-10 gap-y-3 pb-2 pt-4 sm:py-5">
          {/* Signed totals of the rows below, so they always agree with what is on screen. */}
          <dl className="flex w-full flex-wrap justify-between gap-x-3 gap-y-2 sm:w-auto sm:justify-start sm:gap-x-10">
            {([["Uang masuk", cashIn], ["Uang keluar", -cashOut], ["Selisih", cashIn - cashOut]] as const).map(([label, n], i) => (
              <div key={label}>
                <dt className="text-xs text-muted">{label}</dt>
                <dd className={`text-[15px] font-medium sm:mt-0.5 sm:text-xl sm:font-normal ${i === 0 && n > 0 ? "text-ok" : ""}`}>{signedRp(n)}</dd>
              </div>
            ))}
          </dl>
          {partial && <p className="text-xs text-muted">Dihitung dari {synced.length} transaksi terbaru</p>}
        </div>

        {synced === undefined ? (
          <div className="space-y-3">
            {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-8" />)}
          </div>
        ) : totalCount === 0 ? (
          <Empty>Belum ada transaksi. Penjualan yang dicatat di Kasir muncul di sini setelah terkirim.</Empty>
        ) : days.length === 0 ? (
          <Empty action={<Button variant="secondary" onClick={reset}>Tampilkan semua</Button>}>
            Tidak ada transaksi yang cocok dengan pilihan ini.
          </Empty>
        ) : (
          <div>
            <div className={`sticky top-0 z-[1] hidden gap-4 border-b border-t-2 border-b-line border-t-ink bg-white py-2.5 text-xs text-muted lg:grid ${COLS}`}>
              <span>No.</span><span>Jam</span><span>Keterangan</span><span>Dicatat oleh</span><span /><span className="text-right">Jumlah</span>
            </div>
            {visible.map((d) => (
              <div key={d.key}>
                <div className={`grid grid-cols-[1fr_auto] items-baseline gap-4 border-b border-line pb-2.5 pt-5 text-sm lg:pt-6 ${COLS}`}>
                  <span className="font-medium lg:col-span-4">{d.label}</span>
                  <Money className="text-right text-muted lg:col-span-2">{d.cashIn || d.cashOut ? `Selisih ${signedRp(d.cashIn - d.cashOut)}` : ""}</Money>
                </div>
                <ul className="divide-y divide-line border-b border-line">
                  {d.rows.map((t) => {
                    const reversed = !!t.reversedById;
                    const isReversal = t.type === "REVERSAL";
                    const sign = signOf(t);
                    const canReverse = role === "BENDAHARA" && !isReversal && !reversed && !pendingReversals.has(t.id);
                    const original = t.reversesId ? history?.originals.get(t.reversesId) : undefined;
                    const detail = isReversal
                      ? original ? `untuk ${TYPE_LABEL[original.type as keyof typeof TYPE_LABEL]?.toLowerCase()} no. ${original.serverSeq}` : "untuk transaksi lama"
                      : t.type === "OPENING_SAVING" ? `${memberName.get(t.memberId!) ?? "anggota"} ${rp(t.total)}`
                      : t.type === "STOCK_COUNT" ? countText(t)
                      : t.lines ? goodsText(t.lines)
                      : t.category ?? (t.memberId ? memberName.get(t.memberId) : stockText(t.stockLines));
                    const goods = t.lines ?? original?.lines;
                    const undo = undone.get(t.id);
                    const expandable = !!goods || !!t.note || !!undo || (isReversal && !!t.reason);
                    const open = expandable && openId === t.id;
                    const title: ReactNode = (
                      <>
                        <span className="font-medium">{TYPE_LABEL[t.type as keyof typeof TYPE_LABEL] ?? t.type}</span>
                        {detail && <span className="text-muted"> {detail}</span>}
                        {reversed && <span className="ml-2"><Badge tone="plain">Dibatalkan</Badge></span>}
                      </>
                    );
                    return (
                      <li key={t.id} className={`text-sm ${open ? "bg-paper" : "hover:bg-paper"}`}>
                        <div className={`relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 ${COLS}`}>
                        <span className="hidden text-muted lg:block">{t.serverSeq}</span>
                        <span className="order-2 text-xs text-muted lg:order-none lg:text-sm">{timeLabel.format(new Date(t.occurredAt))}<span className="lg:hidden">, no. {t.serverSeq}</span></span>
                        <span className={`min-w-0 ${reversed ? "text-muted" : ""}`}>
                          {/* The button's hit area covers the whole row; "Batalkan" sits above it. */}
                          {expandable ? (
                            <button aria-expanded={open} onClick={() => setOpenId(open ? null : t.id)} className="flex items-start gap-1.5 text-left after:absolute after:inset-0">
                              <span className="min-w-0">{title}</span>
                              <ChevronDown size={16} className={`mt-1 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} aria-hidden />
                            </button>
                          ) : title}
                        </span>
                        <span className="hidden truncate text-muted lg:block">{t.createdBy}</span>
                        <Money className={`text-right font-medium lg:order-last ${reversed && sign !== 0 ? "text-muted line-through" : sign > 0 ? "text-ok" : ""}`}>{sign === 0 ? <span className="text-xs font-normal text-muted no-underline">Kas tetap</span> : signedRp(sign * t.total)}</Money>
                        <span className="order-4 flex justify-end lg:order-none">
                          {pendingReversals.has(t.id) && <Badge tone="wait">Pembatalan menunggu sinyal</Badge>}
                          {canReverse && (
                            <button
                              onClick={() => setReversing(t)}
                              className="relative z-[1] min-h-9 rounded-md px-2.5 text-xs font-medium text-muted underline decoration-ink/20 underline-offset-4 hover:bg-alert-soft hover:text-alert"
                            >
                              Batalkan
                            </button>
                          )}
                        </span>
                        </div>
                        {open && (
                         <div className="pb-5 lg:pl-36">
                           <div className="max-w-xl space-y-3">
                             {goods && (
                               <div>
                                 <ul className="divide-y divide-line border-t border-line">
                                   {goods.map((l, i) => {
                                     const p = products?.find((x) => x.id === l.productId);
                                     return (
                                       <li key={i} className="flex items-baseline justify-between gap-4 py-2.5">
                                         <span className="min-w-0">
                                           <span className="block">{p?.name ?? "Barang"}</span>
                                           <span className="text-xs text-muted">{l.qty} {p?.unit ?? ""} × {rp(l.price)}</span>
                                         </span>
                                         <Money>{rp(l.qty * l.price)}</Money>
                                       </li>
                                     );
                                   })}
                                 </ul>
                                 <TotalLine label="Total" size="md">{rp(t.total)}</TotalLine>
                               </div>
                             )}
                             {isReversal && t.reason && <p><span className="text-muted">Alasan dibatalkan: </span>{t.reason}</p>}
                             {undo && (
                               <p>
                                 <span className="text-muted">Dibatalkan {timeLabel.format(new Date(undo.occurredAt))} oleh {undo.createdBy}, no. {undo.serverSeq}. </span>
                                 {undo.reason && <><span className="text-muted">Alasan: </span>{undo.reason}</>}
                               </p>
                             )}
                             {t.note && <p><span className="text-muted">Catatan: </span>{t.note}</p>}
                             <p className="text-xs text-muted lg:hidden">Dicatat oleh {t.createdBy}</p>
                             {t.type === "SALE" && t.lines && !reversed && !pendingReversals.has(t.id) && (
                               <ReceiptActions className="pt-1" receipt={{
                                 id: t.id, at: t.occurredAt, cashier: t.createdBy, total: t.total, copy: true,
                                 lines: t.lines.map((l) => ({ name: productName(l.productId), unit: products?.find((p) => p.id === l.productId)?.unit ?? "", qty: l.qty, price: l.price })),
                               }} />
                             )}
                           </div>
                         </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
        {hidden > 0 && (
          <div className="mt-4 text-center">
            <Button variant="secondary" onClick={() => setLimit((l) => l + PAGE)}>Tampilkan lebih banyak ({hidden} lagi)</Button>
          </div>
        )}
      </section>

      <ReasonDialog
        open={!!reversing}
        title="Batalkan transaksi ini?"
        body={reversing && (reversing.type === "OPENING_STOCK" ? (
          <>
            Stok awal {stockText(reversing.stockLines)} dikurangkan lagi dari stok. Kas tidak berubah.
            Setelah itu stok awal produk ini bisa diisi ulang.
          </>
        ) : reversing.type === "STOCK_COUNT" ? (
          <>
            Stok opname {countText(reversing)} tidak dihapus. Selisihnya dikembalikan ke stok, dan kas tidak berubah.
          </>
        ) : (
          <>
            {TYPE_LABEL[reversing.type as keyof typeof TYPE_LABEL]} {rp(reversing.total)} pada {when(reversing.occurredAt)} tidak dihapus dari Riwayat.
            Tandanya jadi "Dibatalkan", dan kas serta stoknya kembali seperti sebelum transaksi ini.
          </>
        ))}
        confirmLabel="Batalkan transaksi"
        onCancel={() => setReversing(null)}
        onConfirm={async (reason) => {
          await engine.record({ type: "REVERSAL", reversesId: reversing!.id, reason });
          setReversing(null);
          toast("Pembatalan dicatat");
          void engine.sync().catch(() => undefined);
        }}
      />
      <ReasonDialog
        open={!!discarding}
        title="Buang catatan yang ditolak?"
        body="Catatan ini belum pernah diterima server. Kalau dibuang, bendahara diberi tahu lewat log audit. Butuh sinyal."
        confirmLabel="Buang catatan"
        onCancel={() => setDiscarding(null)}
        onConfirm={async (reason) => {
          if (!navigator.onLine) throw new Error("Membuang catatan butuh sinyal, supaya bendahara tahu. Coba lagi nanti.");
          await engine.discardRejected(discarding!, reason);
          setDiscarding(null);
          toast("Catatan dibuang");
        }}
      />
    </div>
  );
}
