import type { MemberDto, ProductDto } from "@lumbung/shared";
import type { LumbungDB, Session } from "./db";
import type { SyncEngine } from "./sync";

export interface ProductInput { name: string; unit: string; salePrice: number; lowStockAt: number; active?: boolean }
export interface MemberInput { memberNo: string; name: string; active?: boolean }

/**
 * Products and members are edited online only (ADR-001). The server's answer is written to the local copy
 * straight away, then a fresh pull brings in everything else that changed.
 */
export class Catalog {
  constructor(
    private readonly db: LumbungDB,
    private readonly engine: SyncEngine,
    private readonly baseUrl: string,
    private readonly fetchFn: typeof fetch = (...a) => fetch(...a),
  ) {}

  async saveProduct(id: string | null, input: ProductInput): Promise<void> {
    const row = await this.send<ProductDto>(id ? "PATCH" : "POST", id ? `/products/${id}` : "/products", input);
    const old = await this.db.products.get(row.id);
    await this.db.products.put({
      id: row.id, name: row.name, unit: row.unit, salePrice: row.salePrice, active: row.active, version: row.version,
      lowStockAt: row.lowStockAt, stock: old?.stock ?? 0,
    });
    this.refresh();
  }

  async saveMember(id: string | null, input: MemberInput): Promise<void> {
    const row = await this.send<MemberDto>(id ? "PATCH" : "POST", id ? `/members/${id}` : "/members", input);
    await this.db.members.put({ id: row.id, memberNo: row.memberNo, name: row.name, active: row.active });
    this.refresh();
  }

  private refresh() {
    void this.engine.syncFresh().catch(() => undefined);
  }

  private async send<T>(method: "POST" | "PATCH", path: string, body: unknown): Promise<T> {
    const session = await this.db.getMeta<Session>("session");
    let res: Response;
    try {
      res = await this.fetchFn(`${this.baseUrl}${path}`, {
        method,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.token ?? ""}` },
        body: JSON.stringify(body),
      });
    } catch {
      // The request may have reached the server before the line dropped, so do not promise it failed.
      this.refresh();
      throw new Error("Koneksi terputus. Cek dulu daftarnya sebelum menyimpan lagi, karena bisa saja sudah masuk.");
    }
    if (res.status === 401) {
      await this.db.setMeta("authExpired", true);
      throw new Error("Sesi habis. Keluar, lalu masuk lagi.");
    }
    if (!res.ok) {
      const reply = (await res.json().catch(() => null)) as { message?: string } | null;
      throw new Error(res.status < 500 && reply?.message ? reply.message : "Server sedang bermasalah. Coba lagi sebentar.");
    }
    return (await res.json()) as T;
  }
}
