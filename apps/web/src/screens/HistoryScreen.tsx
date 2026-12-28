import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Search } from "lucide-react";
import { transactionTotal, type Role, type SyncedTransactionDto } from "@lumbung/shared";
import { db } from "../lib/db";
import { engine } from "../lib/api";
import { rp, signed, TYPE_LABEL, when } from "../lib/format";
import { Badge, Button, Card, CardTitle, Empty, Money, Segmented, Skeleton } from "../components/ui";
import { ReasonDialog } from "../components/Dialog";
import { useToast } from "../components/Toast";

type Filter = "ALL" | "SALE" | "PURCHASE" | "SAVINGS" | "EXPENSE" | "COUNT" | "OPENING" | "REVERSAL";
const FILTERS: { value: Filter; label: string; match: (t: string) => boolean }[] = [
  { value: "ALL", label: "Semua", match: () => true },
  { value: "SALE", label: "Penjualan", match: (t) => t === "SALE" },
  { value: "PURCHASE", label: "Pembelian", match: (t) => t === "PURCHASE" },
  { value: "SAVINGS", label: "Simpanan", match: (t) => t === "SAVING_DEPOSIT" || t === "SAVING_WITHDRAWAL" },
  { value: "EXPENSE", label: "Pengeluaran", match: (t) => t === "EXPENSE" },
  { value: "COUNT", label: "Opname", match: (t) => t === "STOCK_COUNT" },
  { value: "OPENING", label: "Data awal", match: (t) => t.startsWith("OPENING_") },
  { value: "REVERSAL", label: "Pembatalan", match: (t) => t === "REVERSAL" },
];

/** +1 when cash comes in, -1 when it goes out, 0 when no money moves. A reversal moves cash against the kind it cancels. */
const CASH_SIGN: Record<string, 1 | 0 | -1> = { OPENING_CASH: 1, OPENING_SAVING: 0, OPENING_STOCK: 0, STOCK_COUNT: 0, SALE: 1, SAVING_DEPOSIT: 1, PURCHASE: -1, SAVING_WITHDRAWAL: -1, EXPENSE: -1 };

const dayLabel = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "Asia/Jakarta" });
const timeLabel = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
const dayKey = (iso: string) => new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10);

const COLS = "lg:grid-cols-[3.25rem_minmax(0,1fr)_9rem_8rem_8rem_6.5rem]";

