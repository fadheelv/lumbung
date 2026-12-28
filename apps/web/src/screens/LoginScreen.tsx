import { useState, type FormEvent } from "react";
import { login } from "../lib/api";
import { Button, Field, Input } from "../components/ui";
import { GrainField, Wordmark } from "../components/Brand";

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
    <div className="grid min-h-full lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      {/* Desktop only: what the app is, in three plain facts, over a field of rice ears (lumbung = rice barn). */}
      <aside className="relative hidden overflow-hidden bg-brand-dark text-white lg:flex lg:flex-col lg:justify-between lg:p-12">
        <GrainField className="pointer-events-none absolute inset-x-0 bottom-0 h-[45%] w-full text-white/[0.08]" />
        <div className="relative"><Wordmark light /></div>

        <div className="relative max-w-md pb-24">
          <h2 className="text-[34px] font-bold leading-[1.15] tracking-tight">Buku kas dan stok koperasi desa.</h2>
          <dl className="mt-8 divide-y divide-white/15 border-y border-white/15 text-[15px]">
            {[
              ["Tanpa sinyal", "Kasir tetap mencatat. Data terkirim sendiri saat internet kembali."],
              ["Tidak bisa diubah diam-diam", "Kesalahan dikoreksi dengan pembatalan yang wajib diberi alasan."],
              ["Laporan bulanan", "Satu file yang langsung terbuka di Excel."],
            ].map(([term, text]) => (
              <div key={term} className="py-3.5">
                <dt className="font-semibold">{term}</dt>
                <dd className="mt-0.5 text-white/70">{text}</dd>
              </div>
            ))}
          </dl>
        </div>
      </aside>

      <main className="flex min-h-full flex-col justify-center px-6 py-10 sm:px-12">
        <div className="mx-auto w-full max-w-sm">
          <div className="mb-10 lg:hidden"><Wordmark /></div>
          <h1 className="text-2xl font-bold tracking-tight">Masuk</h1>
          <p className="mb-7 mt-1 text-sm text-muted">Pakai akun dari bendahara koperasi.</p>
          <form onSubmit={submit} className="space-y-4">
            <Field label="Username">
              <Input autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
            </Field>
            <Field label="Password">
              <Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            {error && <p role="alert" className="rounded-lg bg-alert-soft px-3 py-2 text-sm text-alert">{error}</p>}
            <Button type="submit" disabled={busy} className="w-full">{busy ? "Memeriksa..." : "Masuk"}</Button>
          </form>
          <p className="mt-6 border-t border-line pt-4 text-xs text-muted">
            Masuk pertama kali perlu internet. Setelah itu kasir bisa mencatat tanpa sinyal.
          </p>
        </div>
      </main>
    </div>
  );
}
