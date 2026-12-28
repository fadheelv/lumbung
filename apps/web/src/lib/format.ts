import { formatRupiah, type TransactionType } from "@lumbung/shared";

export const rp = formatRupiah;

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
};

const dt = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
export const when = (iso: string) => dt.format(new Date(iso));

export function parseRupiah(input: string): number {
  return Number(input.replace(/[^\d]/g, "") || 0);
}
