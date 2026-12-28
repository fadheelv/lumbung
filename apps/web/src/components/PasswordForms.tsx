import { useState, type FormEvent } from "react";
import { MIN_PASSWORD, NewPassword } from "@lumbung/shared";
import type { Session } from "../lib/db";
import { accounts, justTyped, logout } from "../lib/api";
import { FormDialog } from "./Dialog";
import { Button, Field, PasswordInput } from "./ui";
import { AuthPage } from "./AuthPage";
import { useToast } from "./Toast";

const HINT = `Minimal ${MIN_PASSWORD} huruf atau angka. Jangan pakai tanggal lahir atau nama koperasi.`;
const usable = (next: string, now: string) => NewPassword.safeParse(next).success && next !== now;

export function ChangePasswordDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const [now, setNow] = useState("");
  const [next, setNext] = useState("");
  return (
    <FormDialog
      title="Ganti kata sandi" body="Perangkat lain yang memakai akun ini harus masuk lagi. Catatan di sana yang belum terkirim tetap tersimpan."
      submitLabel="Ganti kata sandi" valid={!!now && usable(next, now)} onCancel={onClose}
      onSubmit={async () => {
        await accounts.changePassword(now, next);
        toast("Kata sandi sudah diganti");
        onClose();
      }}
    >
      <Field label="Kata sandi sekarang"><PasswordInput autoFocus required autoComplete="current-password" value={now} onChange={(e) => setNow(e.target.value)} /></Field>
      <Field label="Kata sandi baru" hint={next && next === now ? "Harus berbeda dari yang sekarang." : HINT}>
        <PasswordInput required autoComplete="new-password" maxLength={72} value={next} onChange={(e) => setNext(e.target.value)} />
      </Field>
    </FormDialog>
  );
}

/** Stands in for the whole app until a password handed out by the treasurer has been replaced. */
export function FirstPasswordScreen({ session }: { session: Session }) {
  const [known] = useState(justTyped);
  const [now, setNow] = useState(known ?? "");
  const [next, setNext] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await accounts.changePassword(now, next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <AuthPage
      title="Buat kata sandi sendiri"
      intro={`Halo ${session.user.name}. Kata sandi dari bendahara hanya untuk masuk pertama kali. Setelah diganti, hanya Anda yang tahu.`}
    >
      <form onSubmit={submit} className="space-y-4">
        <input type="text" autoComplete="username" value={session.user.username} readOnly hidden />
        {!known && <Field label="Kata sandi sementara"><PasswordInput required autoComplete="current-password" value={now} onChange={(e) => setNow(e.target.value)} /></Field>}
        <Field label="Kata sandi baru" hint={next && next === now ? "Harus berbeda dari kata sandi sementara." : HINT}>
          <PasswordInput autoFocus required autoComplete="new-password" maxLength={72} value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
        {error && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
        <Button type="submit" disabled={busy || !now || !usable(next, now)} className="w-full">{busy ? "Menyimpan..." : "Simpan dan mulai"}</Button>
        <Button type="button" variant="secondary" onClick={() => void logout()} disabled={busy} className="w-full">Keluar</Button>
      </form>
    </AuthPage>
  );
}