export function HistoryScreen({ role }: { role: Role }) {
  const toast = useToast();
  const [limit, setLimit] = useState(150);
  const [filter, setFilter] = useState<Filter>("ALL");
  const [query, setQuery] = useState("");
  const [reversing, setReversing] = useState<SyncedTransactionDto | null>(null);
  const [discarding, setDiscarding] = useState<string | null>(null);

  const outbox = useLiveQuery(() => db.outbox.orderBy("createdAt").reverse().toArray(), []);
  const synced = useLiveQuery(() => db.transactions.orderBy("serverSeq").reverse().limit(limit).toArray(), [limit]);
  const totalCount = useLiveQuery(() => db.transactions.count(), [], 0);
  const members = useLiveQuery(() => db.members.toArray(), []);
  const products = useLiveQuery(() => db.products.toArray(), []);
  const stockText = (lines: { productId: string; qty: number }[] | undefined) =>
    lines?.map((l) => {
      const p = products?.find((x) => x.id === l.productId);
      return p ? `${p.name} ${l.qty} ${p.unit}` : `${l.qty} barang`;
    }).join(", ");
  /** "Telur 15 kg, selisih −3 (Rusak)" */
  const countText = (t: SyncedTransactionDto) =>
    t.stockLines?.map((l) => `${stockText([{ productId: l.productId, qty: l.counted ?? 0 }])}, ${l.qty ? `selisih ${signed(l.qty)}` : "cocok"}`).join("; ")
    + (t.reason ? ` (${t.reason})` : "");
  const memberName = useMemo(() => new Map((members ?? []).map((m) => [m.id, m.name])), [members]);

  const pendingReversals = new Set((outbox ?? []).flatMap((o) => (o.payload.type === "REVERSAL" ? [o.payload.reversesId] : [])));
  const byId = useMemo(() => new Map((synced ?? []).map((t) => [t.id, t])), [synced]);

  const signOf = (t: SyncedTransactionDto): 1 | 0 | -1 => {
    if (t.type !== "REVERSAL") return CASH_SIGN[t.type] ?? -1;
    const original = t.reversesId ? byId.get(t.reversesId) : undefined;
    return original ? (-(CASH_SIGN[original.type] ?? -1) as 1 | 0 | -1) : -1;
  };

  const counts = useMemo(() => {
    const c: Record<Filter, number> = { ALL: 0, SALE: 0, PURCHASE: 0, SAVINGS: 0, EXPENSE: 0, COUNT: 0, OPENING: 0, REVERSAL: 0 };
    for (const t of synced ?? []) for (const f of FILTERS) if (f.match(t.type)) c[f.value]++;
    return c;
  }, [synced]);

  const days = useMemo(() => {
    const q = query.trim().toLowerCase();
    const match = FILTERS.find((f) => f.value === filter)!.match;
    const groups = new Map<string, SyncedTransactionDto[]>();
    for (const t of synced ?? []) {
      if (!match(t.type)) continue;
      const who = `${t.createdBy} ${t.memberId ? memberName.get(t.memberId) ?? "" : ""} ${TYPE_LABEL[t.type as keyof typeof TYPE_LABEL] ?? ""}`.toLowerCase();
      if (q && !who.includes(q)) continue;
      const k = dayKey(t.occurredAt);
      groups.set(k, [...(groups.get(k) ?? []), t]);
    }
    return [...groups].map(([key, rows]) => {
      let cashIn = 0;
      let cashOut = 0;
      for (const t of rows) {
        const sign = signOf(t);
        if (sign > 0) cashIn += t.total;
        if (sign < 0) cashOut += t.total;
      }
      return { key, label: dayLabel.format(new Date(rows[0]!.occurredAt)), rows, cashIn, cashOut };
    });
    // signOf only depends on byId, which follows synced
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [synced, filter, query, memberName, byId]);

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
            <CardTitle aside={`${outbox.length} catatan`}>Belum masuk buku</CardTitle>
            <p className="-mt-1 mb-3 text-sm text-muted">Tersimpan di perangkat ini. Yang menunggu sinyal terkirim sendiri; yang ditolak butuh keputusan.</p>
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
                  {o.payload.type === "OPENING_STOCK" && <span className="text-sm">{stockText(o.payload.lines)}</span>}
                  {o.payload.type === "STOCK_COUNT" && <span className="text-sm">{stockText(o.payload.lines.map((l) => ({ productId: l.productId, qty: l.counted })))}</span>}
                  {o.payload.type !== "REVERSAL" && o.payload.type !== "OPENING_STOCK" && o.payload.type !== "STOCK_COUNT" && <Money className="font-semibold">{rp(transactionTotal(o.payload))}</Money>}
                  {rejected ? (
                    <div className="flex items-center gap-1.5">
                      <Button variant="secondary" className="min-h-8 px-3 text-xs" onClick={() => retry(o.id)}>Kirim ulang</Button>
                      <Button variant="ghost" className="min-h-8 px-3 text-xs hover:text-alert" onClick={() => setDiscarding(o.id)}>Buang</Button>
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
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Segmented label="Jenis transaksi" value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ value: f.value, label: f.label, count: counts[f.value] }))} />
          <div className="relative w-full sm:ml-auto sm:w-64">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted" aria-hidden />
            <input
              type="search" value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Cari petugas atau anggota" aria-label="Cari petugas atau anggota"
              className="min-h-10 w-full rounded-lg border border-line bg-white pl-8 pr-3 text-sm outline-none focus:border-brand focus:ring-3 focus:ring-brand/15"
            />
          </div>
        </div>

        {synced === undefined ? (
          <div className="space-y-2 rounded-xl border border-line bg-white p-5">
            {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-8" />)}
          </div>
        ) : synced.length === 0 ? (
          <Empty>Belum ada transaksi. Penjualan yang dicatat di Kasir muncul di sini setelah terkirim.</Empty>
        ) : days.length === 0 ? (
          <Empty action={<Button variant="secondary" onClick={() => { setFilter("ALL"); setQuery(""); }}>Tampilkan semua</Button>}>
            Tidak ada transaksi yang cocok dengan pilihan ini.
          </Empty>
        ) : (
          <div className="overflow-hidden rounded-xl border border-line bg-white">
            <div className={`sticky top-0 z-[1] hidden gap-4 border-b border-line bg-white px-5 py-2.5 text-xs font-medium text-muted lg:grid ${COLS}`}>
              <span>Jam</span><span>Keterangan</span><span>Dicatat oleh</span><span className="text-right">Masuk</span><span className="text-right">Keluar</span><span />
            </div>
            {days.map((d) => (
              <div key={d.key}>
                <div className={`grid grid-cols-[1fr_auto] items-baseline gap-4 border-b border-line bg-paper/70 px-5 py-2 text-sm ${COLS}`}>
                  <span className="font-semibold lg:col-span-3">{d.label}</span>
                  <Money className="hidden text-right font-semibold text-ok lg:block">{d.cashIn ? rp(d.cashIn) : ""}</Money>
                  <Money className="hidden text-right font-semibold lg:block">{d.cashOut ? rp(d.cashOut) : ""}</Money>
                  <span className="text-right text-xs text-muted lg:text-left">{d.rows.length} transaksi</span>
                </div>
                <ul className="divide-y divide-line border-b border-line last:border-b-0">
                  {d.rows.map((t) => {
                    const reversed = !!t.reversedById;
                    const isReversal = t.type === "REVERSAL";
                    const sign = signOf(t);
                    const canReverse = role === "BENDAHARA" && !isReversal && !reversed && !pendingReversals.has(t.id);
                    const original = t.reversesId ? byId.get(t.reversesId) : undefined;
                    const detail = isReversal
                      ? original ? `membatalkan ${TYPE_LABEL[original.type as keyof typeof TYPE_LABEL]?.toLowerCase()} no. ${original.serverSeq}` : "membatalkan transaksi lama"
                      : t.type === "OPENING_SAVING" ? `${memberName.get(t.memberId!) ?? "anggota"} ${rp(t.total)}`
                      : t.type === "STOCK_COUNT" ? countText(t)
                      : t.memberId ? memberName.get(t.memberId) : stockText(t.stockLines);
                    const amount = <Money className={`font-semibold ${reversed ? "text-muted line-through decoration-muted/50" : ""}`}>{rp(t.total)}</Money>;
                    return (
                      <li key={t.id} className={`group grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-0.5 px-5 py-2.5 text-sm hover:bg-paper/50 ${COLS}`}>
                        <span className="order-2 text-xs text-muted tabular-nums lg:order-none lg:text-sm">{timeLabel.format(new Date(t.occurredAt))}</span>
                        <span className="min-w-0">
                          <span className={`font-medium ${reversed ? "text-muted" : ""}`}>{TYPE_LABEL[t.type as keyof typeof TYPE_LABEL] ?? t.type}</span>
                          {detail && <span className="text-muted">, {detail}</span>}
                          {reversed && <span className="ml-2 rounded bg-ink/5 px-1.5 py-0.5 text-[11px] font-semibold text-muted">Dibatalkan</span>}
                          <span className="ml-2 hidden text-xs text-muted/70 lg:inline">no. {t.serverSeq}</span>
                        </span>
                        <span className="order-3 hidden truncate text-muted lg:order-none lg:block">{t.createdBy}</span>
                        <span className={`text-right ${sign > 0 ? "text-ok" : "hidden lg:block"}`}>{sign > 0 ? amount : ""}</span>
                        <span className={`text-right ${sign < 0 ? "" : "hidden lg:block"}`}>{sign < 0 ? amount : ""}</span>
                        <span className="order-4 flex justify-end lg:order-none">
                          {pendingReversals.has(t.id) && <Badge tone="wait">Pembatalan menunggu sinyal</Badge>}
                          {canReverse && (
                            <button
                              onClick={() => setReversing(t)}
                              className="rounded-md px-2 py-1 text-xs font-semibold text-muted hover:bg-alert-soft hover:text-alert lg:opacity-0 lg:focus-visible:opacity-100 lg:group-hover:opacity-100"
                            >
                              Batalkan
                            </button>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </div>
        )}
        {synced && synced.length < totalCount && (
          <div className="mt-4 text-center">
            <Button variant="secondary" onClick={() => setLimit((l) => l + 150)}>Tampilkan lebih banyak ({totalCount - synced.length} lagi)</Button>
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
            {TYPE_LABEL[reversing.type as keyof typeof TYPE_LABEL]} {rp(reversing.total)} pada {when(reversing.occurredAt)} tidak dihapus.
            Buku akan mencatat pembatalan dengan nilai yang sama ke arah sebaliknya, lengkap dengan alasanmu.
          </>
        ))}
        confirmLabel="Catat pembatalan"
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
        body="Catatan ini belum pernah masuk buku. Kalau dibuang, bendahara diberi tahu lewat log audit. Butuh sinyal."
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
