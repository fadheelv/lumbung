import { useEffect, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { db } from "../lib/db";
import { authedGet } from "../lib/api";
import { rp, TYPE_LABEL, when } from "../lib/format";
import { useOnline } from "../lib/useOnline";
import { Badge, Button, Card, CardTitle, Empty, Money, Skeleton, TotalLine } from "../components/ui";
import { useToast } from "../components/Toast";

interface Dashboard {
  cashBalance: number;
  activeDays: number;
  periodDays: number;
  activity: { day: string; transactions: number; sales: number }[];
  previousSales?: number;
  cashByType?: { type: string; net: number }[];
  topProducts?: { id: string; name: string; unit: string; qty: number }[];
  lowStock: { id: string; name: string; unit: string; stock: number; lowStockAt: number }[];
  anomalies: {
    negativeStock: { id: string; name: string; stock: number }[];
    negativeSavings: { id: string; memberNo: string; name: string; balance: number }[];
    staleCounts?: { id: string; name: string; unit: string; qty: number }[];
    rejectedEntries: { id: string; type: string | null; total: number | null; reason: string; occurredAt: string | null; rejectedAt: string; createdBy: string }[];
    lateEntries: { id: string; type: string; total: number; occurredAt: string; receivedAt: string; createdBy: string }[];
  };
  lastSyncedAt: string | null;
}

const CASH_LABEL: Record<string, string> = {
  SALE: "Penjualan",
  SAVING_DEPOSIT: "Setoran simpanan",
  PURCHASE: "Pembelian barang",
  SAVING_WITHDRAWAL: "Penarikan simpanan",
  EXPENSE: "Biaya operasional",
};
const weekday = new Intl.DateTimeFormat("id-ID", { weekday: "short", timeZone: "UTC" });
const fullDay = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
const thisMonth = () => new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 7);

