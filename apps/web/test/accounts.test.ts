import { beforeEach, describe, expect, it } from "vitest";
import { uuidv7 } from "@lumbung/shared";
import { Accounts, suggestUsername } from "../src/lib/accounts";
import { LumbungDB, type Session } from "../src/lib/db";
import { SyncEngine } from "../src/lib/sync";

let db: LumbungDB;
const userId = uuidv7();
const session: Session = { token: "old", user: { id: userId, name: "Sari", username: "sari", role: "KASIR", mustChangePassword: true }, cooperative: { id: uuidv7(), name: "K" } };
beforeEach(async () => {
  db = new LumbungDB(`test-${uuidv7()}`);
  await db.setMeta("session", session);
});
const withReply = (reply: () => Response | Promise<Response>) => new Accounts(db, "http://api", (async () => reply()) as typeof fetch);

describe("accounts", () => {
  it("goes on with the new token after a password change and keeps unsent entries", async () => {
    await db.setMeta("authExpired", true);
    await db.outbox.put({ id: uuidv7(), payload: {} as never, createdAt: "x", status: "pending", attempts: 0 });
    await withReply(() => Response.json({ accessToken: "new" })).changePassword("a", "b");
    expect(await db.getMeta<Session>("session")).toMatchObject({ token: "new", user: { id: userId, mustChangePassword: false } });
    expect(await db.getMeta("authExpired")).toBe(false);
    expect(await db.outbox.count()).toBe(1);
  });

  it("shows why the server refused and leaves the session alone", async () => {
    const a = withReply(() => Response.json({ message: "Kata sandi sekarang salah" }, { status: 400 }));
    await expect(a.changePassword("a", "b")).rejects.toThrow("Kata sandi sekarang salah");
    expect(await db.getMeta<Session>("session")).toEqual(session);
  });

  it("does not sign somebody back in who left while the server was answering", async () => {
    await withReply(async () => { await db.meta.delete("session"); return Response.json({ accessToken: "new" }); }).changePassword("a", "b");
    expect(await db.getMeta("session")).toBeUndefined();
  });

  it("ignores a refusal of the old token that arrives after the change", async () => {
    const engine = new SyncEngine(db, "http://api", (async () => {
      await db.setMeta("session", { ...session, token: "new" });
      return new Response(null, { status: 401 });
    }) as typeof fetch);
    await expect(engine.sync()).rejects.toThrow();
    expect(await db.getMeta("authExpired")).toBeUndefined();
  });

  it("suggests a username that can be typed on any phone", () => {
    expect(suggestUsername("  Ibu Sari Dewi ")).toBe("ibu.sari");
    expect(suggestUsername("Zoë")).toBe("zoe");
  });
});
