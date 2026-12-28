import { z } from "zod";

/** Rupiah are stored as integers. No fractional money, ever. */
export const Rupiah = z.number().int().safe();
export type Rupiah = z.infer<typeof Rupiah>;

export function formatRupiah(value: number): string {
  const sign = value < 0 ? "-" : "";
  const digits = Math.abs(value).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${sign}Rp${digits}`;
}
