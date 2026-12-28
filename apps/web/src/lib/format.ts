import { formatRupiah, type TransactionType } from "@lumbung/shared";

export const rp = formatRupiah;

/** A change in stock, with a real minus sign: "+3", "−3", "0". */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

/** Money with its direction: "+Rp5.000", "−Rp5.000", "Rp0". */
export const signedRp = (n: number) => (n > 0 ? `+${rp(n)}` : n < 0 ? `−${rp(-n)}` : rp(0));

export const TYPE_LABEL: Record<TransactionType, string> = {
  SALE: "Penjualan",
  PURCHASE: "Pembelian",
  SAVING_DEPOSIT: "Setor simpanan",
  SAVING_WITHDRAWAL: "Tarik simpanan",
  EXPENSE: "Pengeluaran",
  REVERSAL: "Pembatalan",
  OPENING_STOCK: "Stok awal",
  OPENING_CASH: "Saldo awal kas",
  OPENING_SAVING: "Simpanan awal",
  STOCK_COUNT: "Stok opname",
};

const dt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
export const when = (iso: string) => dt.format(new Date(iso));

export function parseRupiah(input: string): number {
  return Number(input.replace(/[^\d]/g, "") || 0);
}