/** Axis labels: "1,5 jt", "500 rb". */
function short(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toLocaleString("id-ID", { maximumFractionDigits: 1 })} jt`;
  if (n >= 1_000) return `${Math.round(n / 1_000)} rb`;
  return String(n);
}

/** A round ceiling for the chart so gridlines land on readable numbers. */
function niceMax(v: number): number {
  if (v <= 0) return 100_000;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((m) => m * p >= v) ?? 10) * p;
}

export function SummaryScreen() {
  const online = useOnline();
  const toast = useToast();
  const [data, setData] = useState<Dashboard | null>(null);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(thisMonth());
  const [hover, setHover] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const cached = await db.getMeta<{ data: Dashboard; at: string }>("dashboardCache");
      if (cached && !cancelled) { setData(cached.data); setFetchedAt(cached.at); }
      if (!online) return;
      try {
        const res = await authedGet("/reports/dashboard?days=14");
        if (!res.ok) throw new Error(`Server menjawab ${res.status}`);
        const fresh = (await res.json()) as Dashboard;
        const at = new Date().toISOString();
        await db.setMeta("dashboardCache", { data: fresh, at });
        if (!cancelled) { setData(fresh); setFetchedAt(at); setError(null); }
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => { cancelled = true; };
  }, [online]);

  async function download() {
    const res = await authedGet(`/reports/monthly.csv?month=${month}`);
    if (!res.ok) return toast("Gagal mengunduh laporan. Coba lagi saat sinyal stabil.", "alert");
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: `lumbung-${month}.csv` });
    a.click();
    URL.revokeObjectURL(url);
    toast(`Laporan ${month} diunduh`);
  }

  if (!data) {
    if (error || !online) return <Empty>{error ?? "Ringkasan perlu internet untuk dibuka pertama kali."}</Empty>;
    return (
      <div className="space-y-6" aria-busy>
        <Skeleton className="h-24 rounded-xl" />
        <div className="grid gap-6 lg:grid-cols-12"><Skeleton className="h-72 rounded-xl lg:col-span-8" /><Skeleton className="h-72 rounded-xl lg:col-span-4" /></div>
      </div>
    );
  }

  const totalSales = data.activity.reduce((s, d) => s + Math.max(0, d.sales), 0);
  const top = niceMax(Math.max(...data.activity.map((d) => d.sales)));
  const activeAvg = data.activeDays ? Math.round(totalSales / data.activeDays) : 0;
  const prev = data.previousSales ?? 0;
  const change = prev > 0 ? Math.round(((totalSales - prev) / prev) * 100) : null;
  const cashFlow = data.cashByType ?? [];
  const cashNet = cashFlow.reduce((s, r) => s + r.net, 0);
  const best = data.topProducts ?? [];
  const late = data.anomalies.lateEntries ?? [];
  const rejected = data.anomalies.rejectedEntries ?? [];

  type Issue = { key: string; severe: boolean; title: string; detail: string };
  const issues: Issue[] = [
    ...rejected.map((r) => ({ key: `r${r.id}`, severe: true, title: `Ditolak server${r.total ? `, ${rp(r.total)}` : ""}`, detail: `Dicatat ${r.createdBy}: ${r.reason}. Belum masuk buku; cek perangkat pencatat.` })),
    ...data.anomalies.negativeStock.map((p) => ({ key: `s${p.id}`, severe: true, title: `Stok ${p.name} minus ${Math.abs(p.stock)}`, detail: "Biasanya dua perangkat menjual stok terakhir saat offline. Hitung barangnya, lalu isi di Catat: Stok opname." })),
    ...(data.anomalies.staleCounts ?? []).map((p) => ({ key: `c${p.id}`, severe: false, title: `Stok ${p.name} perlu dihitung ulang`, detail: `Ada catatan ${Math.abs(p.qty)} ${p.unit} dari sebelum stok opname yang baru terkirim sesudahnya, jadi stok di buku bisa meleset. Isi lagi di Catat: Stok opname.` })),
    ...data.anomalies.negativeSavings.map((m) => ({ key: `m${m.id}`, severe: true, title: `Simpanan ${m.name} (${m.memberNo}) minus`, detail: `Saldo ${rp(m.balance)}. Periksa penarikan terakhir anggota ini.` })),
    ...late.map((t) => ({ key: `l${t.id}`, severe: false, title: `Masuk terlambat, ${t.total ? rp(t.total) : (TYPE_LABEL[t.type as keyof typeof TYPE_LABEL] ?? t.type).toLowerCase()}`, detail: `Dicatat ${t.createdBy} untuk ${when(t.occurredAt)}, baru diterima ${when(t.receivedAt)}. Wajar setelah lama offline; pastikan bukan perubahan buku lama.` })),
  ];

  const figures: { label: string; value: ReactNode; note?: ReactNode; alert?: boolean }[] = [
    { label: "Saldo kas", value: rp(data.cashBalance), note: "Seluruh buku sampai hari ini", alert: data.cashBalance < 0 },
    {
      label: `Penjualan ${data.periodDays} hari`,
      value: rp(totalSales),
      note: change === null ? "Belum ada pembanding" : (
        <span className={change >= 0 ? "text-ok" : "text-alert"}>
          {change >= 0 ? "Naik" : "Turun"} {Math.abs(change)}% <span className="text-muted">dari {data.periodDays} hari sebelumnya</span>
        </span>
      ),
    },
    { label: "Rata-rata per hari buka", value: rp(activeAvg), note: <>Buka {data.activeDays} dari {data.periodDays} hari</> },
    { label: "Perlu diperiksa", value: issues.length, note: issues.length ? "Lihat daftar di kanan" : "Tidak ada yang janggal", alert: issues.length > 0 },
  ];

  const h = hover !== null ? data.activity[hover] : null;

  return (
    <div className="space-y-6">
      {(!online || error) && fetchedAt && (
        <p className="rounded-lg bg-grain-soft px-3 py-2 text-sm text-grain-ink">
          Menampilkan data per {when(fetchedAt)}{!online ? ", karena sedang offline" : ""}. Angka diperbarui begitu tersambung.
        </p>
      )}

      <Card flush className="grid grid-cols-2 xl:grid-cols-4">
        {figures.map((f, i) => (
          <div key={f.label} className={`min-w-0 px-5 py-4 ${i % 2 === 1 ? "border-l border-line" : ""} ${i >= 2 ? "border-t border-line xl:border-t-0" : ""} ${i === 2 ? "xl:border-l" : ""}`}>
            <p className="text-sm text-muted">{f.label}</p>
            <p className={`mt-1 text-xl font-bold leading-tight tracking-tight tabular-nums sm:text-[28px] ${f.alert ? "text-alert" : ""}`}>{f.value}</p>
            {f.note && <p className="mt-1 text-xs text-muted">{f.note}</p>}
          </div>
        ))}
      </Card>

      <div className="grid gap-6 lg:grid-cols-12">
        <Card className="lg:col-span-8">
          <CardTitle aside={data.lastSyncedAt ? `Transaksi terakhir masuk ${when(data.lastSyncedAt)}` : undefined}>Penjualan harian</CardTitle>
          <p className="-mt-1 h-5 text-sm text-muted" aria-live="polite">
            {h ? <><span className="font-semibold text-ink">{fullDay.format(new Date(h.day))}</span>: {rp(h.sales)} dari {h.transactions} transaksi</> : "Arahkan kursor ke batang untuk melihat rinciannya."}
          </p>
          <div className="relative mt-4 h-56 pl-12">
            {[1, 0.5, 0].map((f) => (
              <div key={f} className="absolute inset-x-0 flex items-center" style={{ bottom: `${f * 100}%` }}>
                <span className="w-12 pr-2 text-right text-[11px] text-muted tabular-nums">{f ? short(top * f) : "0"}</span>
                <span className={`flex-1 border-t ${f ? "border-dashed border-line" : "border-ink/30"}`} />
              </div>
            ))}
            {activeAvg > 0 && (
              <div className="pointer-events-none absolute inset-x-0 left-12 flex items-center" style={{ bottom: `${(activeAvg / top) * 100}%` }}>
                <span className="flex-1 border-t border-grain/70" />
                <span className="ml-1 rounded bg-grain-soft px-1 text-[10px] font-semibold text-grain-ink">rata-rata</span>
              </div>
            )}
            <ol className="relative flex h-full items-end gap-1.5" aria-label="Grafik penjualan harian" onMouseLeave={() => setHover(null)}>
              {data.activity.map((d, i) => {
                const today = i === data.activity.length - 1;
                return (
                  <li
                    key={d.day} className="flex h-full flex-1 cursor-default items-end"
                    onMouseEnter={() => setHover(i)}
                    aria-label={`${fullDay.format(new Date(d.day))}: ${rp(d.sales)}`}
                  >
                    <div
                      className={`w-full rounded-t-[3px] transition-colors ${d.sales > 0 ? (hover === i || (hover === null && today) ? "bg-brand-dark" : "bg-brand/80") : d.transactions > 0 ? "bg-grain/50" : ""}`}
                      style={{ height: `${d.sales > 0 ? Math.max(2, (d.sales / top) * 100) : d.transactions > 0 ? 2 : 0}%` }}
                    />
                  </li>
                );
              })}
            </ol>
          </div>
          <ol className="mt-2 flex gap-1.5 pl-12" aria-hidden>
            {data.activity.map((d, i) => (
              <li key={d.day} className={`flex-1 text-center text-[10px] leading-tight tabular-nums ${i === data.activity.length - 1 ? "font-bold text-ink" : "text-muted"}`}>
                {weekday.format(new Date(d.day)).slice(0, 3)}<br />{d.day.slice(8)}
              </li>
            ))}
          </ol>
        </Card>

        <Card className="lg:col-span-4">
          <CardTitle aside={issues.length > 0 ? `${issues.length} hal` : undefined}>Perlu diperiksa</CardTitle>
          {issues.length === 0 ? (
            <p className="text-sm text-muted">Tidak ada stok atau simpanan minus, catatan yang masuk terlambat, atau transaksi yang ditolak.</p>
          ) : (
            <ul className="space-y-4">
              {issues.map((i) => (
                <li key={i.key} className={`border-l-[3px] pl-3 text-sm ${i.severe ? "border-alert" : "border-grain"}`}>
                  <p className="font-semibold">{i.title}</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-muted">{i.detail}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardTitle aside={`${data.periodDays} hari`}>Arus kas</CardTitle>
          {cashFlow.length === 0 ? (
            <p className="text-sm text-muted">Belum ada uang masuk atau keluar.</p>
          ) : (
            <>
              <ul className="space-y-1.5 text-sm">
                {cashFlow.map((r) => (
                  <li key={r.type} className="flex items-baseline justify-between gap-3">
                    <span>{CASH_LABEL[r.type] ?? r.type}</span>
                    <Money className={r.net < 0 ? "" : "text-ok"}>{r.net < 0 ? `(${rp(-r.net)})` : rp(r.net)}</Money>
                  </li>
                ))}
              </ul>
              <div className="mt-3">
                <TotalLine label={cashNet >= 0 ? "Kas bertambah" : "Kas berkurang"} size="md">{rp(Math.abs(cashNet))}</TotalLine>
              </div>
              <p className="mt-3 text-xs text-muted">Angka dalam kurung adalah uang keluar.</p>
            </>
          )}
        </Card>

        <Card>
          <CardTitle aside="jumlah terjual">Paling laku</CardTitle>
          {best.length === 0 ? (
            <p className="text-sm text-muted">Belum ada penjualan dalam {data.periodDays} hari terakhir.</p>
          ) : (
            <ol className="space-y-3 text-sm">
              {best.map((p) => (
                <li key={p.id}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="truncate">{p.name}</span>
                    <span className="font-semibold tabular-nums">{p.qty} <span className="font-normal text-muted">{p.unit}</span></span>
                  </div>
                  <div className="mt-1 h-1.5 rounded-full bg-ink/[0.06]">
                    <div className="h-full rounded-full bg-brand" style={{ width: `${(p.qty / best[0]!.qty) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ol>
          )}
        </Card>

        <Card flush>
          <div className="px-5 pt-5"><CardTitle aside={data.lowStock.length ? `${data.lowStock.length} produk` : undefined}>Stok menipis</CardTitle></div>
          {data.lowStock.length === 0 ? (
            <p className="px-5 pb-5 text-sm text-muted">Semua stok di atas batas minimum.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="border-y border-line text-xs text-muted">
                  <th className="px-5 py-2 text-left font-medium">Produk</th>
                  <th className="px-5 py-2 text-right font-medium">Sisa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.lowStock.map((p) => (
                  <tr key={p.id}>
                    <td className="px-5 py-2.5">{p.name}<span className="block text-xs text-muted">Batas {p.lowStockAt} {p.unit}</span></td>
                    <td className="px-5 py-2.5 text-right">
                      {p.stock <= 0 ? <Badge tone="bad">{p.stock} {p.unit}</Badge> : <Money className="font-semibold text-grain-ink">{p.stock} {p.unit}</Money>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <Card className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-md">
          <h2 className="text-[15px] font-semibold">Laporan bulanan</h2>
          <p className="mt-1 text-sm text-muted">Semua transaksi sebulan dan ringkasan per akun, dalam satu file CSV yang terbuka di Excel. Untuk rapat anggota dan arsip.</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label>
            <span className="mb-1.5 block text-sm font-medium">Bulan</span>
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="min-h-10 rounded-lg border border-line bg-white px-3 outline-none focus:border-brand focus:ring-3 focus:ring-brand/15" />
          </label>
          <Button onClick={download} disabled={!online}><Download size={15} />Unduh CSV</Button>
        </div>
      </Card>
    </div>
  );
}
