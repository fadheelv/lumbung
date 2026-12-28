import { useCallback, useEffect, useRef, useState } from "react";
import { Check, KeyRound, LayoutDashboard, ListChecks, LogOut, NotebookPen, Package, ReceiptText, RefreshCw, Store, WifiOff, type LucideIcon } from "lucide-react";
import { useLiveQuery } from "dexie-react-hooks";
import { canManageMasterData, type Role } from "@lumbung/shared";
import { db, type Session } from "./lib/db";
import { engine, logout } from "./lib/api";
import { when } from "./lib/format";
import { loadSetup, SETUP_STEPS } from "./lib/setup";
import { useOnline } from "./lib/useOnline";
import { LoginScreen } from "./screens/LoginScreen";
import { SaleScreen } from "./screens/SaleScreen";
import { RecordScreen, type Kind } from "./screens/RecordScreen";
import { SetupScreen, type SetupTarget } from "./screens/SetupScreen";
import { HistoryScreen } from "./screens/HistoryScreen";
import { SummaryScreen } from "./screens/SummaryScreen";
import { CatalogScreen } from "./screens/CatalogScreen";
import { PageHeader } from "./components/ui";
import { Wordmark } from "./components/Brand";
import { ChangePasswordDialog, FirstPasswordScreen } from "./components/PasswordForms";
import { ToastProvider, useToast } from "./components/Toast";

