import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Download } from "lucide-react";
import { db } from "../lib/db";
import { authedGet } from "../lib/api";
import { rp, signedRp, TYPE_LABEL, when } from "../lib/format";
import { dayKey, monthPeriod, monthsWithEntries } from "../lib/history";
import { useOnline } from "../lib/useOnline";
import { Button, Card, CardTitle, Empty, Money, Select, Skeleton, TotalLine } from "../components/ui";
import { useToast } from "../components/Toast";

interface Dashboard {
  cashBalance: number;
  activeDays: number;
  periodDays: number;
  /** Set when the figures cover one calendar month. */
  month?: string | null;
  previous?: { from: string; to: string };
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
const monthName = new Intl.DateTimeFormat("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
const thisMonth = () => dayKey(new Date()).slice(0, 7);

/** "14" and "30" are the last days up to today, "2026-12" is a calendar month. */
type PeriodKey = string;
const isMonth = (p: PeriodKey) => p.includes("-");
interface Snapshot { period: PeriodKey; data: Dashboard; at: string }

/** What the sales are compared with: "14 hari sebelumnya", "November 2026", "1 sampai 16 November 2026". */
function comparedWith(d: Dashboard): string {
  if (!d.month || !d.previous) return `${d.periodDays} hari sebelumnya`;
  const month = d.previous.from.slice(0, 7);
  const name = monthName.format(new Date(d.previous.from));
  return monthPeriod(month).to === d.previous.to ? name : `1 sampai ${Number(d.previous.to.slice(8))} ${name}`;
}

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

interface Issue { key: string; severe: boolean; title: string; detail: string }

function IssueItem({ issue }: { issue: Issue }) {
  return (
    <li className="text-sm">
      <p className={`font-medium ${issue.severe ? "text-alert" : "text-grain-ink"}`}>{issue.title}</p>
      <p className="mt-0.5 leading-relaxed text-muted">{issue.detail}</p>
    </li>
  );
}

export function SummaryScreen() {
  const online = useOnline();
  const toast = useToast();
  const [period, setPeriod] = useState<PeriodKey>("14");
  const [shown, setShown] = useState<Snapshot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [month, setMonth] = useState(thisMonth());
  const [hover, setHover] = useState<number | null>(null);
  const [allUrgent, setAllUrgent] = useState(false);
  const recorded = useLiveQuery(() => monthsWithEntries(db), [], []);
  const months = [...new Set([thisMonth(), ...recorded])].filter((m) => m <= thisMonth());

  useEffect(() => {
    let cancelled = false;
    setError(null);
    (async () => {
      const cached = (await db.getMeta<Record<PeriodKey, Snapshot>>("dashboards"))?.[period];
      if (cached && !cancelled) setShown(cached);
      if (!online) return;
      try {
        const res = await authedGet(`/reports/dashboard?${isMonth(period) ? `month=${period}` : `days=${period}`}`);
        if (!res.ok) throw new Error(`Ringkasan gagal dimuat (kode ${res.status}). Coba lagi sebentar.`);
        const data = (await res.json()) as Dashboard;
        // An older server ignores the month and answers with 14 days. Better no figures than the wrong ones.
        if (isMonth(period) && data.month !== period) throw new Error("Server belum mendukung ringkasan per bulan");
        const fresh: Snapshot = { period, data, at: new Date().toISOString() };
        await db.setMeta("dashboards", { ...(await db.getMeta<Record<PeriodKey, Snapshot>>("dashboards")), [period]: fresh });
        if (!cancelled) setShown(fresh);
      } catch (e) {
        if (!cancelled) setError((e as Error).message);
      }
    })();
    return () => { cancelled = true; };
  }, [online, period]);

  const choose = (p: PeriodKey) => {
    setPeriod(p);
    setHover(null);
    if (isMonth(p)) setMonth(p);
  };

  async function download() {
    const res = await authedGet(`/reports/monthly.csv?month=${month}`);
    if (!res.ok) return toast("Gagal mengunduh laporan. Coba lagi saat sinyal stabil.", "alert");
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: `lumbung-${month}.csv` });
    a.click();
    URL.revokeObjectURL(url);
    toast(`Laporan ${month} diunduh`);
  }

