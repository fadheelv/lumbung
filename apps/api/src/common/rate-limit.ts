import type { JwtService } from "@nestjs/jwt";
import type { ThrottlerModuleOptions } from "@nestjs/throttler";
import type { Env } from "./env";

/**
 * Rate limit per signed-in user instead of per IP. On mobile networks many phones share one IP (CGNAT),
 * so an IP bucket lets one busy cashier, or a whole village on one carrier, starve everyone else.
 *
 * Only a token that verifies is trusted as the key. Anything else (no token, bad token, public routes)
 * falls back to the IP, so a forged token can neither dodge the limit nor spend someone else's budget.
 * This runs before the auth guard and does not touch the database.
 */
export function rateLimitOptions(env: Env, jwt: JwtService): ThrottlerModuleOptions {
  return {
    throttlers: [{ ttl: 60_000, limit: env.API_RATE_LIMIT }],
    getTracker: async (req: Record<string, any>) => {
      const [scheme, token] = String(req.headers?.authorization ?? "").split(" ");
      if (scheme === "Bearer" && token) {
        try {
          const payload = await jwt.verifyAsync<{ userId?: unknown }>(token);
          if (typeof payload.userId === "string") return `user:${payload.userId}`;
        } catch {
          // not a valid token: treat as anonymous
        }
      }
      return `ip:${req.ip}`;
    },
  };
}
