import Dexie, { type EntityTable } from "dexie";
import type { MemberDto, ProductDto, Role, SyncedTransactionDto, TransactionInput } from "@lumbung/shared";

export interface Session {
  token: string;
  user: { id: string; name: string; username: string; role: Role; mustChangePassword?: boolean };
  cooperative: { id: string; name: string };
}

export interface OutboxItem {
  id: string;
  payload: TransactionInput;
  createdAt: string;
  /** "rejected" items need a human; they are never retried automatically. */
  status: "pending" | "rejected";
  error?: string;
  attempts: number;
}

export interface MetaRow {
  key: string;
  value: unknown;
}

export class LumbungDB extends Dexie {
  meta!: EntityTable<MetaRow, "key">;
  outbox!: EntityTable<OutboxItem, "id">;
  transactions!: EntityTable<SyncedTransactionDto, "id">;
  products!: EntityTable<ProductDto, "id">;
  members!: EntityTable<MemberDto, "id">;

  constructor(name = "lumbung") {
    super(name);
    this.version(1).stores({
      meta: "key",
      outbox: "id, status, createdAt",
      transactions: "id, serverSeq, occurredAt",
      products: "id, name",
      members: "id, memberNo",
    });
  }

  async getMeta<T>(key: string): Promise<T | undefined> {
    return (await this.meta.get(key))?.value as T | undefined;
  }

  async setMeta(key: string, value: unknown): Promise<void> {
    await this.meta.put({ key, value });
  }
}

export const db = new LumbungDB();
