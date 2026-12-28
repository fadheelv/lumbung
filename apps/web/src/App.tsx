import { useCallback, useEffect, useState } from "react";
import { LayoutDashboard, LogOut, NotebookPen, Package, ReceiptText, RefreshCw, Store, WifiOff, type LucideIcon } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { canManageMasterData, type Role } from "@lumbung/shared";
import { db, type Session } from "./lib/db";
import { engine, logout } from "./lib/api";
import { when } from "./lib/format";
import { useOnline } from "./lib/useOnline";
import { LoginScreen } from "./screens/LoginScreen";
import { SaleScreen } from "./screens/SaleScreen";
import { RecordScreen } from "./screens/RecordScreen";
import { HistoryScreen } from "./screens/HistoryScreen";
import { SummaryScreen } from "./screens/SummaryScreen";
import { CatalogScreen } from "./screens/CatalogScreen";
import { PageHeader } from "./components/ui";
import { Wordmark } from "./components/Brand";
import { ToastProvider } from "./components/Toast";

type Tab = "sale" | "record" | "history" | "summary" | "catalog";
interface TabDef { id: Tab; label: string; icon: LucideIcon; title: string; meta?: () => string }
const T: Record<Tab, TabDef> = {
  sale: { id: "sale", label: "Kasir", icon: Store, title: "Kasir", meta: () => TODAY.format(new Date()) },
  record: { id: "record", label: "Catat", icon: NotebookPen, title: "Catat transaksi", meta: () => "Pembelian stok, simpanan anggota, dan pengeluaran" },
  history: { id: "history", label: "Riwayat", icon: ReceiptText, title: "Riwayat", meta: () => "Buku kas: setiap uang masuk dan keluar, per hari" },
  summary: { id: "summary", label: "Ringkasan", icon: LayoutDashboard, title: "Ringkasan", meta: () => `14 hari terakhir, sampai ${TODAY.format(new Date())}` },
  catalog: { id: "catalog", label: "Data", icon: Package, title: "Produk dan anggota", meta: () => "Daftar yang dipakai Kasir dan Catat di semua perangkat" },
};
const TABS: Record<Role, TabDef[]> = {
  KASIR: [T.sale, T.history],
  BENDAHARA: [T.sale, T.record, T.history, T.summary, T.catalog],
  KETUA: [T.summary, T.history],
};
const TODAY = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const ROLE_LABEL: Record<Role, string> = { KASIR: "Kasir", BENDAHARA: "Bendahara", KETUA: "Ketua" };

