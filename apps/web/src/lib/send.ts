import type { LumbungDB, Session } from "./db";

/** The request may have reached the server before the line dropped, so this never promises that it failed. */
export class ConnectionLost extends Error {}

/** The answer to an old token says nothing about a session that was renewed while the request was on its way. */
export async function markExpired(db: LumbungDB, usedToken: string | undefined): Promise<void> {
  if ((await db.getMeta<Session>("session"))?.token === usedToken) await db.setMeta("authExpired", true);
}

/** For changes that only happen online. Errors carry a sentence that can be shown as it is. */
export async function sendJson<T>(
  db: LumbungDB, fetchFn: typeof fetch, baseUrl: string, method: "GET" | "POST" | "PATCH", path: string, body?: unknown,
): Promise<T> {
  const session = await db.getMeta<Session>("session");
  let res: Response;
  try {
    res = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.token ?? ""}` },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ConnectionLost(method === "GET"
      ? "Tidak bisa menghubungi server. Cek sinyal, lalu coba lagi."
      : "Koneksi terputus. Cek dulu daftarnya sebelum menyimpan lagi, karena bisa saja sudah masuk.");
  }
  if (res.status === 401) {
    await markExpired(db, session?.token);
    throw new Error("Sesi habis. Keluar, lalu masuk lagi.");
  }
  if (!res.ok) {
    const reply = (await res.json().catch(() => null)) as { message?: string } | null;
    throw new Error(res.status < 500 && reply?.message ? reply.message : "Server sedang bermasalah. Coba lagi sebentar.");
  }
  return (await res.json()) as T;
}
