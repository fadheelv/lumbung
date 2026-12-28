import type { TransactionType } from "@lumbung/shared";
import type { LumbungDB, Session } from "./db";

/** A book with this many sales is in use, whatever is still missing. Nobody there needs a beginner's guide. */
const IN_USE = 10;
const FILLS_STOCK = ["OPENING_STOCK", "PURCHASE", "STOCK_COUNT"];

export interface Setup {
  /** Only a treasurer can do these steps, and only a new book needs them. */
  visible: boolean;
  products: number;
  /** Products whose stock was ever filled in. Not what is left: selling the last one must not undo the step. */
  stocked: number;
  cash: boolean;
  /** The treasurer said the drawer starts empty (kept on this device). */
  cashFromZero: boolean;
  members: number;
  sold: boolean;
  done: number;
}
export const SETUP_STEPS = 4;

/** Works out how far a new cooperative has come from what is already on the device, so nothing has to be ticked by hand. */
export async function loadSetup(db: LumbungDB): Promise<Setup | null> {
  const session = await db.getMeta<Session>("session");
  // Before the first sync an established cooperative looks just as empty as a new one.
  if (!session || !(await db.getMeta<string>("lastSyncAt"))) return null;
  const coop = session.cooperative.id;
  const outbox = await db.outbox.toArray();
  const waiting = (type: TransactionType) => outbox.some((o) => o.status === "pending" && o.payload.type === type);

  const products = await db.products.filter((p) => p.active).toArray();
  const filled = new Set<string>();
  await db.transactions.filter((t) => FILLS_STOCK.includes(t.type) && !t.reversedById).each((t) => {
    for (const l of t.stockLines ?? t.lines ?? []) filled.add(l.productId);
  });
  for (const { status, payload: t } of outbox) {
    if (status === "pending" && (t.type === "OPENING_STOCK" || t.type === "PURCHASE" || t.type === "STOCK_COUNT")) for (const l of t.lines) filled.add(l.productId);
  }
  const stocked = products.filter((p) => filled.has(p.id)).length;
  const sales = await db.transactions.filter((t) => t.type === "SALE").limit(IN_USE).count();
  const cashFromZero = (await db.getMeta<string>("setupCashFromZero")) === coop;
  const cash = waiting("OPENING_CASH") || (await db.transactions.filter((t) => t.type === "OPENING_CASH" && !t.reversedById).count()) > 0;
  const sold = sales > 0 || waiting("SALE");

  const done = [products.length > 0, cash || cashFromZero, stocked > 0, sold].filter(Boolean).length;
  const hidden = (await db.getMeta<string>("setupHidden")) === coop;
  return {
    visible: session.user.role === "BENDAHARA" && !hidden && done < SETUP_STEPS && sales < IN_USE,
    products: products.length, stocked, cash, cashFromZero, members: await db.members.filter((m) => m.active).count(), sold, done,
  };
}

async function remember(db: LumbungDB, key: "setupCashFromZero" | "setupHidden") {
  const session = await db.getMeta<Session>("session");
  if (session) await db.setMeta(key, session.cooperative.id);
}
export const startCashFromZero = (db: LumbungDB) => remember(db, "setupCashFromZero");
export const hideSetup = (db: LumbungDB) => remember(db, "setupHidden");
