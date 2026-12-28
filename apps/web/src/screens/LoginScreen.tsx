import { useState, type FormEvent } from "react";
import { login } from "../lib/api";
import { Button, Field, Input, PasswordInput } from "../components/ui";
import { AuthPage } from "../components/AuthPage";

export function LoginScreen({ onDone }: { onDone: () => void }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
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
    <AuthPage title="Masuk" intro="Pakai akun dari bendahara koperasi." footer="Lupa kata sandi? Hubungi bendahara.">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nama pengguna">
          <Input autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </Field>
        <Field label="Kata sandi">
          <PasswordInput autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {error && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
        <Button type="submit" disabled={busy} className="min-h-11 w-full">{busy ? "Memeriksa..." : "Masuk"}</Button>
      </form>
    </AuthPage>
  );
}
