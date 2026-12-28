import { HttpException, HttpStatus, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import * as bcrypt from "bcryptjs";
import { eq } from "drizzle-orm";
import { DB, type Db } from "../db/db";
import { cooperatives, users } from "../db/schema";
import type { AuthUser } from "../common/auth-user";
import { LoginLimiter } from "./login-limiter";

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
    const waitMs = this.limiter.retryAfterMs(username, ip);
    if (waitMs > 0) {
      const retryAfterSeconds = Math.ceil(waitMs / 1000);
      throw new HttpException(
        { statusCode: 429, message: `Terlalu banyak percobaan salah. Coba lagi dalam ${Math.ceil(retryAfterSeconds / 60)} menit.`, retryAfterSeconds },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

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

    const payload: AuthUser = {
      userId: row.user.id,
      cooperativeId: row.user.cooperativeId,
      role: row.user.role,
    };
    return {
      accessToken: await this.jwt.signAsync(payload),
      user: { id: row.user.id, name: row.user.name, username: row.user.username, role: row.user.role },
      cooperative: { id: row.coop.id, name: row.coop.name },
    };
  }
}
