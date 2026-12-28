import { ConflictException, ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { uuidv7, type Role, type UserDto } from "@lumbung/shared";
import { and, asc, eq, sql } from "drizzle-orm";
import type { AuthUser } from "../common/auth-user";
import { DB, isUniqueViolation, type Db } from "../db/db";
import { auditLogs, cooperatives, users } from "../db/schema";
import { hashPassword, temporaryPassword } from "./password";

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** The only columns that may leave this service: never the hash, not even into the audit log. */
const PUBLIC = {
  id: users.id,
  username: users.username,
  name: users.name,
  role: users.role,
  active: users.active,
  mustChangePassword: users.mustChangePassword,
};

@Injectable()
export class UsersService {
  constructor(@Inject(DB) private readonly db: Db) {}

  list(actor: AuthUser): Promise<UserDto[]> {
    return this.db.select(PUBLIC).from(users).where(eq(users.cooperativeId, actor.cooperativeId)).orderBy(asc(users.name));
  }

  /** The temporary password is in this one answer and nowhere else. */
  async create(actor: AuthUser, data: { username: string; name: string; role: Role }) {
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    try {
      return await this.db.transaction(async (tx) => {
        await this.lock(tx, actor);
        const [user] = await tx
          .insert(users)
          .values({ id: uuidv7(), cooperativeId: actor.cooperativeId, ...data, passwordHash, mustChangePassword: true })
          .returning(PUBLIC);
        await this.audit(tx, actor, "user.create", user!.id, { after: user });
        return { user: user!, temporaryPassword: password };
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException("Nama pengguna sudah dipakai. Coba yang lain.");
      throw err;
    }
  }

  async update(actor: AuthUser, id: string, patch: { name?: string; role?: Role; active?: boolean }) {
    return this.db.transaction(async (tx) => {
      await this.lock(tx, actor);
      const before = await this.find(tx, actor, id);
      const roleChanges = patch.role !== undefined && patch.role !== before.role;
      const deactivates = patch.active === false && before.active;
      // Whoever is asking is an active treasurer, so this alone keeps at least one around.
      if (id === actor.userId && (roleChanges || deactivates)) {
        throw new ConflictException("Peran dan status akun sendiri tidak bisa diubah. Minta bendahara lain.");
      }
      const [after] = await tx
        .update(users)
        // The app keeps the role it signed in with, so a new role needs a new sign-in.
        .set({ ...patch, ...(roleChanges || deactivates ? { tokenVersion: sql`${users.tokenVersion} + 1` } : {}) })
        .where(eq(users.id, id))
        .returning(PUBLIC);
      await this.audit(tx, actor, "user.update", id, { before, after });
      return after!;
    });
  }

  async resetPassword(actor: AuthUser, id: string) {
    if (id === actor.userId) throw new ConflictException("Untuk akun sendiri, pakai Ganti kata sandi.");
    const password = temporaryPassword();
    const passwordHash = await hashPassword(password);
    return this.db.transaction(async (tx) => {
      await this.lock(tx, actor);
      const before = await this.find(tx, actor, id);
      if (!before.active) throw new ConflictException("Akun ini nonaktif. Aktifkan dulu.");
      const [user] = await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: true, tokenVersion: sql`${users.tokenVersion} + 1` })
        .where(eq(users.id, id))
        .returning(PUBLIC);
      await this.audit(tx, actor, "user.password_reset", id, {});
      return { user: user!, temporaryPassword: password };
    });
  }

  /**
   * Account changes in one cooperative happen one at a time, and the actor is checked again once it is
   * their turn. Otherwise two treasurers could deactivate each other in the same moment and leave nobody.
   */
  private async lock(tx: Tx, actor: AuthUser) {
    await tx.select({ id: cooperatives.id }).from(cooperatives).where(eq(cooperatives.id, actor.cooperativeId)).for("no key update");
    const [me] = await tx.select({ role: users.role, active: users.active }).from(users).where(eq(users.id, actor.userId));
    if (!me?.active || me.role !== "BENDAHARA") throw new ForbiddenException("Peran Anda tidak boleh melakukan ini");
  }

  private async find(tx: Tx, actor: AuthUser, id: string) {
    const [row] = await tx.select(PUBLIC).from(users).where(and(eq(users.id, id), eq(users.cooperativeId, actor.cooperativeId))).for("update");
    if (!row) throw new NotFoundException("Akun tidak ditemukan");
    return row;
  }

  private audit(tx: Tx, actor: AuthUser, action: string, entityId: string, data: Record<string, unknown>) {
    return tx.insert(auditLogs).values({ cooperativeId: actor.cooperativeId, actorId: actor.userId, action, entity: "user", entityId, data });
  }
}