  if (!shown) {
    if (error || !online) return <Empty>{error ?? "Ringkasan perlu internet untuk dibuka pertama kali."}</Empty>;
    return (
      <div className="space-y-6" aria-busy>
        <Skeleton className="h-24 rounded-xl" />
        <div className="grid gap-6 lg:grid-cols-12"><Skeleton className="h-72 rounded-xl lg:col-span-8" /><Skeleton className="h-72 rounded-xl lg:col-span-4" /></div>
      </div>
    );
  }

  // Until the chosen period arrives the previous one stays, dimmed; its headings still name its own dates.
  const { data, at: fetchedAt } = shown;
  const stale = shown.period !== period;
  const missing = stale && (!online || !!error);
  const range = data.month ? monthName.format(new Date(`${data.month}-01`)) : `${data.periodDays} hari terakhir`;
  const runsToday = data.activity.at(-1)?.day === dayKey(new Date());
  const dense = data.activity.length > 16;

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

  const issues: Issue[] = [
    ...rejected.map((r) => ({ key: `r${r.id}`, severe: true, title: `Ditolak server${r.total ? `, ${rp(r.total)}` : ""}`, detail: `Dicatat ${r.createdBy}: ${r.reason}. Belum ikut dihitung. Buka Riwayat di perangkat pencatat untuk mengirim ulang.` })),
    ...data.anomalies.negativeStock.map((p) => ({ key: `s${p.id}`, severe: true, title: `Stok ${p.name} minus ${Math.abs(p.stock)}`, detail: "Biasanya dua perangkat menjual stok terakhir saat offline. Hitung barangnya, lalu isi di Catat: Stok opname." })),
    ...(data.anomalies.staleCounts ?? []).map((p) => ({ key: `c${p.id}`, severe: false, title: `Stok ${p.name} perlu dihitung ulang`, detail: `Ada catatan ${Math.abs(p.qty)} ${p.unit} dari sebelum stok opname yang baru terkirim sesudahnya, jadi stok yang tercatat bisa meleset. Isi lagi di Catat: Stok opname.` })),
    ...data.anomalies.negativeSavings.map((m) => ({ key: `m${m.id}`, severe: true, title: `Simpanan ${m.name} (${m.memberNo}) minus`, detail: `Saldo ${signedRp(m.balance)}. Periksa penarikan terakhir anggota ini.` })),
    ...late.map((t) => ({ key: `l${t.id}`, severe: false, title: `Terlambat terkirim, ${t.total ? rp(t.total) : (TYPE_LABEL[t.type as keyof typeof TYPE_LABEL] ?? t.type).toLowerCase()}`, detail: `Dicatat ${t.createdBy} untuk ${when(t.occurredAt)}, baru diterima ${when(t.receivedAt)}. Wajar kalau perangkatnya lama tanpa sinyal. Kalau tidak, tanyakan ke pencatatnya.` })),
  ];

  const urgent = issues.filter((i) => i.severe);
  const mild = issues.filter((i) => !i.severe);

  const h = hover !== null ? data.activity[hover] ?? null : null;