type Tab = "setup" | "sale" | "record" | "history" | "summary" | "catalog";
/** `label` is spelled out in the sidebar; `short` fits under an icon on a phone. */
interface TabDef { id: Tab; label: string; short?: string; icon: LucideIcon; title: string; meta?: () => string }
const T: Record<Tab, TabDef> = {
  setup: { id: "setup", label: "Persiapan", icon: ListChecks, title: "Persiapan", meta: () => "Yang perlu diisi sebelum Lumbung dipakai jualan" },
  sale: { id: "sale", label: "Kasir", icon: Store, title: "Kasir", meta: () => TODAY.format(new Date()) },
  record: { id: "record", label: "Catat", icon: NotebookPen, title: "Catat transaksi" },
  history: { id: "history", label: "Riwayat", icon: ReceiptText, title: "Riwayat" },
  summary: { id: "summary", label: "Ringkasan", icon: LayoutDashboard, title: "Ringkasan", meta: () => `Keadaan koperasi per ${TODAY.format(new Date())}` },
  catalog: { id: "catalog", label: "Data koperasi", short: "Data", icon: Package, title: "Data koperasi" },
};
const TABS: Record<Role, TabDef[]> = {
  KASIR: [T.sale, T.history],
  BENDAHARA: [T.sale, T.record, T.history, T.summary, T.catalog],
  KETUA: [T.summary, T.history],
};
/** Where each step of the guide leads, and what is already chosen on arrival. */
type Start = { kind?: Kind; add?: "products" | "members" };
const SETUP_ROUTES: Record<SetupTarget, { tab: Tab } & Start> = {
  product: { tab: "catalog", add: "products" },
  member: { tab: "catalog", add: "members" },
  cash: { tab: "record", kind: "OPENING_CASH" },
  stock: { tab: "record", kind: "OPENING_STOCK" },
  saving: { tab: "record", kind: "OPENING_SAVING" },
  sale: { tab: "sale" },
};
const TODAY = new Intl.DateTimeFormat("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
const ROLE_LABEL: Record<Role, string> = { KASIR: "Kasir", BENDAHARA: "Bendahara", KETUA: "Ketua" };

function useSyncState() {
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

  return { online, pending, rejected, lastSyncAt, busy, message, run };
}

/** `calm` is the phone header: silent while everything is sent, because the line under the name already says so. */
function SyncStatus({ calm = false }: { calm?: boolean }) {
  const { online, pending, rejected, lastSyncAt, busy, message, run } = useSyncState();
  if (calm && online && !message && pending === 0 && rejected === 0) return null;
  const label = !online ? "Tanpa sinyal, tetap bisa mencatat" : busy ? "Mengirim..." : message ? "Gagal kirim" : pending > 0 ? "Belum semua terkirim" : "Semua terkirim";
  return (
    <div className={`flex items-start gap-2.5 text-xs ${calm ? "mt-2 border-t border-line pt-2" : ""}`}>
      {!online
        ? <WifiOff size={14} className="mt-0.5 shrink-0 text-grain" aria-hidden />
        : label === "Semua terkirim" && <Check size={16} className="mt-0.5 shrink-0 text-ok" aria-hidden />}
      <div className="min-w-0 flex-1">
        <p className="font-medium" title={message ?? undefined}>{label}</p>
        {pending > 0 ? (
          <p className="text-muted">{pending} catatan menunggu dikirim</p>
        ) : (
          lastSyncAt && <p className="text-muted">Dicek {when(lastSyncAt)}</p>
        )}
        {rejected > 0 && <p className="font-medium text-alert">{rejected} ditolak server, buka Riwayat</p>}
      </div>
      {online && (
        <button
          onClick={run} disabled={busy} aria-label="Kirim sekarang" title="Kirim sekarang"
          className="-m-1 grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted hover:bg-ink/5 hover:text-ink"
        >
          <RefreshCw size={17} className={busy ? "animate-spin" : ""} />
        </button>
      )}
    </div>
  );
}

/** Who is recording, and that nothing is left to send. Anything else gets its own line from SyncStatus. */
function PhoneStatus({ who }: { who: string }) {
  const online = useOnline();
  const unsent = useLiveQuery(() => db.outbox.count(), [], 0);
  const sent = online && unsent === 0;
  return (
    <p className="flex items-center gap-1.5 truncate text-xs text-muted">
      {sent && <Check size={15} className="shrink-0 text-ok" aria-hidden />}
      <span className="truncate">{who}{sent ? ", semua terkirim" : ""}</span>
    </p>
  );
}

function Shell({ session }: { session: Session }) {
  const tabs = TABS[session.user.role];
  const [chosen, setChosen] = useState<Tab | null>(null);
  const [start, setStart] = useState<Start>({});
  const toast = useToast();
  const setup = useLiveQuery(() => loadSetup(db), []);
  // A new cooperative opens on the guide; once it is finished or hidden, the guide is gone from the menu too.
  const tab: Tab = (chosen === "setup" || !chosen) && setup?.visible ? "setup" : !chosen || chosen === "setup" ? tabs[0]!.id : chosen;
  const setTab = useCallback((t: Tab) => { setStart({}); setChosen(t); }, []);
  const go = (to: SetupTarget) => { const { tab: t, ...rest } = SETUP_ROUTES[to]; setStart(rest); setChosen(t); window.scrollTo(0, 0); };
  const wasVisible = useRef(false);
  useEffect(() => {
    if (wasVisible.current && setup?.done === SETUP_STEPS) toast("Persiapan selesai. Lumbung siap dipakai.");
    wasVisible.current = !!setup?.visible;
  }, [setup, toast]);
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
  }, [tabs, setTab]);

  const [changing, setChanging] = useState(false);
  const current = T[tab];
  const role = ROLE_LABEL[session.user.role];

  return (
    <div className="min-h-full lg:flex">
      {/* Phone: the cover as a header with the tabs at the bottom. */}
      <header className="cover sticky top-0 z-10 px-4 py-2.5 lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{session.cooperative.name}</p>
            <PhoneStatus who={session.user.name} />
          </div>
          <div className="flex shrink-0 gap-1">
            <button onClick={() => setChanging(true)} aria-label="Ganti kata sandi" className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-ink/5"><KeyRound size={18} /></button>
            <button onClick={() => void logout()} aria-label="Keluar" className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-ink/5"><LogOut size={18} /></button>
          </div>
        </div>
        <SyncStatus calm />
        {authExpired && <p className="mt-2 rounded-lg bg-alert-soft px-3 py-2 text-xs text-alert">Sesi habis. Keluar, lalu masuk lagi saat ada sinyal. Catatan yang belum terkirim tetap tersimpan.</p>}
        {setup?.visible && tab !== "setup" && (
          <button onClick={() => setTab("setup")} className="mt-3 flex min-h-11 w-full items-center gap-2.5 rounded-lg bg-brand-soft px-3 text-sm font-medium text-brand">
            <ListChecks size={18} aria-hidden /><span className="flex-1 text-left">Lanjutkan persiapan</span><span className="font-normal">{setup.done} dari {SETUP_STEPS}</span>
          </button>
        )}
      </header>

      {/* Desktop: the cover of the book. The open screen is an index tab that runs into the page. */}
      <aside className="sticky top-0 cover hidden h-screen w-64 shrink-0 flex-col py-5 pl-4 lg:flex">
        <div className="px-3"><Wordmark /></div>

        <nav aria-label="Menu utama" className="mt-8">
          {setup?.visible && (
            <button
              onClick={() => setTab("setup")}
              aria-current={tab === "setup" ? "page" : undefined}
              className={`mb-3 flex min-h-12 w-full items-center gap-3 rounded-l-lg pl-3 pr-4 text-base ${tab === "setup" ? "relative -mr-px w-[calc(100%+1px)] bg-white font-semibold text-brand-dark" : "hover:bg-ink/10"}`}
            >
              <span className="flex-1 text-left">Persiapan</span>
              <span className="text-xs font-normal opacity-75">{setup.done} dari {SETUP_STEPS}</span>
            </button>
          )}
          <ul className="space-y-0.5">
            {tabs.map((t, i) => {
              const on = tab === t.id;
              return (
                <li key={t.id}>
                  <button
                    onClick={() => setTab(t.id)}
                    aria-current={on ? "page" : undefined}
                    aria-keyshortcuts={`Alt+${i + 1}`}
                    className={`group flex min-h-12 w-full items-center gap-3 rounded-l-lg pl-3 pr-4 text-base ${on ? "relative -mr-px w-[calc(100%+1px)] bg-white font-semibold text-brand-dark" : "hover:bg-ink/10"}`}
                  >
                    <span className="flex-1 text-left">{t.label}</span>
                    <span className="text-xs font-normal opacity-0 group-hover:opacity-75 group-focus-visible:opacity-75">Alt {i + 1}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>

        <div className="mt-auto pr-4">
          {authExpired && (
            <p className="mb-4 rounded-lg bg-alert-soft px-3 py-2 text-xs text-alert">
              Sesi habis. Keluar, lalu masuk lagi saat ada sinyal. Catatan yang belum terkirim tetap tersimpan di perangkat ini.
            </p>
          )}
          <div className="px-3 pb-4"><SyncStatus /></div>
          <div className="border-t border-line pl-3 pt-4">
            <div className="min-w-0">
              <p className="text-sm font-medium leading-snug">{session.cooperative.name}</p>
              <p className="mt-0.5 text-xs leading-snug text-muted" title={`${session.user.name}, ${role.toLowerCase()}`}>{session.user.name}</p>
            </div>
            <div className="-ml-2 mt-2 flex justify-between">
              <button onClick={() => setChanging(true)} className="min-h-10 rounded-lg px-2 text-xs font-medium text-muted hover:bg-ink/5 hover:text-ink">Ganti kata sandi</button>
              <button onClick={() => void logout()} className="min-h-10 rounded-lg px-2 text-xs font-medium text-muted hover:bg-ink/5 hover:text-ink">Keluar</button>
            </div>
          </div>
        </div>
      </aside>

      {/* Kasir fills the window like a till; every other screen is a page with margins. */}
      <main className={`min-w-0 flex-1 px-4 py-5 pb-28 ${tab === "sale" ? "lg:p-0" : "lg:px-10 lg:py-9 lg:pb-16"}`}>
        {tab === "sale" ? <SaleScreen header={<PageHeader title={current.title} meta={current.meta?.()} />} onAddProduct={canManageMasterData(session.user.role) ? () => go("product") : undefined} /> : (
          <div className="mx-auto max-w-[72rem]">
            <PageHeader title={current.title} meta={current.meta?.()} />
            {tab === "setup" && setup && <SetupScreen setup={setup} onGo={go} />}
            {tab === "record" && <RecordScreen start={start.kind} />}
            {tab === "history" && <HistoryScreen role={session.user.role} />}
            {tab === "summary" && <SummaryScreen />}
            {tab === "catalog" && canManageMasterData(session.user.role) && <CatalogScreen add={start.add} />}
          </div>
        )}
      </main>

      {changing && <ChangePasswordDialog onClose={() => setChanging(false)} />}

      <nav aria-label="Menu utama" className="fixed inset-x-0 bottom-0 z-20 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        <ul className="mx-auto flex max-w-2xl">
          {tabs.map((t) => (
            <li key={t.id} className="flex-1">
              <button
                onClick={() => setTab(t.id)}
                aria-current={tab === t.id ? "page" : undefined}
                className={`flex h-16 w-full flex-col items-center justify-center gap-0.5 text-xs font-medium ${tab === t.id ? "text-brand" : "text-muted"}`}
              >
                <t.icon size={20} aria-hidden />
                {t.short ?? t.label}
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
  if (session.user.mustChangePassword) return <FirstPasswordScreen session={session} />;
  return (
    <ToastProvider>
      <Shell key={session.cooperative.id + session.user.id} session={session} />
    </ToastProvider>
  );
}
