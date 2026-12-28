import { rp } from "./format";

export interface Receipt {
  /** The transaction id. Known on the device before the server has numbered the sale. */
  id: string;
  at: string;
  cashier: string;
  lines: { name: string; unit: string; qty: number; price: number }[];
  total: number;
  /** Only known right after the sale; it is not stored. */
  paid?: number;
  /** Made later from the history rather than at the till. */
  copy?: boolean;
}

/** Short enough to read out loud, and searchable in Riwayat. The end of a UUIDv7 is its random part. */
export const receiptCode = (id: string) => id.replace(/-/g, "").slice(-6).toUpperCase();

const stamp = new Intl.DateTimeFormat("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" });
export const receiptTime = (at: string) => `${stamp.format(new Date(at))} WIB`;

/** For a chat message: plain lines that survive any app. */
export function receiptText(r: Receipt, cooperative: string): string {
  return [
    cooperative,
    `Struk ${receiptCode(r.id)}${r.copy ? " (salinan)" : ""}`,
    receiptTime(r.at),
    "",
    ...r.lines.map((l) => `${l.name}\n${l.qty} ${l.unit} x ${rp(l.price)} = ${rp(l.qty * l.price)}`),
    "",
    `Total ${rp(r.total)}`,
    ...(r.paid !== undefined ? [`Uang diterima ${rp(r.paid)}`, `Kembalian ${rp(r.paid - r.total)}`] : []),
    "",
    `Dilayani ${r.cashier}`,
    "Terima kasih",
  ].join("\n");
}