function SyncStatus({ dark = false }: { dark?: boolean }) {
  const online = useOnline();
  const pending = useLiveQuery(() => db.outbox.where("status").equals("pending").count(), [], 0);
  const rejected = useLiveQuery(() => db.outbox.where("status").equals("rejected").count(), [], 0);
  const lastSyncAt = useLiveQuery(() => db.getMeta<string>("lastSyncAt"), []);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = useCallback(async () => {
    setBusy(true);
    try {
      await engine.sync();
      setMessage(null);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, []);

  const label = !online ? "Offline, tetap mencatat" : busy ? "Mengirim..." : message ? "Gagal kirim" : pending > 0 ? "Online" : "Semua terkirim";
  const dot = !online ? "bg-grain" : message ? "bg-alert" : pending > 0 ? "bg-grain" : "bg-ok";
  const muted = dark ? "text-white/60" : "text-muted";
  return (
    <div className={`flex items-start gap-2.5 text-xs ${dark ? "rounded-lg bg-white/[0.06] px-3 py-2.5" : ""}`}>
      {!online
        ? <WifiOff size={14} className="mt-0.5 shrink-0 text-grain" aria-hidden />
        : <span className={`mt-1 h-2 w-2 shrink-0 rounded-full ${dot} ${busy ? "animate-pulse" : ""}`} aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className={`truncate font-semibold ${dark ? "text-white" : "text-ink"}`} title={message ?? undefined}>{label}</p>
        {pending > 0 ? (
          <p className={muted}>{pending} catatan menunggu dikirim</p>
        ) : (
          lastSyncAt && <p className={muted}>Terakhir {when(lastSyncAt)}</p>
        )}
        {rejected > 0 && <p className={`font-semibold ${dark ? "text-[#ff9b8f]" : "text-alert"}`}>{rejected} ditolak server, buka Riwayat</p>}
      </div>
      {online && (
        <button
          onClick={run} disabled={busy} aria-label="Kirim sekarang" title="Kirim sekarang"
          className={`-m-1 grid h-7 w-7 shrink-0 place-items-center rounded-md ${dark ? "text-white/60 hover:bg-white/10 hover:text-white" : "text-muted hover:bg-ink/5 hover:text-ink"}`}
        >
          <RefreshCw size={14} className={busy ? "animate-spin" : ""} />
        </button>
      )}
    </div>
  );
}

function Shell({ session }: { session: Session }) {
  const tabs = TABS[session.user.role];
  const [tab, setTab] = useState<Tab>(tabs[0]!.id);
  const authExpired = useLiveQuery(() => db.getMeta<boolean>("authExpired"), []);

  useEffect(() => {
    const tick = () => void engine.sync().catch(() => undefined);
    tick();
    window.addEventListener("online", tick);
    const timer = window.setInterval(tick, 30_000);
    return () => {
      window.removeEventListener("online", tick);
      window.clearInterval(timer);
    };
  }, []);

  // Alt+1..5 switches screens, so a cashier never has to reach for the mouse.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      const n = Number(e.code.replace("Digit", ""));
      const target = tabs[n - 1];
      if (target) { e.preventDefault(); setTab(target.id); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tabs]);

  const current = T[tab];
  const role = ROLE_LABEL[session.user.role];

  return (
    <div className="min-h-full lg:flex">
      {/* Phone: a light header with the tabs at the bottom. */}
      <header className="sticky top-0 z-10 border-b border-line bg-paper/95 px-4 py-3 backdrop-blur lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-bold">{session.cooperative.name}</p>
            <p className="truncate text-xs text-muted">{session.user.name}, {role.toLowerCase()}</p>
          </div>
          <button onClick={() => void logout()} aria-label="Keluar" className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-ink/5">
            <LogOut size={18} />
          </button>
        </div>
        <div className="mt-2"><SyncStatus /></div>
      </header>

      {/* Desktop: the deep-teal spine of the book. */}
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col bg-brand-dark px-4 py-5 text-white lg:flex">
        <div className="px-2"><Wordmark light /></div>
        <div className="mt-6 border-t border-white/10 px-2 pt-4">
          <p className="text-sm font-semibold leading-snug">{session.cooperative.name}</p>
        </div>

        <nav aria-label="Menu utama" className="mt-4">
          <ul className="space-y-0.5">
            {tabs.map((t, i) => {
              const on = tab === t.id;
              return (
                <li key={t.id}>
                  <button
                    onClick={() => setTab(t.id)}
                    aria-current={on ? "page" : undefined}
                    aria-keyshortcuts={`Alt+${i + 1}`}
                    className={`group relative flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-sm transition-colors ${on ? "bg-white/[0.12] font-semibold text-white" : "font-medium text-white/65 hover:bg-white/[0.06] hover:text-white"}`}
                  >
                    {on && <span className="absolute -left-4 top-1.5 bottom-1.5 w-1 rounded-r bg-highlight" aria-hidden />}
                    <t.icon size={17} aria-hidden />
                    <span className="flex-1 text-left">{t.label}</span>
                    <span className="text-[11px] font-medium text-white/35 opacity-0 transition-opacity group-hover:opacity-100">Alt {i + 1}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="mt-auto space-y-3">
          <SyncStatus dark />
          {authExpired && (
            <p className="rounded-lg bg-alert px-3 py-2 text-xs text-white">
              Sesi habis. Keluar, lalu masuk lagi saat ada sinyal. Catatan yang belum terkirim tetap tersimpan di perangkat ini.
            </p>
          )}
          <div className="flex items-center justify-between gap-3 border-t border-white/10 px-2 pt-4">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{session.user.name}</p>
              <p className="text-xs text-white/55">{role}</p>
            </div>
            <button onClick={() => void logout()} aria-label="Keluar" title="Keluar" className="grid h-8 w-8 place-items-center rounded-md text-white/55 hover:bg-white/10 hover:text-white">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 px-4 py-5 pb-28 lg:px-10 lg:py-8 lg:pb-12">
        <div className="mx-auto max-w-[78rem]">
          <PageHeader title={current.title} meta={current.meta?.()} />
          {tab === "sale" && <SaleScreen />}
          {tab === "record" && <RecordScreen />}
          {tab === "history" && <HistoryScreen role={session.user.role} />}
          {tab === "summary" && <SummaryScreen />}
          {tab === "catalog" && canManageMasterData(session.user.role) && <CatalogScreen />}
        </div>
      </main>

      <nav aria-label="Menu utama" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        <ul className="mx-auto flex max-w-2xl">
          {tabs.map((t) => (
            <li key={t.id} className="flex-1">
              <button
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={`flex h-16 w-full flex-col items-center justify-center gap-1 text-xs font-semibold ${tab === t.id ? "text-brand" : "text-muted"}`}
              >
                <t.icon size={20} aria-hidden />
                {t.label}
              </button>
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

export function App() {
  const session = useLiveQuery(async () => (await db.getMeta<Session>("session")) ?? null, []);
  const [, rerender] = useState(0);
  if (session === undefined) return null;
  if (!session) return <LoginScreen onDone={() => rerender((n) => n + 1)} />;
  return (
    <ToastProvider>
      <Shell key={session.cooperative.id + session.user.id} session={session} />
    </ToastProvider>
  );
}
