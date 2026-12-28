import { Body, Controller, Get, HttpCode, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import { Throttle } from "@nestjs/throttler";
import { z } from "zod";
import { CurrentUser, Public, type AuthUser } from "../common/auth-user";
import { ZodPipe } from "../common/zod.pipe";
import { AuthService } from "./auth.service";

const LoginBody = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) });

@Controller("auth")
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public()
  // Request-flood guard only (bcrypt is CPU-heavy). Guessing passwords is limited per user and per IP
  // by LoginLimiter, which counts failures only. Override this one with LOGIN_RATE_LIMIT in tests.
  @Throttle({ default: { limit: () => Number(process.env.LOGIN_RATE_LIMIT ?? 60), ttl: 60_000 } })
  @Post("login")
  @HttpCode(200)
  login(@Body(new ZodPipe(LoginBody)) body: z.infer<typeof LoginBody>, @Req() req: Request) {
    return this.auth.login(body.username, body.password, req.ip ?? "unknown");
  }

  @Get("me")
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}
