import { Body, Controller, Get, HttpCode, Post, Req, UseGuards } from "@nestjs/common";
import type { Request } from "express";
import { Throttle } from "@nestjs/throttler";
import { NewPassword } from "@lumbung/shared";
import { z } from "zod";
import { AllowTemporaryPassword, CurrentUser, Public, type AuthUser } from "../common/auth-user";
import { NotInDemo } from "../common/not-in-demo";
import { ZodPipe } from "../common/zod.pipe";
import { AuthService } from "./auth.service";

const LoginBody = z.object({ username: z.string().min(1).max(64), password: z.string().min(1).max(128) });

const PasswordBody = z.object({ currentPassword: z.string().min(1).max(128), newPassword: NewPassword }).strict();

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

  @AllowTemporaryPassword()
  @UseGuards(NotInDemo)
  @Post("password")
  @HttpCode(200)
  changePassword(@CurrentUser() user: AuthUser, @Body(new ZodPipe(PasswordBody)) body: z.infer<typeof PasswordBody>, @Req() req: Request) {
    return this.auth.changePassword(user, body.currentPassword, body.newPassword, req.ip ?? "unknown");
  }

  @AllowTemporaryPassword()
  @Get("me")
  me(@CurrentUser() user: AuthUser) {
    return user;
  }
}