  return (
    <div className="space-y-10">
      {(!online || error) && !stale && (
        <p className="rounded-lg bg-grain-soft px-3 py-2 text-sm text-grain-ink">
          Menampilkan data per {when(fetchedAt)}{!online ? ", karena sedang offline" : ""}. Angka diperbarui begitu tersambung.
        </p>
      )}

      {urgent.length > 0 && (
        <section className="border-t-2 border-alert bg-alert-soft/50 p-5">
          <CardTitle aside={`${urgent.length} hal`}>Perlu diperiksa sekarang</CardTitle>
          <ul className="grid grid-cols-1 gap-x-10 gap-y-4 lg:grid-cols-2">
            {(allUrgent ? urgent : urgent.slice(0, 4)).map((i) => <IssueItem key={i.key} issue={i} />)}
          </ul>
          {urgent.length > 4 && !allUrgent && <Button variant="secondary" className="mt-5" onClick={() => setAllUrgent(true)}>Tampilkan {urgent.length - 4} lainnya</Button>}
        </section>
      )}

      <div className="space-y-5">
      <label className="block w-full sm:w-64">
        <span className="mb-1.5 block text-sm">Periode</span>
        <Select value={period} onChange={(e) => choose(e.target.value)}>
          <option value="14">14 hari terakhir</option>
          <option value="30">30 hari terakhir</option>
          <optgroup label="Per bulan">
            {months.map((m) => <option key={m} value={m}>{monthName.format(new Date(`${m}-01`))}</option>)}
          </optgroup>
        </Select>
      </label>
      {missing ? <Empty>{error ?? "Periode ini belum pernah dibuka di perangkat ini. Sambungkan ke internet untuk melihatnya."}</Empty> : (
      <div className={`grid grid-cols-1 gap-x-12 gap-y-8 transition-opacity lg:grid-cols-12 ${stale ? "opacity-50" : ""}`} aria-busy={stale}>
        <Card className="lg:col-span-5">
          <h2 className="text-base font-semibold">Saldo kas</h2>
          <p className={`mt-1 text-[34px] font-normal leading-tight tracking-[-0.015em] sm:text-[42px] ${data.cashBalance < 0 ? "text-alert" : ""}`}>{rp(data.cashBalance)}</p>
          <p className="mt-1 text-sm text-muted">Uang yang seharusnya ada di kas sekarang</p>
          <p className="mt-7 text-sm font-medium">Uang masuk dan keluar, {range}</p>
          {cashFlow.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Belum ada uang masuk atau keluar.</p>
          ) : (
            <>
              <ul className="mt-1 text-sm">
                {cashFlow.map((r) => (
                  <li key={r.type} className="flex items-baseline justify-between gap-3 py-2">
                    <span>{CASH_LABEL[r.type] ?? r.type}</span>
                    <Money className={r.net < 0 ? "" : "text-ok"}>{signedRp(r.net)}</Money>
                  </li>
                ))}
              </ul>
              <div className="mt-2">
                <TotalLine label={cashNet >= 0 ? "Kas bertambah" : "Kas berkurang"} size="md">{rp(Math.abs(cashNet))}</TotalLine>
              </div>
            </>
          )}
        </Card>

        <Card className="flex flex-col lg:col-span-7">
          <h2 className="text-base font-semibold">Penjualan {range}</h2>
          <div className="mt-1 flex flex-wrap items-baseline justify-between gap-x-6">
            <p className="text-[34px] font-normal leading-tight tracking-[-0.015em] sm:text-[42px]">{rp(totalSales)}</p>
            <p className="text-sm text-muted">
              {change === null ? "Belum ada pembanding" : <><span className={change >= 0 ? "text-ok" : "text-alert"}>{change >= 0 ? "Naik" : "Turun"} {Math.abs(change)}%</span> dari {comparedWith(data)}</>}
            </p>
          </div>
          <p className="mt-2 text-sm text-muted" aria-live="polite">
            {h ? <><span className="text-ink">{fullDay.format(new Date(h.day))}</span>: {rp(h.sales)} dari {h.transactions} transaksi</>
              : <>Buka {data.activeDays} dari {data.periodDays} hari, rata-rata {rp(activeAvg)} per hari buka</>}
          </p>
          <div className="relative mt-8 h-52 pl-15 lg:h-auto lg:min-h-52 lg:flex-1">
            {[1, 0.5, 0].map((f) => (
              <div key={f} className="absolute inset-x-0 flex translate-y-1/2 items-center" style={{ bottom: `${f * 100}%` }}>
                <span className="w-15 pr-2 text-right text-xs text-muted tabular-nums">{f ? short(top * f) : "0"}</span>
                <span className={`flex-1 border-t ${f ? "border-line" : "border-ink/25"}`} />
              </div>
            ))}
            {activeAvg > 0 && (
              <div className="pointer-events-none absolute inset-x-0 left-15 flex translate-y-1/2 items-center" style={{ bottom: `${(activeAvg / top) * 100}%` }}>
                <span className="flex-1 border-t border-dashed border-ink/40" />
              </div>
            )}
            <ol className={`relative flex h-full items-end ${dense ? "gap-0.5 sm:gap-1" : "gap-1.5"}`} aria-label="Grafik penjualan harian" onMouseLeave={() => setHover(null)}>
              {data.activity.map((d, i) => {
                const today = runsToday && i === data.activity.length - 1;
                return (
                  <li
                    key={d.day} className="flex h-full flex-1 cursor-default items-end"
                    onMouseEnter={() => setHover(i)} onClick={() => setHover(i)}
                    aria-label={`${fullDay.format(new Date(d.day))}: ${rp(d.sales)}`}
                  >
                    <div
                      className={`w-full mx-auto max-w-7 transition-colors ${d.sales > 0 ? (hover === i || (hover === null && today) ? "bg-brand-dark" : "bg-brand") : d.transactions > 0 ? "bg-ink/20" : ""}`}
                      style={{ height: `${d.sales > 0 ? Math.max(2, (d.sales / top) * 100) : d.transactions > 0 ? 2 : 0}%` }}
                    />
                  </li>
                );
              })}
            </ol>
          </div>
          <ol className={`mt-2 flex pl-15 ${dense ? "gap-0.5 sm:gap-1" : "gap-1.5"}`} aria-hidden>
            {data.activity.map((d, i) => (
              <li key={d.day} className={`min-w-0 flex-1 text-center text-[13px] leading-tight ${runsToday && i === data.activity.length - 1 ? "font-medium text-ink" : "text-muted"}`}>
                {/* A month has no room for every date, so label every fifth. */}
                {dense
                  ? <span className="inline-block w-0 whitespace-nowrap"><span className="inline-block -translate-x-1/2">{Number(d.day.slice(8)) === 1 || Number(d.day.slice(8)) % 5 === 0 ? Number(d.day.slice(8)) : ""}</span></span>
                  : <><span className="hidden sm:block">{weekday.format(new Date(d.day)).slice(0, 3)}</span>{d.day.slice(8)}</>}
              </li>
            ))}
          </ol>
          <p className="mt-4 flex items-start gap-2 text-xs text-muted">
            <span className="mt-2.5 w-6 shrink-0 border-t border-dashed border-ink/50" aria-hidden />Rata-rata per hari buka. Sentuh batang untuk melihat angka hariannya.
          </p>
        </Card>
      </div>
      )}
      </div>

