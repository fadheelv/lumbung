import type { Role, UserDto } from "@lumbung/shared";
import type { LumbungDB, Session } from "./db";
import { ConnectionLost, sendJson } from "./send";

export interface NewAccount { user: UserDto; temporaryPassword: string }

/** Accounts are read and changed online only, and never stored on the device. */
export class Accounts {
  constructor(
    private readonly db: LumbungDB,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

  list(): Promise<UserDto[]> {
    return this.send("GET", "/users");
  }

  create(input: { username: string; name: string; role: Role }): Promise<NewAccount> {
    return this.send("POST", "/users", input);
  }

  async update(id: string, patch: { name?: string; role?: Role; active?: boolean }): Promise<UserDto> {
    const user = await this.send<UserDto>("PATCH", `/users/${id}`, patch);
    await this.db.transaction("rw", this.db.meta, async () => {
      const session = await this.db.getMeta<Session>("session");
      if (session?.user.id === id) await this.db.setMeta("session", { ...session, user: { ...session.user, name: user.name } });
    });
    return user;
  }

  resetPassword(id: string): Promise<NewAccount> {
    return this.send("POST", `/users/${id}/reset-password`, {});
  }

  /** Every other device is signed out; this one goes on with the new token. */
  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const before = await this.db.getMeta<Session>("session");
    let accessToken: string;
    try {
      ({ accessToken } = await this.send<{ accessToken: string }>("POST", "/auth/password", { currentPassword, newPassword }));
    } catch (err) {
      if (err instanceof ConnectionLost) throw new Error("Koneksi terputus. Kalau nanti diminta masuk lagi, coba kata sandi yang baru dulu.");
      throw err;
    }
    await this.db.transaction("rw", this.db.meta, async () => {
      const session = await this.db.getMeta<Session>("session");
      // Signed out, or somebody else signed in, while the server was answering.
      if (!session || session.user.id !== before?.user.id) return;
      await this.db.setMeta("session", { ...session, token: accessToken, user: { ...session.user, mustChangePassword: false } });
      await this.db.setMeta("authExpired", false);
    });
  }

  private send<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
    return sendJson<T>(this.db, this.fetchFn, this.baseUrl, method, path, body);
  }
}

/** "Ibu Sari Dewi" becomes "ibu.sari": a start that can be typed on any phone. */
export function suggestUsername(name: string): string {
  const words = name.normalize("NFD").replace(/[^A-Za-z0-9 ]/g, "").toLowerCase().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).join(".").slice(0, 32);
}
