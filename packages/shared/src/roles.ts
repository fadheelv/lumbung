import { z } from "zod";
import type { TransactionType } from "./transactions.js";

export const Role = z.enum(["KASIR", "BENDAHARA", "KETUA"]);
export type Role = z.infer<typeof Role>;

const CAN_CREATE: Record<Role, readonly TransactionType[]> = {
  KASIR: ["SALE"],
  BENDAHARA: ["SALE", "PURCHASE", "SAVING_DEPOSIT", "SAVING_WITHDRAWAL", "EXPENSE", "REVERSAL", "OPENING_STOCK", "OPENING_CASH", "OPENING_SAVING", "STOCK_COUNT"],
  KETUA: [],
};

export function canCreateTransaction(role: Role, type: TransactionType): boolean {
  return CAN_CREATE[role].includes(type);
}

export function canManageMasterData(role: Role): boolean {
  return role === "BENDAHARA";
}
