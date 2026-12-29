import { beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "@lumbung/shared";
import { LumbungDB, type Session } from "../src/lib/db";
import { endSession, leaveOldDemo, prepareFor } from "../src/lib/local-data";

let db: LumbungDB;
const COOP = uuidv7();
const session: Session = { token: "old", user: { id: uuidv7(), name: "Sari", username: "sari", role: "KASIR" }, cooperative: { id: COOP, name: "K" } };
const demo = async () => true;
const real = async () => false;
const unsent = () => db.outbox.put({ id: uuidv7(), payload: {} as never, createdAt: "x", status: "pending", attempts: 0 });

beforeEach(async () => {
  db = new LumbungDB(`test-${uuidv7()}`);
  await db.setMeta("session", session);
  await db.setMeta("cursor", 40);
  await db.products.put({ id: uuidv7(), name: "Beras", unit: "kg", salePrice: 1, active: true, version: 1 });
});

describe("data on a shared device", () => {
  it("keeps everything when the same cooperative signs in again", async () => {
    await unsent();
    await endSession(db);
    await prepareFor(db, COOP, real);
    expect([await db.products.count(), await db.outbox.count(), await db.getMeta("cursor")]).toEqual([1, 1, 40]);
  });

  it("drops the copy of another cooperative, also after signing out first", async () => {
    await endSession(db);
    await prepareFor(db, uuidv7(), real);
    expect([await db.products.count(), await db.getMeta("cursor")]).toEqual([0, 0]);
  });

  it("refuses to switch while a real cooperative has unsent entries", async () => {
    await unsent();
    await endSession(db);
    await expect(prepareFor(db, uuidv7(), real)).rejects.toThrow("belum terkirim");
    expect([await db.products.count(), await db.outbox.count()]).toEqual([1, 1]);
  });

  it("does not lock a demo visitor out over entries of yesterday's demo", async () => {
    await unsent();
    await endSession(db);
    await prepareFor(db, uuidv7(), demo);
    expect([await db.products.count(), await db.outbox.count()]).toEqual([0, 0]);
  });
});

describe("a demo that started over", () => {
  it("clears the old copy and signs out", async () => {
    await db.setMeta("authExpired", true);
    await unsent();
    await leaveOldDemo(db, "old");
    expect(await db.getMeta("session")).toBeUndefined();
    expect(await db.getMeta("authExpired")).toBeUndefined();
    expect(await db.getMeta("demoRestarted")).toBe(true);
    expect([await db.products.count(), await db.outbox.count(), await db.getMeta("cursor")]).toEqual([0, 0, 0]);
  });

  it("leaves a session alone that was renewed meanwhile", async () => {
    await db.setMeta("session", { ...session, token: "new" });
    await leaveOldDemo(db, "old");
    expect(await db.getMeta<Session>("session")).toMatchObject({ token: "new" });
    expect(await db.products.count()).toBe(1);
  });
});
