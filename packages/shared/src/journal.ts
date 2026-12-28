import type { BaseTransactionInput } from "./transactions.js";
import { transactionTotal } from "./transactions.js";

/**
 * Minimal chart of accounts for a village cooperative, periodic inventory method
 * (purchases are expensed as "Pembelian"; quantities live in stock movements).
 */
export const ACCOUNTS = {
  KAS: { code: "1100", name: "Kas" },
  SIMPANAN_ANGGOTA: { code: "2100", name: "Simpanan Anggota" },
  /** Opening balances only: cash on day one, less what members had saved. */
  MODAL_AWAL: { code: "3100", name: "Modal Awal" },
  PENJUALAN: { code: "4100", name: "Penjualan" },
  PEMBELIAN: { code: "5100", name: "Pembelian Barang" },
  BEBAN_OPERASIONAL: { code: "5200", name: "Beban Operasional" },
} as const;
export type AccountKey = keyof typeof ACCOUNTS;

export interface JournalLine {
  account: AccountKey;
  debit: number;
  credit: number;
  /** Sub-ledger key for member savings. */
  memberId?: string;
}

export class UnbalancedJournalError extends Error {
  constructor(debit: number, credit: number) {
    super(`Jurnal tidak seimbang: debit ${debit}, kredit ${credit}`);
  }
}

export function assertBalanced(lines: readonly JournalLine[]): void {
  let debit = 0;
  let credit = 0;
  for (const l of lines) {
    if (!Number.isSafeInteger(l.debit) || !Number.isSafeInteger(l.credit)) {
      throw new Error("Nilai jurnal harus bilangan bulat rupiah");
    }
    if (l.debit < 0 || l.credit < 0 || (l.debit > 0 && l.credit > 0)) {
      throw new Error("Satu baris jurnal hanya boleh debit atau kredit, dan tidak negatif");
    }
    debit += l.debit;
    credit += l.credit;
  }
  if (lines.length < 2 || debit !== credit) throw new UnbalancedJournalError(debit, credit);
}

const dr = (account: AccountKey, amount: number, memberId?: string): JournalLine => ({
  account,
  debit: amount,
  credit: 0,
  ...(memberId ? { memberId } : {}),
});
const cr = (account: AccountKey, amount: number, memberId?: string): JournalLine => ({
  account,
  debit: 0,
  credit: amount,
  ...(memberId ? { memberId } : {}),
});

/** Double-entry lines for a transaction. Zero-value transactions produce no journal. */
export function buildJournal(tx: BaseTransactionInput): JournalLine[] {
  const total = transactionTotal(tx);
  if (total === 0) return [];
  let lines: JournalLine[];
  switch (tx.type) {
    case "OPENING_STOCK":
    case "STOCK_COUNT":
      return []; // quantities only, no cash moved
    case "SALE":
      lines = [dr("KAS", total), cr("PENJUALAN", total)];
      break;
    case "PURCHASE":
      lines = [dr("PEMBELIAN", total), cr("KAS", total)];
      break;
    case "OPENING_CASH":
      lines = [dr("KAS", total), cr("MODAL_AWAL", total)];
      break;
    case "OPENING_SAVING":
      lines = [dr("MODAL_AWAL", total), cr("SIMPANAN_ANGGOTA", total, tx.memberId)];
      break;
    case "SAVING_DEPOSIT":
      lines = [dr("KAS", total), cr("SIMPANAN_ANGGOTA", total, tx.memberId)];
      break;
    case "SAVING_WITHDRAWAL":
      lines = [dr("SIMPANAN_ANGGOTA", total, tx.memberId), cr("KAS", total)];
      break;
    case "EXPENSE":
      lines = [dr("BEBAN_OPERASIONAL", total), cr("KAS", total)];
      break;
  }
  assertBalanced(lines);
  return lines;
}

/** A reversal mirrors the original: every debit becomes a credit and vice versa. */
export function reverseJournal(lines: readonly JournalLine[]): JournalLine[] {
  const reversed = lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
  if (reversed.length > 0) assertBalanced(reversed);
  return reversed;
}