      <div className={`grid grid-cols-1 gap-10 ${urgent.length > 0 && mild.length === 0 ? "lg:grid-cols-2" : "lg:grid-cols-3"}`}>
        {(mild.length > 0 || urgent.length === 0) && (
          <section className="border-t-2 border-ink pt-4">
            <CardTitle aside={mild.length > 0 ? `${mild.length} hal` : undefined}>{urgent.length > 0 ? "Perlu dilihat juga" : "Perlu diperiksa"}</CardTitle>
            {mild.length === 0 ? (
              <p className="text-sm text-muted">Tidak ada stok atau simpanan minus, catatan yang masuk terlambat, atau transaksi yang ditolak.</p>
            ) : (
              <ul className="space-y-4">{mild.map((i) => <IssueItem key={i.key} issue={i} />)}</ul>
            )}
          </section>
        )}

        <section className="border-t-2 border-ink pt-4">
          <CardTitle aside={data.lowStock.length ? `${data.lowStock.length} produk` : undefined}>Stok hampir habis</CardTitle>
          {data.lowStock.length === 0 ? (
            <p className="text-sm text-muted">Semua stok masih cukup.</p>
          ) : (
            <ul className="divide-y divide-line border-b border-line text-sm">
              {data.lowStock.map((p) => (
                <li key={p.id} className="flex items-baseline justify-between gap-3 py-2.5">
                  <span className="truncate">{p.name}</span>
                  <Money className={`shrink-0 font-medium ${p.stock <= 0 ? "text-alert" : "text-grain-ink"}`}>
                    sisa {p.stock} {p.unit}
                  </Money>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="border-t-2 border-ink pt-4">
          <CardTitle aside={range}>Paling laku</CardTitle>
          {best.length === 0 ? (
            <p className="text-sm text-muted">Belum ada penjualan di periode ini.</p>
          ) : (
            <ol className="divide-y divide-line border-b border-line text-sm">
              {best.map((p) => (
                <li key={p.id} className="flex items-baseline justify-between gap-3 py-2.5">
                  <span className="truncate">{p.name}</span>
                  <Money className="shrink-0 font-medium">{p.qty} <span className="font-normal text-muted">{p.unit}</span></Money>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <section className="flex flex-wrap items-end justify-between gap-4 border-t-2 border-ink pt-4">
        <div className="max-w-md">
          <h2 className="text-base font-semibold">Laporan bulanan</h2>
          <p className="mt-1 text-sm text-muted">Semua transaksi sebulan dan ringkasan per akun, dalam satu file yang bisa dibuka di Excel. Untuk rapat anggota dan arsip.</p>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label>
            <span className="mb-1.5 block text-sm">Bulan</span>
            <input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="min-h-11 rounded-lg border border-ink/30 bg-white px-3 outline-none focus:border-brand focus:ring-3 focus:ring-brand/15" />
          </label>
          <Button variant="secondary" onClick={download} disabled={!online}><Download size={15} />Unduh laporan</Button>
        </div>
      </section>
    </div>
  );
}
