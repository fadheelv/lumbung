import { useCallback, useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { Check, Copy } from "lucide-react";
import { Username, type Role, type UserDto } from "@lumbung/shared";
import { db, type Session } from "../lib/db";
import { accounts } from "../lib/api";
import { suggestUsername, type NewAccount } from "../lib/accounts";
import { FormDialog } from "../components/Dialog";
import { ActiveToggle, Badge, Button, Empty, Field, Input, Select, Skeleton } from "../components/ui";
import { useToast } from "../components/Toast";

const ROLES: Record<Role, { label: string; does: string }> = {
  KASIR: { label: "Kasir", does: "Mencatat penjualan dan melihat riwayat." },
  BENDAHARA: { label: "Bendahara", does: "Mencatat dan membatalkan semua transaksi, mengubah data, dan mengatur akun." },
  KETUA: { label: "Ketua", does: "Melihat ringkasan dan riwayat, tidak bisa mencatat." },
};
const COLS = "lg:grid-cols-[minmax(0,1fr)_minmax(0,11rem)_8rem_15rem]";
type Open = { form: "edit"; row: UserDto | null } | { form: "reset"; row: UserDto } | { form: "password"; made: NewAccount };

/** Who may sign in. Lives on the server only, so without a connection there is nothing to show. */
export function AccountList({ query, online, adding, onAdded }: { query: string; online: boolean; adding: boolean; onAdded: () => void }) {
  const [rows, setRows] = useState<UserDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const me = useLiveQuery(async () => (await db.getMeta<Session>("session"))?.user.id, []);

  const load = useCallback(async () => {
    try {
      setRows(await accounts.list());
      setError(null);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);
  useEffect(() => { if (online) void load(); }, [online, load]);
  useEffect(() => { if (adding) { setOpen({ form: "edit", row: null }); onAdded(); } }, [adding, onAdded]);

  const close = () => { setOpen(null); void load(); };
  const q = query.trim().toLowerCase();
  const shown = rows?.filter((r) => `${r.name} ${r.username} ${ROLES[r.role].label}`.toLowerCase().includes(q)).sort((a, b) => Number(b.active) - Number(a.active));
  const link = "min-h-9 rounded-md px-2 text-sm font-medium text-brand hover:bg-brand-soft disabled:text-muted/60 disabled:hover:bg-transparent";

  return (
    <>
      {error && rows && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
      {!shown ? (
        !online ? <Empty>Daftar akun hanya bisa dibuka saat ada sinyal.</Empty>
          : error ? <Empty action={<Button variant="secondary" onClick={() => void load()}>Coba lagi</Button>}>{error}</Empty>
          : <Skeleton className="h-48" />
      ) : shown.length === 0 ? (
        <Empty>Tidak ada akun yang cocok dengan "{query.trim()}".</Empty>
      ) : (
        <div className="border-b border-line">
          <div className={`hidden gap-4 border-b border-t-2 border-b-line border-t-ink py-2.5 text-xs text-muted lg:grid ${COLS}`}>
            <span>Nama</span><span>Nama pengguna</span><span>Peran</span><span />
          </div>
          <ul className="divide-y divide-line">
            {shown.map((u) => (
              <li key={u.id} className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 py-3.5 text-sm hover:bg-paper ${COLS}`}>
                <span className={`font-medium break-words ${u.active ? "" : "text-muted"}`}>
                  {u.name}{u.id === me && <span className="font-normal text-muted"> (Anda)</span>}{" "}
                  {!u.active ? <Badge tone="plain">Nonaktif</Badge> : u.mustChangePassword && <Badge tone="wait">Belum ganti sandi</Badge>}
                </span>
                <span className="order-3 break-all text-muted lg:order-none">{u.username}</span>
                <span className="order-2 text-right lg:order-none lg:text-left">{ROLES[u.role].label}</span>
                <span className="order-4 col-span-2 -ml-2 lg:order-none lg:col-span-1 lg:ml-0 lg:text-right">
                  {u.active && u.id !== me && <button className={link} disabled={!online} aria-label={`Atur ulang sandi ${u.name}`} onClick={() => setOpen({ form: "reset", row: u })}>Atur ulang sandi</button>}
                  <button className={link} disabled={!online} aria-label={`Ubah akun ${u.name}`} onClick={() => setOpen({ form: "edit", row: u })}>Ubah</button>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {open?.form === "edit" && <AccountForm row={open.row} own={open.row?.id === me} onClose={close} onMade={(made) => setOpen({ form: "password", made })} />}
      {open?.form === "reset" && (
        <FormDialog
          title={`Atur ulang sandi ${open.row.name}?`} submitLabel="Buat sandi baru" valid onCancel={close}
          body="Kata sandi lamanya langsung tidak berlaku, dan semua perangkatnya harus masuk lagi. Catatan yang belum terkirim di sana tetap tersimpan."
          onSubmit={async () => setOpen({ form: "password", made: await accounts.resetPassword(open.row.id) })}
        >{null}</FormDialog>
      )}
      {open?.form === "password" && <TemporaryPassword made={open.made} onClose={close} />}
    </>
  );
}

function AccountForm({ row, own, onClose, onMade }: { row: UserDto | null; own: boolean; onClose: () => void; onMade: (made: NewAccount) => void }) {
  const toast = useToast();
  const [name, setName] = useState(row?.name ?? "");
  const [typed, setTyped] = useState<string | null>(null);
  const [role, setRole] = useState<Role>(row?.role ?? "KASIR");
  const [active, setActive] = useState(row?.active ?? true);
  // Follows the name until somebody types their own.
  const username = typed ?? suggestUsername(name);
  const usernameOk = Username.safeParse(username).success;
  const roleChanges = !!row && role !== row.role;

  return (
    <FormDialog
      title={row ? "Ubah akun" : "Tambah akun"}
      body={row ? undefined : "Satu orang satu akun, supaya jelas siapa yang mencatat. Kata sandi sementaranya muncul setelah ini."}
      submitLabel={row ? "Simpan perubahan" : "Tambah akun"} valid={!!name.trim() && (!!row || usernameOk)} onCancel={onClose}
      onSubmit={async () => {
        if (!row) return onMade(await accounts.create({ name: name.trim(), username, role }));
        await accounts.update(row.id, { name: name.trim(), ...(own ? {} : { role, active }) });
        toast(`Akun ${name.trim()} diperbarui`);
        onClose();
      }}
    >
      <Field label="Nama"><Input autoFocus required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      {!row && (
        <Field label="Nama pengguna" hint={username && !usernameOk ? "3 sampai 32 huruf kecil atau angka, tanpa spasi. Titik dan strip boleh." : "Dipakai untuk masuk. Tidak bisa diganti nanti."}>
          <Input required maxLength={32} autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="off" value={username} onChange={(e) => setTyped(e.target.value.toLowerCase())} />
        </Field>
      )}
      {own ? <p className="text-sm text-muted">Peran dan status akun sendiri hanya bisa diubah bendahara lain.</p> : (
        <Field label="Peran" hint={roleChanges ? `${ROLES[role].does} Setelah disimpan, orangnya harus masuk lagi.` : ROLES[role].does}>
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {(Object.keys(ROLES) as Role[]).map((r) => <option key={r} value={r}>{ROLES[r].label}</option>)}
          </Select>
        </Field>
      )}
      {row && !own && <ActiveToggle active={active} onChange={setActive} hint="Akun nonaktif langsung tidak bisa dipakai masuk. Catatannya tetap ada di Riwayat." />}
    </FormDialog>
  );
}

/** The only moment this password can be read, so Esc does not close it. */
function TemporaryPassword({ made, onClose }: { made: NewAccount; onClose: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(`Lumbung\nNama pengguna: ${made.user.username}\nKata sandi sementara: ${made.temporaryPassword}`);
      setCopied(true);
    } catch { /* no clipboard access: the password is on screen to write down */ }
  };
  return (
    <FormDialog
      title={`Kata sandi sementara ${made.user.name}`} body="Berikan langsung ke orangnya. Saat pertama masuk, ia diminta membuat kata sandi sendiri."
      submitLabel="Sudah dicatat" valid cancelLabel={null} onCancel={() => undefined} onSubmit={async () => onClose()}
    >
      <dl className="border-y border-line py-1">
        <div className="flex items-baseline justify-between gap-4 py-2.5"><dt className="text-sm text-muted">Nama pengguna</dt><dd className="break-all font-medium">{made.user.username}</dd></div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 border-t border-line py-2.5"><dt className="text-sm text-muted">Kata sandi</dt><dd className="select-all text-2xl font-semibold tabular-nums">{made.temporaryPassword}</dd></div>
      </dl>
      <div className="flex items-center justify-between gap-4">
        <p className="text-sm text-muted">Hanya tampil sekali. Kalau hilang, atur ulang lagi.</p>
        <Button type="button" variant="secondary" onClick={() => void copy()} className="shrink-0">{copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}{copied ? "Tersalin" : "Salin"}</Button>
      </div>
    </FormDialog>
  );
}
