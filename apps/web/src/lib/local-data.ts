import type { LumbungDB, Session } from "./db";

/** Everything on this device that came from the server of one cooperative. */
const dropSynced = (db: LumbungDB) =>
  Promise.all([db.transactions.clear(), db.products.clear(), db.members.clear(), db.setMeta("cursor", 0), db.meta.bulkDelete(["lastSyncAt", "dashboards"])]);

const tables = (db: LumbungDB) => [db.transactions, db.products, db.members, db.outbox, db.meta];

/** Signs out, but remembers whose data stays on this device. */
export async function endSession(db: LumbungDB): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const session = await db.getMeta<Session>("session");
    if (session) await db.setMeta("lastCooperativeId", session.cooperative.id);
    await db.meta.delete("session");
  });
}

/** Different cooperative on the same phone: never mix their local data, also when the last one signed out first. */
export async function prepareFor(db: LumbungDB, cooperativeId: string, isDemo: () => Promise<boolean>): Promise<void> {
  const previous = (await db.getMeta<Session>("session"))?.cooperative.id ?? (await db.getMeta<string>("lastCooperativeId"));
  if (previous === cooperativeId) return;
  if (previous && (await db.outbox.count()) > 0) {
    // The demo starts over daily, so entries for yesterday's cooperative have nowhere left to go.
    if (!(await isDemo())) throw new Error("Masih ada transaksi koperasi lain yang belum terkirim di HP ini.");
    await db.outbox.clear();
  }
  await db.transaction("rw", tables(db), () => dropSynced(db));
}

/**
 * The demo was started over while this browser was away: its cooperative no longer exists, so nothing here can be
 * sent or shown any more. Leads back to the sign-in page. A session that was renewed meanwhile is left alone.
 */
export async function leaveOldDemo(db: LumbungDB, usedToken: string): Promise<void> {
  await db.transaction("rw", tables(db), async () => {
    if ((await db.getMeta<Session>("session"))?.token !== usedToken) return;
    await dropSynced(db);
    await db.outbox.clear();
    await db.meta.bulkDelete(["session", "authExpired", "lastCooperativeId"]);
    await db.setMeta("demoRestarted", true);
  });
}
