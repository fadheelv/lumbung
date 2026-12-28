import type { MemberDto, ProductDto } from "@lumbung/shared";
import type { LumbungDB } from "./db";
import { ConnectionLost, sendJson } from "./send";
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
    try {
      return await sendJson<T>(this.db, this.fetchFn, this.baseUrl, method, path, body);
    } catch (err) {
      if (err instanceof ConnectionLost) this.refresh();
      throw err;
    }
  }
}
