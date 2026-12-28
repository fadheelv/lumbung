import { useState, type FormEvent } from "react";
import { login } from "../lib/api";
import { Button, Field, Input } from "../components/ui";
import { Wordmark } from "../components/Brand";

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
    <div className="grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      {/* Desktop only: the cover of the book, with the label an Indonesian ledger has on the front. */}
      <aside className="cover hidden lg:order-last lg:flex lg:flex-col lg:items-center lg:justify-center lg:p-14">
        <div className="w-full max-w-md">
          <div className="bg-white p-2 text-brand-dark">
            <div className="border-[3px] border-double border-brand-dark/60 px-9 pb-10 pt-8">
              <h2 className="text-center text-[40px] font-semibold leading-tight">Buku kas</h2>
              <dl className="mt-7">
                {[["Isi", "Uang, stok, dan simpanan"], ["Dipakai", "Koperasi desa"], ["Tahun", String(new Date().getFullYear())]].map(([term, text]) => (
                  <div key={term} className="flex gap-4 border-b border-brand-dark/40 pb-1.5 pt-4 text-base">
                    <dt className="w-20 shrink-0">{term}</dt>
                    <dd className="font-semibold">{text}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
          <p className="mt-8 text-base text-muted">
            Tetap bisa mencatat tanpa sinyal. Yang sudah tercatat tidak bisa diubah diam-diam, hanya dibatalkan dengan alasan.
          </p>
        </div>
      </aside>

      <main className="flex min-h-full flex-col justify-center px-6 py-10 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-12 text-brand-dark"><Wordmark /></div>
          <h1 className="text-[30px] font-semibold leading-tight">Masuk</h1>
          <p className="mb-7 mt-1 text-sm text-muted">Pakai akun dari bendahara koperasi.</p>
          <form onSubmit={submit} className="space-y-4">
            <Field label="Nama pengguna">
              <Input autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
            </Field>
            <Field label="Kata sandi">
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            {error && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
            <Button type="submit" disabled={busy} className="min-h-11 w-full">{busy ? "Memeriksa..." : "Masuk"}</Button>
          </form>
          <p className="mt-6 text-xs text-muted">
            Masuk pertama kali perlu internet. Setelah itu kasir bisa mencatat tanpa sinyal.
          </p>
        </div>
      </main>
    </div>
  );
}
