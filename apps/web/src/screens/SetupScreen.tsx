import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { db } from "../lib/db";
import { hideSetup, SETUP_STEPS, startCashFromZero, type Setup } from "../lib/setup";
import { useOnline } from "../lib/useOnline";
import { Button } from "../components/ui";

export type SetupTarget = "product" | "cash" | "stock" | "sale" | "member" | "saving";

/** What a new cooperative does before its first day, in order. Ticks itself off from the data. */
export function SetupScreen({ setup, onGo }: { setup: Setup; onGo: (to: SetupTarget) => void }) {
  const online = useOnline();
  const cashDone = setup.cash || setup.cashFromZero;
  const noProducts = setup.products === 0;
  const steps: { title: string; text: string; done: boolean; result: string; action: string; again?: string; to: SetupTarget; blocked?: string | false; extra?: ReactNode }[] = [
    {
      title: "Tambah produk", text: "Barang yang dijual, lengkap dengan satuan dan harga jualnya.",
      done: !noProducts, result: `${setup.products} produk sudah masuk.`,
      action: "Tambah produk", again: "Tambah lagi", to: "product", blocked: !online && "Butuh sinyal",
    },
    {
      title: "Isi saldo kas", text: "Hitung semua uang kas yang ada sekarang, termasuk uang simpanan anggota.",
      done: cashDone, result: setup.cash ? "Saldo awal kas sudah diisi." : "Kas mulai dari nol.",
      action: "Isi saldo kas", to: "cash", again: setup.cash ? undefined : "Isi saldo kas",
      extra: <Button variant="ghost" onClick={() => void startCashFromZero(db)}>Mulai dari nol</Button>,
    },
    {
      title: "Isi stok barang", text: "Hitung barang yang sudah ada di rak, satu per satu produk.",
      done: setup.stocked > 0, result: setup.stocked < setup.products ? `${setup.stocked} dari ${setup.products} produk sudah ada stoknya.` : "Semua produk sudah ada stoknya.",
      action: "Isi stok", again: setup.stocked < setup.products ? "Lanjut isi stok" : undefined, to: "stock", blocked: noProducts && "Tambah produk dulu",
    },
    {
      title: "Catat penjualan pertama", text: "Pilih barang di Kasir, lalu simpan. Kalau cuma mencoba, batalkan lagi lewat Riwayat.",
      done: setup.sold, result: "Penjualan pertama sudah tercatat.",
      action: "Buka Kasir", to: "sale", blocked: noProducts && "Tambah produk dulu",
    },
  ];
  const next = steps.findIndex((s) => !s.done);

  return (
    <div className="max-w-3xl">
      <h1 className="text-xl font-medium lg:hidden">Persiapan</h1>
      <p className="mt-1 text-sm text-muted lg:mt-0" aria-live="polite">{setup.done} dari {SETUP_STEPS} langkah selesai</p>

      <ol className="mt-4 divide-y divide-line border-y border-line">
        {steps.map((s, i) => (
          <li key={s.title} className="flex gap-4 py-5" aria-current={i === next ? "step" : undefined}>
            <span
              className={`mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg text-sm font-medium ${s.done ? "bg-ok-soft text-ok" : i === next ? "bg-brand text-white" : "border border-line text-muted"}`}
              role="img" aria-label={s.done ? "Selesai" : `Langkah ${i + 1}`}
            >
              {s.done ? <Check size={17} aria-hidden /> : i + 1}
            </span>
            <div className="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-6">
              <div className="min-w-0">
                <h2 className="text-base font-medium">{s.title}</h2>
                <p className="mt-0.5 text-sm text-muted">{s.done ? s.result : s.text}</p>
              </div>
              {(!s.done || s.again) && (
                <div className="mt-3 flex shrink-0 flex-wrap items-center gap-1 sm:mt-0 sm:justify-end">
                  {s.blocked ? <p className="text-sm text-muted">{s.blocked}</p> : (
                    <>
                      {!s.done && s.extra}
                      <Button variant={i === next ? "primary" : "secondary"} onClick={() => onGo(s.to)}>{s.done ? s.again : s.action}</Button>
                    </>
                  )}
                </div>
              )}
            </div>
          </li>
        ))}
      </ol>

      <section className="mt-8 sm:flex sm:items-center sm:justify-between sm:gap-6">
        <div>
          <h2 className="text-base font-medium">Koperasi menerima simpanan?</h2>
          <p className="mt-0.5 text-sm text-muted">
            {setup.members === 0 ? "Tambahkan anggotanya, lalu isi simpanan yang sudah ada." : `${setup.members} anggota sudah masuk. Isi simpanan yang sudah ada sebelum pakai Lumbung.`} Kalau tidak, lewati saja.
          </p>
        </div>
        <div className="mt-3 flex shrink-0 flex-wrap gap-2 sm:mt-0">
          {setup.members > 0 && <Button variant="secondary" onClick={() => onGo("saving")}>Isi simpanan</Button>}
          <Button variant="secondary" disabled={!online} onClick={() => onGo("member")}>Tambah anggota</Button>
        </div>
      </section>

      <p className="mt-10 text-sm text-muted">
        Sudah paham caranya?{" "}
        <button onClick={() => void hideSetup(db)} className="min-h-10 underline decoration-ink/30 underline-offset-4 hover:text-ink">Sembunyikan panduan ini</button>
      </p>
    </div>
  );
}
