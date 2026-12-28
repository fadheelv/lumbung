import { BadRequestException, ConflictException, HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import { and, eq, sql } from "drizzle-orm";
import { DB, type Db } from "../db/db";
import { auditLogs, cooperatives, users } from "../db/schema";
import type { AuthUser } from "../common/auth-user";
import { LoginLimiter } from "./login-limiter";
import { hashPassword } from "./password";

// Compared against when the username does not exist, so timing does not reveal which usernames are real.
const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: Db,
    private readonly jwt: JwtService,
    private readonly limiter: LoginLimiter,
  ) {}

  async login(rawUsername: string, password: string, ip: string) {
    const username = rawUsername.trim().toLowerCase();
    // Checked before bcrypt, so a blocked guesser also costs us no CPU.
    this.refuseIfBlocked(username, ip);

    const [row] = await this.db
      .select({ user: users, coop: cooperatives })
      .from(users)
      .innerJoin(cooperatives, eq(cooperatives.id, users.cooperativeId))
      .where(eq(users.username, username))
      .limit(1);

    const ok = await bcrypt.compare(password, row?.user.passwordHash ?? DUMMY_HASH);
    if (!row || !ok || !row.user.active) {
      this.limiter.recordFailure(username, ip);
      throw new UnauthorizedException("Username atau password salah");
    }

    this.limiter.recordSuccess(username, ip);

    return {
      accessToken: await this.sign(row.user),
      user: { id: row.user.id, name: row.user.name, username: row.user.username, role: row.user.role, mustChangePassword: row.user.mustChangePassword },
      cooperative: { id: row.coop.id, name: row.coop.name },
    };
  }

  /** Ends every other session of this user and answers with a token for the one that asked. */
  async changePassword(user: AuthUser, currentPassword: string, newPassword: string, ip: string) {
    // A stolen session must not become a way to guess the password without the login limits.
    const key = `password:${user.userId}`;
    this.refuseIfBlocked(key, ip);
    const [row] = await this.db.select().from(users).where(eq(users.id, user.userId)).limit(1);
    if (!row || !(await bcrypt.compare(currentPassword, row.passwordHash))) {
      this.limiter.recordFailure(key, ip);
      // Not a 401: the session itself is fine, and the app treats 401 as signed out.
      throw new BadRequestException("Kata sandi sekarang salah");
    }
    this.limiter.recordSuccess(key, ip);
    if (newPassword === currentPassword) throw new BadRequestException("Kata sandi baru harus berbeda dari yang sekarang");
    if (newPassword.toLowerCase() === row.username) throw new BadRequestException("Kata sandi tidak boleh sama dengan nama pengguna");

    const passwordHash = await hashPassword(newPassword);
    return this.db.transaction(async (tx) => {
      const [after] = await tx
        .update(users)
        .set({ passwordHash, mustChangePassword: false, tokenVersion: sql`${users.tokenVersion} + 1` })
        // The hash we just checked: if the treasurer reset it meanwhile, the reset stands.
        .where(and(eq(users.id, row.id), eq(users.passwordHash, row.passwordHash)))
        .returning();
      if (!after) throw new ConflictException("Kata sandi baru saja diubah dari tempat lain. Masuk lagi.");
      await tx.insert(auditLogs).values({
        cooperativeId: user.cooperativeId, actorId: user.userId,
        action: "user.password_change", entity: "user", entityId: user.userId, data: {},
      });
      return { accessToken: await this.sign(after) };
    });
  }

  private sign(user: typeof users.$inferSelect) {
    return this.jwt.signAsync({ userId: user.id, cooperativeId: user.cooperativeId, role: user.role, tokenVersion: user.tokenVersion });
  }

  private refuseIfBlocked(key: string, ip: string) {
    const waitMs = this.limiter.retryAfterMs(key, ip);
    if (waitMs <= 0) return;
    const retryAfterSeconds = Math.ceil(waitMs / 1000);
    throw new HttpException(
      { statusCode: 429, message: `Terlalu banyak percobaan salah. Coba lagi dalam ${Math.ceil(retryAfterSeconds / 60)} menit.`, retryAfterSeconds },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
