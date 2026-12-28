import { CanActivate, ExecutionContext, ForbiddenException, Inject, Injectable, UnauthorizedException } from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { Role } from "@lumbung/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { DB, type Db } from "../db/db";
import { users } from "../db/schema";
import { ALLOW_TEMPORARY, IS_PUBLIC, ROLES, type AuthUser } from "../common/auth-user";

const TokenPayload = z.object({ userId: z.string().uuid(), cooperativeId: z.string().uuid(), role: Role, tokenVersion: z.number().int().default(0) });

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    @Inject(DB) private readonly db: Db,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const [scheme, token] = String(req.headers.authorization ?? "").split(" ");
    if (scheme !== "Bearer" || !token) throw new UnauthorizedException("Perlu login");
    let payload: z.infer<typeof TokenPayload>;
    try {
      payload = TokenPayload.parse(await this.jwt.verifyAsync(token));
    } catch {
      throw new UnauthorizedException("Sesi tidak valid atau sudah habis");
    }

    // The token only proves who logged in. Whether that person may still act, and in which role,
    // is decided by the database on every request, so deactivating a user or changing a role
    // takes effect immediately instead of when the 7-day token expires.
    const [current] = await this.db
      .select({ cooperativeId: users.cooperativeId, role: users.role, active: users.active, tokenVersion: users.tokenVersion, mustChangePassword: users.mustChangePassword })
      .from(users)
      .where(eq(users.id, payload.userId))
      .limit(1);
    if (!current || !current.active) throw new UnauthorizedException("Akun tidak aktif. Hubungi bendahara.");
    if (current.tokenVersion !== payload.tokenVersion) throw new UnauthorizedException("Kata sandi atau peran sudah berubah. Masuk lagi.");
    if (current.mustChangePassword && !this.reflector.getAllAndOverride<boolean>(ALLOW_TEMPORARY, [ctx.getHandler(), ctx.getClass()])) {
      throw new ForbiddenException("Ganti dulu kata sandi sementaranya");
    }

    req.user = { userId: payload.userId, cooperativeId: current.cooperativeId, role: current.role } satisfies AuthUser;
    return true;
  }
}

/** Role checks happen on the server; hiding a button in the UI is not access control. */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<Role[]>(ROLES, [ctx.getHandler(), ctx.getClass()]);
    if (!roles?.length) return true;
    const user: AuthUser | undefined = ctx.switchToHttp().getRequest().user;
    if (!user || !roles.includes(user.role)) throw new ForbiddenException("Peran Anda tidak boleh melakukan ini");
    return true;
  }
}
