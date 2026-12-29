import { useEffect, useState, type FormEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { DEMO_PASSWORD } from "@lumbung/shared";
import { db } from "../lib/db";
import { isDemo, login } from "../lib/api";
import { Button, Field, Input, PasswordInput } from "../components/ui";
import { AuthPage } from "../components/AuthPage";

export function LoginScreen({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [demo, setDemo] = useState(false);
  const restarted = useLiveQuery(() => db.getMeta<boolean>("demoRestarted"), []);
  useEffect(() => { void isDemo().then(setDemo); }, []);

  async function enter(username: string, password: string) {
    setBusy(true);
    setError(null);
    try {
      await login(username, password);
      onDone();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthPage title="Masuk" intro={demo ? restarted ? "Data demo sudah dibuat ulang sejak kunjungan terakhir. Pilih peran untuk mulai lagi." : "Ini versi demo. Datanya fiktif dan dibuat ulang tiap hari." : "Pakai akun dari bendahara koperasi."} footer={demo ? undefined : "Lupa kata sandi? Hubungi bendahara."}>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void enter(username, password); }} className="space-y-4">
        <Field label="Nama pengguna">
          <Input autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </Field>
        <Field label="Kata sandi">
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {error && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
        <Button type="submit" disabled={busy} className="min-h-11 w-full">{busy ? "Memeriksa..." : "Masuk"}</Button>
      </form>
      {demo && (
        <div className="mt-6 border-t border-line pt-5">
          <p className="mb-3 text-sm text-muted">Atau langsung coba sebagai</p>
          <div className="grid grid-cols-3 gap-2">
            {["Bendahara", "Kasir", "Ketua"].map((role) => (
              <Button key={role} type="button" variant="secondary" disabled={busy} className="!px-2" onClick={() => void enter(role.toLowerCase(), DEMO_PASSWORD)}>{role}</Button>
            ))}
          </div>
        </div>
      )}
    </AuthPage>
  );
}
