import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, UseGuards } from "@nestjs/common";
import { Role, Username } from "@lumbung/shared";
import { z } from "zod";
import { CurrentUser, Roles, type AuthUser } from "../common/auth-user";
import { NotInDemo } from "../common/not-in-demo";
import { ZodPipe } from "../common/zod.pipe";
import { UsersService } from "./users.service";

const Name = z.string().trim().min(1).max(80);
const UserBody = z.object({ username: Username, name: Name, role: Role }).strict();
// The username is what people type to sign in and what the history shows, so it stays fixed.
const UserPatch = z.object({ name: Name, role: Role, active: z.boolean() }).partial().strict()
  .refine((p) => Object.keys(p).length > 0, "Tidak ada yang diubah");

@Roles("BENDAHARA")
@Controller("users")
export class UsersController {
  constructor(private readonly users: UsersService) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.users.list(user);
  }

  @UseGuards(NotInDemo)
  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodPipe(UserBody as z.ZodType<z.infer<typeof UserBody>>)) body: z.infer<typeof UserBody>) {
    return this.users.create(user, body);
  }

  @UseGuards(NotInDemo)
  @Patch(":id")
  update(
    @CurrentUser() user: AuthUser,
    @Param("id", new ParseUUIDPipe()) id: string,
    @Body(new ZodPipe(UserPatch)) body: z.infer<typeof UserPatch>,
  ) {
    return this.users.update(user, id, body);
  }

  @UseGuards(NotInDemo)
  @Post(":id/reset-password")
  @HttpCode(200)
  resetPassword(@CurrentUser() user: AuthUser, @Param("id", new ParseUUIDPipe()) id: string) {
    return this.users.resetPassword(user, id);
  }
}
