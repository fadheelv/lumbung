import { Accounts } from "./accounts";
import { Catalog } from "./catalog";
import { clearDrafts } from "./goods";
import { SyncEngine } from "./sync";
import { db, type Session } from "./db";

export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? "/api";
export const engine = new SyncEngine(db, API_URL);
export const catalog = new Catalog(db, engine, API_URL);
export const accounts = new Accounts(db, API_URL);

/** What was just typed to sign in, so a temporary password need not be typed twice. In memory only, gone after a reload. */
let typedPassword: string | null = null;
export const justTyped = () => typedPassword;

export async function login(username: string, password: string): Promise<Session> {
  const res = await fetch(`${API_URL}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
  });
  if (res.status === 401) throw new Error("Username atau password salah");
  if (res.status === 429) {
    const body = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(body?.message ?? "Terlalu banyak percobaan salah. Tunggu beberapa menit.");
  }
  if (!res.ok) throw new Error("Tidak bisa menghubungi server. Login pertama butuh internet.");
  const body = (await res.json()) as { accessToken: string; user: Session["user"]; cooperative: Session["cooperative"] };
  const session: Session = { token: body.accessToken, user: body.user, cooperative: body.cooperative };

  const previous = await db.getMeta<Session>("session");
  if (previous && previous.cooperative.id !== session.cooperative.id) {
    // Different cooperative on the same phone: never mix their local data.
    const pending = await db.outbox.count();
    if (pending > 0) throw new Error("Masih ada transaksi koperasi lain yang belum terkirim di HP ini.");
    await Promise.all([db.transactions.clear(), db.products.clear(), db.members.clear(), db.setMeta("cursor", 0), db.meta.bulkDelete(["lastSyncAt", "dashboards"])]);
  }
  typedPassword = session.user.mustChangePassword ? password : null;
  await db.setMeta("session", session);
  await db.setMeta("authExpired", false);
  return session;
}

/** Whether this server is the public demo. Unreachable counts as no: the form works either way. */
export async function isDemo(): Promise<boolean> {
  try {
    const res = await fetch(`${API_URL}/health`);
    return res.ok && ((await res.json()) as { demo?: boolean }).demo === true;
  } catch {
    return false;
  }
}

export async function logout(): Promise<void> {
  // Pending items stay in the outbox; they belong to the cooperative and are sent after the next login.
  clearDrafts();
  typedPassword = null;
  await db.meta.delete("session");
}

export async function authedGet(path: string): Promise<Response> {
  const session = await db.getMeta<Session>("session");
  return fetch(`${API_URL}${path}`, { headers: { Authorization: `Bearer ${session?.token ?? ""}` } });
}
